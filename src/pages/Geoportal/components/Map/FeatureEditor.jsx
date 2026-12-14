import React, { useState, useEffect, useRef } from 'react';
import { useMap, useMapEvents, CircleMarker, Polyline, Polygon, Marker } from 'react-leaflet';
import L from 'leaflet';
import { createPortal } from 'react-dom';
import proj4 from 'proj4';
import Swal from 'sweetalert2';
import { X, Check, Trash2, Copy, Crosshair } from 'lucide-react';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

const latLngToUtm17S = (lat, lng) => {
  try {
    const [x, y] = proj4('EPSG:4326', 'EPSG:32717', [Number(lng), Number(lat)]);
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  } catch (_) {
    return { x: 0, y: 0 };
  }
};

const utm17SToLatLng = (x, y) => {
  try {
    const numX = Number(String(x).replace(',', '.').trim());
    const numY = Number(String(y).replace(',', '.').trim());
    if (!Number.isFinite(numX) || !Number.isFinite(numY)) return null;
    const [lng, lat] = proj4('EPSG:32717', 'EPSG:4326', [numX, numY]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch (_) {
    return null;
  }
};

/**
 * Menú contextual flotante para colocar un vértice o punto en una coordenada UTM 17S específica
 * (o copiar sus coordenadas / eliminar el vértice si se solicita explícitamente).
 */
export const VertexCoordContextMenu = ({ menu, totalVertices, minVertices = 3, onApplyCoord, onDeleteVertex, onClose }) => {
  const [inputX, setInputX] = useState('');
  const [inputY, setInputY] = useState('');
  const [editingCoords, setEditingCoords] = useState(false);

  useEffect(() => {
    if (!menu) return;
    const utm = latLngToUtm17S(menu.lat, menu.lng);
    setInputX(utm.x.toFixed(2));
    setInputY(utm.y.toFixed(2));
    setEditingCoords(false);
  }, [menu]);

  if (!menu) return null;

  const pLabel = `Vértice #${menu.idx + 1} (P${String(menu.idx + 1).padStart(2, '0')})`;
  const safeX = Math.min((window.innerWidth || 1200) - 295, Math.max(12, menu.x));
  const safeY = Math.min((window.innerHeight || 820) - 300, Math.max(12, menu.y));

  const handleSaveCoord = (e) => {
    if (e) e.preventDefault();
    const converted = utm17SToLatLng(inputX, inputY);
    if (!converted) {
      Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'error',
        title: 'Ingresa coordenadas UTM X e Y numéricas válidas.',
        showConfirmButton: false,
        timer: 2200
      });
      return;
    }
    onApplyCoord(menu.idx, converted);
    onClose();
    Swal.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: `${pLabel} movido a X: ${Number(String(inputX).replace(',', '.')).toFixed(2)}, Y: ${Number(String(inputY).replace(',', '.')).toFixed(2)}`,
      showConfirmButton: false,
      timer: 2200
    });
  };

  // Portal a <body>: dentro del contenedor del mapa, los clics del menú llegaban a Leaflet como
  // clic en el mapa (cerraban el menú y no dejaban escribir la coordenada X, Y).
  return createPortal(
    <>
      <div
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
        style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'transparent' }}
      />
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          left: `${safeX}px`,
          top: `${safeY}px`,
          zIndex: 9999,
          width: '280px',
          background: '#ffffff',
          color: '#0f172a',
          borderRadius: '12px',
          padding: '11px',
          boxShadow: '0 16px 38px rgba(15, 23, 42, 0.28)',
          border: '1px solid #cbd5e1',
          fontFamily: "'Inter', system-ui, sans-serif",
          fontSize: '12px'
        }}
      >
        {/* Cabecera */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '7px', marginBottom: '8px', borderBottom: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{
              background: '#2563eb',
              color: '#ffffff',
              fontWeight: 800,
              fontSize: '11px',
              padding: '2px 7px',
              borderRadius: '999px'
            }}>
              {menu.idx + 1}
            </span>
            <span style={{ fontWeight: 800, fontSize: '12.5px', color: '#0f172a' }}>
              Edición de vértices
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: '#f1f5f9', border: 'none', borderRadius: '6px', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#475569' }}
            title="Cerrar"
          >
            <X size={13} />
          </button>
        </div>

        {/* Coordenadas actuales / Formulario para mover a coordenada específica */}
        {!editingCoords ? (
          <>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '7px 9px', marginBottom: '8px', fontSize: '11.5px' }}>
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#0284c7', marginBottom: '3px' }}>
                {pLabel} · UTM Zona 17S (WGS84)
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                <span style={{ color: '#64748b', fontWeight: 600 }}>Este (X):</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{inputX} m</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#64748b', fontWeight: 600 }}>Norte (Y):</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{inputY} m</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <button
                type="button"
                onClick={() => setEditingCoords(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '12px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  boxShadow: '0 2px 8px rgba(37, 99, 235, 0.3)'
                }}
              >
                <Crosshair size={14} /> Mover a coordenada específica (X, Y)
              </button>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`${inputX}, ${inputY}`);
                  onClose();
                  Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: `Coordenadas copiadas: ${inputX}, ${inputY}`, showConfirmButton: false, timer: 1800 });
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  width: '100%',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  color: '#334155',
                  fontWeight: 600,
                  fontSize: '11.5px',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                <Copy size={13} color="#0284c7" /> Copiar coordenadas UTM (X, Y)
              </button>

              {onDeleteVertex && totalVertices > minVertices && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteVertex(menu.idx);
                    onClose();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: '8px',
                    border: '1px solid rgba(239, 68, 68, 0.25)',
                    background: '#fef2f2',
                    color: '#dc2626',
                    fontWeight: 600,
                    fontSize: '11.5px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    marginTop: '2px'
                  }}
                >
                  <Trash2 size={13} /> Eliminar este vértice
                </button>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={handleSaveCoord} style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#0284c7' }}>
              Nueva posición UTM 17S para {pLabel}:
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                Coordenada Este (X) [m]:
              </label>
              <input
                type="text"
                autoFocus
                value={inputX}
                onChange={(e) => setInputX(e.target.value)}
                placeholder="Ej: 669123.45"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '6px 8px',
                  borderRadius: '7px',
                  border: '1.5px solid #93c5fd',
                  fontFamily: 'monospace',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: '#0f172a',
                  outline: 'none'
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                Coordenada Norte (Y) [m]:
              </label>
              <input
                type="text"
                value={inputY}
                onChange={(e) => setInputY(e.target.value)}
                placeholder="Ej: 9823456.78"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '6px 8px',
                  borderRadius: '7px',
                  border: '1.5px solid #93c5fd',
                  fontFamily: 'monospace',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: '#0f172a',
                  outline: 'none'
                }}
              />
            </div>
            <div style={{ display: 'flex', gap: '6px', marginTop: '3px' }}>
              <button
                type="submit"
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#16a34a',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                <Check size={14} /> Aplicar coordenada
              </button>
              <button
                type="button"
                onClick={() => setEditingCoords(false)}
                style={{
                  padding: '7px 10px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#475569',
                  fontWeight: 600,
                  fontSize: '11.5px',
                  cursor: 'pointer'
                }}
              >
                Atrás
              </button>
            </div>
          </form>
        )}
      </div>
    </>,
    document.body
  );
};

