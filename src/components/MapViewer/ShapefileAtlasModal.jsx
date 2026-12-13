import React, { useState, useEffect, useMemo, useRef, useContext } from 'react';
import { escapeHtml } from '../../utils/sanitize';
import { useNavigate } from 'react-router-dom';
import { 
  X, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, 
  Save, Check, AlertCircle, Loader2, Sparkles, Database,
  Layers, MapPin, Compass, Trash2, Printer
} from 'lucide-react';
import { MapContainer, TileLayer, Polygon, Polyline, CircleMarker, Marker, useMap } from 'react-leaflet';
import L from 'leaflet';
import proj4 from 'proj4';
import Swal from 'sweetalert2';
import { API_URL } from '../../services/api';
import { AppContext } from '../../context/AppContext';
import { buildTransientPredioReportData } from '../../utils/geometryUtils';
import { detectarUbicacionCliente } from '../../utils/geoDetection';
import { cleanCadastralCode, extractPredioAttributes } from '../../utils/cadastralUtils';
import { createQgisRotatedTextIcon, extractInternalTextsFromPoints } from '../../utils/cadMultiGeometryUtils';
import './ShapefileAtlasModal.css';

proj4.defs("EPSG:32717", "+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs");

function MapBoundsUpdater({ coords, fixedScale = 'auto' }) {
  const map = useMap();
  useEffect(() => {
    if (!coords || coords.length === 0) return;
    const bounds = L.latLngBounds(coords);
    if (fixedScale === 'auto') {
      map.fitBounds(bounds, { padding: [45, 45], maxZoom: 19 });
    } else {
      const denom = Number(fixedScale);
      const center = bounds.getCenter();
      // 96 DPI => 1 px = 0.000264583 m en papel; res (m/px) = denom * 0.000264583
      const targetMetersPerPx = denom * 0.0002645833;
      const latRad = (center.lat * Math.PI) / 180;
      const zoomExact = Math.log2((156543.03392 * Math.cos(latRad)) / targetMetersPerPx);
      map.setView(center, Math.max(12, Math.min(24, zoomExact)));
    }
  }, [coords, fixedScale, map]);
  return null;
}

function UtmGridOverlay({ enabled = false }) {
  const map = useMap();
  const [gridData, setGridData] = useState({ lines: [], labels: [] });

  useEffect(() => {
    if (!enabled || !map) {
      setGridData({ lines: [], labels: [] });
      return;
    }
    const compute = () => {
      try {
        const b = map.getBounds();
        const sw = proj4('EPSG:4326', 'EPSG:32717', [b.getWest(), b.getSouth()]);
        const ne = proj4('EPSG:4326', 'EPSG:32717', [b.getEast(), b.getNorth()]);
        const span = Math.max(Math.abs(ne[0] - sw[0]), Math.abs(ne[1] - sw[1]));
        const step = span <= 120 ? 20 : span <= 350 ? 50 : span <= 900 ? 100 : span <= 2500 ? 250 : 500;

        const startX = Math.ceil(Math.min(sw[0], ne[0]) / step) * step;
        const endX = Math.floor(Math.max(sw[0], ne[0]) / step) * step;
        const startY = Math.ceil(Math.min(sw[1], ne[1]) / step) * step;
        const endY = Math.floor(Math.max(sw[1], ne[1]) / step) * step;

        const lines = [];
        const labels = [];
        const toLL = (x, y) => {
          const p = proj4('EPSG:32717', 'EPSG:4326', [x, y]);
          return [p[1], p[0]];
        };

        for (let x = startX; x <= endX; x += step) {
          const pBot = toLL(x, Math.min(sw[1], ne[1]));
          const pTop = toLL(x, Math.max(sw[1], ne[1]));
          lines.push([pBot, pTop]);
          labels.push({ pos: pTop, text: `${x}E`, axis: 'x' });
        }
        for (let y = startY; y <= endY; y += step) {
          const pLeft = toLL(Math.min(sw[0], ne[0]), y);
          const pRight = toLL(Math.max(sw[0], ne[0]), y);
          lines.push([pLeft, pRight]);
          labels.push({ pos: pLeft, text: `${y}N`, axis: 'y' });
        }
        setGridData({ lines, labels });
      } catch (e) {
        setGridData({ lines: [], labels: [] });
      }
    };
    compute();
    map.on('moveend zoomend resize', compute);
    return () => map.off('moveend zoomend resize', compute);
  }, [enabled, map]);

  if (!enabled) return null;
  return (
    <>
      {gridData.lines.map((ln, idx) => (
        <Polyline key={`utm-g-${idx}`} positions={ln} interactive={false} pathOptions={{ color: '#38bdf8', weight: 1, opacity: 0.55, dashArray: '4, 4' }} />
      ))}
      {gridData.labels.map((lb, idx) => (
        <Marker
          key={`utm-lbl-${idx}`}
          position={lb.pos}
          interactive={false}
          icon={L.divIcon({
            className: 'utm-grid-tick',
            html: `<span style="position:absolute;transform:${lb.axis === 'x' ? 'translate(-50%, 4px)' : 'translate(6px, -50%)'};background:rgba(15,23,42,0.82);color:#e0f2fe;font-family:monospace;font-size:9.5px;font-weight:700;padding:1px 4px;border-radius:3px;white-space:nowrap;pointer-events:none;">${lb.text}</span>`,
            iconSize: [0, 0]
          })}
        />
      ))}
    </>
  );
}

// Helper: Función para calcular rumbo sexagesimal estándar catastral
const calcularRumboTopografico = (x1, y1, x2, y2) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return "N 00° 00' 00\" E";
  const ns = dy >= 0 ? 'N' : 'S';
  const ew = dx >= 0 ? 'E' : 'W';
  const anguloRad = Math.atan2(Math.abs(dx), Math.abs(dy));
  const anguloDeg = (anguloRad * 180) / Math.PI;
  let d = Math.floor(anguloDeg);
  let m = Math.floor((anguloDeg - d) * 60);
  let s = Math.round((anguloDeg - d - m / 60) * 3600);
  if (s === 60) { s = 0; m += 1; }
  if (m === 60) { m = 0; d += 1; }
  const dStr = String(d).padStart(2, '0');
  const mStr = String(m).padStart(2, '0');
  const sStr = String(s).padStart(2, '0');
  return `${ns} ${dStr}° ${mStr}' ${sStr}" ${ew}`;
};

// Helper: Crear icono del vértice con su etiqueta (P01, P02, ...)
const createVertexLabelIcon = (label, ptLat, ptLng, centerLat, centerLng) => {
  const dy = ptLat - centerLat;
  const dx = ptLng - centerLng;
  const angle = Math.atan2(dy, dx);
  const dist = 16;
  const offX = Math.cos(angle) * dist;
  const offY = -Math.sin(angle) * dist;

  return L.divIcon({
    className: 'atlas-vertex-marker-node',
    html: `
      <div style="position: relative; width: 14px; height: 14px; background: #0284c7; border: 2.5px solid #ffffff; border-radius: 50%; box-shadow: 0 2px 5px rgba(0,0,0,0.6);">
        <span style="position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%) translate(${offX.toFixed(1)}px, ${offY.toFixed(1)}px); font-size: 11px; font-weight: 800; color: #ffffff; background: #0f172a; border: 1.5px solid #38bdf8; padding: 1px 6px; border-radius: 5px; white-space: nowrap; box-shadow: 0 2px 6px rgba(0,0,0,0.5); pointer-events: none;">
          ${escapeHtml(label)}
        </span>
      </div>
    `,
    iconSize: [14, 14],
    iconAnchor: [7, 7]
  });
};

