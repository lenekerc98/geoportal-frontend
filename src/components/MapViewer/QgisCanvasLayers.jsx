import React, { useEffect, useMemo, useRef } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import proj4 from 'proj4';
import { normalizeTextAngle } from '../../utils/cadMultiGeometryUtils';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

const toLatLngQuick = (c) => {
  if (!c || c.length < 2) return [0, 0];
  if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
    const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
    return [pt[1], pt[0]];
  }
  return [c[1], c[0]];
};

const GRID_STEP = 0.005;

export function getZoomScaledFontPx(zoom, fontScale = 1.0) {
  let base = 7.5;
  if (zoom <= 14) base = 6.5;
  else if (zoom === 15) base = 7.0;
  else if (zoom === 16) base = 7.5;
  else if (zoom === 17) base = 8.5;
  else if (zoom === 18) base = 9.5;
  else base = 10.5;
  return Math.max(5, Math.min(20, Math.round(base * fontScale * 10) / 10));
}

/**
 * Capa HTML5 Canvas de altísimo rendimiento (60 FPS) para 15,000+ Textos Rotados
 */
export function QgisCanvasTextLayer({
  items = [],
  visible = true,
  skipIndices = null,
  minZoom = 16,
  forceShowAllZoom = false,
  fontScale = 1.0
}) {
  const map = useMap();
  const canvasRef = useRef(null);

  const spatialGrid = useMemo(() => {
    const grid = new Map();
    if (!items || items.length === 0) return grid;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.latLng) continue;
      const gx = Math.floor(it.latLng[1] / GRID_STEP);
      const gy = Math.floor(it.latLng[0] / GRID_STEP);
      const key = `${gx}_${gy}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(it);
    }
    return grid;
  }, [items]);

  const stateRef = useRef({ items, spatialGrid, visible, skipIndices, minZoom, forceShowAllZoom, fontScale });
  stateRef.current = { items, spatialGrid, visible, skipIndices, minZoom, forceShowAllZoom, fontScale };
  const drawFuncRef = useRef(null);

  useEffect(() => {
    if (!map) return;

    const canvas = L.DomUtil.create('canvas', 'qgis-text-canvas-layer leaflet-zoom-animated');
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '650';
    canvasRef.current = canvas;

    const pane = map.getPanes().markerPane || map.getPanes().overlayPane;
    pane.appendChild(canvas);

    const PAD_PX = 250;

    const renderCanvas = () => {
      if (!map || !canvasRef.current) return;
      const { items: list, spatialGrid: grid, visible: isVis, skipIndices: skipSet, minZoom: zMin, forceShowAllZoom: forceAll, fontScale: curScale } = stateRef.current;

      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvasW = size.x + PAD_PX * 2;
      const canvasH = size.y + PAD_PX * 2;

      const topLeftLayer = map.containerPointToLayerPoint([-PAD_PX, -PAD_PX]);
      L.DomUtil.setPosition(canvas, topLeftLayer);

      if (canvas.width !== Math.round(canvasW * dpr) || canvas.height !== Math.round(canvasH * dpr)) {
        canvas.width = Math.round(canvasW * dpr);
        canvas.height = Math.round(canvasH * dpr);
        canvas.style.width = `${canvasW}px`;
        canvas.style.height = `${canvasH}px`;
      }

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasW, canvasH);

      if (!isVis || !list || list.length === 0) return;

      const zoom = map.getZoom();
      if (!forceAll && list.length > 150 && zoom < zMin) return;

      const nw = map.containerPointToLatLng([-PAD_PX, -PAD_PX]);
      const se = map.containerPointToLatLng([size.x + PAD_PX, size.y + PAD_PX]);

      const minGx = Math.floor(Math.min(nw.lng, se.lng) / GRID_STEP);
      const maxGx = Math.floor(Math.max(nw.lng, se.lng) / GRID_STEP);
      const minGy = Math.floor(Math.min(nw.lat, se.lat) / GRID_STEP);
      const maxGy = Math.floor(Math.max(nw.lat, se.lat) / GRID_STEP);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';

      const useCollision = (list.length > 120 && zoom < 17) || (forceAll && zoom < 16);
      const occupied = useCollision ? new Set() : null;
      const cellW = zoom <= 13 ? 85 : (zoom <= 15 ? 60 : 40);
      const cellH = zoom <= 13 ? 24 : (zoom <= 15 ? 20 : 16);
      const maxDraw = zoom <= 13 ? 200 : (zoom <= 15 ? 400 : 1200);
      const uniformPx = getZoomScaledFontPx(zoom, curScale || 1.0);
      ctx.font = `600 ${uniformPx}px Inter, -apple-system, sans-serif`;
      let currentPx = uniformPx;

      let drawn = 0;

      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gy = minGy; gy <= maxGy; gy++) {
          const bucket = grid.get(`${gx}_${gy}`);
          if (!bucket) continue;

          for (let k = 0; k < bucket.length; k++) {
            const it = bucket[k];
            if (skipSet && skipSet.has(it.idx)) continue;
            if (!it.displayText) continue;

            const pt = map.latLngToContainerPoint(it.latLng);
            const cxPos = pt.x + PAD_PX;
            const cyPos = pt.y + PAD_PX;

            if (cxPos < -40 || cxPos > canvasW + 40 || cyPos < -40 || cyPos > canvasH + 40) continue;

            if (occupied) {
              const ocx = Math.floor(cxPos / cellW);
              const ocy = Math.floor(cyPos / cellH);
              const occKey = (ocx << 16) ^ ocy;
              if (occupied.has(occKey)) continue;
              occupied.add(occKey);
            }

            // Tamaño individual por etiqueta (propiedad tipo QGIS); solo cambia la fuente si difiere
            const itemPx = it.sizeScale && it.sizeScale !== 1 ? Math.round(uniformPx * it.sizeScale * 10) / 10 : uniformPx;
            if (itemPx !== currentPx) {
              ctx.font = `600 ${itemPx}px Inter, -apple-system, sans-serif`;
              currentPx = itemPx;
            }

            const angleRad = (normalizeTextAngle(it.angle || 0) * Math.PI) / 180;
            ctx.save();
            ctx.translate(cxPos, cyPos);
            if (angleRad !== 0) ctx.rotate(angleRad);
            if (it.opacity !== undefined && it.opacity < 1) ctx.globalAlpha = it.opacity;
            ctx.strokeText(it.displayText, 3, -2);
            ctx.fillStyle = it.fontColor || '#0f172a';
            ctx.fillText(it.displayText, 3, -2);
            ctx.restore();

            drawn++;
            if (drawn >= maxDraw && zoom < 17) return;
          }
        }
      }
    };

    drawFuncRef.current = renderCanvas;
    let rafId = null;
    const scheduleRender = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(renderCanvas);
    };

    renderCanvas();
    map.on('moveend zoomend viewreset resize', scheduleRender);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      map.off('moveend zoomend viewreset resize', scheduleRender);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  }, [map]);

  useEffect(() => {
    if (drawFuncRef.current) drawFuncRef.current();
  }, [items, spatialGrid, visible, skipIndices, minZoom, forceShowAllZoom, fontScale]);

  return null;
}

// Distancia punto-segmento en coordenadas pantalla o grados
function distToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) ** 2 + (py - projY) ** 2;
}

/**
 * Capa HTML5 Canvas de altísimo rendimiento (60 FPS) para 10,000+ líneas de Linderos (como LOTES_00.zip):
 * - Cero sobrecarga de listeners en mousemove
 * - Soporta estilos AutoCAD (color, sólida, discontinua, punteada, raya-punto)
 * - Hit-testing espacial en < 0.2ms al hacer clic para editar línea
 */
export function QgisCanvasLinesLayer({
  lines = [],
  visible = true,
  isEditing = false,
  selectedLineIdx = null,
  onSelectLine
}) {
  const map = useMap();
  const canvasRef = useRef(null);

  // Pre-convertir coordenadas y construir índice espacial de líneas
  const { preparedLines, spatialGrid } = useMemo(() => {
    const grid = new Map();
    const list = [];
    if (!lines || lines.length === 0) return { preparedLines: list, spatialGrid: grid };

    for (let idx = 0; idx < lines.length; idx++) {
      const lf = lines[idx];
      const coords = lf.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;

      let latLngs = lf._cachedLatLngs;
      if (!latLngs) {
        latLngs = coords.map(toLatLngQuick);
        lf._cachedLatLngs = latLngs;
      }

      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      for (let i = 0; i < latLngs.length; i++) {
        const [la, ln] = latLngs[i];
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln;
        if (ln > maxLng) maxLng = ln;
      }

      const item = { idx, latLngs, style: lf._style || {}, minLat, maxLat, minLng, maxLng };
      list.push(item);

      const minGx = Math.floor(minLng / GRID_STEP);
      const maxGx = Math.floor(maxLng / GRID_STEP);
      const minGy = Math.floor(minLat / GRID_STEP);
      const maxGy = Math.floor(maxLat / GRID_STEP);
      // Evitar saturar si una línea gigante cruza todo el país
      if ((maxGx - minGx) * (maxGy - minGy) <= 100) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          for (let gy = minGy; gy <= maxGy; gy++) {
            const k = `${gx}_${gy}`;
            let b = grid.get(k);
            if (!b) { b = []; grid.set(k, b); }
            b.push(item);
          }
        }
      }
    }
    return { preparedLines: list, spatialGrid: grid };
  }, [lines]);

  const stateRef = useRef({ preparedLines, spatialGrid, visible, isEditing, selectedLineIdx });
  stateRef.current = { preparedLines, spatialGrid, visible, isEditing, selectedLineIdx };
  const drawFuncRef = useRef(null);

  useEffect(() => {
    if (!map) return;

    const canvas = L.DomUtil.create('canvas', 'qgis-lines-canvas-layer leaflet-zoom-animated');
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '410';
    canvasRef.current = canvas;

    const pane = map.getPanes().overlayPane;
    pane.appendChild(canvas);

    const PAD_PX = 250;

    const renderCanvas = () => {
      if (!map || !canvasRef.current) return;
      const { preparedLines: list, spatialGrid: grid, visible: isVis, isEditing: editing, selectedLineIdx: selIdx } = stateRef.current;

      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvasW = size.x + PAD_PX * 2;
      const canvasH = size.y + PAD_PX * 2;

      const topLeftLayer = map.containerPointToLayerPoint([-PAD_PX, -PAD_PX]);
      L.DomUtil.setPosition(canvas, topLeftLayer);

      if (canvas.width !== Math.round(canvasW * dpr) || canvas.height !== Math.round(canvasH * dpr)) {
        canvas.width = Math.round(canvasW * dpr);
        canvas.height = Math.round(canvasH * dpr);
        canvas.style.width = `${canvasW}px`;
        canvas.style.height = `${canvasH}px`;
      }

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasW, canvasH);

      if (!isVis || list.length === 0) return;

      const nw = map.containerPointToLatLng([-PAD_PX, -PAD_PX]);
      const se = map.containerPointToLatLng([size.x + PAD_PX, size.y + PAD_PX]);
      const minGx = Math.floor(Math.min(nw.lng, se.lng) / GRID_STEP);
      const maxGx = Math.floor(Math.max(nw.lng, se.lng) / GRID_STEP);
      const minGy = Math.floor(Math.min(nw.lat, se.lat) / GRID_STEP);
      const maxGy = Math.floor(Math.max(nw.lat, se.lat) / GRID_STEP);

      const seenIdx = new Set();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Si abarca demasiadas celdas (zoom muy lejano), recorrer array directamente
      const useGrid = (maxGx - minGx) * (maxGy - minGy) < 400;

      const drawItem = (it) => {
        if (editing && selIdx === it.idx) return;
        const pts = it.latLngs;
        if (!pts || pts.length < 2) return;

        const style = it.style;
        ctx.strokeStyle = style.color || '#334155';
        ctx.lineWidth = style.weight || 1.6;

        const dt = style.dashType || 'solid';
        if (dt === 'dashed') ctx.setLineDash([7, 6]);
        else if (dt === 'dotted') ctx.setLineDash([2.5, 4.5]);
        else if (dt === 'dashdot') ctx.setLineDash([8, 3, 2, 3]);
        else ctx.setLineDash([]);

        ctx.beginPath();
        const p0 = map.latLngToContainerPoint(pts[0]);
        ctx.moveTo(p0.x + PAD_PX, p0.y + PAD_PX);
        for (let j = 1; j < pts.length; j++) {
          const pj = map.latLngToContainerPoint(pts[j]);
          ctx.lineTo(pj.x + PAD_PX, pj.y + PAD_PX);
        }
        ctx.stroke();
      };

      if (useGrid) {
        for (let gx = minGx; gx <= maxGx; gx++) {
          for (let gy = minGy; gy <= maxGy; gy++) {
            const bucket = grid.get(`${gx}_${gy}`);
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k++) {
              const it = bucket[k];
              if (seenIdx.has(it.idx)) continue;
              seenIdx.add(it.idx);
              drawItem(it);
            }
          }
        }
      } else {
        for (let i = 0; i < list.length; i++) {
          drawItem(list[i]);
        }
      }
      ctx.setLineDash([]);
    };

    drawFuncRef.current = renderCanvas;
    let rafId = null;
    const scheduleRender = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(renderCanvas);
    };

    renderCanvas();
    map.on('moveend zoomend viewreset resize', scheduleRender);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      map.off('moveend zoomend viewreset resize', scheduleRender);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  }, [map]);

  useEffect(() => {
    if (drawFuncRef.current) drawFuncRef.current();
  }, [preparedLines, spatialGrid, visible, isEditing, selectedLineIdx]);

  // Selección ultrarrápida al hacer clic en una línea cuando Edición está activa
  useMapEvents({
    click(e) {
      if (!visible || !isEditing || !onSelectLine) return;
      const gx = Math.floor(e.latlng.lng / GRID_STEP);
      const gy = Math.floor(e.latlng.lat / GRID_STEP);
      const clickPt = map.latLngToContainerPoint(e.latlng);
      const maxDistSq = 10 * 10; // Tolerancia 10px

      let bestIdx = null;
      let bestDistSq = maxDistSq;

      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = spatialGrid.get(`${gx + ox}_${gy + oy}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const it = bucket[k];
            const pts = it.latLngs;
            for (let j = 0; j < pts.length - 1; j++) {
              const p1 = map.latLngToContainerPoint(pts[j]);
              const p2 = map.latLngToContainerPoint(pts[j + 1]);
              const dSq = distToSegmentSq(clickPt.x, clickPt.y, p1.x, p1.y, p2.x, p2.y);
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestIdx = it.idx;
              }
            }
          }
        }
      }

      if (bestIdx !== null) {
        onSelectLine(bestIdx, e);
      }
    }
  });

  return null;
}