export const FeatureEditor = ({ feature, onUpdate }) => {
  const map = useMap();
  const lineRef = useRef(null);
  const polygonRef = useRef(null);

  const [positions, setPositions] = useState(feature.positions);
  const [selectedVertices, setSelectedVertices] = useState([]);
  const [vertexMenu, setVertexMenu] = useState(null);
  const positionsRef = useRef(feature.positions);

  useEffect(() => {
    setPositions(feature.positions);
    positionsRef.current = feature.positions;
  }, [feature]);

  const toPairObj = (p) => {
    if (Array.isArray(p)) return { lat: p[0], lng: p[1] };
    return { lat: p.lat, lng: p.lng };
  };

  // Cuadro de selección sobre vértices de figuras libres (Herramientas)
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const onDown = (e) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      const t = e.target;
      if (!t?.closest || !t.closest('.leaflet-map-pane') || t.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-tooltip')) return;
      const rect = container.getBoundingClientRect();
      const x0 = e.clientX - rect.left;
      const y0 = e.clientY - rect.top;
      let x1 = x0, y1 = y0, box = null;
      const wasDragging = !!map.dragging?.enabled();
      if (wasDragging) map.dragging.disable();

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
      };

      const onUp = (up) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (wasDragging) map.dragging.enable();
        if (!box) return;
        box.remove();
        L.DomUtil.enableTextSelection();
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        container.addEventListener('click', swallow, true);
        setTimeout(() => container.removeEventListener('click', swallow, true), 80);
        if (up.type === 'pointercancel') return;

        const bounds = L.latLngBounds(
          map.containerPointToLatLng([Math.min(x0, x1), Math.max(y0, y1)]),
          map.containerPointToLatLng([Math.max(x0, x1), Math.min(y0, y1)])
        );
        const hits = [];
        positionsRef.current.forEach((p, i) => {
          const pt = toPairObj(p);
          if (bounds.contains([pt.lat, pt.lng])) hits.push(i);
        });
        setSelectedVertices(prev => (up.shiftKey || e.shiftKey) ? [...new Set([...prev, ...hits])] : hits);
        setVertexMenu(null);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };
    container.addEventListener('pointerdown', onDown, true);
    return () => container.removeEventListener('pointerdown', onDown, true);
  }, [map]);

  const handleDrag = (idx, e) => {
    const newLatLng = e.target.getLatLng();
    const newPositions = [...positions];
    newPositions[idx] = newLatLng;

    if (lineRef.current) lineRef.current.setLatLngs(newPositions);
    if (polygonRef.current) polygonRef.current.setLatLngs(newPositions);
  };

  const handleDragEnd = (idx, e) => {
    const newLatLng = e.target.getLatLng();
    const newPositions = [...positions];
    newPositions[idx] = newLatLng;
    setPositions(newPositions);
    positionsRef.current = newPositions;
    onUpdate(newPositions);
  };

  const minVerts = feature.type === 'Polygon' ? 3 : feature.type === 'Point' ? 1 : 2;

  return (
    <>
      {feature.type === 'Point' && <CircleMarker center={positions[0]} radius={5} color="#ef4444" fillColor="#fca5a5" fillOpacity={1} weight={2} />}
      {(feature.type === 'Line' || feature.type === 'Polyline') && <Polyline ref={lineRef} positions={positions} color="#ef4444" weight={3} dashArray="4, 6" />}
      {feature.type === 'Polygon' && <Polygon ref={polygonRef} positions={positions} color="#ef4444" fillColor="#ef4444" weight={3} fillOpacity={0.2} dashArray="4, 6" />}

      {positions.map((pos, idx) => {
        const isSel = selectedVertices.includes(idx);
        const pt = toPairObj(pos);
        return (
          <Marker
            key={`edit-${idx}`}
            position={pos}
            draggable={true}
            icon={L.divIcon({
              html: `<div style="width:${isSel ? 18 : 14}px;height:${isSel ? 18 : 14}px;background:${isSel ? '#f59e0b' : '#fff'};border:3px solid ${isSel ? '#1d4ed8' : '#ef4444'};border-radius:50%;transform:translate(-50%,-50%);box-shadow:${isSel ? '0 0 0 3px rgba(37,99,235,0.35),' : ''} 0 2px 4px rgba(0,0,0,0.3);cursor:pointer;"></div>`,
              iconSize: [0, 0]
            })}
            eventHandlers={{
              drag: (e) => handleDrag(idx, e),
              dragend: (e) => handleDragEnd(idx, e),
              // Clic izquierdo: solo selecciona (Shift suma/quita). Clic derecho sobre un vértice
              // ya seleccionado: menú contextual; sobre uno sin seleccionar, lo selecciona.
              click: (e) => {
                L.DomEvent.stopPropagation(e);
                setVertexMenu(null);
                if (e.originalEvent?.shiftKey) {
                  setSelectedVertices(prev => prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]);
                } else {
                  setSelectedVertices([idx]);
                }
              },
              contextmenu: (e) => {
                L.DomEvent.stopPropagation(e);
                if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
                if (!selectedVertices.includes(idx)) {
                  setSelectedVertices([idx]);
                  setVertexMenu(null);
                  return;
                }
                setVertexMenu({
                  idx,
                  lat: pt.lat,
                  lng: pt.lng,
                  x: e.originalEvent?.clientX ?? 340,
                  y: e.originalEvent?.clientY ?? 220
                });
              }
            }}
          />
        );
      })}

      <VertexCoordContextMenu
        menu={vertexMenu}
        totalVertices={positions.length}
        minVertices={minVerts}
        onClose={() => setVertexMenu(null)}
        onApplyCoord={(idx, newLatLng) => {
          const next = [...positions];
          next[idx] = Array.isArray(positions[idx]) ? [newLatLng.lat, newLatLng.lng] : L.latLng(newLatLng.lat, newLatLng.lng);
          setPositions(next);
          positionsRef.current = next;
          onUpdate(next);
        }}
        onDeleteVertex={positions.length > minVerts ? (idx) => {
          const next = positions.filter((_, i) => i !== idx);
          setPositions(next);
          positionsRef.current = next;
          setSelectedVertices([]);
          onUpdate(next);
        } : null}
      />
    </>
  );
};