// Helper: Crear cota de distancia en el medio de cada tramo orientada paralelamente al lindero
const createDistanceLabelIcon = (medida, p1, p2, centerLat, centerLng) => {
  let angle = 0;
  let offMx = 0;
  let offMy = 0;

  if (p1 && p2) {
    // Ángulo en coordenadas de pantalla Leaflet (sigue la inclinación exacta de la línea)
    angle = Math.atan2(-(p2[0] - p1[0]), (p2[1] - p1[1])) * (180 / Math.PI);
    // Mantener la rotación legible entre -90° y 90° (nunca de cabeza)
    if (angle > 90 || angle < -90) angle += 180;

    // Desplazar perpendicularmente hacia afuera del centro del polígono para no tapar la línea
    const midLat = (p1[0] + p2[0]) / 2;
    const midLng = (p1[1] + p2[1]) / 2;
    const dy = midLat - (centerLat ?? midLat);
    const dx = midLng - (centerLng ?? midLng);
    const outAngle = Math.atan2(-dy, dx);

    const offsetMedida = 10;
    offMx = Math.cos(outAngle) * offsetMedida;
    offMy = Math.sin(outAngle) * offsetMedida;
  }

  const num = parseFloat(medida);
  const text = !isNaN(num) ? `${num.toFixed(1)}m` : String(medida);

  return L.divIcon({
    className: 'atlas-lindero-rotated',
    html: `
      <div style="position: absolute; transform: translate(-50%, -50%) translate(${offMx.toFixed(1)}px, ${offMy.toFixed(1)}px) rotate(${angle.toFixed(1)}deg); white-space: nowrap; font-family: 'Inter', -apple-system, sans-serif; font-size: 10px; font-weight: bold; color: #1e293b; text-shadow: 1px 1px 0 #fff, -1px 1px 0 #fff, 1px -1px 0 #fff, -1px -1px 0 #fff; pointer-events: none; user-select: none;">
        ${escapeHtml(text)}
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
};

export default function ShapefileAtlasModal({ 
  geoJsonData, 
  onClose, 
  onSavedPredio, 
  onCancelAll,
  initialIndex = 0,
  fileName = "Shapefile",
  classifiedData = null
}) {
  const { activeEmpresa, activeProyecto, user } = useContext(AppContext);
  const navigate = useNavigate();
  const token = localStorage.getItem('catastro_token');

  const [baseMap, setBaseMap] = useState('google-sat'); // 'google-sat' | 'osm' | 'hybrid' | 'esri'
  const [fixedScale, setFixedScale] = useState('auto');
  const [showUtmGrid, setShowUtmGrid] = useState(true);
  const [dpaPrefix, setDpaPrefix] = useState('');
  const [loadingCodigo, setLoadingCodigo] = useState(false);
  const [codigoMsg, setCodigoMsg] = useState('');

  // Auto-llenado de Provincia, Cantón y Parroquia según Empresa activa
  useEffect(() => {
    if (activeEmpresa) {
      const autoFillDPA = async () => {
        try {
          const provRes = await fetch(`${API_URL}/api/system/dpa/provincias`);
          if (!provRes.ok) return;
          const provincias = await provRes.json();
          const normalize = str => str ? str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim() : "";

          const provMatch = provincias.find(p => normalize(p.nombre) === normalize(activeEmpresa.provincia));
          if (provMatch) {
            let prefix = String(provMatch.codigo_dpa).padStart(2, '0');
            const cantRes = await fetch(`${API_URL}/api/system/dpa/cantones?provincia_id=${provMatch.id}`);
            if (cantRes.ok) {
              const cantones = await cantRes.json();
              const cantMatch = cantones.find(c => normalize(c.nombre) === normalize(activeEmpresa.canton));
              if (cantMatch && cantMatch.codigo_dpa) {
                prefix += String(cantMatch.codigo_dpa).substring(2, 4);
                
                // Parroquia / Ciudad
                const ciuRes = await fetch(`${API_URL}/api/system/dpa/ciudades?canton_id=${cantMatch.id}`);
                if (ciuRes.ok) {
                  const ciudades = await ciuRes.json();
                  const ciuMatch = ciudades.find(ci => normalize(ci.nombre) === normalize(activeEmpresa.ciudad));
                  if (ciuMatch && ciuMatch.codigo_dpa) {
                    prefix += String(ciuMatch.codigo_dpa).substring(4, 6);
                  } else if (ciudades.length > 0) {
                    prefix += String(ciudades[0].codigo_dpa).substring(4, 6);
                  }
                }
              }
            }
            setDpaPrefix(prefix);
          }
        } catch (e) {
          console.error('Error auto-llenando DPA en Atlas:', e);
        }
      };
      autoFillDPA();
    }
  }, [activeEmpresa]);

  // 1. Extraer y Normalizar Polígonos y Polilíneas
  const normalizedFeatures = useMemo(() => {
    if (!geoJsonData || !geoJsonData.features) return [];
    
    const results = [];
    const latToUtm = (lat, lng) => proj4('EPSG:4326', 'EPSG:32717', [lng, lat]);
    const utmToLatLng = (x, y) => {
      const pt = proj4('EPSG:32717', 'EPSG:4326', [x, y]);
      return [pt[1], pt[0]];
    };

    geoJsonData.features.forEach((feat, idx) => {
      if (!feat || !feat.geometry) return;
      const geom = feat.geometry;
      let rawRings = [];
      let wasConverted = false;

      if (geom.type === 'Polygon') {
        rawRings = [geom.coordinates[0]];
      } else if (geom.type === 'MultiPolygon') {
        rawRings = geom.coordinates.map(poly => poly[0]);
      } else if (geom.type === 'LineString' && geom.coordinates.length >= 3) {
        rawRings = [geom.coordinates];
        wasConverted = true;
      } else if (geom.type === 'MultiLineString') {
        rawRings = geom.coordinates.filter(c => c.length >= 3);
        wasConverted = true;
      }

      rawRings.forEach((ring, rIdx) => {
        if (!ring || ring.length < 3) return;

        let closedRing = [...ring];
        const first = closedRing[0];
        const last = closedRing[closedRing.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          closedRing.push(first);
        }

        const isUtm = Math.abs(closedRing[0][0]) > 180 || Math.abs(closedRing[0][1]) > 90;

        let rawUtm = [];
        if (isUtm) {
          rawUtm = closedRing;
        } else {
          rawUtm = closedRing.map(pt => latToUtm(pt[1], pt[0]));
        }

        // Extraer vértices únicos sin duplicados consecutivos
        let uniqueUtm = [];
        const nRaw = rawUtm.length - 1;
        for (let i = 0; i < nRaw; i++) {
          const pt = rawUtm[i];
          if (uniqueUtm.length === 0) {
            uniqueUtm.push(pt);
          } else {
            const prev = uniqueUtm[uniqueUtm.length - 1];
            if (Math.abs(pt[0] - prev[0]) > 1e-4 || Math.abs(pt[1] - prev[1]) > 1e-4) {
              uniqueUtm.push(pt);
            }
          }
        }
        if (uniqueUtm.length > 2) {
          const firstPt = uniqueUtm[0];
          const lastPt = uniqueUtm[uniqueUtm.length - 1];
          if (Math.abs(firstPt[0] - lastPt[0]) < 1e-4 && Math.abs(firstPt[1] - lastPt[1]) < 1e-4) {
            uniqueUtm.pop();
          }
        }
        if (uniqueUtm.length < 3) return;

        // Validar orientación horaria (Clockwise)
        let signedArea = 0;
        const nPts = uniqueUtm.length;
        for (let i = 0; i < nPts; i++) {
          const p1 = uniqueUtm[i];
          const p2 = uniqueUtm[(i + 1) % nPts];
          signedArea += (p1[0] * p2[1]) - (p2[0] * p1[1]);
        }
        signedArea = signedArea / 2.0;

        // Si es antihorario (> 0), invertir para asegurar sentido horario ("de izquierda a derecha" por el norte)
        if (signedArea > 0) {
          uniqueUtm.reverse();
        }

        // Bounding box para normalizar y encontrar el vértice Nor-Oeste (NW)
        // Convención: P01 es el que esté más al norte de izquierda a derecha (NW)
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        uniqueUtm.forEach(([x, y]) => {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        });
        const spanX = (maxX - minX) || 1;
        const spanY = (maxY - minY) || 1;

        // Encontrar P01: punto más al Noroeste (maximiza normY - normX)
        let maxNorthIdx = 0;
        let bestScore = -Infinity;
        uniqueUtm.forEach(([x, y], idx) => {
          const normX = (x - minX) / spanX;
          const normY = (y - minY) / spanY;
          const score = normY - normX;
          if (score > bestScore + 1e-4) {
            bestScore = score;
            maxNorthIdx = idx;
          } else if (Math.abs(score - bestScore) <= 1e-4) {
            const [curBestX, curBestY] = uniqueUtm[maxNorthIdx];
            if (y > curBestY || (Math.abs(y - curBestY) <= 1e-4 && x < curBestX)) {
              maxNorthIdx = idx;
            }
          }
        });

        // Rotar secuencia para iniciar en P01
        if (maxNorthIdx > 0) {
          uniqueUtm = uniqueUtm.slice(maxNorthIdx).concat(uniqueUtm.slice(0, maxNorthIdx));
        }

        const closedUtm = [...uniqueUtm, uniqueUtm[0]];
        const closedLatLngs = closedUtm.map(pt => utmToLatLng(pt[0], pt[1]));

        let area = 0;
        let perimetro = 0;
        const nPoints = uniqueUtm.length;
        const midPoints = [];
        const vertexLabels = [];
        let latSum = 0;
        let lngSum = 0;

        for (let i = 0; i < nPoints; i++) {
          const p1 = closedUtm[i];
          const p2 = closedUtm[i + 1];
          area += (p1[0] * p2[1]) - (p2[0] * p1[1]);
          const dx = p2[0] - p1[0];
          const dy = p2[1] - p1[1];
          const dist = Math.sqrt(dx * dx + dy * dy);
          perimetro += dist;

          latSum += closedLatLngs[i][0];
          lngSum += closedLatLngs[i][1];

          const p1LatLng = closedLatLngs[i];
          const p2LatLng = closedLatLngs[i + 1];
          const midLat = (p1LatLng[0] + p2LatLng[0]) / 2;
          const midLng = (p1LatLng[1] + p2LatLng[1]) / 2;
          midPoints.push({
            center: [midLat, midLng],
            p1: p1LatLng,
            p2: p2LatLng,
            distancia: dist.toFixed(1)
          });

          vertexLabels.push(`P${String(i + 1).padStart(2, '0')}`);
        }
        const areaM2 = Math.abs(area) / 2.0;
        const centerLat = latSum / (nPoints || 1);
        const centerLng = lngSum / (nPoints || 1);

        results.push({
          id: `${idx}-${rIdx}`,
          featureIndex: idx,
          ringIndex: rIdx,
          latLngs: closedLatLngs,
          utmCoords: closedUtm,
          vertexLabels,
          centerLat,
          centerLng,
          midPoints,
          areaM2: areaM2.toFixed(2),
          areaHa: (areaM2 / 10000).toFixed(4),
          perimetro: perimetro.toFixed(2),
          wasConverted,
          originalProperties: feat.properties || {}
        });
      });
    });

    return results;
  }, [geoJsonData]);

  const [currentIndex, setCurrentIndex] = useState(initialIndex || 0);
  const [drafts, setDrafts] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [isBatchSaving, setIsBatchSaving] = useState(false);

  useEffect(() => {
    if (typeof initialIndex === 'number' && initialIndex >= 0 && initialIndex < normalizedFeatures.length) {
      setCurrentIndex(initialIndex);
    }
  }, [initialIndex, normalizedFeatures.length]);

  // Inicializar borradores con extracción precisa como texto y detección de vecinos colindantes
  useEffect(() => {
    const initial = {};
    const featureAttrs = normalizedFeatures.map(f => extractPredioAttributes(f.originalProperties || {}));

    normalizedFeatures.forEach((feat, idx) => {
      const attr = featureAttrs[idx] || {};
      let initCedula = attr.cedula || '';
      let initNombre = attr.nombre_posesionario || '';
      let initSector = attr.sector || '';
      let initParroquia = attr.parroquia || '';
      let initNomPredio = attr.nombre_predio || '';
      let initTxtInterno = attr.texto_interno || '';
      let initTxtsJson = attr.textos_internos_json || [];
      let initClave = cleanCadastralCode(attr.cod_catastral) || '';

      if ((!initNombre || !initTxtInterno) && classifiedData?.texts?.length > 0 && feat.latLngs?.length >= 3) {
        const innerMatch = extractInternalTextsFromPoints(feat.latLngs, classifiedData.texts);
        if (innerMatch) {
          if (!initNombre && innerMatch.nombre_posesionario) initNombre = innerMatch.nombre_posesionario;
          if (!initNomPredio && innerMatch.nombre_predio) initNomPredio = innerMatch.nombre_predio;
          if (!initSector && innerMatch.sector) initSector = innerMatch.sector;
          if (!initCedula && innerMatch.cedula) initCedula = innerMatch.cedula;
          if (!initTxtInterno && innerMatch.texto_interno) initTxtInterno = innerMatch.texto_interno;
          if ((!initTxtsJson || initTxtsJson.length === 0) && innerMatch.textos_internos_json) initTxtsJson = innerMatch.textos_internos_json;
        }
      }

      if (!initClave) {
        initClave = dpaPrefix || '';
      } else if (initClave.length < 19 && dpaPrefix && !initClave.startsWith(dpaPrefix.substring(0, 4))) {
        initClave = (dpaPrefix + initClave).substring(0, 19);
      }

      if (!initParroquia || !initSector) {
        try {
          const detectedLoc = detectarUbicacionCliente(feat.utmCoords || feat.latLngCoords);
          if (detectedLoc) {
            if (!initParroquia && detectedLoc.parroquia) initParroquia = detectedLoc.parroquia;
            if (!initSector && detectedLoc.sector) initSector = detectedLoc.sector;
          }
        } catch (e) {}
      }

      const preLinderos = Array.isArray(attr.linderos_meta) ? attr.linderos_meta : null;
      const preLinderosMap = {};
      if (preLinderos) {
        preLinderos.forEach(pl => {
          if (pl?.tramo) preLinderosMap[String(pl.tramo).trim()] = pl;
        });
      }

      const linderos = [];
      const n = (feat.vertexLabels || []).length;
      for (let i = 0; i < n; i++) {
        const x1 = feat.utmCoords[i][0];
        const y1 = feat.utmCoords[i][1];
        const x2 = feat.utmCoords[i + 1][0];
        const y2 = feat.utmCoords[i + 1][1];
        const dist = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2).toFixed(2);
        const rumbo = calcularRumboTopografico(x1, y1, x2, y2);
        const vStart = feat.vertexLabels[i];
        const vEnd = feat.vertexLabels[(i + 1) % n];

        // Priorizar colindante precalculado del unificador si existe
        const tramoStr = `${vStart} - ${vEnd}`;
        const preMatch = preLinderos ? (preLinderosMap[tramoStr] || preLinderos[i]) : null;
        let colindanteDetectado = (preMatch && preMatch.colindante) ? String(preMatch.colindante).trim() : '';
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;

        if (!colindanteDetectado) for (let j = 0; j < normalizedFeatures.length; j++) {
          if (j === idx) continue;
          const otherCoords = normalizedFeatures[j].utmCoords;
          if (!otherCoords || otherCoords.length < 2) continue;
          const nO = otherCoords.length;

          for (let k = 0; k < nO; k++) {
            const ox1 = otherCoords[k][0], oy1 = otherCoords[k][1];
            const ox2 = otherCoords[(k + 1) % nO][0], oy2 = otherCoords[(k + 1) % nO][1];
            const omx = (ox1 + ox2) / 2, omy = (oy1 + oy2) / 2;
            const dMid = Math.sqrt((mx - omx) ** 2 + (my - omy) ** 2);
            if (dMid < 1.5) {
              const oAttr = featureAttrs[j] || {};
              if (oAttr.nombre_posesionario && oAttr.nombre_posesionario !== 'SIN NOMBRE' && oAttr.nombre_posesionario !== 'S/D') {
                colindanteDetectado = oAttr.nombre_posesionario;
              } else if (oAttr.solar) {
                colindanteDetectado = oAttr.solar;
              } else if (oAttr.cod_catastral && !oAttr.cod_catastral.includes('TEMP')) {
                colindanteDetectado = `Predio ${oAttr.cod_catastral}`;
              } else {
                colindanteDetectado = `Solar #${j + 1}`;
              }
              break;
            }
          }
          if (colindanteDetectado) break;
        }

        // Si no se detectó vecino poligonal, buscar en las anotaciones de texto cercanas (capa Texto con txtangle)
        if (!colindanteDetectado && classifiedData && classifiedData.texts && classifiedData.texts.length > 0) {
          const dx = x2 - x1, dy = y2 - y1;
          const segLen = Math.sqrt(dx * dx + dy * dy);
          let bestText = '';
          let bestDist = 35;
          classifiedData.texts.forEach(tf => {
            const c = tf.geometry?.coordinates;
            if (!c) return;
            const isUtm = Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90;
            const [tx, ty] = isUtm ? c : proj4('EPSG:4326', 'EPSG:32717', [c[0], c[1]]);
            if (segLen > 1e-4) {
              const u = ((tx - x1) * dx + (ty - y1) * dy) / (segLen * segLen);
              if (u >= -0.2 && u <= 1.2) {
                const px = x1 + u * dx, py = y1 + u * dy;
                const d = Math.sqrt((tx - px) ** 2 + (ty - py) ** 2);
                if (d < bestDist) {
                  bestDist = d;
                  bestText = tf.properties?.texto || tf._parsedText || '';
                }
              }
            }
          });
          if (bestText) colindanteDetectado = bestText;
        }

        linderos.push({
          tramo: `${vStart} - ${vEnd}`,
          distancia: dist,
          rumbo,
          colindante: colindanteDetectado || ''
        });
      }

      initial[idx] = {
        cod_catastral: initClave ? initClave.padEnd(19, ' ').substring(0, 19) : '',
        cedula: initCedula || '',
        nombre_posesionario: initNombre || '',
        parroquia: initParroquia || '',
        sector: initSector || '',
        nombre_predio: initNomPredio || '',
        texto_interno: initTxtInterno || '',
        textos_internos_json: initTxtsJson || [],
        posesionario_id: null,
        linderos,
        status: 'draft'
      };
    });
    setDrafts(initial);
  }, [normalizedFeatures, dpaPrefix]);

  // Actualizar borradores existentes cuando se resuelva el dpaPrefix si están vacíos
  useEffect(() => {
    if (!dpaPrefix) return;
    setDrafts(prev => {
      let hasChanges = false;
      const updated = { ...prev };
      Object.keys(updated).forEach(k => {
        const cur = updated[k];
        const raw = (cur.cod_catastral || '').replace(/\s/g, '');
        // Solo aplicar dpaPrefix si no se extrajo ninguna clave del archivo
        if (raw.length === 0 || raw.length < 4) {
          const newCode = (dpaPrefix + (cur.cod_catastral || '').substring(dpaPrefix.length)).padEnd(19, ' ').substring(0, 19);
          if (newCode !== cur.cod_catastral) {
            updated[k] = { ...cur, cod_catastral: newCode };
            hasChanges = true;
          }
        }
      });
      return hasChanges ? updated : prev;
    });
  }, [dpaPrefix]);

  const currentFeature = normalizedFeatures[currentIndex];
  const currentDraft = drafts[currentIndex] || {
    cod_catastral: '',
    cedula: '',
    nombre_posesionario: '',
    parroquia: '',
    sector: '',
    posesionario_id: null,
    linderos: [],
    status: 'draft'
  };

  // Verificar código catastral
  useEffect(() => {
    const rawCod = (currentDraft.cod_catastral || '').replace(/\s/g, '');
    if (rawCod.length >= 5) {
      const timer = setTimeout(async () => {
        setLoadingCodigo(true);
        try {
          const res = await fetch(`${API_URL}/api/gis/codigos/buscar/${encodeURIComponent(rawCod)}`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (res.ok) {
            const data = await res.json();
            setCodigoMsg('Registrado');
            if (data.cedula_posesionario) {
              handleUpdateDraft('cedula', data.cedula_posesionario);
              handleBuscarPosesionario(data.cedula_posesionario);
            }
          } else {
            setCodigoMsg('Código libre');
          }
        } catch (e) {
          setCodigoMsg('Error');
        } finally {
          setLoadingCodigo(false);
        }
      }, 400);
      return () => clearTimeout(timer);
    } else {
      setCodigoMsg('');
    }
  }, [currentDraft.cod_catastral]);

  const handleUpdateDraft = (field, value) => {
    setDrafts(prev => ({
      ...prev,
      [currentIndex]: {
        ...prev[currentIndex],
        [field]: value
      }
    }));
  };

  const handleUpdateLindero = (linderoIdx, colindante) => {
    setDrafts(prev => {
      const cur = prev[currentIndex] || {};
      const newLinderos = [...(cur.linderos || [])];
      if (newLinderos[linderoIdx]) {
        newLinderos[linderoIdx] = { ...newLinderos[linderoIdx], colindante };
      }
      return {
        ...prev,
        [currentIndex]: {
          ...cur,
          linderos: newLinderos
        }
      };
    });
  };

  const handleBuscarPosesionario = async (cedulaVal) => {
    if (!cedulaVal || cedulaVal.length < 10) return;
    try {
      const res = await fetch(`${API_URL}/api/gis/posesionarios/buscar/${cedulaVal}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const posData = await res.json();
        handleUpdateDraft('nombre_posesionario', posData.nombre || '');
        handleUpdateDraft('posesionario_id', posData.id || null);
      }
    } catch (e) {
      console.error("Error buscando posesionario:", e);
    }
  };

  const handleSaveCurrent = async () => {
    if (!currentFeature || !currentDraft) return;

    const cod = currentDraft.cod_catastral.replace(/\s/g, '');
    if (cod.length !== 19) {
      Swal.fire('Atención', 'La Clave Catastral debe tener exactamente 19 dígitos.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      let finalPosId = currentDraft.posesionario_id;
      if (!finalPosId && currentDraft.cedula && currentDraft.nombre_posesionario) {
        const posRes = await fetch(`${API_URL}/api/gis/posesionarios`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ cedula: currentDraft.cedula, nombre: currentDraft.nombre_posesionario })
        });
        if (posRes.ok) {
          const posJson = await posRes.json();
          finalPosId = posJson.id;
        }
      }

      let coordsText = '';
      currentFeature.utmCoords.forEach(pt => {
        coordsText += `${pt[0].toFixed(2)} ${pt[1].toFixed(2)}\n`;
      });

      const colindantesList = (currentDraft.linderos || []).map(l => l.colindante || '');
      const rumbosList = (currentDraft.linderos || []).map(l => l.rumbo || '');

      const payload = {
        cod_catastral: cod,
        posesionario_id: finalPosId || null,
        cedula_temporal: (!finalPosId && currentDraft.cedula) ? currentDraft.cedula : undefined,
        nombre_temporal: (!finalPosId && currentDraft.nombre_posesionario) ? currentDraft.nombre_posesionario : undefined,
        parroquia: currentDraft.parroquia || undefined,
        sector: currentDraft.sector || undefined,
        nombre_predio: currentDraft.nombre_predio || undefined,
        texto_interno: currentDraft.texto_interno || undefined,
        textos_internos_json: (currentDraft.textos_internos_json && currentDraft.textos_internos_json.length > 0) ? currentDraft.textos_internos_json : undefined,
        empresa_id: activeEmpresa?.id || null,
        proyecto_id: activeProyecto?.id || null,
        geom_geojson: {
          type: "Polygon",
          coordinates: [currentFeature.utmCoords]
        },
        geom_text: coordsText,
        colindantes: colindantesList,
        rumbos: rumbosList,
        es_utm: true
      };

      const res = await fetch(`${API_URL}/api/gis/predios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'Error al guardar el predio en la base de datos');
      }

      const savedData = await res.json();
      
      setDrafts(prev => ({
        ...prev,
        [currentIndex]: {
          ...prev[currentIndex],
          status: 'saved',
          savedPredioId: savedData.id
        }
      }));

      const savedInfo = {
        id: savedData.id,
        cod_catastral: cod,
        nombre_posesionario: currentDraft.nombre_posesionario || '',
        latLngs: currentFeature.latLngs || [],
        positions: currentFeature.latLngs || [],
        center: [currentFeature.centerLat, currentFeature.centerLng],
        utmCoords: currentFeature.utmCoords || [],
        featureIndex: currentIndex,
        totalFeatures: normalizedFeatures.length
      };

      if (onSavedPredio) {
        onSavedPredio(savedInfo);
      }

      // Cerrar inmediatamente el Asistente Atlas para mostrar el predio incorporado en el mapa
      onClose();
    } catch (err) {
      console.error(err);
      Swal.fire({ title: 'Error', text: err.message, icon: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAll = async () => {
    const readyIndices = Object.keys(drafts).filter(k => {
      const d = drafts[k];
      return d && d.status !== 'saved' && d.cod_catastral.replace(/\s/g, '').length === 19;
    });

    if (readyIndices.length === 0) {
      Swal.fire('Sin elementos listos', 'Completa la clave catastral de 19 dígitos en los polígonos que desees registrar.', 'info');
      return;
    }

    const confirm = await Swal.fire({
      title: `¿Guardar ${readyIndices.length} predios?`,
      text: 'Se insertarán en la base de datos catastral generando sus vértices y linderos.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, registrar en BD',
      cancelButtonText: 'Cancelar'
    });

    if (!confirm.isConfirmed) return;

    setIsBatchSaving(true);
    let successCount = 0;

    for (const idxStr of readyIndices) {
      const idx = parseInt(idxStr);
      const feat = normalizedFeatures[idx];
      const draft = drafts[idx];
      if (!feat || !draft) continue;

      try {
        let finalPosId = draft.posesionario_id;
        if (!finalPosId && draft.cedula && draft.nombre_posesionario) {
          const posRes = await fetch(`${API_URL}/api/gis/posesionarios`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ cedula: draft.cedula, nombre: draft.nombre_posesionario })
          });
          if (posRes.ok) {
            const posJson = await posRes.json();
            finalPosId = posJson.id;
          }
        }

        let coordsText = '';
        feat.utmCoords.forEach(pt => {
          coordsText += `${pt[0].toFixed(2)} ${pt[1].toFixed(2)}\n`;
        });

        const payload = {
          cod_catastral: draft.cod_catastral.replace(/\s/g, ''),
          posesionario_id: finalPosId || null,
          cedula_temporal: (!finalPosId && draft.cedula) ? draft.cedula : undefined,
          nombre_temporal: (!finalPosId && draft.nombre_posesionario) ? draft.nombre_posesionario : undefined,
          parroquia: draft.parroquia || undefined,
          sector: draft.sector || undefined,
          nombre_predio: draft.nombre_predio || undefined,
          texto_interno: draft.texto_interno || undefined,
          textos_internos_json: (draft.textos_internos_json && draft.textos_internos_json.length > 0) ? draft.textos_internos_json : undefined,
          empresa_id: activeEmpresa?.id || null,
          proyecto_id: activeProyecto?.id || null,
          geom_geojson: { type: "Polygon", coordinates: [feat.utmCoords] },
          geom_text: coordsText,
          colindantes: (draft.linderos || []).map(l => l.colindante || ''),
          rumbos: (draft.linderos || []).map(l => l.rumbo || ''),
          es_utm: true
        };

        const res = await fetch(`${API_URL}/api/gis/predios`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify(payload)
        });

        if (res.ok) {
          successCount++;
          setDrafts(prev => ({
            ...prev,
            [idx]: { ...prev[idx], status: 'saved' }
          }));
        }
      } catch (e) {
        console.error(`Error en predio ${idx}:`, e);
      }
    }

    setIsBatchSaving(false);
    if (onSavedPredio) {
      const firstSavedIdx = readyIndices[0];
      const feat = firstSavedIdx !== undefined ? normalizedFeatures[parseInt(firstSavedIdx)] : null;
      onSavedPredio({
        batch: true,
        count: successCount,
        latLngs: feat?.latLngs || [],
        positions: feat?.latLngs || []
      });
    }
    onClose();
  };

  const handlePrintWithoutDB = (batchAll = false) => {
    if (!normalizedFeatures || normalizedFeatures.length === 0) return;

    const batchList = normalizedFeatures
      .map((feat, idx) => {
        const item = buildTransientPredioReportData(feat, drafts[idx] || {}, idx, fileName);
        if (item && classifiedData) {
          if (classifiedData.lines) {
            item._extraLines = classifiedData.lines.map(l => {
              const coords = l.geometry?.coordinates || [];
              const isUtm = coords.length > 0 && (Math.abs(coords[0][0]) > 180 || Math.abs(coords[0][1]) > 90);
              const latLngs = coords.map(c => {
                if (isUtm) {
                  const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
                  return [pt[1], pt[0]];
                }
                return [c[1], c[0]];
              });
              return {
                latLngs,
                color: l._style?.color || '#475569',
                weight: l._style?.weight || 2.5,
                dashArray: l._style?.dashType === 'dashed' ? '8, 8' : (l._style?.dashType === 'dotted' ? '3, 6' : null)
              };
            });
          }
          if (classifiedData.texts) {
            item._extraTexts = classifiedData.texts.map(t => {
              const coords = t.geometry?.coordinates || [];
              const isUtm = coords.length > 0 && (Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90);
              let latLng = [0, 0];
              if (isUtm) {
                const pt = proj4('EPSG:32717', 'EPSG:4326', [coords[0], coords[1]]);
                latLng = [pt[1], pt[0]];
              } else if (coords.length >= 2) {
                latLng = [coords[1], coords[0]];
              }
              return {
                latLng,
                text: t.properties?.texto || t._parsedText || '',
                angle: t.properties?.txtangle ?? t._parsedAngle ?? 0,
                fontSize: t._parsedHeight || 10
              };
            });
          }
        }
        return item;
      })
      .filter(Boolean);

    if (batchList.length === 0) {
      Swal.fire('Atención', 'No se pudo preparar la geometría para impresión.', 'warning');
      return;
    }

    const safeIdx = Math.min(currentIndex, batchList.length - 1);
    try {
      sessionStorage.setItem('catastro_transient_batch_list', JSON.stringify(batchList));
      sessionStorage.setItem('catastro_transient_print', JSON.stringify(batchList[safeIdx]));
    } catch (e) {
      console.warn('sessionStorage límite excedido, guardando hoja actual:', e);
      sessionStorage.removeItem('catastro_transient_batch_list');
      sessionStorage.setItem('catastro_transient_print', JSON.stringify(batchList[safeIdx]));
    }

    if (batchAll) {
      navigate(`/reporte/planimetrico/codigo/TEMP_PRINT_0?batch=true&from=1&to=${batchList.length}`);
    } else {
      navigate(`/reporte/planimetrico/codigo/TEMP_PRINT_${safeIdx}`);
    }
  };

  const handleCloseModal = (force = false) => {
    if (force || currentDraft?.status === 'saved') {
      const savedInfo = {
        id: currentDraft?.savedPredioId,
        cod_catastral: (currentDraft?.cod_catastral || '').replace(/\s/g, ''),
        nombre_posesionario: currentDraft?.nombre_posesionario || '',
        parroquia: currentDraft?.parroquia || '',
        sector: currentDraft?.sector || '',
        latLngs: currentFeature?.latLngs || [],
        positions: currentFeature?.latLngs || [],
        center: currentFeature ? [currentFeature.centerLat, currentFeature.centerLng] : null,
        utmCoords: currentFeature?.utmCoords || [],
        featureIndex: currentIndex,
        totalFeatures: normalizedFeatures.length
      };
      if (onSavedPredio) {
        onSavedPredio(savedInfo);
      }
    }
    onClose();
  };

  const totalPolygons = normalizedFeatures.length;
  const savedCount = Object.values(drafts).filter(d => d.status === 'saved').length;
  const codStr = (cleanCadastralCode(currentDraft.cod_catastral) || '').padEnd(19, ' ');

  useEffect(() => {
    if (totalPolygons === 0) {
      const timer = setTimeout(() => {
        onClose();
      }, 6000);
      return () => clearTimeout(timer);
    }
  }, [totalPolygons, onClose]);

  if (totalPolygons === 0) {
    return (
      <div 
        style={{
          position: 'fixed',
          top: '25px',
          right: '25px',
          zIndex: 10001,
          pointerEvents: 'none',
          display: 'flex',
          justifyContent: 'flex-end',
          maxWidth: '390px',
          width: 'calc(100vw - 50px)'
        }}
      >
        <div 
          style={{
            pointerEvents: 'auto',
            background: '#ffffff',
            color: '#0f172a',
            border: '1px solid #fee2e2',
            borderLeft: '4px solid #ef4444',
            borderRadius: '10px',
            padding: '12px 16px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '12px'
          }}
        >
          <div style={{ color: '#ef4444', marginTop: '2px', flexShrink: 0 }}>
            <AlertCircle size={20} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: '700', fontSize: '13px', color: '#0f172a' }}>
              No se detectaron polígonos válidos
            </div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px', lineHeight: '1.4' }}>
              El archivo no contiene geometrías tipo polígono o polilíneas de al menos 3 vértices.
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              cursor: 'pointer',
              padding: '2px 4px',
              display: 'flex',
              alignItems: 'center',
              borderRadius: '4px',
              transition: 'all 0.2s',
              marginLeft: '4px'
            }}
            title="Cerrar notificación"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="atlas-modal-overlay">
      <div className="atlas-modal-container">
        
        {/* Header */}
        <div className="atlas-header">
          <div className="atlas-title-group">
            <h2>
              <Sparkles size={20} /> Asistente Atlas: Incorporación a Capas Principales
            </h2>
            <span className="atlas-badge atlas-badge-draft">
              📁 {fileName}
            </span>
            {currentFeature?.wasConverted && (
              <span className="atlas-badge atlas-badge-converted">
                📐 Polilínea cerrada a Polígono
              </span>
            )}
            {currentDraft.status === 'saved' ? (
              <span className="atlas-badge atlas-badge-saved">
                ✓ Incorporado a Capas Principales
              </span>
            ) : (
              <span className="atlas-badge atlas-badge-draft">
                🟡 Pendiente de Incorporar
              </span>
            )}
          </div>

          {/* Navigation Controls */}
          <div className="atlas-nav-toolbar">
            <button 
              className="atlas-nav-btn" 
              onClick={() => setCurrentIndex(0)} 
              disabled={currentIndex === 0}
              title="Primer polígono"
            >
              <ChevronsLeft size={18} />
            </button>
            <button 
              className="atlas-nav-btn" 
              onClick={() => setCurrentIndex(prev => Math.max(0, prev - 1))} 
              disabled={currentIndex === 0}
              title="Anterior"
            >
              <ChevronLeft size={18} />
            </button>

            <span className="atlas-nav-status">
              Hoja {currentIndex + 1} de {totalPolygons}
            </span>

            <button 
              className="atlas-nav-btn" 
              onClick={() => setCurrentIndex(prev => Math.min(totalPolygons - 1, prev + 1))} 
              disabled={currentIndex === totalPolygons - 1}
              title="Siguiente"
            >
              <ChevronRight size={18} />
            </button>
            <button 
              className="atlas-nav-btn" 
              onClick={() => setCurrentIndex(totalPolygons - 1)} 
              disabled={currentIndex === totalPolygons - 1}
              title="Último polígono"
            >
              <ChevronsRight size={18} />
            </button>
          </div>

          <button className="atlas-nav-btn" onClick={() => handleCloseModal()} title="Cerrar Atlas">
            <X size={20} />
          </button>
        </div>

        {/* Body Split */}
        <div className="atlas-body">
          
          {/* Left: Mini-Map Viewer */}
          <div className="atlas-map-pane">
            <div className="atlas-map-overlay">
              <div className="atlas-map-overlay-item">
                <span className="atlas-map-overlay-label">Área</span>
                <span className="atlas-map-overlay-val">{currentFeature.areaM2} m² ({currentFeature.areaHa} Ha)</span>
              </div>
              <div className="atlas-map-overlay-item">
                <span className="atlas-map-overlay-label">Perímetro</span>
                <span className="atlas-map-overlay-val">{currentFeature.perimetro} m</span>
              </div>
              <div className="atlas-map-overlay-item">
                <span className="atlas-map-overlay-label">Vértices</span>
                <span className="atlas-map-overlay-val">{currentFeature.latLngs.length - 1} pts</span>
              </div>
            </div>

            {/* Base Layer Switcher */}
            <div className="atlas-map-layer-selector">
              <button 
                className={`atlas-layer-btn ${baseMap === 'google-sat' ? 'active' : ''}`}
                onClick={() => setBaseMap('google-sat')}
                title="Google Satélite"
              >
                🛰️ Satélite
              </button>
              <button 
                className={`atlas-layer-btn ${baseMap === 'osm' ? 'active' : ''}`}
                onClick={() => setBaseMap('osm')}
                title="OpenStreetMap"
              >
                🗺️ OpenStreetMap
              </button>
              <button 
                className={`atlas-layer-btn ${baseMap === 'hybrid' ? 'active' : ''}`}
                onClick={() => setBaseMap('hybrid')}
                title="Google Híbrido"
              >
                🏙️ Híbrido
              </button>
              <button 
                className={`atlas-layer-btn ${baseMap === 'esri' ? 'active' : ''}`}
                onClick={() => setBaseMap('esri')}
                title="Esri World Imagery"
              >
                🌍 Esri
              </button>
              <select
                value={fixedScale}
                onChange={e => setFixedScale(e.target.value)}
                className="atlas-layer-btn"
                style={{ cursor: 'pointer', fontWeight: 700 }}
                title="Escala cartográfica fija estilo QGIS Layout"
              >
                <option value="auto">📐 Escala Auto</option>
                <option value="250">1 : 250</option>
                <option value="500">1 : 500</option>
                <option value="1000">1 : 1.000</option>
                <option value="2500">1 : 2.500</option>
                <option value="5000">1 : 5.000</option>
                <option value="10000">1 : 10.000</option>
              </select>
              <button
                type="button"
                className={`atlas-layer-btn ${showUtmGrid ? 'active' : ''}`}
                onClick={() => setShowUtmGrid(g => !g)}
                title="Mostrar / ocultar Grilla de Coordenadas UTM 17S"
              >
                # Grilla UTM
              </button>
            </div>

            <MapContainer 
              center={currentFeature.latLngs[0]} 
              zoom={18} 
              zoomSnap={0.05}
              style={{ width: '100%', height: '100%' }}
              zoomControl={false}
              maxZoom={25}
            >
              {baseMap === 'google-sat' && (
                <TileLayer 
                  url="https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"
                  attribution="Google Satélite"
                  maxNativeZoom={20}
                  maxZoom={25}
                />
              )}
              {baseMap === 'osm' && (
                <TileLayer 
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution='&copy; OpenStreetMap'
                  maxNativeZoom={19}
                  maxZoom={25}
                />
              )}
              {baseMap === 'hybrid' && (
                <TileLayer 
                  url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
                  attribution="Google Híbrido"
                  maxNativeZoom={20}
                  maxZoom={25}
                />
              )}
              {baseMap === 'esri' && (
                <TileLayer 
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                  attribution="Tiles &copy; Esri"
                  maxNativeZoom={18}
                  maxZoom={25}
                />
              )}
              
              <MapBoundsUpdater coords={currentFeature.latLngs} fixedScale={fixedScale} />
              <UtmGridOverlay enabled={showUtmGrid} />

              <Polygon 
                positions={currentFeature.latLngs} 
                pathOptions={{
                  color: currentDraft.status === 'saved' ? '#22c55e' : '#0284c7',
                  fillColor: currentDraft.status === 'saved' ? '#22c55e' : '#38bdf8',
                  fillOpacity: 0.35,
                  weight: 3
                }} 
              />

              {/* Líneas auxiliares de linderación (Capa Linderos) */}
              {classifiedData && classifiedData.lines && classifiedData.lines.map((l, lIdx) => {
                const coords = l.geometry?.coordinates || [];
                const isUtm = coords.length > 0 && (Math.abs(coords[0][0]) > 180 || Math.abs(coords[0][1]) > 90);
                const lPositions = coords.map(c => isUtm ? (() => { const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]); return [pt[1], pt[0]]; })() : [c[1], c[0]]);
                return (
                  <Polyline 
                    key={`modal-line-${lIdx}`}
                    positions={lPositions}
                    pathOptions={{
                      color: l._style?.color || '#475569',
                      weight: l._style?.weight || 2.5,
                      dashArray: l._style?.dashType === 'dashed' ? '8, 8' : (l._style?.dashType === 'dotted' ? '3, 6' : null)
                    }}
                  />
                );
              })}

              {/* Rótulos y textos rotados (Capa Texto con txtangle) */}
              {classifiedData && classifiedData.texts && classifiedData.texts.map((t, tIdx) => {
                const coords = t.geometry?.coordinates || [];
                const isUtm = coords.length > 0 && (Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90);
                const tPos = isUtm 
                  ? (() => { const pt = proj4('EPSG:32717', 'EPSG:4326', [coords[0], coords[1]]); return [pt[1], pt[0]]; })()
                  : [coords[1], coords[0]];
                const tText = t.properties?.texto || t._parsedText || '';
                const tAngle = t.properties?.txtangle ?? t._parsedAngle ?? 0;
                return (
                  <Marker
                    key={`modal-txt-${tIdx}`}
                    position={tPos}
                    icon={createQgisRotatedTextIcon(tText, tAngle, false, { fontSize: 10, color: '#1e293b' })}
                  />
                );
              })}

              {/* Marcadores de vértices P01, P02... con etiquetas de texto visibles */}
              {(currentFeature?.latLngs || []).slice(0, -1).map((pt, vIdx) => (
                <Marker
                  key={`v-${vIdx}`}
                  position={pt}
                  icon={createVertexLabelIcon(
                    currentFeature?.vertexLabels?.[vIdx] || `P${String(vIdx + 1).padStart(2, '0')}`, 
                    pt[0], 
                    pt[1], 
                    currentFeature?.centerLat || pt[0], 
                    currentFeature?.centerLng || pt[1]
                  )}
                />
              ))}

              {/* Cotas de distancia en cada tramo del polígono */}
              {(currentFeature?.midPoints || []).map((mp, mIdx) => (
                <Marker 
                  key={`dist-${mIdx}`}
                  position={mp.center}
                  icon={createDistanceLabelIcon(
                    mp.distancia,
                    mp.p1,
                    mp.p2,
                    currentFeature?.centerLat,
                    currentFeature?.centerLng
                  )}
                />
              ))}
            </MapContainer>
          </div>

          {/* Right: Attribute Form & Topology Table */}
          <div className="atlas-form-pane">
            
            {/* Clave Catastral Segmentada (19 dígitos) */}
            <div className="atlas-field-group">
              <label>
                <span>Clave Catastral (19 dígitos) *</span>
                <span style={{ fontSize: '0.75rem', fontWeight: 'normal' }}>Prov-Cant-Parr-Zona-Sect-Pol-Pred-Div</span>
              </label>

              <div className="atlas-clave-container">
                {/* 0. Provincia (2) */}
                <input 
                  id="atlas-cc-0"
                  type="text" 
                  maxLength={2} 
                  placeholder="Pr" 
                  title="Provincia (2 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '40px' }} 
                  value={codStr.substring(0, 2).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (val + codStr.substring(2)).padEnd(19, ' ').substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 2) document.getElementById('atlas-cc-1')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 1. Cantón (2) */}
                <input 
                  id="atlas-cc-1"
                  type="text" 
                  maxLength={2} 
                  placeholder="Ca" 
                  title="Cantón (2 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '40px' }} 
                  value={codStr.substring(2, 4).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 2) + val.padEnd(2, ' ') + codStr.substring(4)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 2) document.getElementById('atlas-cc-2')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 2. Parroquia (2) */}
                <input 
                  id="atlas-cc-2"
                  type="text" 
                  maxLength={2} 
                  placeholder="Pa" 
                  title="Parroquia (2 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '40px' }} 
                  value={codStr.substring(4, 6).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 4) + val.padEnd(2, ' ') + codStr.substring(6)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 2) document.getElementById('atlas-cc-3')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 3. Zona (2) */}
                <input 
                  id="atlas-cc-3"
                  type="text" 
                  maxLength={2} 
                  placeholder="Zo" 
                  title="Zona (2 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '40px' }} 
                  value={codStr.substring(6, 8).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 6) + val.padEnd(2, ' ') + codStr.substring(8)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 2) document.getElementById('atlas-cc-4')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 4. Sector (2) */}
                <input 
                  id="atlas-cc-4"
                  type="text" 
                  maxLength={2} 
                  placeholder="Se" 
                  title="Sector (2 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '40px' }} 
                  value={codStr.substring(8, 10).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 8) + val.padEnd(2, ' ') + codStr.substring(10)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 2) document.getElementById('atlas-cc-5')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 5. Polígono (3) */}
                <input 
                  id="atlas-cc-5"
                  type="text" 
                  maxLength={3} 
                  placeholder="Pol" 
                  title="Polígono (3 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '48px' }} 
                  value={codStr.substring(10, 13).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 10) + val.padEnd(3, ' ') + codStr.substring(13)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 3) document.getElementById('atlas-cc-6')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 6. Predio (3) */}
                <input 
                  id="atlas-cc-6"
                  type="text" 
                  maxLength={3} 
                  placeholder="Pre" 
                  title="Predio (3 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '48px' }} 
                  value={codStr.substring(13, 16).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 13) + val.padEnd(3, ' ') + codStr.substring(16)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                    if (val.length === 3) document.getElementById('atlas-cc-7')?.focus();
                  }} 
                />
                <span className="atlas-clave-sep">-</span>

                {/* 7. División (3) */}
                <input 
                  id="atlas-cc-7"
                  type="text" 
                  maxLength={3} 
                  placeholder="Div" 
                  title="División (3 dígitos)" 
                  className="atlas-clave-input" 
                  style={{ width: '48px' }} 
                  value={codStr.substring(16, 19).trim()} 
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '');
                    const newCod = (codStr.substring(0, 16) + val.padEnd(3, ' ') + codStr.substring(19)).substring(0, 19);
                    handleUpdateDraft('cod_catastral', newCod);
                  }} 
                />

                <div style={{ marginLeft: '6px' }}>
                  {loadingCodigo && <Loader2 size={16} className="spin" color="var(--accent-color)" />}
                  {!loadingCodigo && codigoMsg === 'Registrado' && <Check size={16} color="#eab308" />}
                </div>
              </div>

              <small style={{ color: codigoMsg === 'Código libre' ? '#16a34a' : 'var(--text-muted)', marginTop: '2px', display: 'block', fontSize: '0.75rem', minHeight: '16px' }}>
                {codigoMsg === 'Registrado' ? 'Código existente (asignando posesionario...)' : (currentDraft.cod_catastral.replace(/\s/g, '').length !== 19 && currentDraft.cod_catastral.replace(/\s/g, '').length > 0 ? 'Faltan dígitos (19 obligatorios)' : (codigoMsg || ''))}
              </small>
            </div>

            {/* Posesionario */}
            <div className="atlas-row">
              <div className="atlas-field-group">
                <label>Cédula / RUC</label>
                <input 
                  type="text" 
                  className="atlas-input"
                  value={currentDraft.cedula}
                  onChange={e => {
                    handleUpdateDraft('cedula', e.target.value);
                    if (e.target.value.length >= 10) handleBuscarPosesionario(e.target.value);
                  }}
                  placeholder="10 dígitos..."
                  maxLength={13}
                />
              </div>
              <div className="atlas-field-group" style={{ flex: 1.5 }}>
                <label>Nombre del Posesionario</label>
                <input 
                  type="text" 
                  className="atlas-input"
                  value={currentDraft.nombre_posesionario}
                  onChange={e => handleUpdateDraft('nombre_posesionario', e.target.value)}
                  placeholder="Nombre completo..."
                />
              </div>
            </div>

            {/* Parroquia y Sector */}
            <div className="atlas-row" style={{ marginTop: '4px' }}>
              <div className="atlas-field-group">
                <label>Parroquia</label>
                <input 
                  type="text" 
                  className="atlas-input"
                  value={currentDraft.parroquia || ''}
                  onChange={e => handleUpdateDraft('parroquia', e.target.value)}
                  placeholder="Ej. CATARAMA, RICAURTE..."
                />
              </div>
              <div className="atlas-field-group" style={{ flex: 1.5 }}>
                <label>Sector / Recinto</label>
                <input 
                  type="text" 
                  className="atlas-input"
                  value={currentDraft.sector || ''}
                  onChange={e => handleUpdateDraft('sector', e.target.value)}
                  placeholder="Ej. LAS CASITAS, EL CRISTAL..."
                />
              </div>
            </div>

            {/* Tabla de Linderos & Colindantes */}
            <div className="atlas-field-group" style={{ flex: 1 }}>
              <label>
                <span>Linderos y Colindancias</span>
                <span style={{ fontSize: '0.75rem' }}>{currentDraft.linderos.length} tramos calculados</span>
              </label>

              <div className="atlas-table-container">
                <table className="atlas-table">
                  <thead>
                    <tr>
                      <th style={{ width: '75px' }}>Tramo</th>
                      <th style={{ width: '80px' }}>Distancia</th>
                      <th style={{ width: '130px' }}>Rumbo</th>
                      <th>Colindante</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentDraft.linderos.map((lin, lIdx) => (
                      <tr key={`lin-${lIdx}`}>
                        <td style={{ fontWeight: '600', color: 'var(--accent-color)' }}>{lin.tramo}</td>
                        <td>{lin.distancia} m</td>
                        <td style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{lin.rumbo}</td>
                        <td>
                          <input 
                            type="text" 
                            value={lin.colindante || ''}
                            onChange={e => handleUpdateLindero(lIdx, e.target.value)}
                            placeholder="Ej. Calle Principal / Pedro Díaz"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

          </div>

        </div>

        {/* Footer */}
        <div className="atlas-footer">
          <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '15px' }}>
            <span>Registrados: <b>{savedCount}</b> de {totalPolygons}</span>
            <span>Empresa: <b>{activeEmpresa?.nombre || 'General'}</b></span>
          </div>

          <div className="atlas-actions-right">
            {onCancelAll && (
              <button 
                className="atlas-btn-cancel-all" 
                onClick={onCancelAll}
                title="Descartar este shapefile y quitar polígonos del mapa"
              >
                <Trash2 size={16} /> Descartar Shapefile
              </button>
            )}

            <button className="atlas-btn-close" onClick={() => handleCloseModal()} title="Cerrar ventana pero mantener polígonos en el mapa">
              Cerrar
            </button>

            <button
              type="button"
              onClick={() => handlePrintWithoutDB(false)}
              style={{
                padding: '9px 14px',
                borderRadius: '8px',
                border: '1px solid #8b5cf6',
                background: 'rgba(139, 92, 246, 0.14)',
                color: '#c4b5fd',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
              title="Generar e imprimir las 2 hojas del Reporte Planimétrico de este polígono sin guardarlo en la Base de Datos"
            >
              <Printer size={16} /> Imprimir Hoja (Sin BD)
            </button>

            {totalPolygons > 1 && (
              <button
                type="button"
                onClick={() => handlePrintWithoutDB(true)}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  border: '1px solid #7c3aed',
                  background: 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
                title="Imprimir en lote las 2 hojas de todos los polígonos del archivo sin subirlos a la Base de Datos"
              >
                <Printer size={16} /> Imprimir Lote ({totalPolygons}) Sin BD
              </button>
            )}

            <button 
              className={`atlas-btn-save ${currentDraft.status === 'saved' ? 'atlas-btn-saved' : ''}`} 
              onClick={currentDraft.status === 'saved' ? () => handleCloseModal(true) : handleSaveCurrent}
              disabled={isSaving}
              title={currentDraft.status === 'saved' ? 'Cerrar y enfocar el predio exportado en el mapa principal' : 'Incorporar a Capa Principal'}
            >
              {isSaving ? <Loader2 className="spin" size={16} /> : currentDraft.status === 'saved' ? <Check size={16} /> : <Save size={16} />}
              {currentDraft.status === 'saved' ? '✓ Incorporado — Ver en el Mapa' : 'Incorporar a Capa Principal'}
            </button>

            {totalPolygons > 1 && (
              <button 
                className="atlas-btn-batch" 
                onClick={handleSaveAll}
                disabled={isBatchSaving}
              >
                {isBatchSaving ? <Loader2 className="spin" size={16} /> : <Database size={16} />}
                Incorporar Todos a Capa Principal
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
