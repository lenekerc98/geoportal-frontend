import React, { useState, useEffect, useRef, useMemo, memo, useCallback } from 'react';
import { escapeHtml } from '../../utils/sanitize';
import { Marker, Polyline, Polygon, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import proj4 from 'proj4';

import { 
  Edit3, Move, Type, Save, Trash2, Sliders, 
  Minus, Hexagon, MousePointer2, MousePointerClick, Upload, Table2, X, EyeOff, Eye, Printer, Check, GripVertical, Undo2, Redo2, LocateFixed, MoreHorizontal, FolderOpen, Palette
} from 'lucide-react';
import { classifyGeoJsonGeometries, createQgisRotatedTextIcon, normalizeTextAngle, parseShapefileZipSafe } from '../../utils/cadMultiGeometryUtils';
import { QgisCanvasTextLayer, QgisCanvasLinesLayer, getZoomScaledFontPx } from './QgisCanvasLayers';
import { saveTemporalLayer } from '../../utils/indexedDB';
import Swal from 'sweetalert2';
import * as turf from '@turf/turf';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

/** '#rrggbb' + opacidad (0-1) -> 'rgba(...)'; sin cambios si es opaco o no es hex. */
const colorConOpacidad = (hex, opacity) => {
  if (opacity === undefined || opacity >= 1 || typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
};

const coordToLatLng = (c) => {
  if (!c || c.length < 2) return [0, 0];
  if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
    const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
    return [pt[1], pt[0]];
  }
  return [c[1], c[0]];
};

// Componente aislado para vista previa de dibujo en mousemove (Cero re-render del resto)
const QgisDrawRubberband = memo(function QgisDrawRubberband({ isEditing, activeTool, drawBuffer, baseOrigin }) {
  const [mouseLatLng, setMouseLatLng] = useState(null);

  useMapEvents({
    mousemove(e) {
      if (!isEditing) return;
      if (activeTool === 'draw_line' || activeTool === 'draw_poly' || (activeTool === 'base_point' && baseOrigin)) {
        setMouseLatLng([e.latlng.lat, e.latlng.lng]);
      } else if (mouseLatLng !== null) {
        setMouseLatLng(null);
      }
    }
  });

  if (!isEditing) return null;

  return (
    <>
      {activeTool === 'draw_line' && drawBuffer.length > 0 && (
        <Polyline positions={mouseLatLng ? [...drawBuffer, mouseLatLng] : drawBuffer} pathOptions={{ color: '#0284c7', weight: 3, dashArray: '6, 6' }} />
      )}
      {activeTool === 'draw_poly' && drawBuffer.length > 0 && (
        <Polygon positions={mouseLatLng ? [...drawBuffer, mouseLatLng] : drawBuffer} pathOptions={{ color: '#10b981', fillColor: '#10b981', fillOpacity: 0.25, weight: 3, dashArray: '6, 6' }} />
      )}
      {drawBuffer.map((pt, i) => (
        <CircleMarker key={`draw-pt-${i}`} center={pt} radius={4} color="#fff" fillColor="#0284c7" fillOpacity={1} weight={2} />
      ))}
      {activeTool === 'base_point' && baseOrigin && (
        <>
          <CircleMarker center={baseOrigin} radius={7} color="#fff" fillColor="#8b5cf6" fillOpacity={1} weight={2.5} />
          {mouseLatLng && <Polyline positions={[baseOrigin, mouseLatLng]} pathOptions={{ color: '#8b5cf6', weight: 2.5, dashArray: '5, 5' }} />}
        </>
      )}
    </>
  );
});

// Marcador interactivo para textos promocionados (solo <= 60 textos visibles al hacer zoom cercano)
const MemoizedQgisTextMarker = memo(function MemoizedQgisTextMarker({
  latLng, text, angle, showAnchor, hideSymbol, fontSize, fontColor, isEditing, onSelect, onDragEnd
}) {
  const icon = useMemo(() => {
    return createQgisRotatedTextIcon(text, angle, showAnchor, { fontSize, color: fontColor, hideSymbol });
  }, [text, angle, showAnchor, hideSymbol, fontSize, fontColor]);

  const handlers = useMemo(() => ({
    click: (e) => {
      if (isEditing) {
        L.DomEvent.stopPropagation(e);
        onSelect();
      }
    },
    dragend: (e) => onDragEnd(e)
  }), [isEditing, onSelect, onDragEnd]);

  return (
    <Marker
      position={latLng}
      icon={icon}
      draggable={isEditing}
      eventHandlers={handlers}
    />
  );
});

// Nodos arrastrables solo para la única línea seleccionada actualmente
const SelectedQgisLineEditor = memo(function SelectedQgisLineEditor({
  latLngs, style, onVertexDragEnd
}) {
  const strokeColor = style?.color || '#2563eb';
  const strokeWidth = Math.max(3.5, (style?.weight || 2.5) + 1);
  const strokeType = style?.dashType || 'solid';

  const pathOptions = useMemo(() => {
    let dashArray = null;
    if (strokeType === 'dashed') dashArray = '8, 8';
    else if (strokeType === 'dotted') dashArray = '3, 6';
    else if (strokeType === 'dashdot') dashArray = '10, 4, 2, 4';
    return { color: strokeColor, weight: strokeWidth, dashArray, lineCap: 'round' };
  }, [strokeColor, strokeWidth, strokeType]);

  const vertexIcon = useMemo(() => L.divIcon({
    className: 'qgis-line-vertex',
    html: '<div style="width:10px;height:10px;background:#fff;border:2.5px solid #2563eb;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,0.4);transform:translate(-50%,-50%);cursor:grab;"></div>',
    iconSize: [0, 0]
  }), []);

  return (
    <>
      <Polyline positions={latLngs} pathOptions={pathOptions} />
      {latLngs.length <= 200 && latLngs.map((pt, vIdx) => (
        <Marker
          key={`sel-node-${vIdx}`}
          position={pt}
          draggable={true}
          icon={vertexIcon}
          eventHandlers={{
            dragend: (e) => onVertexDragEnd(vIdx, e)
          }}
        />
      ))}
    </>
  );
});

// Quita el vértice de cierre duplicado de un anillo (en [lat, lng])
const toOpenRing = (latLngs) => {
  if (!latLngs || latLngs.length < 2) return latLngs || [];
  const a = latLngs[0];
  const b = latLngs[latLngs.length - 1];
  return (a[0] === b[0] && a[1] === b[1]) ? latLngs.slice(0, -1) : latLngs;
};

// Editor de vértices para el polígono seleccionado (herramienta "Editar Vértices", estilo QGIS):
// - Arrastrar un vértice lo mueve.
// - Arrastrar el punto medio de un lado inserta un vértice nuevo.
// - Clic derecho sobre un vértice lo elimina (mínimo 3 vértices).
const SelectedQgisPolygonEditor = memo(function SelectedQgisPolygonEditor({ ring, onCommit }) {
  // ring: anillo abierto en [lat, lng]; las marcas se renderizan siempre desde este anillo base
  // para que Leaflet no pierda el arrastre al re-renderizar.
  const [preview, setPreview] = useState(null);
  const [dragMidIdx, setDragMidIdx] = useState(null);

  useEffect(() => {
    setPreview(null);
    setDragMidIdx(null);
  }, [ring]);

  const vertexIcon = useMemo(() => L.divIcon({
    className: 'qgis-poly-vertex',
    html: '<div style="width:11px;height:11px;background:#fff;border:2.5px solid #e11d48;box-shadow:0 1px 3px rgba(0,0,0,0.45);transform:translate(-50%,-50%);cursor:grab;"></div>',
    iconSize: [0, 0]
  }), []);

  const midIcon = useMemo(() => L.divIcon({
    className: 'qgis-poly-midpoint',
    html: '<div style="width:9px;height:9px;background:rgba(225,29,72,0.35);border:1.5px solid #e11d48;border-radius:50%;transform:translate(-50%,-50%);cursor:copy;"></div>',
    iconSize: [0, 0]
  }), []);

  const midpoints = useMemo(() => ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length];
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  }), [ring]);

  const toPair = (e) => {
    const ll = e.target.getLatLng();
    return [ll.lat, ll.lng];
  };

  const shown = preview || ring;

  return (
    <>
      <Polygon
        positions={shown}
        interactive={false}
        pathOptions={{ color: '#e11d48', fillColor: '#fb7185', fillOpacity: 0.3, weight: 3, dashArray: '6, 4' }}
      />
      {ring.length <= 400 && ring.map((pt, vIdx) => (
        <Marker
          key={`poly-v-${vIdx}`}
          position={pt}
          draggable={true}
          icon={vertexIcon}
          title={`Vértice ${vIdx + 1} — arrastra para mover, clic derecho para eliminar`}
          eventHandlers={{
            drag: (e) => {
              const next = [...ring];
              next[vIdx] = toPair(e);
              setPreview(next);
            },
            dragend: (e) => {
              const next = [...ring];
              next[vIdx] = toPair(e);
              onCommit(next);
            },
            contextmenu: (e) => {
              L.DomEvent.stopPropagation(e);
              if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
              if (ring.length <= 3) {
                Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: 'Un polígono necesita al menos 3 vértices', showConfirmButton: false, timer: 1800 });
                return;
              }
              onCommit(ring.filter((_, i) => i !== vIdx));
            }
          }}
        />
      ))}
      {ring.length <= 400 && midpoints.map((mp, mIdx) => (
        (dragMidIdx === null || dragMidIdx === mIdx) && (
          <Marker
            key={`poly-m-${mIdx}`}
            position={mp}
            draggable={true}
            icon={midIcon}
            title="Arrastra para insertar un vértice"
            eventHandlers={{
              dragstart: () => setDragMidIdx(mIdx),
              drag: (e) => {
                const next = [...ring];
                next.splice(mIdx + 1, 0, toPair(e));
                setPreview(next);
              },
              dragend: (e) => {
                const next = [...ring];
                next.splice(mIdx + 1, 0, toPair(e));
                setDragMidIdx(null);
                onCommit(next);
              }
            }}
          />
        )
      ))}
    </>
  );
});