export const PredioVertexEditor = ({ positions, onUpdate }) => {
  const map = useMap();
  const polygonRef = useRef(null);
  const currentPositionsRef = useRef(positions);
  const [selectedVertices, setSelectedVertices] = useState([]);
  const [vertexMenu, setVertexMenu] = useState(null);
  const dragJustEndedRef = useRef(false);

  useEffect(() => {
    currentPositionsRef.current = positions;
    if (polygonRef.current) {
      polygonRef.current.setLatLngs(positions.map(p => [p.lat, p.lng]));
    }
    setSelectedVertices(prev => prev.filter(idx => idx < positions.length));
  }, [positions]);

  // Cuadro de selección sobre los puntos azules numerados (1, 2, 3...) mientras se editan vértices
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const onDown = (e) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      const t = e.target;
      if (!t?.closest || !t.closest('.leaflet-map-pane') || t.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-tooltip')) return;
      const rect = container.getBoundingClientRect();
      const x0 = e.clientX - rect.left;
      const y0 = e.clientY - rect.top;
      let x1 = x0, y1 = y0, box = null;
      const wasDragging = !!map.dragging?.enabled();
      if (wasDragging) map.dragging.disable();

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
        if (wasDragging) map.dragging.enable();
        if (!box) return;
        box.remove();
        L.DomUtil.enableTextSelection();
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        container.addEventListener('click', swallow, true);
        setTimeout(() => container.removeEventListener('click', swallow, true), 80);
        if (up.type === 'pointercancel') return;

        const bounds = L.latLngBounds(
          map.containerPointToLatLng([Math.min(x0, x1), Math.max(y0, y1)]),
          map.containerPointToLatLng([Math.max(x0, x1), Math.min(y0, y1)])
        );
        const hits = [];
        currentPositionsRef.current.forEach((p, idx) => {
          if (bounds.contains([p.lat, p.lng])) hits.push(idx);
        });
        setSelectedVertices(prev => (up.shiftKey || e.shiftKey) ? [...new Set([...prev, ...hits])] : hits);
        setVertexMenu(null);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    container.addEventListener('pointerdown', onDown, true);
    return () => container.removeEventListener('pointerdown', onDown, true);
  }, [map]);

  // Clic en el mapa vacío limpia la selección de vértices y cierra el menú contextual
  useMapEvents({
    click() {
      if (vertexMenu) setVertexMenu(null);
      if (selectedVertices.length > 0) setSelectedVertices([]);
    }
  });

  const handleDrag = (idx, e) => {
    dragJustEndedRef.current = true;
    const newLatLng = e.target.getLatLng();
    const updated = [...currentPositionsRef.current];
    updated[idx] = { lat: newLatLng.lat, lng: newLatLng.lng };
    currentPositionsRef.current = updated;

    if (polygonRef.current) {
      polygonRef.current.setLatLngs(updated.map(p => [p.lat, p.lng]));
    }
  };

  const handleDragEnd = (idx, e) => {
    if (map && map.dragging) map.dragging.enable();
    const newLatLng = e.target.getLatLng();
    const updated = [...currentPositionsRef.current];
    updated[idx] = { lat: newLatLng.lat, lng: newLatLng.lng };
    currentPositionsRef.current = updated;
    onUpdate(updated);
    setTimeout(() => { dragJustEndedRef.current = false; }, 100);
  };

  // Eliminar vértice (clic derecho o desde el menú contextual). Mínimo 3 vértices.
  const handleDeleteVertex = (idx, e) => {
    if (e) {
      L.DomEvent.stopPropagation(e);
      if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
    }
    const base = currentPositionsRef.current;
    if (base.length <= 3) {
      Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: 'Un predio necesita al menos 3 vértices', showConfirmButton: false, timer: 1800 });
      return;
    }
    setSelectedVertices([]);
    setVertexMenu(null);
    onUpdate(base.filter((_, i) => i !== idx));
  };

  // Insertar vértice arrastrando el punto medio de un lado
  const handleMidDrag = (afterIdx, e) => {
    const ll = e.target.getLatLng();
    const preview = [...positions];
    preview.splice(afterIdx + 1, 0, { lat: ll.lat, lng: ll.lng });
    if (polygonRef.current) {
      polygonRef.current.setLatLngs(preview.map(p => [p.lat, p.lng]));
    }
  };

  const handleMidDragEnd = (afterIdx, e) => {
    if (map && map.dragging) map.dragging.enable();
    const ll = e.target.getLatLng();
    const updated = [...positions];
    updated.splice(afterIdx + 1, 0, { lat: ll.lat, lng: ll.lng });
    currentPositionsRef.current = updated;
    onUpdate(updated);
  };

  const midpoints = positions.map((p, i) => {
    const q = positions[(i + 1) % positions.length];
    return { lat: (p.lat + q.lat) / 2, lng: (p.lng + q.lng) / 2 };
  });

  const midIcon = L.divIcon({
    className: 'draggable-predio-midpoint',
    html: '<div style="width:14px;height:14px;background:rgba(37,99,235,0.35);border:2px solid #ffffff;outline:1.5px solid #2563eb;border-radius:50%;cursor:copy;box-shadow:0 1px 4px rgba(0,0,0,0.35);" title="Arrastra para insertar un vértice"></div>',
    iconSize: [14, 14],
    iconAnchor: [7, 7]
  });

  return (
    <>
      <Polygon
        ref={polygonRef}
        positions={positions.map(p => [p.lat, p.lng])}
        interactive={false}
        pathOptions={{
          color: '#3b82f6',
          weight: 3.5,
          fillColor: '#3b82f6',
          fillOpacity: 0.25,
          dashArray: '6, 6'
        }}
      />
      {positions.map((pos, idx) => {
        const isSelected = selectedVertices.includes(idx);
        return (
          <Marker
            key={`vert-marker-${idx}`}
            position={[pos.lat, pos.lng]}
            draggable={true}
            zIndexOffset={isSelected ? 10500 : 10000}
            icon={L.divIcon({
              className: 'draggable-predio-vertex',
              html: `<div style="
                width: ${isSelected ? 32 : 28}px;
                height: ${isSelected ? 32 : 28}px;
                background: ${isSelected ? '#f59e0b' : '#2563eb'};
                border: 3px solid #ffffff;
                outline: ${isSelected ? '3px solid #2563eb' : 'none'};
                border-radius: 50%;
                box-shadow: ${isSelected ? '0 0 14px rgba(245, 158, 11, 0.85),' : ''} 0 4px 10px rgba(0,0,0,0.5);
                display: flex;
                align-items: center;
                justify-content: center;
                color: #ffffff;
                font-size: 13px;
                font-weight: 800;
                cursor: pointer;
                user-select: none;
                touch-action: none;
                transition: transform 0.12s ease;
              " title="Clic: seleccionar · Arrastra para mover · Clic derecho (seleccionado): menú">${idx + 1}</div>`,
              iconSize: [isSelected ? 32 : 28, isSelected ? 32 : 28],
              iconAnchor: [isSelected ? 16 : 14, isSelected ? 16 : 14]
            })}
            eventHandlers={{
              add: (e) => {
                const marker = e.target;
                if (marker.dragging) {
                  marker.dragging.enable();
                }
                const el = marker.getElement();
                if (el) {
                  el.addEventListener('touchstart', (ev) => {
                    ev.stopPropagation();
                    if (map && map.dragging) map.dragging.disable();
                  }, { passive: false });
                  el.addEventListener('touchend', () => {
                    if (map && map.dragging) map.dragging.enable();
                  }, { passive: true });
                  el.addEventListener('touchcancel', () => {
                    if (map && map.dragging) map.dragging.enable();
                  }, { passive: true });
                }
              },
              dragstart: () => {
                setVertexMenu(null);
                if (map && map.dragging) map.dragging.disable();
              },
              drag: (e) => handleDrag(idx, e),
              dragend: (e) => handleDragEnd(idx, e),
              click: (e) => {
                L.DomEvent.stopPropagation(e);
                if (dragJustEndedRef.current) return;
                setVertexMenu(null);
                if (e.originalEvent?.shiftKey) {
                  setSelectedVertices(prev => prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]);
                } else {
                  setSelectedVertices([idx]);
                }
              },
              // Clic derecho: si el vértice ya está seleccionado abre el menú (mover a coordenada,
              // copiar, eliminar); si no, solo lo selecciona. Ya no borra directamente.
              contextmenu: (e) => {
                L.DomEvent.stopPropagation(e);
                if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
                if (!selectedVertices.includes(idx)) {
                  setSelectedVertices([idx]);
                  setVertexMenu(null);
                  return;
                }
                setVertexMenu({
                  idx,
                  lat: pos.lat,
                  lng: pos.lng,
                  x: e.originalEvent?.clientX ?? 340,
                  y: e.originalEvent?.clientY ?? 220
                });
              }
            }}
          />
        );
      })}
      {midpoints.map((mp, idx) => (
        <Marker
          key={`vert-mid-${idx}`}
          position={[mp.lat, mp.lng]}
          draggable={true}
          zIndexOffset={9000}
          icon={midIcon}
          eventHandlers={{
            dragstart: () => {
              setVertexMenu(null);
              if (map && map.dragging) map.dragging.disable();
            },
            drag: (e) => handleMidDrag(idx, e),
            dragend: (e) => handleMidDragEnd(idx, e)
          }}
        />
      ))}

      <VertexCoordContextMenu
        menu={vertexMenu}
        totalVertices={positions.length}
        minVertices={3}
        onClose={() => setVertexMenu(null)}
        onApplyCoord={(idx, newLatLng) => {
          const updated = [...currentPositionsRef.current];
          updated[idx] = { lat: newLatLng.lat, lng: newLatLng.lng };
          currentPositionsRef.current = updated;
          onUpdate(updated);
        }}
        onDeleteVertex={(idx) => handleDeleteVertex(idx)}
      />
    </>
  );
};
