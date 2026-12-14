import React, { useState, useEffect, useRef, useMemo, memo, useCallback } from 'react';
import { escapeHtml } from '../../utils/sanitize';
import { Marker, Polyline, Polygon, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { VertexCoordContextMenu } from '../../pages/Geoportal/components/Map/FeatureEditor';
import proj4 from 'proj4';

import { 
  Edit3, Move, Type, Save, Trash2, Sliders, 
  Minus, Hexagon, MousePointer2, MousePointerClick, Upload, Table2, X, EyeOff, Eye, Printer, Check, Undo2, Redo2, LocateFixed, MoreHorizontal, FolderOpen, Palette, Magnet, Download, Database, Compass, Hand, ChevronsLeft, ChevronsRight
} from 'lucide-react';
import { API_URL } from '../../services/api';
import {
  findMagneticSnap,
  computeParallelLineAngle,
  exportQgisToShapefileZip,
  exportQgisToDXF
} from '../../utils/qgisWorkspaceUtils';
import { classifyGeoJsonGeometries, createQgisRotatedTextIcon, normalizeTextAngle, parseShapefileZipSafe } from '../../utils/cadMultiGeometryUtils';
import { QgisCanvasTextLayer, QgisCanvasLinesLayer, getZoomScaledFontPx } from './QgisCanvasLayers';
import { saveTemporalLayer } from '../../utils/indexedDB';
import TextStyleBulkForm, { aplicarEstiloTextos } from './TextStyleBulkForm';
import { boundsPlano, lineaTocaRect, poligonoTocaRect } from '../../utils/boxSelect';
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

// Selección múltiple vacía (índices por tipo de elemento)
const SEL_VACIA = { texts: [], lines: [], polygons: [], ext: [] }; // ext: [{ layer, feature }] de capas de la BD

// Partes de una línea como arrays de [lat, lng]
const lineaPartesLatLng = (lf) => {
  const g = lf?.geometry;
  if (!g?.coordinates) return [];
  if (g.type === 'MultiLineString') return g.coordinates.map(part => part.map(coordToLatLng));
  if (lf._cachedLatLngs) return [lf._cachedLatLngs];
  return [g.coordinates.map(coordToLatLng)];
};

// Anillos exteriores de un polígono como arrays de [lat, lng]
const poligonoAnillosLatLng = (pf) => {
  const g = pf?.geometry;
  if (!g?.coordinates) return [];
  if (g.type === 'MultiPolygon') return g.coordinates.map(poly => (poly[0] || []).map(coordToLatLng));
  if (pf._cachedLatLngs) return [pf._cachedLatLngs];
  return [(g.coordinates[0] || []).map(coordToLatLng)];
};

// Geometría GeoJSON de la BD como puntos, líneas y anillos en [lat, lng]
const geomPartesLatLng = (geom) => {
  const out = { points: [], lines: [], rings: [] };
  if (!geom?.coordinates) return out;
  const c = geom.coordinates;
  switch (geom.type) {
    case 'Point': out.points.push(coordToLatLng(c)); break;
    case 'MultiPoint': c.forEach(p => out.points.push(coordToLatLng(p))); break;
    case 'LineString': out.lines.push(c.map(coordToLatLng)); break;
    case 'MultiLineString': c.forEach(l => out.lines.push(l.map(coordToLatLng))); break;
    case 'Polygon': if (c[0]) out.rings.push(c[0].map(coordToLatLng)); break;
    case 'MultiPolygon': c.forEach(poly => { if (poly[0]) out.rings.push(poly[0].map(coordToLatLng)); }); break;
    default: break;
  }
  return out;
};

const geomTocaRect = (b, geom) => {
  const g = geomPartesLatLng(geom);
  return g.points.some(p => p[0] >= b.s && p[0] <= b.n && p[1] >= b.w && p[1] <= b.e)
    || (g.lines.length > 0 && lineaTocaRect(b, g.lines))
    || (g.rings.length > 0 && poligonoTocaRect(b, g.rings));
};

// Resaltado de la selección múltiple (canvas con pointer-events: none para NO interceptar el 2.º clic de un dblclick sobre SVG)
const SelectionHighlight = memo(function SelectionHighlight({ textPts, lineParts, extPts = [] }) {
  const map = useMap();
  const paneName = 'qgisSelectionHighlightPane';
  const renderer = useMemo(() => {
    if (map && !map.getPane(paneName)) {
      const pane = map.createPane(paneName);
      pane.style.zIndex = '455';
      pane.style.pointerEvents = 'none';
    }
    return L.canvas({ padding: 0.3, pane: paneName });
  }, [map]);

  useEffect(() => {
    if (renderer?._container) {
      renderer._container.style.pointerEvents = 'none';
    }
  });

  return (
    <>
      {lineParts.map((pts, i) => (
        <Polyline key={`sel-l-${i}`} positions={pts} pane={paneName} renderer={renderer} interactive={false} pathOptions={{ color: '#f59e0b', weight: 6, opacity: 0.8 }} />
      ))}
      {extPts.map((ll, i) => (
        <CircleMarker key={`sel-p-${i}`} center={ll} radius={8} pane={paneName} renderer={renderer} interactive={false} pathOptions={{ color: '#f59e0b', weight: 3, fillOpacity: 0 }} />
      ))}
      {textPts.map((ll, i) => (
        <CircleMarker key={`sel-t-${i}`} center={ll} radius={6} pane={paneName} renderer={renderer} interactive={false} pathOptions={{ color: '#b45309', weight: 1.5, fillColor: '#fbbf24', fillOpacity: 0.85 }} />
      ))}
    </>
  );
});

// Componente aislado para vista previa de dibujo en mousemove con Imán Magnético (Cero re-render del resto)
const QgisDrawRubberband = memo(function QgisDrawRubberband({ isEditing, activeTool, drawBuffer, baseOrigin, snapEnabled, snapContextRef }) {
  const map = useMap();
  const [mouseLatLng, setMouseLatLng] = useState(null);
  const [snapInfo, setSnapInfo] = useState(null);

  useMapEvents({
    mousemove(e) {
      if (!isEditing) return;
      if (activeTool === 'draw_line' || activeTool === 'draw_poly' || (activeTool === 'base_point' && baseOrigin)) {
        const raw = [e.latlng.lat, e.latlng.lng];
        if (snapEnabled && snapContextRef?.current) {
          const res = findMagneticSnap(raw, map, snapContextRef.current, 12);
          setMouseLatLng(res.latLng);
          setSnapInfo(res.snapped ? res : null);
        } else {
          setMouseLatLng(raw);
          if (snapInfo) setSnapInfo(null);
        }
      } else if (mouseLatLng !== null) {
        setMouseLatLng(null);
        setSnapInfo(null);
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
      {snapInfo && snapInfo.latLng && (
        <Marker
          position={snapInfo.latLng}
          interactive={false}
          icon={L.divIcon({
            className: 'qgis-snap-indicator',
            html: `<div style="width:13px;height:13px;border:2.5px solid #16a34a;background:rgba(22,163,74,0.22);border-radius:${snapInfo.kind === 'vertex' ? '2px' : '50%'};transform:translate(-50%,-50%);box-shadow:0 0 6px rgba(22,163,74,0.6);"></div>`,
            iconSize: [0, 0]
          })}
        />
      )}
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
        onSelect(e);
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

// Nodos arrastrables + inserción en punto medio + menú contextual (clic derecho) para la línea seleccionada
const SelectedQgisLineEditor = memo(function SelectedQgisLineEditor({
  latLngs, style, onVertexDragEnd, onInsertVertex, onDeleteVertex
}) {
  // Clic: selecciona el vértice (resaltado). Clic derecho sobre el seleccionado: menú contextual.
  const [selIdx, setSelIdx] = useState(null);
  const [vertexMenu, setVertexMenu] = useState(null);
  useEffect(() => { setSelIdx(null); setVertexMenu(null); }, [latLngs]);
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

  const vertexIconSel = useMemo(() => L.divIcon({
    className: 'qgis-line-vertex sel',
    html: '<div style="width:14px;height:14px;background:#f59e0b;border:2.5px solid #1d4ed8;border-radius:50%;box-shadow:0 0 0 3px rgba(37,99,235,0.35),0 1px 3px rgba(0,0,0,0.4);transform:translate(-50%,-50%);cursor:grab;"></div>',
    iconSize: [0, 0]
  }), []);

  const midIcon = useMemo(() => L.divIcon({
    className: 'qgis-line-midpoint',
    html: '<div style="width:8px;height:8px;background:rgba(37,99,235,0.35);border:1.5px solid #2563eb;border-radius:50%;transform:translate(-50%,-50%);cursor:copy;"></div>',
    iconSize: [0, 0]
  }), []);

  const midpoints = useMemo(() => {
    if (!latLngs || latLngs.length < 2) return [];
    const list = [];
    for (let i = 0; i < latLngs.length - 1; i++) {
      list.push([(latLngs[i][0] + latLngs[i + 1][0]) / 2, (latLngs[i][1] + latLngs[i + 1][1]) / 2]);
    }
    return list;
  }, [latLngs]);

  return (
    <>
      <Polyline positions={latLngs} pathOptions={pathOptions} />
      {latLngs.length <= 200 && latLngs.map((pt, vIdx) => (
        <Marker
          key={`sel-node-${vIdx}`}
          position={pt}
          draggable={true}
          icon={selIdx === vIdx ? vertexIconSel : vertexIcon}
          zIndexOffset={selIdx === vIdx ? 1000 : 0}
          title={`Vértice ${vIdx + 1} — clic para seleccionar, arrastra para mover, clic derecho (seleccionado) para el menú`}
          eventHandlers={{
            dragstart: () => setVertexMenu(null),
            dragend: (e) => onVertexDragEnd(vIdx, e),
            click: (e) => {
              L.DomEvent.stopPropagation(e);
              setVertexMenu(null);
              setSelIdx(vIdx);
            },
            contextmenu: (e) => {
              L.DomEvent.stopPropagation(e);
              if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
              if (selIdx !== vIdx) { setSelIdx(vIdx); setVertexMenu(null); return; }
              setVertexMenu({ idx: vIdx, lat: pt[0], lng: pt[1], x: e.originalEvent?.clientX ?? 340, y: e.originalEvent?.clientY ?? 220 });
            }
          }}
        />
      ))}
      {latLngs.length <= 200 && onInsertVertex && midpoints.map((mp, mIdx) => (
        <Marker
          key={`sel-mid-${mIdx}`}
          position={mp}
          draggable={true}
          icon={midIcon}
          title="Clic o arrastrar para insertar un nuevo vértice en este tramo"
          eventHandlers={{
            click: (e) => {
              L.DomEvent.stopPropagation(e);
              onInsertVertex(mIdx + 1, L.latLng(mp[0], mp[1]));
            },
            dragend: (e) => onInsertVertex(mIdx + 1, e.target.getLatLng())
          }}
        />
      ))}
      <VertexCoordContextMenu
        menu={vertexMenu}
        totalVertices={latLngs.length}
        minVertices={2}
        onClose={() => setVertexMenu(null)}
        onApplyCoord={(idx, ll) => onVertexDragEnd(idx, { target: { getLatLng: () => L.latLng(ll.lat, ll.lng) } })}
        onDeleteVertex={onDeleteVertex ? (idx) => { setVertexMenu(null); setSelIdx(null); onDeleteVertex(idx); } : null}
      />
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
// - Clic selecciona un vértice; clic derecho sobre el seleccionado abre su menú (eliminar, mover a X/Y).
const SelectedQgisPolygonEditor = memo(function SelectedQgisPolygonEditor({ ring, onCommit }) {
  // ring: anillo abierto en [lat, lng]; las marcas se renderizan siempre desde este anillo base
  // para que Leaflet no pierda el arrastre al re-renderizar.
  const [preview, setPreview] = useState(null);
  const [dragMidIdx, setDragMidIdx] = useState(null);
  // Clic: selecciona el vértice (resaltado). Clic derecho sobre el seleccionado: menú contextual
  // (mover a coordenada, copiar, eliminar). El clic derecho ya no borra directamente.
  const [selIdx, setSelIdx] = useState(null);
  const [vertexMenu, setVertexMenu] = useState(null);

  useEffect(() => {
    setPreview(null);
    setDragMidIdx(null);
    setSelIdx(null);
    setVertexMenu(null);
  }, [ring]);

  const vertexIcon = useMemo(() => L.divIcon({
    className: 'qgis-poly-vertex',
    html: '<div style="width:12px;height:12px;background:#fff;border:2.5px solid #e11d48;box-shadow:0 1px 3px rgba(0,0,0,0.45);transform:translate(-50%,-50%);cursor:pointer;"></div>',
    iconSize: [0, 0]
  }), []);

  const vertexIconSel = useMemo(() => L.divIcon({
    className: 'qgis-poly-vertex sel',
    html: '<div style="width:15px;height:15px;background:#f59e0b;border:2.5px solid #1d4ed8;box-shadow:0 0 0 3px rgba(37,99,235,0.35),0 1px 3px rgba(0,0,0,0.45);transform:translate(-50%,-50%);cursor:pointer;"></div>',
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
          icon={selIdx === vIdx ? vertexIconSel : vertexIcon}
          zIndexOffset={selIdx === vIdx ? 1000 : 0}
          title={`Vértice ${vIdx + 1} — clic para seleccionar, arrastra para mover, clic derecho (seleccionado) para el menú`}
          eventHandlers={{
            dragstart: () => setVertexMenu(null),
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
            click: (e) => {
              L.DomEvent.stopPropagation(e);
              setVertexMenu(null);
              setSelIdx(vIdx);
            },
            contextmenu: (e) => {
              L.DomEvent.stopPropagation(e);
              if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
              if (selIdx !== vIdx) { setSelIdx(vIdx); setVertexMenu(null); return; }
              setVertexMenu({ idx: vIdx, lat: pt[0], lng: pt[1], x: e.originalEvent?.clientX ?? 340, y: e.originalEvent?.clientY ?? 220 });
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
              dragstart: () => { setVertexMenu(null); setDragMidIdx(mIdx); },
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
      <VertexCoordContextMenu
        menu={vertexMenu}
        totalVertices={ring.length}
        minVertices={3}
        onClose={() => setVertexMenu(null)}
        onApplyCoord={(idx, ll) => {
          const next = [...ring];
          next[idx] = [ll.lat, ll.lng];
          onCommit(next);
        }}
        onDeleteVertex={(idx) => { setVertexMenu(null); setSelIdx(null); onCommit(ring.filter((_, i) => i !== idx)); }}
      />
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
  onOpenAtlas,
  snapExternalGeoJsons = [],
  activeEmpresaId = null,
  activeProyectoId = null,
  onChangeLayerName = null,
  externalSelectable = [], // capas de la BD visibles: [{ key, singular, plural, features }]
  onEditExternalPredio = null, // abre la edición de vértices de un predio de la BD
  selectFeatureRef = null, // el Geoportal llama selectFeatureRef.current(layer, feature, shift) al hacer clic
  bajasPendientes = null, // predios de la BD marcados para baja (entran en el historial Ctrl+Z)
  onUpdateBajas = null,
  onDeleteExternal = null // Supr sobre elementos de la BD: el Geoportal los marca para baja al guardar
}) {
  const map = useMap();
  const fileInputRef = useRef(null);
  const barRef = useRef(null);
  const ctxBarRef = useRef(null);
  const propsPanelRef = useRef(null);
  const tablePanelRef = useRef(null);
  const bulkPanelRef = useRef(null);

  // Aislar paneles flotantes de Leaflet: sin esto el mousedown sobre sliders/color/checkbox
  // arrastra el mapa en vez del control. En Leaflet 1.9 disableClickPropagation no bloquea 'click',
  // así React sigue recibiendo onChange/onClick.
  useEffect(() => {
    [barRef.current, ctxBarRef.current, propsPanelRef.current, tablePanelRef.current, bulkPanelRef.current].forEach(el => {
      if (el && !el._qgisLeafletIsolated) {
        L.DomEvent.disableClickPropagation(el);
        L.DomEvent.disableScrollPropagation(el);
        el._qgisLeafletIsolated = true;
      }
    });
  });

  // Barra de edición vertical a la izquierda; plegada = solo iconos (se recuerda en el navegador)
  const [barCollapsed, setBarCollapsed] = useState(() => localStorage.getItem('qgis_bar_collapsed') === '1');
  const toggleBarCollapsed = () => setBarCollapsed(c => {
    localStorage.setItem('qgis_bar_collapsed', c ? '0' : '1');
    return !c;
  });
  // Los paneles (propiedades, estilo, tabla) se abren a la derecha de la barra
  const panelLeft = isEditing && !hideFloatingBar ? (barCollapsed ? '76px' : '196px') : '20px';
  const [activeTool, setActiveTool] = useState('select');
  const [drawBuffer, setDrawBuffer] = useState([]);
  const [baseOrigin, setBaseOrigin] = useState(null);
  const [selectedElement, setSelectedElement] = useState(null);
  // Estilo masivo de textos (se aplica con un botón para no recalcular miles de textos en cada movimiento)
  const [showBulkTextStyle, setShowBulkTextStyle] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [hideTextPoints, setHideTextPoints] = useState(true);
  const [forceShowAllZoom, setForceShowAllZoom] = useState(false);
  const [textFontScale, setTextFontScale] = useState(1.0);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [activeDbProjectId, setActiveDbProjectId] = useState(null);
  const [tableSearch, setTableSearch] = useState('');
  const [tablePage, setTablePage] = useState(0);

  // Selección múltiple con "Mover": clic en un elemento o rectángulo arrastrando (Shift suma)
  const [multiSel, setMultiSel] = useState(SEL_VACIA);
  const multiSelRef = useRef(SEL_VACIA);
  multiSelRef.current = multiSel;
  const [qgisSelContextMenu, setQgisSelContextMenu] = useState(null);
  const [bulkScope, setBulkScope] = useState('all'); // estilo de textos: 'all' | 'selection'
  const [moveSelOnly, setMoveSelOnly] = useState(false); // punto base solo sobre la selección
  const activeToolRef = useRef('select');
  activeToolRef.current = activeTool;
  const runBoxSelectRef = useRef(() => {});
  const selKeyRef = useRef({ count: 0, clear: () => {}, remove: () => {} });
  const selSets = useMemo(() => ({
    texts: new Set(multiSel.texts.filter(i => i < textoFeatures.length)),
    lines: new Set(multiSel.lines.filter(i => i < linderosLines.length)),
    polygons: new Set(multiSel.polygons.filter(i => i < prediosPolygons.length)),
    ext: multiSel.ext,
  }), [multiSel, textoFeatures.length, linderosLines.length, prediosPolygons.length]);
  const localSelCount = selSets.texts.size + selSets.lines.size + selSets.polygons.size;
  const selCount = localSelCount + selSets.ext.length;
  const clearMultiSel = useCallback(() => setMultiSel(SEL_VACIA), []);

  const snapContextRef = useRef({ lines: linderosLines, polygons: prediosPolygons, externalGeoJsons: snapExternalGeoJsons });
  snapContextRef.current = { lines: linderosLines, polygons: prediosPolygons, externalGeoJsons: snapExternalGeoJsons };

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
      polygons: prediosPolygons,
      bajas: bajasPendientes
    });
    if (undoStackRef.current.length > 40) undoStackRef.current.shift();
    redoStackRef.current = [];
    setHistoryCounts({ undo: undoStackRef.current.length, redo: 0 });
  }, [linderosLines, textoFeatures, prediosPolygons, bajasPendientes]);

  const handleUndo = useCallback(() => {
    if (isEditing && (activeTool === 'draw_line' || activeTool === 'draw_poly') && drawBuffer.length > 0) {
      setDrawBuffer(prev => prev.slice(0, -1));
      return;
    }
    if (undoStackRef.current.length > 0) {
      redoStackRef.current.push({ lines: linderosLines, texts: textoFeatures, polygons: prediosPolygons, bajas: bajasPendientes });
      const prevSnap = undoStackRef.current.pop();
      if (onUpdateLines) onUpdateLines(prevSnap.lines);
      if (onUpdateTexts) onUpdateTexts(prevSnap.texts);
      if (onUpdatePredios) onUpdatePredios(prevSnap.polygons);
      if (onUpdateBajas && prevSnap.bajas && prevSnap.bajas !== bajasPendientes) onUpdateBajas(prevSnap.bajas);
      setSelectedElement(null);
      setMultiSel(SEL_VACIA);
      setHistoryCounts({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '↶ Acción deshecha (Ctrl+Z)', showConfirmButton: false, timer: 1200 });
    }
  }, [isEditing, activeTool, drawBuffer.length, linderosLines, textoFeatures, prediosPolygons, bajasPendientes, onUpdateLines, onUpdateTexts, onUpdatePredios, onUpdateBajas]);

  const handleRedo = useCallback(() => {
    if (redoStackRef.current.length > 0) {
      undoStackRef.current.push({ lines: linderosLines, texts: textoFeatures, polygons: prediosPolygons, bajas: bajasPendientes });
      const nextSnap = redoStackRef.current.pop();
      if (onUpdateLines) onUpdateLines(nextSnap.lines);
      if (onUpdateTexts) onUpdateTexts(nextSnap.texts);
      if (onUpdatePredios) onUpdatePredios(nextSnap.polygons);
      if (onUpdateBajas && nextSnap.bajas && nextSnap.bajas !== bajasPendientes) onUpdateBajas(nextSnap.bajas);
      setSelectedElement(null);
      setMultiSel(SEL_VACIA);
      setHistoryCounts({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: '↷ Acción rehacida (Ctrl+Y)', showConfirmButton: false, timer: 1200 });
    }
  }, [linderosLines, textoFeatures, prediosPolygons, bajasPendientes, onUpdateLines, onUpdateTexts, onUpdatePredios, onUpdateBajas]);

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
      } else if (e.key === 'Escape' && selKeyRef.current.count > 0) {
        selKeyRef.current.clear();
      } else if (e.key === 'Delete' && selKeyRef.current.count > 0) {
        e.preventDefault();
        selKeyRef.current.remove();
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
      setMultiSel(SEL_VACIA);
      setMoveSelOnly(false);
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
      'qgis-edit-cursor-move',
      'qgis-edit-cursor-pan'
    ];
    container.classList.remove(...cursorClasses);

    if (!isEditing) return;

    if (activeTool === 'draw_line' || activeTool === 'draw_poly') {
      container.classList.add('qgis-edit-cursor-draw');
    } else if (activeTool === 'add_text') {
      container.classList.add('qgis-edit-cursor-text');
    } else if (activeTool === 'base_point') {
      container.classList.add('qgis-edit-cursor-move');
    } else if (activeTool === 'pan') {
      container.classList.add('qgis-edit-cursor-pan');
    } else {
      container.classList.add('qgis-edit-cursor-select');
    }

    return () => container.classList.remove(...cursorClasses);
  }, [map, isEditing, activeTool]);

  useMapEvents({
    moveend() {
      if (map) setViewState({ bounds: map.getBounds().pad(0.1), zoom: map.getZoom() });
    },
    zoomend() {
      if (map) setViewState({ bounds: map.getBounds().pad(0.1), zoom: map.getZoom() });
    },
    click(e) {
      if (!isEditing) return;
      const rawPt = [e.latlng.lat, e.latlng.lng];
      const pt = (snapEnabled && (activeTool === 'draw_line' || activeTool === 'draw_poly' || activeTool === 'base_point'))
        ? findMagneticSnap(rawPt, map, snapContextRef.current, 12).latLng
        : rawPt;

      if (activeTool === 'add_text') {
        const autoParallelAngle = computeParallelLineAngle(rawPt, map, { lines: linderosLines, polygons: prediosPolygons }) ?? 0;
        Swal.fire({
          title: 'Añadir Texto / Colindante',
          html: `
            <div style="text-align:left; font-size:13px;">
              <label style="display:block; margin-bottom:4px; font-weight:600;">Texto (Nombre / Vía / Solar):</label>
              <input id="swal-txt-val" class="swal2-input" style="margin:0 0 12px 0; width:100%; box-sizing:border-box;" placeholder="Ej: MARIA ROSERO o CALLE SIN NOMBRE" autofocus>
              <label style="display:block; margin-bottom:4px; font-weight:600;">Ángulo de Rotación (txtangle ° — auto-detectado paralelo):</label>
              <input id="swal-txt-ang" type="number" step="0.5" class="swal2-input" style="margin:0; width:100%; box-sizing:border-box;" value="${autoParallelAngle}" min="-180" max="180">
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

      if (activeTool === 'select' && selCount > 0 && !e.originalEvent?.shiftKey) {
        // Si el usuario seleccionó un punto/vértice/polígono con el cuadro y hace clic izquierdo sobre un vértice o punto seleccionado, abrir su menú contextual (copiar coordenadas, mover, eliminar)
        if (map && e.latlng) {
          const clickPt = map.latLngToContainerPoint(e.latlng);
          let bestHit = null;
          let minD = 15;
          const testVertex = (ll, hitMeta) => {
            if (!ll || ll.length < 2) return;
            const pt = map.latLngToContainerPoint(L.latLng(ll[0], ll[1]));
            const d = clickPt.distanceTo(pt);
            if (d <= minD) {
              minD = d;
              bestHit = { ...hitMeta, latLng: ll };
            }
          };
          for (const ti of selSets.texts) {
            const tf = textoFeatures[ti];
            if (tf) testVertex(tf._latLng || coordToLatLng(tf.geometry?.coordinates), { scope: 'local', kind: 'texts', idx: ti });
          }
          for (const pi of selSets.polygons) {
            const pf = prediosPolygons[pi];
            if (pf) poligonoAnillosLatLng(pf).forEach(r => r.forEach(ll => testVertex(ll, { scope: 'local', kind: 'polygons', idx: pi })));
          }
          for (const li of selSets.lines) {
            const lf = linderosLines[li];
            if (lf) lineaPartesLatLng(lf).forEach(part => part.forEach(ll => testVertex(ll, { scope: 'local', kind: 'lines', idx: li })));
          }
          for (const x of selSets.ext) {
            const g = geomPartesLatLng(x.feature?.geometry);
            g.points.forEach(ll => testVertex(ll, { scope: 'ext', layer: x.layer, feature: x.feature }));
            g.lines.forEach(part => part.forEach(ll => testVertex(ll, { scope: 'ext', layer: x.layer, feature: x.feature })));
            g.rings.forEach(r => r.forEach(ll => testVertex(ll, { scope: 'ext', layer: x.layer, feature: x.feature })));
          }
          if (bestHit) {
            const cx = Math.min((window.innerWidth || 1200) - 270, Math.max(12, e.originalEvent?.clientX ?? 320));
            const cy = Math.min((window.innerHeight || 800) - 240, Math.max(12, e.originalEvent?.clientY ?? 220));
            setQgisSelContextMenu({ x: cx, y: cy, ...bestHit });
            return;
          }
        }
        setQgisSelContextMenu(null);
        clearMultiSel();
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
    const rawLL = e.target.getLatLng();
    const snappedPair = snapEnabled
      ? findMagneticSnap([rawLL.lat, rawLL.lng], map, snapContextRef.current, 12).latLng
      : [rawLL.lat, rawLL.lng];
    pushHistory();
    const updatedLines = [...linderosLines];
    const targetLine = updatedLines[lineIdx];
    if (targetLine && targetLine.geometry) {
      const coords = [...targetLine.geometry.coordinates];
      const isUtm = coords[vertIdx] && (Math.abs(coords[vertIdx][0]) > 180 || Math.abs(coords[vertIdx][1]) > 90);
      coords[vertIdx] = isUtm
        ? proj4('EPSG:4326', 'EPSG:32717', [snappedPair[1], snappedPair[0]])
        : [snappedPair[1], snappedPair[0]];
      updatedLines[lineIdx] = { ...targetLine, _cachedLatLngs: null, geometry: { ...targetLine.geometry, coordinates: coords } };
      if (onUpdateLines) onUpdateLines(updatedLines);
    }
  }, [linderosLines, onUpdateLines, pushHistory, snapEnabled, map]);

  const handleInsertLineVertex = useCallback((lineIdx, insertIdx, latlngObj) => {
    const targetLine = linderosLines[lineIdx];
    if (!targetLine?.geometry?.coordinates) return;
    pushHistory();
    const coords = [...targetLine.geometry.coordinates];
    const isUtm = coords[0] && (Math.abs(coords[0][0]) > 180 || Math.abs(coords[0][1]) > 90);
    const newCoord = isUtm
      ? proj4('EPSG:4326', 'EPSG:32717', [latlngObj.lng, latlngObj.lat])
      : [latlngObj.lng, latlngObj.lat];
    coords.splice(insertIdx, 0, newCoord);
    const updatedLines = [...linderosLines];
    updatedLines[lineIdx] = { ...targetLine, _cachedLatLngs: null, geometry: { ...targetLine.geometry, coordinates: coords } };
    if (onUpdateLines) onUpdateLines(updatedLines);
  }, [linderosLines, onUpdateLines, pushHistory]);

  const handleDeleteLineVertex = useCallback((lineIdx, vertIdx) => {
    const targetLine = linderosLines[lineIdx];
    if (!targetLine?.geometry?.coordinates) return;
    if (targetLine.geometry.coordinates.length <= 2) {
      Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: 'Una línea necesita al menos 2 vértices', showConfirmButton: false, timer: 1800 });
      return;
    }
    pushHistory();
    const coords = targetLine.geometry.coordinates.filter((_, i) => i !== vertIdx);
    const updatedLines = [...linderosLines];
    updatedLines[lineIdx] = { ...targetLine, _cachedLatLngs: null, geometry: { ...targetLine.geometry, coordinates: coords } };
    if (onUpdateLines) onUpdateLines(updatedLines);
  }, [linderosLines, onUpdateLines, pushHistory]);

  const handleUpdatePolygonStyle = useCallback((polyIdx, styleUpdates) => {
    const pf = prediosPolygons[polyIdx];
    if (!pf || !onUpdatePredios) return;
    pushHistory();
    const updated = [...prediosPolygons];
    updated[polyIdx] = { ...pf, _style: { ...(pf._style || {}), ...styleUpdates } };
    onUpdatePredios(updated);
  }, [prediosPolygons, onUpdatePredios, pushHistory]);

  // Guardar / Abrir Proyectos Completos en PostgreSQL (catastro.qgis_proyecto + catastro.texto)
  const handleSaveProjectToDB = async () => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    const { value: projName, isConfirmed } = await Swal.fire({
      title: '☁️ Guardar Proyecto QGIS en Base de Datos',
      input: 'text',
      inputLabel: 'Nombre del Proyecto QGIS (compartido en tu empresa):',
      inputValue: layerName || 'Proyecto Linderos',
      showCancelButton: true,
      confirmButtonText: 'Guardar en PostGIS',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#16a34a',
      inputValidator: (v) => (!v || !v.trim() ? 'Escribe un nombre para el proyecto' : null)
    });
    if (!isConfirmed || !projName) return;

    try {
      // Sincronizar también textos en catastro.texto
      if (onSaveLayer) {
        try { await onSaveLayer(); } catch (e) { console.warn('Aviso guardando textos:', e); }
      }
      const cleanLines = linderosLines.map(({ _cachedLatLngs, ...rest }) => rest);
      const cleanPolys = prediosPolygons.map(({ _cachedLatLngs, ...rest }) => rest);

      const res = await fetch(`${API_URL}/api/qgis-proyectos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          id: activeDbProjectId,
          nombre: projName.trim(),
          empresa_id: activeEmpresaId,
          proyecto_id: activeProyectoId,
          lineas: cleanLines,
          poligonos: cleanPolys,
          config_simbologia: { textFontScale, hideTextPoints }
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'No se pudo guardar en PostgreSQL');
      }
      const saved = await res.json();
      setActiveDbProjectId(saved.id);
      if (onChangeLayerName) onChangeLayerName(saved.nombre);
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', titleText: `Proyecto "${saved.nombre}" guardado en PostGIS`, showConfirmButton: false, timer: 2400 });
    } catch (err) {
      Swal.fire('Error', err.message || 'No se pudo guardar el proyecto en BD.', 'error');
    }
  };

  const handleLoadProjectFromDB = async () => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    try {
      const params = new URLSearchParams();
      if (activeEmpresaId) params.set('empresa_id', activeEmpresaId);
      if (activeProyectoId) params.set('proyecto_id', activeProyectoId);
      const res = await fetch(`${API_URL}/api/qgis-proyectos?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('No se pudo consultar la lista de proyectos QGIS.');
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) {
        Swal.fire('Sin proyectos guardados', 'Aún no hay proyectos QGIS guardados en Base de Datos para tu empresa. Usa "Guardar Proyecto en BD" primero.', 'info');
        return;
      }

      const optsHtml = list.map(p => {
        const fecha = p.fecha_modificacion ? new Date(p.fecha_modificacion).toLocaleString('es-EC') : '';
        return `<option value="${p.id}">${escapeHtml(p.nombre)} — ${p.total_poligonos} pol., ${p.total_lineas} lín. (${escapeHtml(p.autor)} · ${escapeHtml(fecha)})</option>`;
      }).join('');

      const { value: chosenId, isConfirmed } = await Swal.fire({
        title: '📂 Abrir Proyecto QGIS desde PostGIS',
        html: `
          <div style="text-align:left; font-size:13px;">
            <label style="display:block; font-weight:700; margin-bottom:6px;">Selecciona un proyecto guardado:</label>
            <select id="swal-qgis-db-proj" class="swal2-input" style="width:100%; margin:0; height:40px; font-size:12.5px;">
              ${optsHtml}
            </select>
          </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Abrir Proyecto',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#2563eb',
        preConfirm: () => document.getElementById('swal-qgis-db-proj')?.value
      });
      if (!isConfirmed || !chosenId) return;

      const detRes = await fetch(`${API_URL}/api/qgis-proyectos/${chosenId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!detRes.ok) throw new Error('No se pudo descargar el proyecto QGIS.');
      const det = await detRes.json();

      pushHistory();
      if (onUpdateLines) onUpdateLines(det.lineas || []);
      if (onUpdatePredios) onUpdatePredios(det.poligonos || []);
      if (det.config_simbologia?.textFontScale) setTextFontScale(det.config_simbologia.textFontScale);
      if (det.config_simbologia?.hideTextPoints !== undefined) setHideTextPoints(det.config_simbologia.hideTextPoints);
      setActiveDbProjectId(det.id);
      if (onChangeLayerName && det.nombre) onChangeLayerName(det.nombre);

      const sample = [];
      (det.poligonos || []).slice(0, 30).forEach(p => {
        const r = p.geometry?.type === 'Polygon' ? p.geometry.coordinates?.[0] : p.geometry?.coordinates?.[0]?.[0];
        if (r?.[0]) sample.push(coordToLatLng(r[0]));
      });
      (det.lineas || []).slice(0, 30).forEach(l => {
        if (l.geometry?.coordinates?.[0]) sample.push(coordToLatLng(l.geometry.coordinates[0]));
      });
      if (sample.length > 0 && map) {
        map.fitBounds(L.latLngBounds(sample), { padding: [50, 50], maxZoom: 18 });
      }
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', titleText: `Proyecto "${det.nombre}" cargado`, showConfirmButton: false, timer: 2200 });
    } catch (err) {
      Swal.fire('Error', err.message || 'No se pudo cargar el proyecto.', 'error');
    }
  };

  const handleExportQgisModal = async () => {
    const { isConfirmed, isDenied } = await Swal.fire({
      title: '📥 Exportar Espacio de Trabajo QGIS',
      text: `Se exportarán ${prediosPolygons.length} polígono(s), ${linderosLines.length} línea(s) y ${textoFeatures.length} texto(s) en coordenadas UTM Zona 17S (EPSG:32717).`,
      icon: 'question',
      showDenyButton: true,
      showCancelButton: true,
      confirmButtonText: '📁 Shapefile (.zip con txtangle)',
      denyButtonText: '📐 AutoCAD (.dxf con textos rotados)',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#16a34a',
      denyButtonColor: '#ea580c'
    });
    try {
      if (isConfirmed) {
        await exportQgisToShapefileZip({ polygons: prediosPolygons, lines: linderosLines, texts: textoFeatures, layerName });
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Shapefile (.zip) descargado en UTM 17S', showConfirmButton: false, timer: 2200 });
      } else if (isDenied) {
        exportQgisToDXF({ polygons: prediosPolygons, lines: linderosLines, texts: textoFeatures, layerName });
        Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Archivo CAD (.dxf) descargado en UTM 17S', showConfirmButton: false, timer: 2200 });
      }
    } catch (err) {
      Swal.fire('Aviso', err.message || 'No se pudo exportar.', 'warning');
    }
  };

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

  // Acercar el mapa a un polígono, texto o línea de la tabla local y seleccionarlo
  const handleZoomToElement = (kind, idx) => {
    if (!map) return;
    if (kind === 'text') {
      const tf = textoFeatures[idx];
      const coords = tf?.geometry?.coordinates;
      if (!coords || coords.length < 2) return;
      const latLng = tf._latLng || coordToLatLng(coords);
      map.setView(latLng, Math.max(map.getZoom(), 19));
    } else if (kind === 'polygon') {
      const pf = prediosPolygons[idx];
      const ring = pf?.geometry?.type === 'Polygon' ? pf.geometry.coordinates?.[0] : pf?.geometry?.coordinates?.[0]?.[0];
      if (!ring?.length) return;
      const pts = ring.map(coordToLatLng);
      map.fitBounds(L.latLngBounds(pts), { padding: [60, 60], maxZoom: 19 });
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

  const handleApplyBulkTextStyle = (opts) => {
    const porSeleccion = bulkScope === 'selection';
    const bounds = !porSeleccion && opts.onlyVisible && map ? map.getBounds() : null;
    const { updated, cambiados } = aplicarEstiloTextos(textoFeatures, opts, bounds, porSeleccion ? selSets.texts : null);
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
    const sel = moveSelOnly && localSelCount > 0 ? selSets : null;
    pushHistory();

    const shiftCoord = (c) => {
      const isUtm = Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90;
      if (isUtm) {
        const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
        return [pt[0] + deltaLng, pt[1] + deltaLat];
      }
      return [c[0] + deltaLng, c[1] + deltaLat];
    };
    // Recorre cualquier anidamiento (LineString, MultiLineString, Polygon, MultiPolygon)
    const shiftDeep = (c) => (typeof c[0] === 'number' ? shiftCoord(c) : c.map(shiftDeep));

    if (onUpdateTexts && (!sel || sel.texts.size > 0)) {
      onUpdateTexts(textoFeatures.map((tf, i) => {
        if (!tf.geometry?.coordinates || (sel && !sel.texts.has(i))) return tf;
        const moved = shiftCoord(tf.geometry.coordinates);
        return { ...tf, _latLng: [moved[1], moved[0]], geometry: { ...tf.geometry, coordinates: moved } };
      }));
    }

    if (onUpdateLines && (!sel || sel.lines.size > 0)) {
      onUpdateLines(linderosLines.map((lf, i) => {
        if (!lf.geometry?.coordinates || (sel && !sel.lines.has(i))) return lf;
        return { ...lf, _cachedLatLngs: null, geometry: { ...lf.geometry, coordinates: shiftDeep(lf.geometry.coordinates) } };
      }));
    }

    if (prediosPolygons && onUpdatePredios && (!sel || sel.polygons.size > 0)) {
      onUpdatePredios(prediosPolygons.map((pf, i) => {
        if (!pf.geometry?.coordinates || (sel && !sel.polygons.has(i))) return pf;
        return { ...pf, _cachedLatLngs: null, geometry: { ...pf.geometry, coordinates: shiftDeep(pf.geometry.coordinates) } };
      }));
    }

    setBaseOrigin(null);
    setMoveSelOnly(false);
    setActiveTool('select');
    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: sel ? `${localSelCount} elemento(s) desplazado(s)` : 'Elementos desplazados', showConfirmButton: false, timer: 1800 });
  };

  // Abrir menú contextual flotante sobre elemento ya seleccionado (p. ej. tras cuadro de selección)
  const openQgisSelMenu = useCallback((clickPos, meta) => {
    const rawX = clickPos?.x ?? 320;
    const rawY = clickPos?.y ?? 220;
    const x = Math.min((window.innerWidth || 1200) - 270, Math.max(12, rawX));
    const y = Math.min((window.innerHeight || 800) - 240, Math.max(12, rawY));
    let latLng = meta.latLng || null;
    if (!latLng && map && clickPos?.latlng) {
      latLng = [clickPos.latlng.lat, clickPos.latlng.lng];
    }
    if (!latLng) {
      if (meta.scope === 'local') {
        if (meta.kind === 'texts' && textoFeatures[meta.idx]) {
          const tf = textoFeatures[meta.idx];
          latLng = tf._latLng || coordToLatLng(tf.geometry?.coordinates);
        } else if (meta.kind === 'polygons' && prediosPolygons[meta.idx]) {
          const r = poligonoAnillosLatLng(prediosPolygons[meta.idx])[0];
          if (r?.length) latLng = r[0];
        } else if (meta.kind === 'lines' && linderosLines[meta.idx]) {
          const p = lineaPartesLatLng(linderosLines[meta.idx])[0];
          if (p?.length) latLng = p[0];
        }
      } else if (meta.scope === 'ext' && meta.feature?.geometry) {
        const g = geomPartesLatLng(meta.feature.geometry);
        latLng = g.points[0] || g.lines[0]?.[0] || g.rings[0]?.[0] || null;
      }
    }
    setQgisSelContextMenu({ x, y, ...meta, latLng });
  }, [map, textoFeatures, prediosPolygons, linderosLines]);

  // Seleccionar con clic (Shift suma o quita de la selección; clic izquierdo sobre elemento ya seleccionado abre menú contextual)
  const seleccionarElemento = (kind, idx, additive, clickPos = null) => {
    if (!additive && clickPos && multiSelRef.current[kind]?.includes(idx)) {
      openQgisSelMenu(clickPos, { scope: 'local', kind, idx });
      return;
    }
    setQgisSelContextMenu(null);
    setSelectedElement(null);
    setMultiSel(prev => {
      if (!additive) return { ...SEL_VACIA, [kind]: [idx] };
      const list = prev[kind];
      return { ...prev, [kind]: list.includes(idx) ? list.filter(i => i !== idx) : [...list, idx] };
    });
  };

  // Supr / Eliminar: lo local se borra ya; lo de la BD lo marca el Geoportal para baja y se aplica
  // al guardar la edición. Ctrl+Z deshace ambos ("Descartar cambios" también revierte las bajas).
  const handleDeleteSelection = () => {
    if (selCount === 0) return;
    const n = localSelCount;
    // pushHistory guarda el estado de este render (antes del borrado), así que puede ir al final
    const marcados = (selSets.ext.length > 0 && onDeleteExternal) ? (onDeleteExternal(selSets.ext) || 0) : 0;
    if (n > 0 || marcados > 0) pushHistory();
    if (n > 0) {
      if (selSets.texts.size && onUpdateTexts) onUpdateTexts(textoFeatures.filter((_, i) => !selSets.texts.has(i)));
      if (selSets.lines.size && onUpdateLines) onUpdateLines(linderosLines.filter((_, i) => !selSets.lines.has(i)));
      if (selSets.polygons.size && onUpdatePredios) onUpdatePredios(prediosPolygons.filter((_, i) => !selSets.polygons.has(i)));
    }
    setMultiSel(SEL_VACIA);
    setSelectedElement(null);
    if (n > 0) {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `${n} elemento(s) eliminado(s) · Ctrl+Z para deshacer`, showConfirmButton: false, timer: 2200 });
    }
  };

  const handleStartMoveSelection = () => {
    setMoveSelOnly(true);
    setActiveTool('base_point');
    setBaseOrigin(null);
    setSelectedElement(null);
    Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: `Mover ${localSelCount} elemento(s): 1. clic en el punto base`, showConfirmButton: false, timer: 2200 });
  };

  selKeyRef.current = { count: selCount, clear: clearMultiSel, remove: handleDeleteSelection };

  // Al pasar a "Vértices" con algo ya seleccionado: abrir la edición de ese elemento.
  // Prioridad: polígono local, línea local, predio de la BD (o el predio de un lindero/vértice de la BD).
  const editarVerticesDeSeleccion = () => {
    const sel = multiSelRef.current;
    if (sel.polygons.length > 0) {
      const idx = sel.polygons[0];
      setQgisSelContextMenu(null); setMultiSel(SEL_VACIA);
      setSelectedElement({ type: 'polygon', index: idx });
      return true;
    }
    if (sel.lines.length > 0) {
      const idx = sel.lines[0];
      setQgisSelContextMenu(null); setMultiSel(SEL_VACIA);
      setSelectedElement({ type: 'line', index: idx });
      return true;
    }
    if (onEditExternalPredio && sel.ext.length > 0) {
      let predio = sel.ext.find(x => x.layer === 'predios')?.feature || null;
      if (!predio) {
        const hijo = sel.ext.find(x => x.layer === 'lineas' || x.layer === 'vertices');
        const pid = hijo?.feature?.properties?.predio_id;
        const capa = externalSelectable.find(l => l.key === 'predios');
        if (pid != null && capa?.features) predio = capa.features.find(f => String(f.properties?.id) === String(pid)) || null;
      }
      if (predio && !predio.properties?.isOffline) {
        setQgisSelContextMenu(null); setMultiSel(SEL_VACIA);
        onEditExternalPredio(predio);
        return true;
      }
    }
    return false;
  };

  // Clic en un elemento de una capa de la BD (lo llama el Geoportal); Shift suma o quita.
  // Si el elemento ya estaba seleccionado (p. ej. con el cuadro de selección) y se da clic izquierdo, abre su menú contextual (sin edición de vértices: eso es la herramienta Vértices).
  const seleccionarExterno = (layer, feature, additive, clickPos = null) => {
    if (!feature) { setQgisSelContextMenu(null); clearMultiSel(); return; } // sin elemento: limpiar (p. ej. al abrir la edición de vértices)
    if (!additive && clickPos && multiSelRef.current.ext.some(x => x.feature === feature)) {
      openQgisSelMenu(clickPos, { scope: 'ext', layer, feature });
      return;
    }
    setQgisSelContextMenu(null);
    setSelectedElement(null);
    setMultiSel(prev => {
      if (!additive) return { ...SEL_VACIA, ext: [{ layer, feature }] };
      const ya = prev.ext.some(x => x.feature === feature);
      return { ...prev, ext: ya ? prev.ext.filter(x => x.feature !== feature) : [...prev.ext, { layer, feature }] };
    });
  };
  if (selectFeatureRef) selectFeatureRef.current = isEditing && !hideFloatingBar ? seleccionarExterno : null;

  const extResumen = (() => {
    if (selSets.ext.length === 0) return [];
    const counts = {};
    selSets.ext.forEach(x => { counts[x.layer] = (counts[x.layer] || 0) + 1; });
    return externalSelectable.filter(l => counts[l.key]).map(l => `${counts[l.key]} ${counts[l.key] === 1 ? l.singular : l.plural}`);
  })();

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

  // Rectángulo de selección: toca = seleccionado (como QGIS)
  runBoxSelectRef.current = (bounds, additive) => {
    const b = boundsPlano(bounds);
    const texts = [];
    if (showTexts) {
      for (let i = 0; i < allPreparedTexts.length; i++) {
        const ll = allPreparedTexts[i].latLng;
        if (ll[0] >= b.s && ll[0] <= b.n && ll[1] >= b.w && ll[1] <= b.e) texts.push(allPreparedTexts[i].idx);
      }
    }
    const lines = [];
    if (showLinderos) linderosLines.forEach((lf, i) => { if (lineaTocaRect(b, lineaPartesLatLng(lf))) lines.push(i); });
    const polygons = [];
    prediosPolygons.forEach((pf, i) => { if (!pf._style?.sinSimbologia && poligonoTocaRect(b, poligonoAnillosLatLng(pf))) polygons.push(i); });
    const ext = [];
    externalSelectable.forEach(l => {
      for (const f of l.features || []) {
        if (f?.geometry && geomTocaRect(b, f.geometry)) ext.push({ layer: l.key, feature: f });
      }
    });
    setSelectedElement(null);
    setMultiSel(prev => additive
      ? {
          texts: [...new Set([...prev.texts, ...texts])],
          lines: [...new Set([...prev.lines, ...lines])],
          polygons: [...new Set([...prev.polygons, ...polygons])],
          ext: [...prev.ext, ...ext.filter(x => !prev.ext.some(y => y.feature === x.feature))],
        }
      : { texts, lines, polygons, ext });
  };

  // Con "Mover": arrastrar con el botón izquierdo dibuja el rectángulo en vez de desplazar el mapa.
  // El mapa se desplaza con la herramienta "Desplazar", con el botón central o en pantallas táctiles.
  useEffect(() => {
    if (!map || !isEditing || hideFloatingBar) return;
    const container = map.getContainer();
    const onDown = (e) => {
      if (activeToolRef.current !== 'select' || e.button !== 0 || e.pointerType === 'touch') return;
      const t = e.target;
      if (!t?.closest || !t.closest('.leaflet-map-pane') || t.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-tooltip')) return;
      const rect = container.getBoundingClientRect();
      const x0 = e.clientX - rect.left;
      const y0 = e.clientY - rect.top;
      let x1 = x0, y1 = y0, box = null;
      const reactivarArrastre = !!map.dragging?.enabled();
      if (reactivarArrastre) map.dragging.disable();

      const onMove = (mv) => {
        x1 = mv.clientX - rect.left;
        y1 = mv.clientY - rect.top;
        if (!box) {
          if (Math.abs(x1 - x0) < 5 && Math.abs(y1 - y0) < 5) return;
          box = L.DomUtil.create('div', 'qgis-select-box', container);
          L.DomUtil.disableTextSelection();
        }
        box.style.left = `${Math.min(x0, x1)}px`;
        box.style.top = `${Math.min(y0, y1)}px`;
        box.style.width = `${Math.abs(x1 - x0)}px`;
        box.style.height = `${Math.abs(y1 - y0)}px`;
        box.classList.toggle('additive', mv.shiftKey);
      };
      const onUp = (up) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (reactivarArrastre) map.dragging.enable();
        if (!box) return;
        box.remove();
        L.DomUtil.enableTextSelection();
        // El clic que sigue al arrastre no debe abrir popups ni limpiar la selección
        const tragarClic = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        container.addEventListener('click', tragarClic, true);
        setTimeout(() => container.removeEventListener('click', tragarClic, true), 80);
        if (up.type === 'pointercancel') return;
        const bounds = L.latLngBounds(
          map.containerPointToLatLng([Math.min(x0, x1), Math.max(y0, y1)]),
          map.containerPointToLatLng([Math.max(x0, x1), Math.min(y0, y1)])
        );
        runBoxSelectRef.current(bounds, up.shiftKey || e.shiftKey);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };
    container.addEventListener('pointerdown', onDown, true);
    return () => container.removeEventListener('pointerdown', onDown, true);
  }, [map, isEditing, hideFloatingBar]);

  // Shift + arrastrar suma a la selección: apagar el zoom por rectángulo de Leaflet mientras tanto
  useEffect(() => {
    if (!map?.boxZoom || !isEditing || hideFloatingBar || activeTool !== 'select') return;
    const estaba = map.boxZoom.enabled();
    map.boxZoom.disable();
    return () => { if (estaba) map.boxZoom.enable(); };
  }, [map, isEditing, hideFloatingBar, activeTool]);

  const selHighlight = useMemo(() => {
    if (!isEditing || selCount === 0) return null;
    const textPts = [];
    for (const i of selSets.texts) {
      if (textPts.length >= 3000) break;
      const tf = textoFeatures[i];
      const ll = tf?._latLng || (tf?.geometry?.coordinates ? coordToLatLng(tf.geometry.coordinates) : null);
      if (ll) textPts.push(ll);
    }
    const lineParts = [];
    for (const i of selSets.lines) {
      if (lineParts.length >= 1500) break;
      lineParts.push(...lineaPartesLatLng(linderosLines[i]));
    }
    for (const i of selSets.polygons) {
      if (lineParts.length >= 1500) break;
      poligonoAnillosLatLng(prediosPolygons[i]).forEach(r => { if (r.length > 2) lineParts.push([...r, r[0]]); });
    }
    const extPts = [];
    for (const x of selSets.ext) {
      if (lineParts.length >= 3000 || extPts.length >= 3000) break;
      const g = geomPartesLatLng(x.feature?.geometry);
      extPts.push(...g.points);
      lineParts.push(...g.lines);
      g.rings.forEach(r => { if (r.length > 2) lineParts.push([...r, r[0]]); });
    }
    return { textPts, lineParts, extPts };
  }, [isEditing, selCount, selSets, textoFeatures, linderosLines, prediosPolygons]);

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

      {/* 1. BARRA DE EDICIÓN: vertical a la izquierda, plegable a solo iconos */}
      {isEditing && !hideFloatingBar && (
        <div
          ref={barRef}
          className={`qgis-compact-bar editing-on qgis-vbar ${barCollapsed ? 'collapsed' : ''}`}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          onDoubleClick={e => e.stopPropagation()}
        >
          <div className="qgis-vbar-tools">
            <div className="qgis-vbar-head">
              <span className="qgis-btn-label" style={{ display: 'flex', alignItems: 'center', gap: '5px', flex: 1 }}><Edit3 size={12} /> Edición</span>
              <button
                onClick={toggleBarCollapsed}
                className="qgis-vbar-icon"
                title={barCollapsed ? 'Mostrar los nombres' : 'Plegar: solo iconos'}
                aria-label={barCollapsed ? 'Desplegar la barra de edición' : 'Plegar la barra de edición'}
              >
                {barCollapsed ? <ChevronsRight size={14} /> : <ChevronsLeft size={14} />}
              </button>
              <button
                onClick={onCloseBar || onToggleEditing}
                className="qgis-vbar-icon"
                title="Terminar la edición"
                aria-label="Terminar la edición"
              >
                <X size={14} />
              </button>
            </div>

            {/* Herramientas de edición */}
            <button onClick={() => { setActiveTool('pan'); setDrawBuffer([]); setBaseOrigin(null); setMoveSelOnly(false); }} className={`qgis-bar-btn ${activeTool === 'pan' ? 'active' : ''}`} title="Desplazar el mapa arrastrando (también con el botón central del mouse)">
              <Hand size={13} /> <span className="qgis-btn-label">Desplazar</span>
            </button>
            <button onClick={() => { setActiveTool('select'); setDrawBuffer([]); setBaseOrigin(null); setMoveSelOnly(false); }} className={`qgis-bar-btn ${activeTool === 'select' ? 'active' : ''}`} title="Selección: clic en un elemento de cualquier capa visible o arrastra un rectángulo para seleccionar varios (Shift suma). Doble clic edita los vértices de un polígono.">
              <MousePointer2 size={13} /> <span className="qgis-btn-label">Selección</span>
            </button>
            <button
              onClick={() => {
                const next = activeTool === 'edit_vertex' ? 'select' : 'edit_vertex';
                setActiveTool(next);
                setDrawBuffer([]);
                setBaseOrigin(null);
                // Si ya hay algo seleccionado, editar eso directamente (sin pedir otro clic)
                if (next === 'edit_vertex' && !editarVerticesDeSeleccion()) {
                  Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Clic en un predio, polígono o línea para editar sus vértices', showConfirmButton: false, timer: 2200 });
                }
              }}
              className={`qgis-bar-btn ${activeTool === 'edit_vertex' ? 'active' : ''}`}
              title="Editar vértices: arrastra un vértice para moverlo, el punto medio para insertar uno nuevo y clic derecho para eliminarlo"
            >
              <MousePointerClick size={13} /> <span className="qgis-btn-label">Vértices</span>
            </button>
            <button onClick={() => { setActiveTool(activeTool === 'draw_line' ? 'select' : 'draw_line'); setDrawBuffer([]); }} className={`qgis-bar-btn ${activeTool === 'draw_line' ? 'active' : ''}`} title="Dibujar una línea (lindero)">
              <Minus size={13} /> <span className="qgis-btn-label">Línea</span>
            </button>
            <button onClick={() => { setActiveTool(activeTool === 'add_text' ? 'select' : 'add_text'); setDrawBuffer([]); }} className={`qgis-bar-btn ${activeTool === 'add_text' ? 'active' : ''}`} title="Agregar un texto en el mapa">
              <Type size={13} /> <span className="qgis-btn-label">Texto</span>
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
              <Hexagon size={13} /> <span className="qgis-btn-label">Polígono</span>
            </button>

            <button
              onClick={() => setSnapEnabled(s => !s)}
              className={`qgis-bar-btn ${snapEnabled ? 'active' : ''}`}
              style={snapEnabled ? { background: 'rgba(22, 163, 74, 0.14)', color: '#15803d', borderColor: 'rgba(22, 163, 74, 0.4)', fontWeight: 700 } : undefined}
              title="Imán Magnético (Snapping) hacia vértices y linderos de todas las capas visibles"
            >
              <Magnet size={13} /> <span className="qgis-btn-label">Imán</span>
            </button>

            <span className="qgis-sep" style={{ width: '1px', alignSelf: 'stretch', background: 'var(--card-border, rgba(0,0,0,0.12))', margin: '0 2px' }} />

            <div className="qgis-dock-row">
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
            </div>

            <button
              onClick={handleSaveToIndexedDB}
              className="qgis-bar-btn"
              style={{ color: '#ffffff', borderColor: '#15803d', background: '#16a34a', fontWeight: 700 }}
              title="Guardar los cambios"
            >
              <Save size={13} /> <span className="qgis-btn-label">Guardar</span>
            </button>

            {/* Menú con el resto de opciones */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowMoreMenu(v => !v)}
                className={`qgis-bar-btn ${showMoreMenu ? 'active' : ''}`}
                title="Más opciones"
              >
                <MoreHorizontal size={13} /> <span className="qgis-btn-label">Más</span>
              </button>
              {showMoreMenu && (
                <div
                  className="qgis-themed-card"
                  style={{ position: 'absolute', bottom: 0, left: 'calc(100% + 10px)', zIndex: 1200, minWidth: '230px', borderRadius: '10px', padding: '6px', display: 'flex', flexDirection: 'column', gap: '2px', boxShadow: '0 10px 30px rgba(0,0,0,0.25)' }}
                >
                  {[
                    { icon: <Upload size={14} />, label: 'Subir Shapefile (.zip) o GeoJSON', onClick: () => fileInputRef.current?.click() },
                    onOpenServerLayersPicker && { icon: <FolderOpen size={14} />, label: 'Cargar capas ya subidas / SQL', onClick: onOpenServerLayersPicker },
                    { icon: <Database size={14} />, label: 'Guardar proyecto completo en BD', onClick: handleSaveProjectToDB },
                    { icon: <FolderOpen size={14} />, label: 'Abrir proyecto QGIS desde BD', onClick: handleLoadProjectFromDB },
                    { icon: <Download size={14} />, label: 'Exportar a Shapefile (.zip) o CAD (.dxf)', onClick: handleExportQgisModal },
                    { icon: <Table2 size={14} />, label: `Tabla de atributos (${prediosPolygons.length + linderosLines.length + textoFeatures.length})`, onClick: () => setShowLinderosTable(!showLinderosTable) },
                    textoFeatures.length > 0 && { icon: <Palette size={14} />, label: 'Estilo de todos los textos', onClick: () => { setBulkScope('all'); setShowBulkTextStyle(true); setSelectedElement(null); } },
                    {
                      icon: <Move size={14} />, label: 'Mover todo con punto base', onClick: () => {
                        setMoveSelOnly(false);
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
          </div>
        </div>
      )}

      {/* 1B. AVISOS CONTEXTUALES (selección, punto base, terminar dibujo): franja arriba al centro */}
      {isEditing && !hideFloatingBar && (
        (selCount > 0 || activeTool === 'base_point' || needsZoomForDrag || ((activeTool === 'draw_line' || activeTool === 'draw_poly') && drawBuffer.length > 0)) && (
          <div
            ref={ctxBarRef}
            className="qgis-compact-bar editing-on"
            onPointerDown={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            style={{ position: 'absolute', top: '16px', left: '50%', transform: 'translateX(-50%)', zIndex: 1000, borderRadius: '10px', padding: '5px 8px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', maxWidth: 'calc(100% - 480px)', fontFamily: "'Inter', sans-serif", userSelect: 'none' }}
          >
            {activeTool === 'base_point' && (
              <button onClick={() => { setActiveTool('select'); setBaseOrigin(null); setMoveSelOnly(false); }} className="qgis-bar-btn active" title="Cancelar mover con punto base">
                <Move size={12} /> {moveSelOnly ? `Mover selección (${localSelCount}): ` : ''}{baseOrigin ? 'Clic en el destino...' : 'Clic en el punto base...'} <X size={11} />
              </button>
            )}
            {selCount > 0 && activeTool !== 'base_point' && (
              <>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#b45309', padding: '0 2px' }}>
                  {selCount} seleccionado(s)
                </span>
                <span style={{ fontSize: '10.5px', color: 'var(--text-muted, #64748b)', paddingRight: '2px' }}>
                  {[
                    selSets.texts.size && `${selSets.texts.size} texto(s)`,
                    selSets.lines.size && `${selSets.lines.size} línea(s)`,
                    selSets.polygons.size && `${selSets.polygons.size} polígono(s)`,
                    ...extResumen,
                  ].filter(Boolean).join(' · ')}
                </span>
                {selSets.texts.size > 0 && (
                  <button onClick={() => { setBulkScope('selection'); setShowBulkTextStyle(true); setSelectedElement(null); }} className="qgis-bar-btn" title="Cambiar tamaño, color, transparencia o texto de los textos seleccionados">
                    <Palette size={12} /> Estilo
                  </button>
                )}
                {localSelCount > 0 && (
                  <button onClick={handleStartMoveSelection} className="qgis-bar-btn" title="Mover con punto base los elementos locales seleccionados">
                    <Move size={12} /> Mover
                  </button>
                )}
                <button onClick={handleDeleteSelection} className="qgis-bar-btn" style={{ color: '#dc2626' }} title="Eliminar la selección (Supr). Los predios de la BD se dan de baja al guardar la edición.">
                  <Trash2 size={12} /> Eliminar
                </button>
                <button onClick={clearMultiSel} className="qgis-bar-btn" title="Quitar la selección (Esc)">
                  <X size={12} /> Quitar
                </button>
              </>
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
        )
      )}

      {/* 2. CAPA AISLADA DE PREVISUALIZACIÓN CON MOUSE E IMÁN MAGNÉTICO */}
      <QgisDrawRubberband isEditing={isEditing} activeTool={activeTool} drawBuffer={drawBuffer} baseOrigin={baseOrigin} snapEnabled={snapEnabled} snapContextRef={snapContextRef} />

      {/* 3. POLÍGONOS LOCALES CON SIMBOLOGÍA CONFIGURABLE ("Sin Simbología" / "Solo Contorno 0%" / Color) */}
      {preparedPolygons.map(p => {
        if (selectedPolygonData?.idx === p.idx) return null;
        const pStyle = prediosPolygons[p.idx]?._style || {};
        if (pStyle.sinSimbologia) return null;
        const strokeCol = pStyle.color || '#e11d48';
        const fillOp = pStyle.fillOpacity !== undefined ? Number(pStyle.fillOpacity) : 0.35;
        const dashArray = pStyle.dashType === 'dashed' ? '8, 6' : pStyle.dashType === 'dashdot' ? '10, 4, 2, 4' : null;
        return (
          <Polygon
            key={`qp-${p.key}`}
            positions={p.positions}
            pathOptions={{ color: strokeCol, fillColor: strokeCol, fillOpacity: fillOp, weight: pStyle.weight || 2.5, dashArray }}
            eventHandlers={{
              click: (e) => {
                if (!canSelectGeometries) return;
                L.DomEvent.stopPropagation(e);
                if (activeTool === 'select') {
                  seleccionarElemento(
                    'polygons',
                    p.idx,
                    e.originalEvent?.shiftKey,
                    { x: e.originalEvent?.clientX ?? 320, y: e.originalEvent?.clientY ?? 220, latlng: e.latlng }
                  );
                  return;
                }
                setSelectedElement({ type: 'polygon', index: p.idx });
              },
              // Doble clic (Selección): editar los vértices del polígono, como ArcGIS
              dblclick: (e) => {
                if (!isEditing) return;
                L.DomEvent.stopPropagation(e);
                setDrawBuffer([]);
                setQgisSelContextMenu(null);
                setMultiSel(SEL_VACIA);
                setSelectedElement({ type: 'polygon', index: p.idx });
                setActiveTool('edit_vertex');
              }
            }}
          />
        );
      })}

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
          onSelect={(e) => {
            if (activeTool === 'select') {
              seleccionarElemento(
                'texts',
                t.idx,
                e?.originalEvent?.shiftKey,
                { x: e?.originalEvent?.clientX ?? 320, y: e?.originalEvent?.clientY ?? 220, latlng: e?.latlng }
              );
              return;
            }
            setQgisSelContextMenu(null);
            setMultiSel(SEL_VACIA);
            setSelectedElement({ type: 'text', index: t.idx });
          }}
          onDragEnd={(e) => handleTextDrag(t.idx, e)}
        />
      ))}

      {/* 5A. CAPA CANVAS PARA TODAS LAS LÍNEAS LINDERACIÓN */}
      <QgisCanvasLinesLayer
        lines={linderosLines}
        visible={showLinderos}
        isEditing={isEditing}
        selectedLineIdx={selectedElement?.type === 'line' ? selectedElement.index : null}
        onSelectLine={canSelectGeometries ? (idx, e) => {
          // 2.º clic de un doble clic con Selección: editar los vértices de la línea (como ArcGIS)
          if (activeTool === 'select' && (e?.originalEvent?.detail || 0) >= 2) {
            setQgisSelContextMenu(null);
            setMultiSel(SEL_VACIA);
            setSelectedElement({ type: 'line', index: idx });
            setActiveTool('edit_vertex');
            return;
          }
          if (activeTool === 'select') {
            seleccionarElemento(
              'lines',
              idx,
              e?.originalEvent?.shiftKey,
              { x: e?.originalEvent?.clientX ?? 320, y: e?.originalEvent?.clientY ?? 220, latlng: e?.latlng }
            );
            return;
          }
          setQgisSelContextMenu(null);
          setMultiSel(SEL_VACIA);
          setSelectedElement({ type: 'line', index: idx });
        } : null}
      />

      {/* 5A-bis. RESALTADO DE LA SELECCIÓN MÚLTIPLE */}
      {selHighlight && <SelectionHighlight textPts={selHighlight.textPts} lineParts={selHighlight.lineParts} extPts={selHighlight.extPts} />}

      {/* 5B. NODOS EDITABLES SOLO PARA LA LÍNEA SELECCIONADA ACTUALMENTE */}
      {selectedLineData && showLinderos && (
        <SelectedQgisLineEditor
          latLngs={selectedLineData.latLngs}
          style={selectedLineData.style}
          onVertexDragEnd={(vIdx, e) => handleLineVertexDrag(selectedLineData.idx, vIdx, e)}
          onInsertVertex={(insIdx, ll) => handleInsertLineVertex(selectedLineData.idx, insIdx, ll)}
          onDeleteVertex={(vIdx) => handleDeleteLineVertex(selectedLineData.idx, vIdx)}
        />
      )}

      {/* 5b. ESTILO MASIVO DE TEXTOS */}
      {isEditing && showBulkTextStyle && !selectedElement && (bulkScope === 'all' || selSets.texts.size > 0) && (
        <div
          ref={bulkPanelRef}
          className="qgis-themed-card"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
          style={{ position: 'absolute', top: '70px', left: panelLeft, zIndex: 1100, borderRadius: '10px', padding: '12px', width: '270px', maxHeight: 'calc(100% - 160px)', overflowY: 'auto', fontFamily: "'Inter', sans-serif", fontSize: '11px' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))', paddingBottom: '5px' }}>
            <span style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <Type size={14} color="#0284c7" /> {bulkScope === 'selection' ? 'Estilo de los textos seleccionados' : 'Estilo de todos los textos'}
            </span>
            <button onClick={() => setShowBulkTextStyle(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}><X size={14} /></button>
          </div>

          <TextStyleBulkForm
            key={bulkScope}
            soloSeleccion={bulkScope === 'selection'}
            textCount={bulkScope === 'selection' ? selSets.texts.size : textoFeatures.length}
            onApply={handleApplyBulkTextStyle}
          />
          <div style={{ color: 'var(--text-muted, #64748b)', fontSize: '10.5px', marginTop: '6px' }}>Se puede deshacer con Ctrl+Z.</div>
        </div>
      )}

      {/* 6. POPOVER DE SIMBOLOGÍA */}
      {isEditing && selectedElement && (
        <div
          ref={propsPanelRef}
          className="qgis-themed-card"
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          style={{ position: 'absolute', top: '70px', left: panelLeft, zIndex: 1100, borderRadius: '10px', padding: '12px', width: '250px', maxHeight: 'calc(100% - 160px)', overflowY: 'auto', fontFamily: "'Inter', sans-serif" }}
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
                <button
                  type="button"
                  onClick={() => {
                    const tf = textoFeatures[selectedElement.index];
                    const ll = tf?._latLng || (tf?.geometry?.coordinates ? coordToLatLng(tf.geometry.coordinates) : null);
                    const autoAng = computeParallelLineAngle(ll, map, { lines: linderosLines, polygons: prediosPolygons });
                    if (autoAng !== null) {
                      pushHistory();
                      handleUpdateTextAngle(selectedElement.index, autoAng);
                    } else {
                      Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'No hay linderos cercanos para alinear', showConfirmButton: false, timer: 1800 });
                    }
                  }}
                  className="qgis-bar-btn"
                  style={{ width: '100%', justifyContent: 'center', marginTop: '4px', fontSize: '10.5px', color: '#0284c7' }}
                  title="Alinear automáticamente el ángulo paralelo al lindero o polígono más cercano"
                >
                  <Compass size={12} /> Alinear paralelo al lindero
                </button>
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
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginBottom: '3px' }}>Simbología de Polígono:</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '3px', marginBottom: '6px' }}>
                  {[
                    { label: 'Relleno', apply: { sinSimbologia: false, fillOpacity: 0.35 } },
                    { label: 'Solo Borde', apply: { sinSimbologia: false, fillOpacity: 0 } },
                    { label: 'Sin Símbolo', apply: { sinSimbologia: true } }
                  ].map(m => (
                    <button
                      key={m.label}
                      type="button"
                      onClick={() => handleUpdatePolygonStyle(selectedPolygonData.idx, m.apply)}
                      className="qgis-bar-btn"
                      style={{ justifyContent: 'center', fontSize: '10px', padding: '3px 4px' }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="color"
                    value={prediosPolygons[selectedPolygonData.idx]?._style?.color || '#e11d48'}
                    onChange={e => handleUpdatePolygonStyle(selectedPolygonData.idx, { color: e.target.value, sinSimbologia: false })}
                    style={{ width: '28px', height: '22px', border: 'none', background: 'transparent', cursor: 'pointer' }}
                  />
                  <select
                    value={prediosPolygons[selectedPolygonData.idx]?._style?.dashType || 'solid'}
                    onChange={e => handleUpdatePolygonStyle(selectedPolygonData.idx, { dashType: e.target.value })}
                    className="input-dynamic"
                    style={{ flex: 1, padding: '3px 5px', fontSize: '10.5px' }}
                  >
                    <option value="solid">Borde Continuo</option>
                    <option value="dashed">Borde Segmentado</option>
                    <option value="dashdot">Raya-Punto</option>
                  </select>
                </div>
              </div>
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

      {/* 7. MODAL TABLA DE ATRIBUTOS COMPLETA (POLÍGONOS, LINDEROS Y TEXTOS CON BUSCADOR Y PAGINACIÓN) */}
      {showLinderosTable && (() => {
        const q = tableSearch.trim().toLowerCase();
        const combinedRows = [];
        prediosPolygons.forEach((pf, idx) => {
          const name = pf.properties?.nombre || pf.properties?.propietario || `Polígono #${idx + 1}`;
          if (!q || String(name).toLowerCase().includes(q) || 'polígono'.includes(q)) {
            combinedRows.push({ kind: 'polygon', idx, name, item: pf });
          }
        });
        linderosLines.forEach((lf, idx) => {
          const name = lf.properties?.nombre || `Tramo #${idx + 1}`;
          if (!q || String(name).toLowerCase().includes(q) || 'línea'.includes(q)) {
            combinedRows.push({ kind: 'line', idx, name, item: lf });
          }
        });
        textoFeatures.forEach((tf, idx) => {
          const name = tf.properties?.texto || tf._parsedText || '';
          if (!q || String(name).toLowerCase().includes(q) || 'texto'.includes(q)) {
            combinedRows.push({ kind: 'text', idx, name, item: tf });
          }
        });

        const pageSize = 100;
        const totalPages = Math.max(1, Math.ceil(combinedRows.length / pageSize));
        const safePage = Math.min(tablePage, totalPages - 1);
        const pageRows = combinedRows.slice(safePage * pageSize, (safePage + 1) * pageSize);

        return (
          <div
            ref={tablePanelRef}
            className="qgis-themed-card"
            onPointerDown={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
            style={{ position: 'absolute', bottom: '20px', left: panelLeft, zIndex: 1100, borderRadius: '10px', width: '520px', maxWidth: '92vw', maxHeight: '360px', display: 'flex', flexDirection: 'column', fontFamily: "'Inter', sans-serif" }}
          >
            <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div style={{ fontWeight: 700, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Table2 size={15} color="#0284c7" />
                Tabla QGIS ({combinedRows.length} elem. — Pol: {prediosPolygons.length}, Lín: {linderosLines.length}, Txt: {textoFeatures.length})
              </div>
              <button onClick={() => setShowLinderosTable(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}><X size={15} /></button>
            </div>

            <div style={{ padding: '6px 10px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.08))', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="text"
                placeholder="🔍 Buscar polígono, lindero o nombre..."
                value={tableSearch}
                onChange={e => { setTableSearch(e.target.value); setTablePage(0); }}
                className="input-dynamic"
                style={{ flex: 1, padding: '4px 8px', fontSize: '11px' }}
              />
              {totalPages > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', whiteSpace: 'nowrap' }}>
                  <button disabled={safePage === 0} onClick={() => setTablePage(p => Math.max(0, p - 1))} className="qgis-bar-btn" style={{ padding: '2px 6px' }}>◀</button>
                  <span>{safePage + 1}/{totalPages}</span>
                  <button disabled={safePage >= totalPages - 1} onClick={() => setTablePage(p => Math.min(totalPages - 1, p + 1))} className="qgis-bar-btn" style={{ padding: '2px 6px' }}>▶</button>
                </div>
              )}
            </div>

            <div style={{ overflowY: 'auto', padding: '8px 10px', fontSize: '11px' }}>
              {combinedRows.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted, #64748b)', padding: '16px' }}>
                  No se encontraron elementos para mostrar.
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
                    {pageRows.map((row) => {
                      if (row.kind === 'polygon') {
                        return (
                          <tr key={`tbl-p-${row.idx}`} style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.06))' }}>
                            <td style={{ padding: '5px', color: '#e11d48', fontWeight: 600 }}>Polígono</td>
                            <td style={{ padding: '5px' }}>
                              <input type="text" value={row.name} onChange={e => handleUpdatePolygonName(row.idx, e.target.value)} className="input-dynamic" style={{ padding: '2px 5px', fontSize: '10px', width: '130px' }} />
                            </td>
                            <td style={{ padding: '5px' }}>
                              <button
                                type="button"
                                onClick={() => handleUpdatePolygonStyle(row.idx, { fillOpacity: (row.item._style?.fillOpacity ?? 0.35) === 0 ? 0.35 : 0 })}
                                className="qgis-bar-btn"
                                style={{ padding: '2px 6px', fontSize: '9.5px' }}
                              >
                                {(row.item._style?.fillOpacity ?? 0.35) === 0 ? 'Solo Borde' : 'Con Relleno'}
                              </button>
                            </td>
                            <td style={{ padding: '5px', textAlign: 'right' }}>
                              <button onClick={() => handleZoomToElement('polygon', row.idx)} title="Acercar en el mapa" style={{ background: 'transparent', border: 'none', color: '#0284c7', cursor: 'pointer', marginRight: '4px' }}><LocateFixed size={13} /></button>
                              <button onClick={() => { pushHistory(); onUpdatePredios(prediosPolygons.filter((_, i) => i !== row.idx)); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={13} /></button>
                            </td>
                          </tr>
                        );
                      }
                      if (row.kind === 'line') {
                        return (
                          <tr key={`tbl-l-${row.idx}`} style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.06))' }}>
                            <td style={{ padding: '5px', color: '#0284c7', fontWeight: 600 }}>Línea</td>
                            <td style={{ padding: '5px' }}>{row.name}</td>
                            <td style={{ padding: '5px' }}>
                              <select value={row.item._style?.dashType || 'solid'} onChange={e => handleUpdateLineStyle(row.idx, { dashType: e.target.value })} className="input-dynamic" style={{ padding: '2px 4px', fontSize: '10px' }}>
                                <option value="solid">Continua</option>
                                <option value="dashed">Segmentada</option>
                                <option value="dotted">Punteada</option>
                                <option value="dashdot">Raya-Punto</option>
                              </select>
                            </td>
                            <td style={{ padding: '5px', textAlign: 'right' }}>
                              <button onClick={() => handleZoomToElement('line', row.idx)} title="Acercar en el mapa" style={{ background: 'transparent', border: 'none', color: '#0284c7', cursor: 'pointer', marginRight: '4px' }}><LocateFixed size={13} /></button>
                              <button onClick={() => { pushHistory(); onUpdateLines(linderosLines.filter((_, i) => i !== row.idx)); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={13} /></button>
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr key={`tbl-t-${row.idx}`} style={{ borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.06))' }}>
                          <td style={{ padding: '5px', color: '#d97706', fontWeight: 600 }}>Texto</td>
                          <td style={{ padding: '5px' }}>
                            <input type="text" value={row.name} onChange={e => handleUpdateTextString(row.idx, e.target.value)} className="input-dynamic" style={{ padding: '2px 5px', fontSize: '10px', width: '130px' }} />
                          </td>
                          <td style={{ padding: '5px' }}>
                            <input type="number" value={row.item.properties?.txtangle || 0} onChange={e => handleUpdateTextAngle(row.idx, parseFloat(e.target.value))} className="input-dynamic" style={{ padding: '2px 4px', fontSize: '10px', width: '48px' }} />°
                          </td>
                          <td style={{ padding: '5px', textAlign: 'right' }}>
                            <button onClick={() => handleZoomToElement('text', row.idx)} title="Acercar en el mapa" style={{ background: 'transparent', border: 'none', color: '#0284c7', cursor: 'pointer', marginRight: '4px' }}><LocateFixed size={13} /></button>
                            <button onClick={() => { pushHistory(); onUpdateTexts(textoFeatures.filter((_, i) => i !== row.idx)); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer' }}><Trash2 size={13} /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        );
      })()}

      {/* 8. MENÚ CONTEXTUAL AL HACER CLIC IZQUIERDO SOBRE PUNTO / VÉRTICE / POLÍGONO SELECCIONADO */}
      {isEditing && qgisSelContextMenu && (() => {
        let utmX = null;
        let utmY = null;
        if (qgisSelContextMenu.latLng && qgisSelContextMenu.latLng.length >= 2) {
          try {
            const [easting, northing] = proj4('EPSG:4326', 'EPSG:32717', [qgisSelContextMenu.latLng[1], qgisSelContextMenu.latLng[0]]);
            utmX = easting.toFixed(2);
            utmY = northing.toFixed(2);
          } catch (_) { /* ignore */ }
        }
        const labelMap = {
          predios: 'Predio Catastral',
          vertices: 'Punto / Vértice Catastral',
          lineas: 'Lindero Catastral',
          referencias: 'Punto de Referencia',
          polygons: 'Polígono QGIS',
          lines: 'Línea de Lindero',
          texts: 'Punto de Texto / Rótulo'
        };
        const titleLabel = qgisSelContextMenu.scope === 'ext'
          ? (labelMap[qgisSelContextMenu.layer] || 'Elemento Seleccionado')
          : (labelMap[qgisSelContextMenu.kind] || 'Elemento Seleccionado');

        return (
          <>
            <div
              onClick={() => setQgisSelContextMenu(null)}
              onContextMenu={(e) => { e.preventDefault(); setQgisSelContextMenu(null); }}
              style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'transparent' }}
            />
            <div
              className="qgis-themed-card"
              onPointerDown={e => e.stopPropagation()}
              onClick={e => e.stopPropagation()}
              style={{
                position: 'fixed',
                left: `${qgisSelContextMenu.x}px`,
                top: `${qgisSelContextMenu.y}px`,
                zIndex: 9999,
                width: '252px',
                borderRadius: '12px',
                padding: '10px',
                boxShadow: '0 14px 34px rgba(15, 23, 42, 0.24)',
                border: '1px solid var(--card-border, rgba(148, 163, 184, 0.35))',
                fontFamily: "'Inter', sans-serif",
                fontSize: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', paddingBottom: '6px', borderBottom: '1px solid var(--card-border, rgba(148,163,184,0.2))' }}>
                <span style={{ fontWeight: 700, fontSize: '11.5px', color: '#0284c7', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <MousePointerClick size={13} /> {titleLabel}
                </span>
                <button
                  onClick={() => setQgisSelContextMenu(null)}
                  style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer', padding: '2px' }}
                >
                  <X size={13} />
                </button>
              </div>

              {utmX && utmY && (
                <div style={{ background: 'rgba(2, 132, 199, 0.08)', borderRadius: '8px', padding: '6px 8px', marginBottom: '8px', fontSize: '11px', lineHeight: 1.45 }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#0369a1', marginBottom: '2px' }}>UTM Zona 17S (WGS84)</div>
                  <div><strong>X (Este):</strong> {utmX} m</div>
                  <div><strong>Y (Norte):</strong> {utmY} m</div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>

                {utmX && utmY && (
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(`${utmX}, ${utmY}`);
                      setQgisSelContextMenu(null);
                      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `Coordenadas copiadas: ${utmX}, ${utmY}`, showConfirmButton: false, timer: 1800 });
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--card-border, rgba(148,163,184,0.3))',
                      background: 'transparent',
                      color: 'inherit',
                      fontWeight: 600,
                      fontSize: '11.5px',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <Compass size={13} color="#0284c7" /> Copiar coordenadas (X, Y)
                  </button>
                )}

                {localSelCount > 0 && (
                  <button
                    onClick={() => {
                      setQgisSelContextMenu(null);
                      handleStartMoveSelection();
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      width: '100%',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--card-border, rgba(148,163,184,0.3))',
                      background: 'transparent',
                      color: 'inherit',
                      fontWeight: 600,
                      fontSize: '11.5px',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <Move size={13} color="#8b5cf6" /> Mover con punto base
                  </button>
                )}

                <button
                  onClick={() => {
                    setQgisSelContextMenu(null);
                    handleDeleteSelection();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(239, 68, 68, 0.28)',
                    background: 'rgba(239, 68, 68, 0.08)',
                    color: '#ef4444',
                    fontWeight: 600,
                    fontSize: '11.5px',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <Trash2 size={13} /> Eliminar selección
                </button>
              </div>
            </div>
          </>
        );
      })()}
    </>
  );
}