/**
 * Input que responde al instante pero avisa al padre solo cuando el usuario deja de mover
 * (o suelta / sale del campo). Evita redibujar todo el Geoportal decenas de veces por segundo
 * mientras se arrastra un selector de color o un deslizador.
 */
const DeferredInput = memo(function DeferredInput({ value, onCommit, parse = (v) => v, delay = 150, ...rest }) {
  const [local, setLocal] = useState(value);
  const timerRef = useRef(null);
  const pendingRef = useRef(null);
  const commitRef = useRef(onCommit);
  useEffect(() => { commitRef.current = onCommit; });

  // Si el valor cambia desde fuera (deshacer, otra selección) y no hay nada pendiente, reflejarlo
  useEffect(() => {
    if (pendingRef.current === null) setLocal(value);
  }, [value]);

  const flush = useCallback(() => {
    clearTimeout(timerRef.current);
    if (pendingRef.current !== null) {
      const v = pendingRef.current;
      pendingRef.current = null;
      commitRef.current(v);
    }
  }, []);

  useEffect(() => () => flush(), [flush]);

  return (
    <input
      {...rest}
      value={local}
      onChange={(e) => {
        const v = parse(e.target.value);
        setLocal(e.target.value);
        pendingRef.current = v;
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(flush, delay);
      }}
      onPointerUp={flush}
      onBlur={flush}
    />
  );
});

export default function QgisLinderosEditor({
  isEditing = false,
  hideFloatingBar = false,
  onStartUnifiedPolygonDraw = null,
  onOpenServerLayersPicker = null,
  onToggleEditing,
  onCloseBar,
  linderosLines = [],
  onUpdateLines,
  textoFeatures = [],
  onUpdateTexts,
  prediosPolygons = [],
  onUpdatePredios,
  onActiveToolChange = null,
  onSaveLayer = null,
  layerName = "Linderos",
  showLinderos = true,
  showTexts = true,
  externalShowTable = null,
  setExternalShowTable = null,
  onOpenAtlas
}) {
  const map = useMap();
  const fileInputRef = useRef(null);
  const barRef = useRef(null);
  const propsPanelRef = useRef(null);
  const tablePanelRef = useRef(null);

  // Aislar paneles flotantes de Leaflet: sin esto el mousedown sobre sliders/color/checkbox
  // arrastra el mapa en vez del control. En Leaflet 1.9 disableClickPropagation no bloquea 'click',
  // así React sigue recibiendo onChange/onClick.
  useEffect(() => {
    [barRef.current, propsPanelRef.current, tablePanelRef.current].forEach(el => {
      if (el && !el._qgisLeafletIsolated) {
        L.DomEvent.disableClickPropagation(el);
        L.DomEvent.disableScrollPropagation(el);
        el._qgisLeafletIsolated = true;
      }
    });
  });

  const [barPos, setBarPos] = useState(null);
  const [activeTool, setActiveTool] = useState('select');
  const [drawBuffer, setDrawBuffer] = useState([]);
  const [baseOrigin, setBaseOrigin] = useState(null);
  const [selectedElement, setSelectedElement] = useState(null);
  // Estilo masivo de textos (se aplica con un botón para no recalcular miles de textos en cada movimiento)
  const [showBulkTextStyle, setShowBulkTextStyle] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [bulkTextStyle, setBulkTextStyle] = useState({ scale: 1, color: '#0f172a', opacity: 1, hideSymbol: true, onlyVisible: false, buscar: '', reemplazar: '', usarTamano: true, usarColor: true, usarOpacidad: true, usarSimbolo: false });
  const [hideTextPoints, setHideTextPoints] = useState(true);
  const [forceShowAllZoom, setForceShowAllZoom] = useState(false);
  const [textFontScale, setTextFontScale] = useState(1.0);

  const [internalShowTable, setInternalShowTable] = useState(false);
  const showLinderosTable = externalShowTable !== null ? externalShowTable : internalShowTable;
  const setShowLinderosTable = setExternalShowTable !== null ? setExternalShowTable : setInternalShowTable;

  // Seguimiento de viewport para promover a nodos arrastrables solo cuando hay <= 60 etiquetas visibles
  const [viewState, setViewState] = useState(() => ({
    bounds: map ? map.getBounds().pad(0.1) : null,
    zoom: map ? map.getZoom() : 14
  }));

  // Historial Undo / Redo O(1) mediante referencias inmutables (instantáneo incluso con 15,000+ elementos)
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });

  const pushHistory = useCallback(() => {
    undoStackRef.current.push({
      lines: linderosLines,
      texts: textoFeatures,
      polygons: prediosPolygons
    });
    if (undoStackRef.current.length > 40) undoStackRef.current.shift();
    redoStackRef.current = [];
    setHistoryCounts({ undo: undoStackRef.current.length, redo: 0 });
  }, [linderosLines, textoFeatures, prediosPolygons]);

  const handleUndo = useCallback(() => {
    if (isEditing && (activeTool === 'draw_line' || activeTool === 'draw_poly') && drawBuffer.length > 0) {
      setDrawBuffer(prev => prev.slice(0, -1));
      return;
    }
    if (undoStackRef.current.length > 0) {
      redoStackRef.current.push({ lines: linderosLines, texts: textoFeatures, polygons: prediosPolygons });
      const prevSnap = undoStackRef.current.pop();
      if (onUpdateLines) onUpdateLines(prevSnap.lines);
      if (onUpdateTexts) onUpdateTexts(prevSnap.texts);
      if (onUpdatePredios) onUpdatePredios(prevSnap.polygons);
      setSelectedElement(null);
      setHistoryCounts({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '↶ Acción deshecha (Ctrl+Z)', showConfirmButton: false, timer: 1200 });
    }
  }, [isEditing, activeTool, drawBuffer.length, linderosLines, textoFeatures, prediosPolygons, onUpdateLines, onUpdateTexts, onUpdatePredios]);

  const handleRedo = useCallback(() => {
    if (redoStackRef.current.length > 0) {
      undoStackRef.current.push({ lines: linderosLines, texts: textoFeatures, polygons: prediosPolygons });
      const nextSnap = redoStackRef.current.pop();
      if (onUpdateLines) onUpdateLines(nextSnap.lines);
      if (onUpdateTexts) onUpdateTexts(nextSnap.texts);
      if (onUpdatePredios) onUpdatePredios(nextSnap.polygons);
      setSelectedElement(null);
      setHistoryCounts({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '↷ Acción rehacida (Ctrl+Y)', showConfirmButton: false, timer: 1200 });
    }
  }, [linderosLines, textoFeatures, prediosPolygons, onUpdateLines, onUpdateTexts, onUpdatePredios]);

  useEffect(() => {
    if (!isEditing || hideFloatingBar) return;
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isEditing, hideFloatingBar, handleUndo, handleRedo]);

  // Informar al Geoportal la herramienta activa (p. ej. para editar vértices de predios de la BD)
  useEffect(() => {
    if (onActiveToolChange) onActiveToolChange(isEditing && !hideFloatingBar ? activeTool : null);
  }, [isEditing, hideFloatingBar, activeTool, onActiveToolChange]);

  useEffect(() => {
    return () => { if (onActiveToolChange) onActiveToolChange(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isEditing) {
      setActiveTool('select');
      setDrawBuffer([]);
      setBaseOrigin(null);
      setSelectedElement(null);
    }
  }, [isEditing]);

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    if (!container) return;

    const cursorClasses = [
      'qgis-edit-cursor-select',
      'qgis-edit-cursor-draw',
      'qgis-edit-cursor-text',
      'qgis-edit-cursor-move'
    ];
    container.classList.remove(...cursorClasses);

    if (!isEditing) return;

    if (activeTool === 'draw_line' || activeTool === 'draw_poly') {
      container.classList.add('qgis-edit-cursor-draw');
    } else if (activeTool === 'add_text') {
      container.classList.add('qgis-edit-cursor-text');
    } else if (activeTool === 'base_point') {
      container.classList.add('qgis-edit-cursor-move');
    } else {
      container.classList.add('qgis-edit-cursor-select');
    }

    return () => container.classList.remove(...cursorClasses);
  }, [map, isEditing, activeTool]);

  const handleStartBarDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (map && map.dragging) map.dragging.disable();

    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const parentRect = el.offsetParent ? el.offsetParent.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const startLeft = rect.left - parentRect.left;
    const startTop = rect.top - parentRect.top;

    const onMove = (mv) => {
      const maxLeft = Math.max(8, (parentRect.width || window.innerWidth) - rect.width - 8);
      const maxTop = Math.max(8, (parentRect.height || window.innerHeight) - rect.height - 8);
      setBarPos({
        x: Math.min(maxLeft, Math.max(8, startLeft + (mv.clientX - startMouseX))),
        y: Math.min(maxTop, Math.max(8, startTop + (mv.clientY - startMouseY)))
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (map && map.dragging) map.dragging.enable();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useMapEvents({
    moveend() {
      if (map) setViewState({ bounds: map.getBounds().pad(0.1), zoom: map.getZoom() });
    },
    zoomend() {
      if (map) setViewState({ bounds: map.getBounds().pad(0.1), zoom: map.getZoom() });
    },
    click(e) {
      if (!isEditing) return;
      const pt = [e.latlng.lat, e.latlng.lng];

      if (activeTool === 'add_text') {
        Swal.fire({
          title: 'Añadir Texto / Colindante',
          html: `
            <div style="text-align:left; font-size:13px;">
              <label style="display:block; margin-bottom:4px; font-weight:600;">Texto (Nombre / Vía / Solar):</label>
              <input id="swal-txt-val" class="swal2-input" style="margin:0 0 12px 0; width:100%; box-sizing:border-box;" placeholder="Ej: MARIA ROSERO o CALLE SIN NOMBRE" autofocus>
              <label style="display:block; margin-bottom:4px; font-weight:600;">Ángulo de Rotación (txtangle °):</label>
              <input id="swal-txt-ang" type="number" class="swal2-input" style="margin:0; width:100%; box-sizing:border-box;" value="0" min="-180" max="180">
            </div>
          `,
          showCancelButton: true,
          confirmButtonText: 'Colocar Texto',
          cancelButtonText: 'Cancelar',
          preConfirm: () => {
            const txt = document.getElementById('swal-txt-val').value.trim();
            const ang = parseFloat(document.getElementById('swal-txt-ang').value) || 0;
            if (!txt) {
              Swal.showValidationMessage('Escribe un texto para colocar en el mapa');
              return false;
            }
            return { txt, ang };
          }
        }).then((res) => {
          if (res.isConfirmed && res.value) {
            const newTextFeature = {
              type: 'Feature',
              _id: `txt_${Date.now()}`,
              _parsedText: res.value.txt,
              _parsedAngle: res.value.ang,
              _parsedHeight: 12,
              _latLng: pt,
              geometry: { type: 'Point', coordinates: [pt[1], pt[0]] },
              properties: { texto: res.value.txt, txtangle: res.value.ang }
            };
            pushHistory();
            if (onUpdateTexts) onUpdateTexts([...textoFeatures, newTextFeature]);
            setActiveTool('select');
          }
        });
        return;
      }

      if (activeTool === 'draw_line' || activeTool === 'draw_poly') {
        setDrawBuffer(prev => [...prev, pt]);
        return;
      }

      if (activeTool === 'base_point') {
        if (!baseOrigin) {
          setBaseOrigin(pt);
          Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '2. Clic en destino', showConfirmButton: false, timer: 2200 });
        } else {
          handleApplyBasePointMove(pt[0] - baseOrigin[0], pt[1] - baseOrigin[1]);
        }
        return;
      }

      if ((activeTool === 'select' || activeTool === 'edit_vertex') && selectedElement) {
        setSelectedElement(null);
      }
    },
    dblclick(e) {
      if (!isEditing) return;
      if (activeTool === 'draw_line' && drawBuffer.length >= 2) {
        L.DomEvent.stopPropagation(e);
        finishDrawingLine();
      } else if (activeTool === 'draw_poly' && drawBuffer.length >= 3) {
        L.DomEvent.stopPropagation(e);
        finishDrawingPolygon();
      }
    }
  });

  const finishDrawingLine = useCallback(() => {
    if (drawBuffer.length < 2) {
      Swal.fire('Aviso', 'Marca al menos 2 puntos para trazar la línea.', 'info');
      return;
    }
    const newLine = {
      type: 'Feature',
      _id: `lin_${Date.now()}`,
      _style: { color: '#475569', weight: 3, dashType: 'solid' },
      geometry: { type: 'LineString', coordinates: drawBuffer.map(p => [p[1], p[0]]) },
      properties: { nombre: `Lindero #${linderosLines.length + 1}`, tipo: 'Linderación' }
    };
    pushHistory();
    if (onUpdateLines) onUpdateLines([...linderosLines, newLine]);
    setDrawBuffer([]);
    setActiveTool('select');
  }, [drawBuffer, linderosLines, onUpdateLines, pushHistory]);

  const finishDrawingPolygon = useCallback(() => {
    if (drawBuffer.length < 3) {
      Swal.fire('Aviso', 'Marca al menos 3 puntos para cerrar el polígono.', 'info');
      return;
    }
    const ring = drawBuffer.map(p => [p[1], p[0]]);
    ring.push(ring[0]);
    const newPoly = {
      type: 'Feature',
      _id: `poly_${Date.now()}`,
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { nombre: `Solar #${prediosPolygons.length + 1}`, propietario: 'SOLAR NUEVO' }
    };
    pushHistory();
    if (onUpdatePredios) onUpdatePredios([...prediosPolygons, newPoly]);
    setDrawBuffer([]);
    setActiveTool('select');
  }, [drawBuffer, prediosPolygons, onUpdatePredios, pushHistory]);

  const handleDirectFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const rawGeo = file.name.toLowerCase().endsWith('.json') || file.name.toLowerCase().endsWith('.geojson')
        ? JSON.parse(new TextDecoder().decode(buffer))
        : await parseShapefileZipSafe(buffer);

      const classified = classifyGeoJsonGeometries(rawGeo);
      pushHistory();
      if (classified.lines.length > 0 && onUpdateLines) onUpdateLines([...linderosLines, ...classified.lines]);
      if (classified.texts.length > 0 && onUpdateTexts) onUpdateTexts([...textoFeatures, ...classified.texts]);
      if (classified.polygons.length > 0 && onUpdatePredios && classified.polygons.length <= 200) {
        onUpdatePredios([...prediosPolygons, ...classified.polygons]);
      }

      const samplePts = [];
      const addCoord = (c) => { if (samplePts.length < 100) samplePts.push(coordToLatLng(c)); };
      classified.polygons.slice(0, 40).forEach(p => {
        const ring = p.geometry.type === 'Polygon' ? p.geometry.coordinates[0] : p.geometry.coordinates[0][0];
        if (ring && ring[0]) addCoord(ring[0]);
      });
      classified.lines.slice(0, 40).forEach(l => {
        if (l.geometry?.coordinates?.[0]) addCoord(l.geometry.coordinates[0]);
      });
      classified.texts.slice(0, 40).forEach(t => {
        if (t.geometry?.coordinates) addCoord(t.geometry.coordinates);
      });

      if (samplePts.length > 0 && map) {
        map.fitBounds(L.latLngBounds(samplePts), { padding: [50, 50], maxZoom: 18 });
      }

      Swal.fire({
        toast: true, position: 'top-end', icon: 'success',
        title: `Cargado: ${classified.polygons.length} pol., ${classified.lines.length} lín., ${classified.texts.length} txt.`,
        showConfirmButton: false, timer: 2500
      });
    } catch (err) {
      console.error('Error cargando archivo en Editor QGIS:', err);
      Swal.fire('Error', 'No se pudo leer el archivo .zip o GeoJSON.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleTextDrag = useCallback((idx, e) => {
    const newLatLng = e.target.getLatLng();
    pushHistory();
    const updated = [...textoFeatures];
    if (updated[idx]) {
      const feat = { ...updated[idx] };
      feat.geometry = { ...feat.geometry, coordinates: [newLatLng.lng, newLatLng.lat] };
      feat._latLng = [newLatLng.lat, newLatLng.lng];
      updated[idx] = feat;
      if (onUpdateTexts) onUpdateTexts(updated);
    }
  }, [textoFeatures, onUpdateTexts, pushHistory]);

  const handleLineVertexDrag = useCallback((lineIdx, vertIdx, e) => {
    const newLatLng = e.target.getLatLng();
    pushHistory();
    const updatedLines = [...linderosLines];
    const targetLine = updatedLines[lineIdx];
    if (targetLine && targetLine.geometry) {
      const coords = [...targetLine.geometry.coordinates];
      coords[vertIdx] = [newLatLng.lng, newLatLng.lat];
      updatedLines[lineIdx] = { ...targetLine, _cachedLatLngs: null, geometry: { ...targetLine.geometry, coordinates: coords } };
      if (onUpdateLines) onUpdateLines(updatedLines);
    }
  }, [linderosLines, onUpdateLines, pushHistory]);

  // Guarda el anillo exterior editado de un polígono local, respetando su CRS original (UTM 32717 o grados)
  const handlePolygonRingCommit = useCallback((polyIdx, openRingLatLngs) => {
    const pf = prediosPolygons[polyIdx];
    if (!pf?.geometry || !onUpdatePredios || !openRingLatLngs || openRingLatLngs.length < 3) return;
    const isMulti = pf.geometry.type === 'MultiPolygon';
    const origRing = isMulti ? pf.geometry.coordinates?.[0]?.[0] : pf.geometry.coordinates?.[0];
    const isUtm = !!origRing?.[0] && (Math.abs(origRing[0][0]) > 180 || Math.abs(origRing[0][1]) > 90);
    const toCoord = ([lat, lng]) => (isUtm ? proj4('EPSG:4326', 'EPSG:32717', [lng, lat]) : [lng, lat]);

    const ring = openRingLatLngs.map(toCoord);
    ring.push([...ring[0]]);

    let coordinates;
    if (isMulti) {
      const [firstPoly = [], ...restPolys] = pf.geometry.coordinates;
      coordinates = [[ring, ...firstPoly.slice(1)], ...restPolys];
    } else {
      coordinates = [ring, ...pf.geometry.coordinates.slice(1)];
    }

    pushHistory();
    const updated = [...prediosPolygons];
    updated[polyIdx] = { ...pf, _cachedLatLngs: null, geometry: { ...pf.geometry, coordinates } };
    onUpdatePredios(updated);
  }, [prediosPolygons, onUpdatePredios, pushHistory]);

  const handleUpdatePolygonName = (polyIdx, newName) => {
    const pf = prediosPolygons[polyIdx];
    if (!pf || !onUpdatePredios) return;
    const updated = [...prediosPolygons];
    updated[polyIdx] = { ...pf, properties: { ...pf.properties, nombre: newName } };
    onUpdatePredios(updated);
  };

  // Acercar el mapa a un texto o línea de la tabla local y seleccionarlo
  const handleZoomToElement = (kind, idx) => {
    if (!map) return;
    if (kind === 'text') {
      const tf = textoFeatures[idx];
      const coords = tf?.geometry?.coordinates;
      if (!coords || coords.length < 2) return;
      const latLng = tf._latLng || coordToLatLng(coords);
      map.setView(latLng, Math.max(map.getZoom(), 19));
    } else {
      const geom = linderosLines[idx]?.geometry;
      if (!geom?.coordinates) return;
      const pts = (geom.type === 'MultiLineString' ? geom.coordinates.flat() : geom.coordinates).map(coordToLatLng);
      if (pts.length === 0) return;
      map.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 19 });
    }
    setSelectedElement({ type: kind, index: idx });
  };

  const handleUpdateTextAngle = (idx, newAngle) => {
    const normAngle = normalizeTextAngle(newAngle);
    const updated = [...textoFeatures];
    if (updated[idx]) {
      const feat = { ...updated[idx] };
      feat.properties = { ...feat.properties, txtangle: normAngle };
      feat._parsedAngle = normAngle;
      updated[idx] = feat;
      if (onUpdateTexts) onUpdateTexts(updated);
    }
  };

  // Propiedades de etiqueta tipo QGIS: tamaño (_fontScale), color (_fontColor), símbolo (_hideSymbol)
  const handleUpdateTextStyle = (idx, styleUpdates) => {
    const updated = [...textoFeatures];
    if (updated[idx]) {
      updated[idx] = { ...updated[idx], ...styleUpdates };
      if (onUpdateTexts) onUpdateTexts(updated);
    }
  };

  const textoEnAlcance = (tf, bounds) => {
    if (!bounds) return true;
    const coords = tf.geometry?.coordinates;
    if (!coords || coords.length < 2) return false;
    return bounds.contains(tf._latLng || coordToLatLng(coords));
  };

  const handleApplyBulkTextStyle = () => {
    const b = bulkTextStyle;
    const bounds = b.onlyVisible && map ? map.getBounds() : null;
    const buscar = b.buscar;
    let cambiados = 0;
    const updated = textoFeatures.map(tf => {
      if (!textoEnAlcance(tf, bounds)) return tf;
      const next = { ...tf };
      if (b.usarTamano) next._fontScale = b.scale;
      if (b.usarColor) next._fontColor = b.color;
      if (b.usarOpacidad) next._fontOpacity = b.opacity;
      if (b.usarSimbolo) next._hideSymbol = b.hideSymbol;
      if (buscar) {
        const actual = tf.properties?.texto ?? tf._parsedText ?? '';
        if (String(actual).includes(buscar)) {
          const nuevo = String(actual).split(buscar).join(b.reemplazar);
          next.properties = { ...tf.properties, texto: nuevo };
          next._parsedText = nuevo;
        } else if (!b.usarTamano && !b.usarColor && !b.usarOpacidad && !b.usarSimbolo) {
          return tf;
        }
      }
      cambiados++;
      return next;
    });
    if (cambiados === 0) {
      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'No hay textos para cambiar', showConfirmButton: false, timer: 2200 });
      return;
    }
    pushHistory();
    if (onUpdateTexts) onUpdateTexts(updated);
    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `Estilo aplicado a ${cambiados} texto(s)`, showConfirmButton: false, timer: 2200 });
  };

  const handleUpdateTextString = (idx, newText) => {
    const updated = [...textoFeatures];
    if (updated[idx]) {
      const feat = { ...updated[idx] };
      feat.properties = { ...feat.properties, texto: newText };
      feat._parsedText = newText;
      updated[idx] = feat;
      if (onUpdateTexts) onUpdateTexts(updated);
    }
  };

  const handleUpdateLineStyle = (lineIdx, styleUpdates) => {
    pushHistory();
    const updatedLines = [...linderosLines];
    if (updatedLines[lineIdx]) {
      const curStyle = updatedLines[lineIdx]._style || {};
      updatedLines[lineIdx] = { ...updatedLines[lineIdx], _style: { ...curStyle, ...styleUpdates } };
      if (onUpdateLines) onUpdateLines(updatedLines);
    }
  };

  const handleApplyBasePointMove = (deltaLat, deltaLng) => {
    if (!deltaLat && !deltaLng) return;
    pushHistory();

    const shiftCoord = (c) => {
      const isUtm = Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90;
      if (isUtm) {
        const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
        return [pt[0] + deltaLng, pt[1] + deltaLat];
      }
      return [c[0] + deltaLng, c[1] + deltaLat];
    };

    const updatedTexts = textoFeatures.map(tf => {
      if (!tf.geometry?.coordinates) return tf;
      const moved = shiftCoord(tf.geometry.coordinates);
      return { ...tf, _latLng: [moved[1], moved[0]], geometry: { ...tf.geometry, coordinates: moved } };
    });
    if (onUpdateTexts) onUpdateTexts(updatedTexts);

    const updatedLines = linderosLines.map(lf => {
      if (!lf.geometry?.coordinates) return lf;
      return { ...lf, _cachedLatLngs: null, geometry: { ...lf.geometry, coordinates: lf.geometry.coordinates.map(shiftCoord) } };
    });
    if (onUpdateLines) onUpdateLines(updatedLines);

    if (prediosPolygons && onUpdatePredios) {
      const updatedPolys = prediosPolygons.map(pf => {
        if (!pf.geometry?.coordinates) return pf;
        return { ...pf, _cachedLatLngs: null, geometry: { ...pf.geometry, coordinates: pf.geometry.coordinates.map(r => r.map(shiftCoord)) } };
      });
      onUpdatePredios(updatedPolys);
    }

    setBaseOrigin(null);
    setActiveTool('select');
    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Elementos desplazados', showConfirmButton: false, timer: 1800 });
  };

  const handleSaveToIndexedDB = async () => {
    if (onSaveLayer) {
      try {
        const r = await onSaveLayer();
        if (r && r.dbOk === false) {
          Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: `Guardado solo en el navegador. Textos no subidos a la BD: ${escapeHtml(r.dbError || 'error')}`, showConfirmButton: false, timer: 4500 });
        } else {
          Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Guardado (textos en la base de datos)', showConfirmButton: false, timer: 2000 });
        }
      } catch (e) {
        Swal.fire('Error', 'No se pudo guardar localmente.', 'error');
      }
      return;
    }
    try {
      await saveTemporalLayer({
        id: 'qgis_linderos_local',
        name: layerName || "Linderos",
        isQgisLayer: true,
        savedAt: new Date().toISOString(),
        classifiedData: { polygons: prediosPolygons, lines: linderosLines, texts: textoFeatures },
        geojson: { type: 'FeatureCollection', features: [...prediosPolygons, ...linderosLines, ...textoFeatures] }
      });
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Guardado localmente', showConfirmButton: false, timer: 1800 });
    } catch (e) {
      Swal.fire('Error', 'No se pudo guardar localmente.', 'error');
    }
  };

  // Pre-cálculo único de coordenadas (sin recalcular proj4 en renders)
  const preparedPolygons = useMemo(() => {
    if (prediosPolygons.length === 0) return [];
    return prediosPolygons.slice(0, 200).map((pf, idx) => {
      if (pf._cachedLatLngs) return { idx, key: pf._id || idx, positions: pf._cachedLatLngs };
      const ring = pf.geometry?.type === 'Polygon' ? pf.geometry.coordinates[0] : (pf.geometry?.coordinates?.[0]?.[0] || []);
      const pos = ring.map(coordToLatLng);
      pf._cachedLatLngs = pos;
      return { idx, key: pf._id || idx, positions: pos };
    });
  }, [prediosPolygons]);

  // Polígono seleccionado con la herramienta "Editar Vértices"
  const selectedPolygonData = useMemo(() => {
    if (!isEditing || selectedElement?.type !== 'polygon') return null;
    const prepared = preparedPolygons.find(p => p.idx === selectedElement.index);
    if (!prepared) return null;
    const ring = toOpenRing(prepared.positions);
    let areaM2 = null;
    try {
      const closed = [...ring.map(([lat, lng]) => [lng, lat])];
      closed.push(closed[0]);
      areaM2 = turf.area(turf.polygon([closed]));
    } catch { areaM2 = null; }
    return { idx: selectedElement.index, ring, areaM2 };
  }, [isEditing, selectedElement, preparedPolygons]);

  const canSelectGeometries = isEditing && (activeTool === 'select' || activeTool === 'edit_vertex');

  const allPreparedTexts = useMemo(() => {
    if (!textoFeatures || textoFeatures.length === 0) return [];
    const list = [];
    for (let i = 0; i < textoFeatures.length; i++) {
      const tf = textoFeatures[i];
      const coords = tf.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const latLng = tf._latLng || coordToLatLng(coords);
      tf._latLng = latLng;

      const displayText = tf.properties?.texto || tf._parsedText || tf.properties?.NOMBRE || tf.properties?.STRING || '';
      if (!displayText || displayText.toLowerCase() === 'null') continue;
      const angle = tf.properties?.txtangle ?? tf._parsedAngle ?? 0;
      const fontSize = tf._parsedHeight || 11;
      const fontColor = tf._fontColor || (displayText.toUpperCase().includes('POTOSI') ? '#ef4444' : '#0f172a');
      const sizeScale = tf._fontScale || 1;
      const hideSymbol = tf._hideSymbol; // undefined = usar el botón global "Puntos"
      const opacity = tf._fontOpacity ?? 1;
      list.push({ idx: i, key: tf._id || i, latLng, displayText, angle, fontSize, fontColor, sizeScale, hideSymbol, opacity });
    }
    return list;
  }, [textoFeatures]);

  // Promover a Markers arrastrables SOLO si hay <= 60 etiquetas visibles en pantalla (evita congelamiento)
  const { interactiveTexts, promotedSet } = useMemo(() => {
    if (!isEditing || !showTexts || allPreparedTexts.length === 0) {
      return { interactiveTexts: [], promotedSet: null };
    }
    const bounds = viewState.bounds;
    const visible = [];
    if (allPreparedTexts.length <= 60) {
      return { interactiveTexts: allPreparedTexts, promotedSet: new Set(allPreparedTexts.map(t => t.idx)) };
    }
    if (!bounds || viewState.zoom < 16) {
      return { interactiveTexts: [], promotedSet: null };
    }
    for (let i = 0; i < allPreparedTexts.length; i++) {
      const t = allPreparedTexts[i];
      if (bounds.contains(t.latLng)) {
        visible.push(t);
        if (visible.length > 60) {
          return { interactiveTexts: [], promotedSet: null };
        }
      }
    }
    return { interactiveTexts: visible, promotedSet: new Set(visible.map(t => t.idx)) };
  }, [isEditing, showTexts, allPreparedTexts, viewState]);

  // Si hay una línea seleccionada, obtener sus coordenadas para nodos editables
  const selectedLineData = useMemo(() => {
    if (!isEditing || selectedElement?.type !== 'line') return null;
    const lf = linderosLines[selectedElement.index];
    if (!lf || !lf.geometry?.coordinates) return null;
    const latLngs = lf._cachedLatLngs || lf.geometry.coordinates.map(coordToLatLng);
    lf._cachedLatLngs = latLngs;
    return { idx: selectedElement.index, latLngs, style: lf._style };
  }, [isEditing, selectedElement, linderosLines]);

  const barPositionStyle = barPos
    ? { top: `${barPos.y}px`, left: `${barPos.x}px`, transform: 'none' }
    : { top: '68px', left: '50%', transform: 'translateX(-50%)' };

  const needsZoomForDrag = isEditing && allPreparedTexts.length > 60 && interactiveTexts.length === 0;

  return (
    <>
      <input 
        ref={fileInputRef}
        type="file" 
        accept=".zip,.json,.geojson" 
        style={{ display: 'none' }} 
        onChange={handleDirectFileUpload} 
      />

      {/* 1. BARRA FLOTANTE COMPACTA (Solo visible con Lápiz Encendido y sin colisionar con el constructor unificado P01..Pn) */}
      {isEditing && !hideFloatingBar && (
        <div 
          ref={barRef}
          className="qgis-compact-bar editing-on"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          onDoubleClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            ...barPositionStyle,
            zIndex: 1000,
            borderRadius: '10px',
            padding: '5px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '5px',
            fontFamily: "'Inter', sans-serif",
            maxWidth: '96vw',
            userSelect: 'none'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
            <div
              onPointerDown={handleStartBarDrag}
              style={{ cursor: 'grab', display: 'flex', alignItems: 'center', padding: '3px 2px', color: 'var(--text-muted, #64748b)' }}
              title="Arrastra desde aquí para mover esta barra"
            >
              <GripVertical size={14} />
            </div>

            {/* Herramientas de edición */}
            <button onClick={() => { setActiveTool('select'); setDrawBuffer([]); setBaseOrigin(null); }} className={`qgis-bar-btn ${activeTool === 'select' ? 'active' : ''}`} title="Seleccionar y mover elementos">
              <MousePointer2 size={13} /> Mover
            </button>
            <button
              onClick={() => {
                const next = activeTool === 'edit_vertex' ? 'select' : 'edit_vertex';
                setActiveTool(next);
                setDrawBuffer([]);
                setBaseOrigin(null);
                if (next === 'edit_vertex') {
                  Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Clic en un predio, polígono o línea para editar sus vértices', showConfirmButton: false, timer: 2200 });
                }
              }}
              className={`qgis-bar-btn ${activeTool === 'edit_vertex' ? 'active' : ''}`}
              title="Editar vértices: arrastra un vértice para moverlo, el punto medio para insertar uno nuevo y clic derecho para eliminarlo"
            >
              <MousePointerClick size={13} /> Vértices
            </button>
            <button onClick={() => { setActiveTool(activeTool === 'draw_line' ? 'select' : 'draw_line'); setDrawBuffer([]); }} className={`qgis-bar-btn ${activeTool === 'draw_line' ? 'active' : ''}`} title="Dibujar una línea (lindero)">
              <Minus size={13} /> Línea
            </button>
            <button onClick={() => { setActiveTool(activeTool === 'add_text' ? 'select' : 'add_text'); setDrawBuffer([]); }} className={`qgis-bar-btn ${activeTool === 'add_text' ? 'active' : ''}`} title="Agregar un texto en el mapa">
              <Type size={13} /> Texto
            </button>
            <button
              onClick={() => {
                if (onStartUnifiedPolygonDraw) {
                  setDrawBuffer([]);
                  setActiveTool('select');
                  onStartUnifiedPolygonDraw();
                } else {
                  setActiveTool(activeTool === 'draw_poly' ? 'select' : 'draw_poly');
                  setDrawBuffer([]);
                }
              }}
              className={`qgis-bar-btn ${activeTool === 'draw_poly' ? 'active' : ''}`}
              title="Dibujar un polígono o predio vértice por vértice (P01, P02...)"
            >
              <Hexagon size={13} /> Polígono
            </button>

            <span style={{ width: '1px', alignSelf: 'stretch', background: 'var(--card-border, rgba(0,0,0,0.12))', margin: '0 2px' }} />

            <button
              onClick={handleUndo}
              disabled={historyCounts.undo === 0 && drawBuffer.length === 0}
              className="qgis-bar-btn"
              style={{ opacity: (historyCounts.undo === 0 && drawBuffer.length === 0) ? 0.4 : 1, padding: '4px 6px' }}
              title="Deshacer (Ctrl + Z)"
            >
              <Undo2 size={13} />
            </button>
            <button
              onClick={handleRedo}
              disabled={historyCounts.redo === 0}
              className="qgis-bar-btn"
              style={{ opacity: historyCounts.redo === 0 ? 0.4 : 1, padding: '4px 6px' }}
              title="Rehacer (Ctrl + Y)"
            >
              <Redo2 size={13} />
            </button>

            <button
              onClick={handleSaveToIndexedDB}
              className="qgis-bar-btn"
              style={{ color: '#ffffff', borderColor: '#15803d', background: '#16a34a', fontWeight: 700 }}
              title="Guardar los cambios"
            >
              <Save size={13} /> Guardar
            </button>

            {/* Menú con el resto de opciones */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowMoreMenu(v => !v)}
                className={`qgis-bar-btn ${showMoreMenu ? 'active' : ''}`}
                title="Más opciones"
              >
                <MoreHorizontal size={13} /> Más
              </button>
              {showMoreMenu && (
                <div
                  className="qgis-themed-card"
                  style={{ position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 1200, minWidth: '230px', borderRadius: '10px', padding: '6px', display: 'flex', flexDirection: 'column', gap: '2px', boxShadow: '0 10px 30px rgba(0,0,0,0.25)' }}
                >
                  {[
                    { icon: <Upload size={14} />, label: 'Subir Shapefile (.zip) o GeoJSON', onClick: () => fileInputRef.current?.click() },
                    onOpenServerLayersPicker && { icon: <FolderOpen size={14} />, label: 'Cargar capas ya subidas', onClick: onOpenServerLayersPicker },
                    { icon: <Table2 size={14} />, label: `Tabla de linderos y textos (${linderosLines.length + textoFeatures.length})`, onClick: () => setShowLinderosTable(!showLinderosTable) },
                    textoFeatures.length > 0 && { icon: <Palette size={14} />, label: 'Estilo de todos los textos', onClick: () => { setShowBulkTextStyle(true); setSelectedElement(null); } },
                    {
                      icon: <Move size={14} />, label: 'Mover todo con punto base', onClick: () => {
                        setActiveTool('base_point');
                        setBaseOrigin(null);
                        Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '1. Clic en Punto Base', showConfirmButton: false, timer: 2000 });
                      }
                    },
                    { icon: hideTextPoints ? <Eye size={14} /> : <EyeOff size={14} />, label: hideTextPoints ? 'Mostrar puntos guía de textos' : 'Ocultar puntos guía de textos', onClick: () => setHideTextPoints(!hideTextPoints) },
                    onOpenAtlas && { icon: <Printer size={14} />, label: 'Abrir en Atlas planimétrico', onClick: onOpenAtlas },
                  ].filter(Boolean).map(item => (
                    <button
                      key={item.label}
                      onClick={() => { setShowMoreMenu(false); item.onClick(); }}
                      style={{ display: 'flex', alignItems: 'center', gap: '9px', width: '100%', textAlign: 'left', padding: '7px 9px', border: 'none', borderRadius: '7px', background: 'transparent', color: 'var(--text-main, #0f172a)', cursor: 'pointer', fontSize: '12px' }}
                      onMouseEnter={e => { e.currentTarget.style.background = 'rgba(2, 132, 199, 0.08)'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      <span style={{ color: '#0284c7', display: 'flex' }}>{item.icon}</span> {item.label}
                    </button>
                  ))}

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 9px', fontSize: '12px', color: 'var(--text-main, #0f172a)' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '9px' }}><Type size={14} color="#0284c7" /> Tamaño de textos</span>
                    <span style={{ display: 'flex', gap: '3px' }}>
                      <button onClick={() => setTextFontScale(s => Math.max(0.5, Math.round((s - 0.15) * 100) / 100))} className="qgis-bar-btn" style={{ padding: '2px 7px' }} title="Más pequeño">A−</button>
                      <button onClick={() => setTextFontScale(s => Math.min(2.2, Math.round((s + 0.15) * 100) / 100))} className="qgis-bar-btn" style={{ padding: '2px 7px' }} title="Más grande">A+</button>
                    </span>
                  </div>

                  <div style={{ height: '1px', background: 'var(--card-border, rgba(0,0,0,0.1))', margin: '3px 0' }} />
                  <button
                    onClick={() => { setShowMoreMenu(false); onToggleEditing(); }}
                    style={{ display: 'flex', alignItems: 'center', gap: '9px', width: '100%', textAlign: 'left', padding: '7px 9px', border: 'none', borderRadius: '7px', background: 'transparent', color: '#b45309', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }}
                  >
                    <Edit3 size={14} /> Pausar edición
                  </button>
                </div>
              )}
            </div>

            <button
              onClick={onCloseBar || onToggleEditing}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer', padding: '2px', display: 'flex' }}
              title="Cerrar barra"
            >
              <X size={15} />
            </button>
          </div>

          {/* Avisos contextuales: solo aparecen cuando hacen falta */}
          {(activeTool === 'base_point' || needsZoomForDrag || ((activeTool === 'draw_line' || activeTool === 'draw_poly') && drawBuffer.length > 0)) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', paddingTop: '4px', borderTop: '1px solid var(--card-border, rgba(0,0,0,0.08))' }}>
              {activeTool === 'base_point' && (
                <button onClick={() => { setActiveTool('select'); setBaseOrigin(null); }} className="qgis-bar-btn active" title="Cancelar mover con punto base">
                  <Move size={12} /> {baseOrigin ? 'Clic en el destino...' : 'Clic en el punto base...'} <X size={11} />
                </button>
              )}
              {needsZoomForDrag && (
                <button
                  onClick={() => setForceShowAllZoom(!forceShowAllZoom)}
                  className={`qgis-bar-btn ${forceShowAllZoom ? 'active' : ''}`}
                  style={{ fontSize: '10px', color: forceShowAllZoom ? '#fff' : '#d97706' }}
                  title="Visibilidad automática por escala (QGIS): oculta al alejar para máxima velocidad. Clic para forzar ver de lejos."
                >
                  {forceShowAllZoom ? 'Escala Auto' : 'Zoom + (Ver Nombres)'}
                </button>
              )}
              {(activeTool === 'draw_line' || activeTool === 'draw_poly') && drawBuffer.length > 0 && (
                <button onClick={activeTool === 'draw_line' ? finishDrawingLine : finishDrawingPolygon} className="qgis-bar-btn" style={{ background: '#16a34a', color: '#fff', borderColor: '#15803d' }}>
                  <Check size={12} /> Terminar ({drawBuffer.length})
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 2. CAPA AISLADA DE PREVISUALIZACIÓN CON MOUSE */}
      <QgisDrawRubberband isEditing={isEditing} activeTool={activeTool} drawBuffer={drawBuffer} baseOrigin={baseOrigin} />

      {/* 3. POLÍGONOS LOCALES */}
      {preparedPolygons.map(p => (
        selectedPolygonData?.idx === p.idx ? null : (
          <Polygon
            key={`qp-${p.key}`}
            positions={p.positions}
            pathOptions={{ color: '#e11d48', fillColor: '#fda4af', fillOpacity: 0.35, weight: 2.5 }}
            eventHandlers={{
              click: (e) => {
                if (!canSelectGeometries) return;
                L.DomEvent.stopPropagation(e);
                setSelectedElement({ type: 'polygon', index: p.idx });
                if (activeTool !== 'edit_vertex') setActiveTool('edit_vertex');
              }
            }}
          />
        )
      ))}

      {/* 3B. VÉRTICES EDITABLES DEL POLÍGONO SELECCIONADO */}
      {selectedPolygonData && (
        <SelectedQgisPolygonEditor
          ring={selectedPolygonData.ring}
          onCommit={(newRing) => handlePolygonRingCommit(selectedPolygonData.idx, newRing)}
        />
      )}

      {/* 4A. CAPA CANVAS ULTRA-RÁPIDA PARA TODOS LOS TEXTOS (Cero lag incluso con 14,000+ rótulos) */}
      <QgisCanvasTextLayer
        items={allPreparedTexts}
        visible={showTexts}
        skipIndices={promotedSet}
        minZoom={16}
        forceShowAllZoom={forceShowAllZoom}
        fontScale={textFontScale}
      />

      {/* 4B. MARCADORES ARRASTRABLES PROMOCIONADOS (Solo cuando hay <= 60 etiquetas visibles al hacer zoom cercano) */}
      {interactiveTexts.map(t => (
        <MemoizedQgisTextMarker
          key={`qt-${t.key}`}
          latLng={t.latLng}
          text={t.displayText}
          angle={t.angle}
          showAnchor={isEditing}
          hideSymbol={t.hideSymbol ?? hideTextPoints}
          fontSize={getZoomScaledFontPx(viewState.zoom, textFontScale * (t.sizeScale || 1))}
          fontColor={colorConOpacidad(t.fontColor, t.opacity)}
          isEditing={isEditing}
          onSelect={() => setSelectedElement({ type: 'text', index: t.idx })}
          onDragEnd={(e) => handleTextDrag(t.idx, e)}
        />
      ))}

      {/* 5A. CAPA CANVAS PARA TODAS LAS LÍNEAS LINDERACIÓN */}
      <QgisCanvasLinesLayer
        lines={linderosLines}
        visible={showLinderos}
        isEditing={isEditing}
        selectedLineIdx={selectedElement?.type === 'line' ? selectedElement.index : null}
        onSelectLine={canSelectGeometries ? (idx) => setSelectedElement({ type: 'line', index: idx }) : null}
      />

      {/* 5B. NODOS EDITABLES SOLO PARA LA LÍNEA SELECCIONADA ACTUALMENTE */}
      {selectedLineData && showLinderos && (
        <SelectedQgisLineEditor
          latLngs={selectedLineData.latLngs}
          style={selectedLineData.style}
          onVertexDragEnd={(vIdx, e) => handleLineVertexDrag(selectedLineData.idx, vIdx, e)}
        />
      )}

      {/* 5b. ESTILO MASIVO DE TEXTOS */}
      {isEditing && showBulkTextStyle && !selectedElement && (
        <div
          className="qgis-themed-card"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
          style={{ position: 'absolute', top: '70px', left: '20px', zIndex: 1100, borderRadius: '10px', padding: '12px', width: '270px', maxHeight: 'calc(100% - 160px)', overflowY: 'auto', fontFamily: "'Inter', sans-serif", fontSize: '11px' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))', paddingBottom: '5px' }}>
            <span style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Type size={14} color="#0284c7" /> Estilo de todos los textos
            </span>
            <button onClick={() => setShowBulkTextStyle(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}><X size={14} /></button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
              <input type="checkbox" checked={bulkTextStyle.onlyVisible} onChange={e => setBulkTextStyle(s => ({ ...s, onlyVisible: e.target.checked }))} />
              Solo los textos visibles en pantalla
            </label>

            <div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>
                <span><input type="checkbox" checked={bulkTextStyle.usarTamano} onChange={e => setBulkTextStyle(s => ({ ...s, usarTamano: e.target.checked }))} /> Tamaño</span>
                <span style={{ color: '#0284c7', fontWeight: 700 }}>×{bulkTextStyle.scale.toFixed(2)}</span>
              </label>
              <input type="range" min="0.5" max="3" step="0.05" disabled={!bulkTextStyle.usarTamano} value={bulkTextStyle.scale} onChange={e => setBulkTextStyle(s => ({ ...s, scale: parseFloat(e.target.value) }))} style={{ width: '100%', accentColor: '#0284c7' }} />
            </div>

            <div>
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>
                <span><input type="checkbox" checked={bulkTextStyle.usarOpacidad} onChange={e => setBulkTextStyle(s => ({ ...s, usarOpacidad: e.target.checked }))} /> Opacidad</span>
                <span style={{ color: '#0284c7', fontWeight: 700 }}>{Math.round(bulkTextStyle.opacity * 100)}%</span>
              </label>
              <input type="range" min="0.1" max="1" step="0.05" disabled={!bulkTextStyle.usarOpacidad} value={bulkTextStyle.opacity} onChange={e => setBulkTextStyle(s => ({ ...s, opacity: parseFloat(e.target.value) }))} style={{ width: '100%', accentColor: '#0284c7' }} />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-muted, #64748b)' }}>
                <input type="checkbox" checked={bulkTextStyle.usarColor} onChange={e => setBulkTextStyle(s => ({ ...s, usarColor: e.target.checked }))} />
                Color:
                <input type="color" disabled={!bulkTextStyle.usarColor} value={bulkTextStyle.color} onChange={e => setBulkTextStyle(s => ({ ...s, color: e.target.value }))} style={{ width: '32px', height: '22px', border: 'none', background: 'transparent', cursor: 'pointer' }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}>
                <input type="checkbox" checked={bulkTextStyle.usarSimbolo} onChange={e => setBulkTextStyle(s => ({ ...s, usarSimbolo: e.target.checked }))} />
                Sin símbolo:
                <input type="checkbox" disabled={!bulkTextStyle.usarSimbolo} checked={bulkTextStyle.hideSymbol} onChange={e => setBulkTextStyle(s => ({ ...s, hideSymbol: e.target.checked }))} />
              </label>
            </div>

            <div style={{ borderTop: '1px dashed var(--card-border, rgba(0,0,0,0.12))', paddingTop: '8px' }}>
              <div style={{ color: 'var(--text-muted, #64748b)', marginBottom: '4px' }}>Reemplazar en el texto (opcional):</div>
              <div style={{ display: 'flex', gap: '5px' }}>
                <input type="text" placeholder="Buscar" value={bulkTextStyle.buscar} onChange={e => setBulkTextStyle(s => ({ ...s, buscar: e.target.value }))} className="input-dynamic" style={{ flex: 1, minWidth: 0, padding: '4px 6px', fontSize: '11px' }} />
                <input type="text" placeholder="Reemplazar por" value={bulkTextStyle.reemplazar} onChange={e => setBulkTextStyle(s => ({ ...s, reemplazar: e.target.value }))} className="input-dynamic" style={{ flex: 1, minWidth: 0, padding: '4px 6px', fontSize: '11px' }} />
              </div>
            </div>

            <button
              onClick={handleApplyBulkTextStyle}
              style={{ background: '#0284c7', color: '#fff', border: 'none', padding: '7px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700, fontSize: '11.5px' }}
            >
              Aplicar a {bulkTextStyle.onlyVisible ? 'los visibles' : `${textoFeatures.length} textos`}
            </button>
            <span style={{ color: 'var(--text-muted, #64748b)', fontSize: '10.5px' }}>Se puede deshacer con Ctrl+Z.</span>
          </div>
        </div>
      )}

      {/* 6. POPOVER DE SIMBOLOGÍA */}
      {isEditing && selectedElement && (
        <div
          ref={propsPanelRef}
          className="qgis-themed-card"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          style={{ position: 'absolute', top: '70px', left: '20px', zIndex: 1100, borderRadius: '10px', padding: '12px', width: '250px', maxHeight: 'calc(100% - 160px)', overflowY: 'auto', fontFamily: "'Inter', sans-serif" }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))', paddingBottom: '5px' }}>
            <span style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Sliders size={14} color="#0284c7" />
              {selectedElement.type === 'text' ? 'Propiedades de Texto' : selectedElement.type === 'polygon' ? 'Edición de Polígono' : 'Simbología de Línea'}
            </span>
            <button onClick={() => setSelectedElement(null)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}><X size={14} /></button>
          </div>

          {selectedElement.type === 'text' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px' }}>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>Texto:</label>
                <DeferredInput key={`txt-${selectedElement.index}`} delay={300} type="text" value={textoFeatures[selectedElement.index]?.properties?.texto || ''} onCommit={v => handleUpdateTextString(selectedElement.index, v)} className="input-dynamic" style={{ width: '100%', padding: '5px 7px', fontSize: '11px' }} />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>
                  <span>Ángulo (txtangle):</span>
                  <span style={{ color: '#0284c7', fontWeight: 700 }}>{textoFeatures[selectedElement.index]?.properties?.txtangle || 0}°</span>
                </div>
                <DeferredInput key={`ang-${selectedElement.index}`} type="range" min="-180" max="180" parse={parseFloat} value={textoFeatures[selectedElement.index]?.properties?.txtangle || 0} onCommit={v => handleUpdateTextAngle(selectedElement.index, v)} style={{ width: '100%', accentColor: '#0284c7' }} />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>
                  <span>Tamaño:</span>
                  <span style={{ color: '#0284c7', fontWeight: 700 }}>×{(textoFeatures[selectedElement.index]?._fontScale || 1).toFixed(2)}</span>
                </div>
                <DeferredInput key={`esc-${selectedElement.index}`} type="range" min="0.5" max="3" step="0.05" parse={parseFloat} value={textoFeatures[selectedElement.index]?._fontScale || 1} onCommit={v => handleUpdateTextStyle(selectedElement.index, { _fontScale: v })} style={{ width: '100%', accentColor: '#0284c7' }} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-muted, #64748b)' }}>
                  Color:
                  <DeferredInput key={`col-${selectedElement.index}`} type="color" value={textoFeatures[selectedElement.index]?._fontColor || '#0f172a'} onCommit={v => handleUpdateTextStyle(selectedElement.index, { _fontColor: v })} style={{ width: '32px', height: '22px', border: 'none', background: 'transparent', cursor: 'pointer' }} />
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }} title="Ocultar el punto (solo etiqueta), como 'Sin símbolos' en QGIS">
                  <input type="checkbox" checked={textoFeatures[selectedElement.index]?._hideSymbol ?? hideTextPoints} onChange={e => handleUpdateTextStyle(selectedElement.index, { _hideSymbol: e.target.checked })} />
                  Sin símbolo
                </label>
              </div>
              <button onClick={() => { pushHistory(); onUpdateTexts(textoFeatures.filter((_, i) => i !== selectedElement.index)); setSelectedElement(null); }} style={{ background: '#dc2626', color: '#fff', border: 'none', padding: '5px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '11px' }}>
                Eliminar Texto
              </button>
            </div>
          )}

          {selectedElement.type === 'polygon' && selectedPolygonData && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px' }}>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>Nombre:</label>
                <input
                  type="text"
                  value={prediosPolygons[selectedPolygonData.idx]?.properties?.nombre || ''}
                  onChange={e => handleUpdatePolygonName(selectedPolygonData.idx, e.target.value)}
                  className="input-dynamic"
                  style={{ width: '100%', padding: '5px 7px', fontSize: '11px' }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted, #64748b)' }}>Vértices:</span>
                <b>{selectedPolygonData.ring.length}</b>
              </div>
              {selectedPolygonData.areaM2 !== null && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted, #64748b)' }}>Área aprox.:</span>
                  <b>{selectedPolygonData.areaM2.toLocaleString('es-EC', { maximumFractionDigits: 2 })} m² ({(selectedPolygonData.areaM2 / 10000).toLocaleString('es-EC', { maximumFractionDigits: 4 })} ha)</b>
                </div>
              )}
              <div style={{ color: 'var(--text-muted, #64748b)', fontSize: '10px', lineHeight: 1.4 }}>
                ▪ Arrastra un vértice para moverlo.<br />
                ● Arrastra un punto medio para insertar un vértice.<br />
                Clic derecho sobre un vértice para eliminarlo. Ctrl+Z deshace.
              </div>
              <button onClick={() => { pushHistory(); onUpdatePredios(prediosPolygons.filter((_, i) => i !== selectedPolygonData.idx)); setSelectedElement(null); }} style={{ background: '#dc2626', color: '#fff', border: 'none', padding: '5px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '11px' }}>
                Eliminar Polígono
              </button>
            </div>
          )}

          {selectedElement.type === 'line' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '11px' }}>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>Tipo de Trazo:</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px' }}>
                  {[{ id: 'solid', label: 'Continua (—)' }, { id: 'dashed', label: 'Segmentada (- -)' }, { id: 'dotted', label: 'Punteada (· ·)' }, { id: 'dashdot', label: 'Raya-Punto' }].map(st => (
                    <button key={st.id} onClick={() => handleUpdateLineStyle(selectedElement.index, { dashType: st.id })} className={`qgis-bar-btn ${(linderosLines[selectedElement.index]?._style?.dashType || 'solid') === st.id ? 'active' : ''}`} style={{ justifyContent: 'center', fontSize: '10px', padding: '4px' }}>
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>Color y Grosor:</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <DeferredInput key={`lcol-${selectedElement.index}`} type="color" value={linderosLines[selectedElement.index]?._style?.color || '#475569'} onCommit={v => handleUpdateLineStyle(selectedElement.index, { color: v })} style={{ width: '32px', height: '24px', border: 'none', background: 'transparent', cursor: 'pointer' }} />
                  <DeferredInput key={`lw-${selectedElement.index}`} type="range" min="1" max="6" step="0.5" parse={parseFloat} value={linderosLines[selectedElement.index]?._style?.weight || 2.5} onCommit={v => handleUpdateLineStyle(selectedElement.index, { weight: v })} style={{ flex: 1, accentColor: '#0284c7' }} />
                </div>
              </div>
              <button onClick={() => { pushHistory(); onUpdateLines(linderosLines.filter((_, i) => i !== selectedElement.index)); setSelectedElement(null); }} style={{ background: '#dc2626', color: '#fff', border: 'none', padding: '5px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, fontSize: '11px' }}>
                Eliminar Línea
              </button>
            </div>
          )}
        </div>
      )}

      {/* 7. MODAL TABLA DE ATRIBUTOS: LINDEROS */}
      {showLinderosTable && (
        <div
          ref={tablePanelRef}
          className="qgis-themed-card"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          style={{ position: 'absolute', bottom: '20px', left: '20px', zIndex: 1100, borderRadius: '10px', width: '480px', maxWidth: '90vw', maxHeight: '320px', display: 'flex', flexDirection: 'column', fontFamily: "'Inter', sans-serif" }}
        >
          <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Table2 size={15} color="#0284c7" />
              Tabla Local: Linderos ({linderosLines.length}) y Textos ({textoFeatures.length})
            </div>
            <button onClick={() => setShowLinderosTable(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}><X size={15} /></button>
          </div>
          <div style={{ overflowY: 'auto', padding: '10px', fontSize: '11px' }}>
            {linderosLines.length === 0 && textoFeatures.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--text-muted, #64748b)', padding: '16px' }}>
                No hay elementos locales aún. Usa <b>"+ Línea"</b>, <b>"+ Texto"</b> o <b>"Shape (.zip)"</b>.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.12))', color: 'var(--text-muted, #64748b)' }}>
                    <th style={{ padding: '5px' }}>Tipo</th>
                    <th style={{ padding: '5px' }}>Nombre / Texto</th>
                    <th style={{ padding: '5px' }}>Estilo / Ángulo</th>
                    <th style={{ padding: '5px', textAlign: 'right' }}>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {linderosLines.slice(0, 100).map((lf, idx) => (
                    <tr key={`tbl-l-${idx}`} style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.06))' }}>
                      <td style={{ padding: '5px', color: '#0284c7', fontWeight: 600 }}>Línea</td>
                      <td style={{ padding: '5px' }}>{lf.properties?.nombre || `Tramo #${idx + 1}`}</td>
                      <td style={{ padding: '5px' }}>
                        <select value={lf._style?.dashType || 'solid'} onChange={e => handleUpdateLineStyle(idx, { dashType: e.target.value })} className="input-dynamic" style={{ padding: '2px 4px', fontSize: '10px' }}>
                          <option value="solid">Continua</option>
                          <option value="dashed">Segmentada</option>
                          <option value="dotted">Punteada</option>
                          <option value="dashdot">Raya-Punto</option>
                        </select>
                      </td>
                      <td style={{ padding: '5px', textAlign: 'right' }}>
                        <button onClick={() => handleZoomToElement('line', idx)} title="Acercar en el mapa" style={{ background: 'transparent', border: 'none', color: '#0284c7', cursor: 'pointer', marginRight: '4px' }}><LocateFixed size={13} /></button>
                        <button onClick={() => { pushHistory(); onUpdateLines(linderosLines.filter((_, i) => i !== idx)); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                  {textoFeatures.slice(0, 100).map((tf, idx) => (
                    <tr key={`tbl-t-${idx}`} style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.06))' }}>
                      <td style={{ padding: '5px', color: '#d97706', fontWeight: 600 }}>Texto</td>
                      <td style={{ padding: '5px' }}>
                        <input type="text" value={tf.properties?.texto || tf._parsedText || ''} onChange={e => handleUpdateTextString(idx, e.target.value)} className="input-dynamic" style={{ padding: '2px 5px', fontSize: '10px', width: '120px' }} />
                      </td>
                      <td style={{ padding: '5px' }}>
                        <input type="number" value={tf.properties?.txtangle || 0} onChange={e => handleUpdateTextAngle(idx, parseFloat(e.target.value))} className="input-dynamic" style={{ padding: '2px 4px', fontSize: '10px', width: '48px' }} />°
                      </td>
                      <td style={{ padding: '5px', textAlign: 'right' }}>
                        <button onClick={() => handleZoomToElement('text', idx)} title="Acercar en el mapa" style={{ background: 'transparent', border: 'none', color: '#0284c7', cursor: 'pointer', marginRight: '4px' }}><LocateFixed size={13} /></button>
                        <button onClick={() => { pushHistory(); onUpdateTexts(textoFeatures.filter((_, i) => i !== idx)); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </>
  );
}
