import React, { useState, useEffect, useContext, useMemo, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { MapContainer, TileLayer, Polygon, Marker, Polyline, useMap, LayersControl, ScaleControl, GeoJSON, CircleMarker } from 'react-leaflet';
import L from 'leaflet';
import proj4 from 'proj4';

// Definir proyección UTM 17S
proj4.defs("EPSG:32717", "+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs");
import { Printer, ArrowLeft, Loader2, ChevronsLeft, ChevronLeft, ChevronRight, ChevronsRight, AlertCircle, Save, Layers, Maximize2, X, ZoomIn, Copy } from 'lucide-react';
import { API_URL } from '../../services/api';
import { getOfflinePredioById } from '../../services/offlineDB';
import { AppContext } from '../../context/AppContext';
import { showSuccess, showError } from '../../utils/swal';
import { escapeHtml } from '../../utils/sanitize';
import PlanimetricoSheet from './PlanimetricoSheet';
import { normalizeVerticesAndLinderos, parseWktPolygonCoords, parseWktPointCoords, parseWktLineCoords, fetchCadGeoJsonForCenter } from '../../utils/geometryUtils';
import BatchPrintModal from './BatchPrintModal';
import { ETIQUETA_VACIA, cargarEtiqueta, guardarEtiquetaLocal, etiquetaEsLocal, etiquetaParaBd, textosEtiquetaPorDefecto } from './etiquetaPredio';
import './ReportePlanimetrico.css';

// Helper: Crear icono de texto Leaflet
const createTextIcon = (text, className, pointSize = 6, textSize = 10, lat = 0, lng = 0, centerLat = 0, centerLng = 0) => {
  const dy = lat - centerLat;
  const dx = lng - centerLng;
  // dy is inverted for DOM coordinates
  const angle = Math.atan2(-dy, dx);

  // Distance to offset the label outwards
  const dist = (pointSize / 2) + 8 + (textSize / 2);

  const offsetX = Math.cos(angle) * dist;
  const offsetY = Math.sin(angle) * dist;

  const safeText = escapeHtml(text);

  return L.divIcon({
    className: className,
    html: `
      <div style="position: relative; width: ${pointSize}px; height: ${pointSize}px; background: #ffb6c1; border: 1px solid black; border-radius: 50%;">
        <span style="position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%) translate(${offsetX}px, ${offsetY}px); font-size: ${textSize}px; font-weight: bold; color: black; white-space: nowrap; text-shadow: 1px 1px 0 #fff, -1px 1px 0 #fff, 1px -1px 0 #fff, -1px -1px 0 #fff;">${safeText}</span>
      </div>
    `,
    iconSize: [pointSize, pointSize],
    iconAnchor: [pointSize / 2, pointSize / 2]
  });
};

const createRotatedTextIcon = (colindante, medida, p1, p2, centerLat, centerLng) => {
  let angle = Math.atan2(-(p2[0] - p1[0]), (p2[1] - p1[1])) * (180 / Math.PI);
  if (angle > 90 || angle < -90) angle += 180;

  const midLat = (p1[0] + p2[0]) / 2;
  const midLng = (p1[1] + p2[1]) / 2;
  const dy = midLat - centerLat;
  const dx = midLng - centerLng;
  const outAngle = Math.atan2(-dy, dx);

  const offsetMedida = 10;
  const offMx = Math.cos(outAngle) * offsetMedida;
  const offMy = Math.sin(outAngle) * offsetMedida;

  const offsetColindante = 40;
  const offCx = Math.cos(outAngle) * offsetColindante;
  const offCy = Math.sin(outAngle) * offsetColindante;

  const safeMedida = escapeHtml(medida);
  const safeColindante = escapeHtml(colindante);

  return L.divIcon({
    className: 'lindero-rotated',
    html: `
      <div style="position: absolute; transform: translate(-50%, -50%) translate(${offMx}px, ${offMy}px) rotate(${angle}deg); white-space: nowrap; font-size: 10px; font-weight: bold; color: #37474f; text-shadow: 1px 1px 0 #fff, -1px 1px 0 #fff, 1px -1px 0 #fff, -1px -1px 0 #fff;">
        ${safeMedida}
      </div>
      ${colindante ? `
      <div style="position: absolute; transform: translate(-50%, -50%) translate(${offCx}px, ${offCy}px) rotate(${angle}deg); white-space: nowrap; font-size: 10px; font-weight: bold; color: #1a237e; text-shadow: 1px 1px 0 #fff, -1px 1px 0 #fff, 1px -1px 0 #fff, -1px -1px 0 #fff;">
        ${safeColindante}
      </div>` : ''}
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
};

// Helper: Determinar cuadrantes cardinales de linderos
const getCardinalOrientations = (vertices = []) => {
  const n = vertices.length;
  if (n < 3) return [];
  if (n === 3) return ['NORTE', 'ESTE', 'OESTE'];

  const coords = vertices.map(v => {
    let x = v.coord_x;
    let y = v.coord_y;
    if ((x === undefined || y === undefined || x === null || y === null) && v.geom_wkt) {
      const pt = parseWktPointCoords(v.geom_wkt);
      if (pt) {
        x = pt.lng;
        y = pt.lat;
      }
    }
    return { x: Number(x) || 0, y: Number(y) || 0 };
  });

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const { x, y } = coords[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const spanX = (maxX - minX) || 1;
  const spanY = (maxY - minY) || 1;

  let neIdx = 1;
  let bestNe = -Infinity;
  const maxNeLimit = Math.max(1, n - 3);
  for (let i = 1; i <= maxNeLimit; i++) {
    const normX = (coords[i].x - minX) / spanX;
    const normY = (coords[i].y - minY) / spanY;
    const score = normY + normX;
    if (score > bestNe) {
      bestNe = score;
      neIdx = i;
    }
  }

  let seIdx = Math.min(n - 2, neIdx + 1);
  let bestSe = -Infinity;
  const maxSeLimit = Math.max(seIdx, n - 2);
  for (let i = neIdx + 1; i <= maxSeLimit; i++) {
    const normX = (coords[i].x - minX) / spanX;
    const normY = (coords[i].y - minY) / spanY;
    const score = -normY + normX;
    if (score > bestSe) {
      bestSe = score;
      seIdx = i;
    }
  }

  let swIdx = Math.min(n - 1, seIdx + 1);
  let bestSw = -Infinity;
  for (let i = seIdx + 1; i < n; i++) {
    const normX = (coords[i].x - minX) / spanX;
    const normY = (coords[i].y - minY) / spanY;
    const score = -normY - normX;
    if (score > bestSw) {
      bestSw = score;
      swIdx = i;
    }
  }

  const res = [];
  for (let i = 0; i < n; i++) {
    if (i < neIdx) res.push('NORTE');
    else if (i < seIdx) res.push('ESTE');
    else if (i < swIdx) res.push('SUR');
    else res.push('OESTE');
  }
  return res;
};

const MapScaleUpdater = ({ scaleValue, polygonCoords, setCalculatedScale, setGraphicScale }) => {
  const map = useMap();

  useEffect(() => {
    const updateGraphicScale = () => {
      const centerLatLng = map.getCenter();
      const pointC = map.latLngToContainerPoint(centerLatLng);
      const pointX = L.point(pointC.x + 300, pointC.y); // Usar 300px de referencia
      const latLngX = map.containerPointToLatLng(pointX);
      const dist300px = centerLatLng.distanceTo(latLngX);

      const getRoundNum = (num) => {
        const pow10 = Math.pow(10, (Math.floor(num) + '').length - 1);
        let d = num / pow10;
        d = d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1;
        return pow10 * d;
      };

      const maxMeters = getRoundNum(dist300px);
      const totalWidthPx = (maxMeters / dist300px) * 300;

      const segments = 5;
      const segmentMeters = maxMeters / segments;

      const ticks = [];
      for (let i = 0; i <= segments; i++) {
        ticks.push(i * segmentMeters);
      }

      if (setGraphicScale) {
        setGraphicScale({ totalWidthPx, ticks });
      }
    };

    if (!polygonCoords || polygonCoords.length === 0) return;

    const validCoords = polygonCoords.filter(p => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && !isNaN(p[0]) && !isNaN(p[1]) && isFinite(p[0]) && isFinite(p[1]));
    if (validCoords.length === 0) return;

    const lats = validCoords.map(p => p[0]);
    const lngs = validCoords.map(p => p[1]);
    const center = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lngs) + Math.max(...lngs)) / 2];

    if (isNaN(center[0]) || isNaN(center[1])) return;

    try {
      map.invalidateSize({ animate: false });
    } catch (e) { }

    if (scaleValue === 'Auto') {
      try {
        map.fitBounds(validCoords, { padding: [80, 80], animate: false });
        const z = map.getZoom();
        let s = Math.round(1000 * Math.pow(2, 19 - z));
        if (s > 1000) s = Math.round(s / 100) * 100;
        else if (s > 100) s = Math.round(s / 50) * 50;
        setCalculatedScale(`~ 1:${s}`);
      } catch (e) { }
    } else {
      let s = 1000;
      if (scaleValue && scaleValue.includes(':')) {
        const val = parseInt(scaleValue.split(':')[1].replace(/\D/g, ''));
        if (!isNaN(val) && val > 0) s = val;
      }
      const z = 19 - Math.log2(s / 1000);
      if (!isNaN(z) && isFinite(z)) {
        map.setView(center, z, { animate: false });
      }
      setCalculatedScale(scaleValue);
    }

    updateGraphicScale();
    map.on('moveend zoomend', updateGraphicScale);
    return () => map.off('moveend zoomend', updateGraphicScale);
  }, [scaleValue, map, polygonCoords, setCalculatedScale, setGraphicScale]);
  return null;
};

const UtmGrid = ({ setMapGridLabels, isMinimap = false }) => {
  const map = useMap();
  const [gridLines, setGridLines] = useState([]);

  useEffect(() => {
    const updateGrid = () => {
      const bounds = map.getBounds();

      const swUtm = proj4('EPSG:4326', 'EPSG:32717', [bounds.getWest(), bounds.getSouth()]);
      const neUtm = proj4('EPSG:4326', 'EPSG:32717', [bounds.getEast(), bounds.getNorth()]);

      const widthUtm = Math.abs(neUtm[0] - swUtm[0]);
      let step = 1000;
      if (isMinimap) {
        step = widthUtm > 6000 ? 2000 : 1000;
      } else {
        if (widthUtm < 200) step = 20;
        else if (widthUtm < 500) step = 50;
        else if (widthUtm < 1500) step = 100;
        else if (widthUtm < 5000) step = 500;
        else if (widthUtm < 15000) step = 1000;
        else step = 5000;
      }

      const lines = [];
      const labels = { top: [], bottom: [], left: [], right: [] };

      const minX = Math.floor(swUtm[0] / step) * step;
      const maxX = Math.ceil(neUtm[0] / step) * step;
      const minY = Math.floor(swUtm[1] / step) * step;
      const maxY = Math.ceil(neUtm[1] / step) * step;

      // Vertical lines (Eastings)
      for (let x = minX; x <= maxX; x += step) {
        if (x === 0) continue;
        const bottom = proj4('EPSG:32717', 'EPSG:4326', [x, minY]);
        const top = proj4('EPSG:32717', 'EPSG:4326', [x, maxY]);
        lines.push([[bottom[1], bottom[0]], [top[1], top[0]]]);

        const ptTop = map.latLngToContainerPoint([top[1], top[0]]);
        labels.top.push({ text: x.toString(), val: ptTop.x });

        const ptBottom = map.latLngToContainerPoint([bottom[1], bottom[0]]);
        labels.bottom.push({ text: x.toString(), val: ptBottom.x });
      }

      // Horizontal lines (Northings)
      for (let y = minY; y <= maxY; y += step) {
        if (y === 0) continue;
        const left = proj4('EPSG:32717', 'EPSG:4326', [minX, y]);
        const right = proj4('EPSG:32717', 'EPSG:4326', [maxX, y]);
        lines.push([[left[1], left[0]], [right[1], right[0]]]);

        const ptLeft = map.latLngToContainerPoint([left[1], left[0]]);
        labels.left.push({ text: y.toString(), val: ptLeft.y });

        const ptRight = map.latLngToContainerPoint([right[1], right[0]]);
        labels.right.push({ text: y.toString(), val: ptRight.y });
      }

      setGridLines(lines);
      if (setMapGridLabels) setMapGridLabels(labels);
    };

    updateGrid();
    map.on('moveend zoomend', updateGrid);
    return () => map.off('moveend zoomend', updateGrid);
  }, [map, setMapGridLabels, isMinimap]);

  return (
    <>
      {gridLines.map((line, i) => (
        <Polyline key={i} positions={line} pathOptions={{ color: '#444444', weight: isMinimap ? 0.4 : 0.6, opacity: 0.6 }} />
      ))}
    </>
  );
};

export default function ReportePlanimetrico() {
  const { id, codigo } = useParams();
  const navigate = useNavigate();
  const { activeEmpresa, setGlobalEmpresa, activeProyecto } = useContext(AppContext);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  // Asegurar que activeEmpresa cuenta con todos los datos frescos (logo_url, bandera_url, etc.)
  useEffect(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    fetch(`${API_URL}/api/empresas`, { headers: { 'Authorization': `Bearer ${token}` } })
      .then(r => r.json())
      .then(empresas => {
        if (Array.isArray(empresas) && empresas.length > 0) {
          const fresh = activeEmpresa
            ? empresas.find(e => e.id === activeEmpresa.id) || empresas[0]
            : empresas[0];
          if (fresh) {
            setGlobalEmpresa(fresh);
          }
        }
      })
      .catch(console.error);
  }, [activeEmpresa?.id]);

  const [allPredios, setAllPredios] = useState([]);

  const [scale, setScale] = useState('Auto');
  const [customScale, setCustomScale] = useState('');
  const [calculatedScale, setCalculatedScale] = useState('Auto');
  const [graphicScale, setGraphicScale] = useState({ totalWidthPx: 200, ticks: [0, 50, 100, 150, 200, 250] });
  const [mapGridLabels, setMapGridLabels] = useState({ top: [], bottom: [], left: [], right: [] });
  const [minimapGridLabels, setMinimapGridLabels] = useState({ top: [], bottom: [], left: [], right: [] });

  const [showTextModal, setShowTextModal] = useState(false);
  const [codigoCarta, setCodigoCarta] = useState('');
  const [nombreCarta, setNombreCarta] = useState('');
  const [nombreCuadricula, setNombreCuadricula] = useState('ZONA 17S');
  const [sectorCarta, setSectorCarta] = useState('');
  const [parroquiaCarta, setParroquiaCarta] = useState('');
  const [cartasCatalog, setCartasCatalog] = useState([]);
  const [isSavingCarta, setIsSavingCarta] = useState(false);

  // Estados de Capa de Fondo para el Mapa Referencial Pequeño
  const [fondoMinimapa, setFondoMinimapa] = useState('cad'); // 'cad' | 'osm' | 'satelital' | 'blanco'
  const [cadArchivosList, setCadArchivosList] = useState([]);
  const [selectedCadFile, setSelectedCadFile] = useState('');
  const [cadGeoJson, setCadGeoJson] = useState(null);
  const [isLoadingCad, setIsLoadingCad] = useState(false);

  // Estado de Ventana Emergente de Previsualización Interactiva
  const [previewModal, setPreviewModal] = useState({ isOpen: false, type: 'plano' }); // 'plano' | 'minimapa'
  const [modalLayerType, setModalLayerType] = useState('cad'); // 'cad' | 'satelital' | 'osm' | 'blanco'

  // Controles de tamaño de puntos y texto
  const [pointSize, setPointSize] = useState(6);
  const [textSize, setTextSize] = useState(10);

  const [searchParams] = useSearchParams();
  const autoBatch = searchParams.get('batch') === 'true';

  // Estados de Impresión Masiva (Batch Print)
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [isBatchPrinting, setIsBatchPrinting] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0, message: '' });
  const [batchDataList, setBatchDataList] = useState([]);
  const [duplexMode, setDuplexMode] = useState(true); // Modo Dúplex Inteligente (Cara a Cara)
  const [currentLoteInfo, setCurrentLoteInfo] = useState({ loteNum: 1, fromIdx: 1, toIdx: 200, totalLotes: 1 });

  const predefinedScales = ['Auto', '1:100', '1:500', '1:1000', '1:1500', '1:2000', '1:2500', '1:3000', '1:4000', '1:5000', '1:10000', '1:50000'];

  const fetchCartasCatalog = useCallback(async () => {
    try {
      const token = localStorage.getItem('catastro_token');
      const res = await fetch(`${API_URL}/api/gis/cartas-topograficas`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const json = await res.json();
        setCartasCatalog(json);
      }
    } catch (e) { }
  }, []);

  const fetchCadArchivos = useCallback(async () => {
    try {
      const token = localStorage.getItem('catastro_token');
      const empIdParam = activeEmpresa?.id ? `?empresa_id=${activeEmpresa.id}` : '';
      const res = await fetch(`${API_URL}/api/gis/cad-archivos${empIdParam}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json)) {
          setCadArchivosList(json);
          const empDef = activeEmpresa?.parametros?.carta_predeterminada;
          const defItem = (empDef ? json.find(a => a.nombre_archivo?.toLowerCase() === empDef.toLowerCase()) : null) || json.find(a => a.es_predeterminada);
          if (defItem) {
            setSelectedCadFile(defItem.nombre_archivo);
          } else if (json.length > 0 && !selectedCadFile) {
            setSelectedCadFile(json[0].nombre_archivo);
          }
        }
      }
    } catch (e) { }
  }, [activeEmpresa?.id, activeEmpresa?.parametros?.carta_predeterminada, selectedCadFile]);

  const fetchCadGeoJson = useCallback(async (archivo, centerPoint) => {
    if (!archivo || !centerPoint) return;
    try {
      setIsLoadingCad(true);
      const token = localStorage.getItem('catastro_token');
      const json = await fetchCadGeoJsonForCenter(API_URL, token, archivo, centerPoint);
      if (json) {
        setCadGeoJson(json);
      }
    } catch (e) {
      console.error("Error al cargar GeoJSON CAD:", e);
    } finally {
      setIsLoadingCad(false);
    }
  }, []);

  useEffect(() => {
    fetchCartasCatalog();
    fetchCadArchivos();
  }, [fetchCartasCatalog, fetchCadArchivos]);


  useEffect(() => {
    document.body.style.overflow = 'auto';
    document.body.style.height = 'auto';
    document.body.style.backgroundColor = '#f1f5f9';
    return () => {
      document.body.style.overflow = '';
      document.body.style.height = '';
      document.body.style.backgroundColor = '';
    };
  }, []);

  useEffect(() => {
    const effectiveCod = codigo || id || '';
    if (String(effectiveCod).startsWith('TEMP_PRINT')) {
      try {
        const rawList = sessionStorage.getItem('catastro_transient_batch_list');
        if (rawList) {
          const parsedList = JSON.parse(rawList);
          if (Array.isArray(parsedList) && parsedList.length > 0) {
            setAllPredios(parsedList.map((item, idx) => ({
              id: `TEMP_PRINT_${idx}`,
              codigo: `TEMP_PRINT_${idx}`,
              labelCodigo: item.predio?.cod_catastral || `CAPA-${idx + 1}`,
              nombre_posesionario: item.predio?.nombre_posesionario || `Polígono #${idx + 1}`
            })));
            return;
          }
        }
      } catch (e) { }
    }

    const fetchAllPredios = async () => {
      try {
        const token = localStorage.getItem('catastro_token');
        const soloFaltantes = searchParams.get('faltantes') === 'true';
        let url = `${API_URL}/api/gis/codigos-catastrales`;
        if (soloFaltantes) {
          url = `${API_URL}/api/gis/codigos-catastrales/faltantes`;
        } else {
          const params = new URLSearchParams();
          if (activeEmpresa) params.append('empresa_id', activeEmpresa.id);
          if (activeProyecto) params.append('proyecto_id', activeProyecto.id);
          const queryStr = params.toString() ? `?${params.toString()}` : '';
          url += queryStr;
        }

        const res = await fetch(url, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          let json = await res.json();
          if (!soloFaltantes) {
            json = json.filter(item => item.predio_id !== null && item.predio_id !== undefined);
            json.sort((a, b) => (a.codigo || '').localeCompare(b.codigo || ''));
          }
          setAllPredios(json);
        }
      } catch (e) { }
    };
    fetchAllPredios();
  }, [activeEmpresa, activeProyecto, codigo, id]);

  useEffect(() => {
    fetchReportData();
  }, [id, codigo]);

  const fetchReportData = async () => {
    try {
      setLoading(true);
      setData(null);
      const token = localStorage.getItem('catastro_token');

      let url = '';
      const isAlphanumericCode = !codigo && id && (isNaN(Number(id)) || String(id).length >= 10 || String(id).includes('TEMP') || String(id).includes('offline_'));
      const effectiveCodigo = codigo || (isAlphanumericCode ? id : null);

      if (effectiveCodigo) {
        if (String(effectiveCodigo).startsWith('TEMP_PRINT')) {
          try {
            let transientData = null;
            const idxMatch = String(effectiveCodigo).match(/TEMP_PRINT_(\d+)/);
            const targetIdx = idxMatch ? parseInt(idxMatch[1], 10) : 0;
            const rawBatch = sessionStorage.getItem('catastro_transient_batch_list');
            if (rawBatch) {
              const parsedBatch = JSON.parse(rawBatch);
              if (Array.isArray(parsedBatch) && parsedBatch[targetIdx]) {
                transientData = parsedBatch[targetIdx];
              }
            }
            if (!transientData) {
              const rawSingle = sessionStorage.getItem('catastro_transient_print');
              if (rawSingle) {
                transientData = JSON.parse(rawSingle);
              }
            }
            if (transientData && transientData.predio) {
              setData(transientData);
              setCodigoCarta(transientData.predio.codigo_carta || '');
              setNombreCarta(transientData.predio.nombre_carta || '');
              setNombreCuadricula(transientData.predio.cuadricula_carta || 'ZONA 17S');
              setSectorCarta(transientData.predio.sector || '');
              setParroquiaCarta(transientData.predio.parroquia || '');
              setLoading(false);
              return;
            }
          } catch (err) {
            console.error('Error leyendo datos de impresión efímera:', err);
          }
        }
        if (effectiveCodigo.startsWith('offline_')) {
          const localData = await getOfflinePredioById(effectiveCodigo);
          if (localData) {
            // Reconstruct a format similar to what the API returns
            setData({
              predio: localData,
              vertices: [], // Or parse them from geom_geojson if needed, but the map uses geom_geojson
              lineas: []
            });
            setLoading(false);
            return;
          }
        }
        url = `${API_URL}/api/gis/predios/detalle/${encodeURIComponent(effectiveCodigo)}`;
      } else {
        url = `${API_URL}/api/gis/predios/detalle-id/${id}`;
      }

      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const json = await res.json();
        setData(json);
        if (json.predio) {
          const cod = json.predio.codigo_carta || '';
          const nom = json.predio.nombre_carta || '';
          const cuad = json.predio.cuadricula_carta || 'ZONA 17S';
          setCodigoCarta(cod);
          setNombreCarta(nom);
          setNombreCuadricula(cuad);
          setSectorCarta(json.predio.sector || '');
          setParroquiaCarta(json.predio.parroquia || '');

          // Si viene carta detectada automáticamente por intersección espacial, buscar archivo CAD
          if (nom || cod) {
            const nomClean = nom.toUpperCase();
            const codClean = cod.toUpperCase();
            const matchCad = cadArchivosList.find(a =>
              (nomClean && a.nombre && a.nombre.toUpperCase() === nomClean) ||
              (codClean && a.codigo && a.codigo.toUpperCase() === codClean) ||
              (nomClean && a.nombre_archivo.toUpperCase().includes(nomClean)) ||
              (codClean && a.nombre_archivo.toUpperCase().includes(codClean))
            );
            if (matchCad) {
              setSelectedCadFile(matchCad.nombre_archivo);
            }
          }
        }
      } else {
        showError('No se pudo cargar la información del predio (Puede no tener mapa asociado)');
      }
    } catch (e) {
      showError('Error de red al consultar el predio');
    } finally {
      setLoading(false);
    }
  };

  // Auto-seleccionar archivo CAD cuando cargue la lista o cambie la carta detectada
  useEffect(() => {
    if (cadArchivosList.length > 0) {
      // 1. Prioridad: carta predeterminada de la empresa activa
      const empDef = activeEmpresa?.parametros?.carta_predeterminada;
      const defMatch = (empDef ? cadArchivosList.find(a => a.nombre_archivo?.toLowerCase() === empDef.toLowerCase()) : null) || cadArchivosList.find(a => a.es_predeterminada);
      if (defMatch) {
        setSelectedCadFile(defMatch.nombre_archivo);
        if (!nombreCarta && !codigoCarta) {
          if (defMatch.nombre) setNombreCarta(defMatch.nombre);
          if (defMatch.codigo) setCodigoCarta(defMatch.codigo);
          if (defMatch.cuadricula) setNombreCuadricula(defMatch.cuadricula);
        }
        return;
      }

      // 2. Coincidencia por nombre o código del predio
      const nomClean = (nombreCarta || '').trim().toUpperCase();
      const codClean = (codigoCarta || '').trim().toUpperCase();
      const matchCad = cadArchivosList.find(a =>
        (nomClean && a.nombre && a.nombre.toUpperCase() === nomClean) ||
        (codClean && a.codigo && a.codigo.toUpperCase() === codClean) ||
        (nomClean && a.nombre_archivo.toUpperCase().includes(nomClean)) ||
        (codClean && a.nombre_archivo.toUpperCase().includes(codClean))
      );
      if (matchCad) {
        setSelectedCadFile(matchCad.nombre_archivo);
      } else if (!selectedCadFile && cadArchivosList.length > 0) {
        setSelectedCadFile(cadArchivosList[0].nombre_archivo);
      }
    }
  }, [cadArchivosList, nombreCarta, codigoCarta, activeEmpresa?.parametros?.carta_predeterminada]);

  const predio = data?.predio || {};
  const { vertices, linderos } = useMemo(() => {
    return normalizeVerticesAndLinderos(data?.vertices, data?.linderos);
  }, [data?.vertices, data?.linderos]);

  const displayCarta = useMemo(() => {
    // Si nombreCarta existe, mostrar solo ese nombre limpio (ej: CATARAMA o JUAN MONTALVO)
    if (nombreCarta) return nombreCarta.trim().toUpperCase();
    if (codigoCarta) return codigoCarta.trim().toUpperCase();
    if (selectedCadFile) {
      const match = cartasCatalog.find(c => c.nombre === selectedCadFile || c.codigo === selectedCadFile);
      if (match?.nombre) return match.nombre.trim().toUpperCase();
      if (match?.codigo) return match.codigo.trim().toUpperCase();

      const cadMatch = cadArchivosList.find(a => a.nombre_archivo === selectedCadFile);
      if (cadMatch?.nombre) return cadMatch.nombre.trim().toUpperCase();

      let clean = selectedCadFile.replace(/\.[^/.]+$/, '');
      clean = clean.replace(/^[A-Za-z0-9]+-[A-Za-z0-9]+/i, '').replace(/[-_]/g, ' ').trim().toUpperCase();
      return clean || selectedCadFile.replace(/\.[^/.]+$/, '').toUpperCase();
    }
    return '';
  }, [codigoCarta, nombreCarta, selectedCadFile, cartasCatalog, cadArchivosList]);

  const displayCuadricula = useMemo(() => {
    if (nombreCuadricula && nombreCuadricula !== 'ZONA 17S') return nombreCuadricula.trim().toUpperCase();
    if (selectedCadFile) {
      const match = cartasCatalog.find(c => c.nombre === selectedCadFile || c.codigo === selectedCadFile);
      if (match?.cuadricula) return match.cuadricula.trim().toUpperCase();

      const cadMatch = cadArchivosList.find(a => a.nombre_archivo === selectedCadFile);
      if (cadMatch?.cuadricula) return cadMatch.cuadricula.trim().toUpperCase();

      const m = selectedCadFile.match(/([A-Za-z0-9]+-[A-Za-z0-9]+)/i);
      if (m) return m[1].toUpperCase();
    }
    return nombreCuadricula || 'ZONA 17S';
  }, [nombreCuadricula, selectedCadFile, cartasCatalog, cadArchivosList]);

  const handleSaveCartaToDB = async () => {
    if (predio?.isTransient) {
      setData(prev => prev ? {
        ...prev,
        predio: {
          ...prev.predio,
          codigo_carta: codigoCarta,
          nombre_carta: nombreCarta,
          cuadricula_carta: nombreCuadricula,
          sector: sectorCarta,
          parroquia: parroquiaCarta
        }
      } : prev);
      showSuccess('Datos de Carta Topográfica, Sector y Parroquia aplicados a la lámina (Modo sin BD)');
      setShowTextModal(false);
      return;
    }
    const targetIdOrCod = predio?.id || predio?.cod_catastral || codigo || id;
    if (!targetIdOrCod) {
      showError('No se encontró el identificador del predio para guardar');
      return;
    }
    try {
      setIsSavingCarta(true);
      const token = localStorage.getItem('catastro_token');
      const res = await fetch(`${API_URL}/api/gis/predios/${targetIdOrCod}/carta-topografica`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          codigo_carta: codigoCarta,
          nombre_carta: nombreCarta,
          cuadricula_carta: nombreCuadricula,
          sector: sectorCarta,
          parroquia: parroquiaCarta
        })
      });
      if (res.ok) {
        setData(prev => prev ? {
          ...prev,
          predio: {
            ...prev.predio,
            codigo_carta: codigoCarta,
            nombre_carta: nombreCarta,
            cuadricula_carta: nombreCuadricula,
            sector: sectorCarta,
            parroquia: parroquiaCarta
          }
        } : prev);
        showSuccess('Carta topográfica, Sector y Parroquia guardados en la base de datos');
        fetchCartasCatalog();
        setShowTextModal(false);
      } else {
        const err = await res.json();
        showError(err.detail || 'Error al guardar datos');
      }
    } catch (e) {
      showError('Error de conexión al guardar datos');
    } finally {
      setIsSavingCarta(false);
    }
  };

  const polygonCoords = useMemo(() => {
    return parseWktPolygonCoords(predio?.geom_wkt);
  }, [predio?.geom_wkt]);

  const centerInfo = useMemo(() => {
    if (!polygonCoords || polygonCoords.length === 0) return { center: [-1.5, -79.5], width: 1, height: 1 };
    const lats = polygonCoords.map(p => p[0]).filter(v => typeof v === 'number' && !isNaN(v) && isFinite(v));
    const lngs = polygonCoords.map(p => p[1]).filter(v => typeof v === 'number' && !isNaN(v) && isFinite(v));
    if (lats.length === 0 || lngs.length === 0) return { center: [-1.5, -79.5], width: 1, height: 1 };

    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLng + maxLng) / 2;
    if (isNaN(centerLat) || isNaN(centerLng)) {
      return { center: [-1.5, -79.5], width: 1, height: 1 };
    }

    let maxDist = 0;
    let mainAngle = 0;
    for (let i = 0; i < polygonCoords.length; i++) {
      for (let j = i + 1; j < polygonCoords.length; j++) {
        const dx = polygonCoords[j][1] - polygonCoords[i][1];
        const dy = polygonCoords[j][0] - polygonCoords[i][0];
        const dist = dx * dx + dy * dy;
        if (dist > maxDist) {
          maxDist = dist;
          // dy is inverted because latitude increases UP, but DOM Y increases DOWN
          let angle = Math.atan2(-dy, dx) * (180 / Math.PI);
          // Normalize angle so text is always readable (left-to-right / top-to-bottom)
          if (angle > 90 || angle < -90) angle += 180;
          mainAngle = angle;
        }
      }
    }

    return {
      center: [centerLat, centerLng],
      height: Math.max(0.0001, maxLat - minLat),
      width: Math.max(0.0001, maxLng - minLng),
      mainAngle
    };
  }, [polygonCoords]);
  const center = (centerInfo.center && !isNaN(centerInfo.center[0]) && !isNaN(centerInfo.center[1]))
    ? centerInfo.center
    : [-1.5, -79.5];

  useEffect(() => {
    if (fondoMinimapa === 'cad' && selectedCadFile && center && center[0]) {
      fetchCadGeoJson(selectedCadFile, center);
    }
  }, [fondoMinimapa, selectedCadFile, center, fetchCadGeoJson]);

  // Calcular centroides y linderos
  const linderosOrientations = getCardinalOrientations(vertices);
  const linderosConInfo = linderos.map((l, index) => {
    const currentCode = vertices[index]?.codigo || `P${String(index + 1).padStart(2, '0')}`;
    const nextCode = (index < vertices.length - 1)
      ? (vertices[index + 1]?.codigo || `P${String(index + 2).padStart(2, '0')}`)
      : (vertices[0]?.codigo || 'P01');
    const tramoCalculado = (l.tramo && l.tramo !== '-') ? l.tramo : `${currentCode} - ${nextCode}`;

    return {
      ...l,
      tramo: tramoCalculado,
      orientacion: linderosOrientations[index] || 'NORTE'
    };
  });



  const currentDate = new Date().toLocaleDateString('es-ES');
  const dpaProvincia = activeEmpresa?.provincia || predio?.provincia || 'LOS RÍOS';
  const dpaCanton = activeEmpresa?.canton || predio?.canton || 'URDANETA';
  const dpaParroquia = parroquiaCarta || predio?.parroquia || predio?.ciudad || activeEmpresa?.ciudad || 'CATARAMA - URDANETA - PIJULLO';
  const dpaSector = (sectorCarta && sectorCarta.trim()) ? sectorCarta.trim() : ((predio?.sector && predio.sector.trim()) ? predio.sector.trim() : 'S/N');

  const displayScale = scale === 'custom' ? customScale : scale;

  const currentIndex = allPredios.findIndex(p => p.codigo === (codigo || predio?.codigo) || p.id === parseInt(id || predio?.id));

  const goFirst = () => {
    if (allPredios.length > 0) navigate(`/reporte/planimetrico/codigo/${allPredios[0].codigo}`);
  };
  const goPrev = () => {
    if (currentIndex > 0) navigate(`/reporte/planimetrico/codigo/${allPredios[currentIndex - 1].codigo}`);
  };
  const goNext = () => {
    if (currentIndex < allPredios.length - 1) navigate(`/reporte/planimetrico/codigo/${allPredios[currentIndex + 1].codigo}`);
  };
  const goLast = () => {
    if (allPredios.length > 0) navigate(`/reporte/planimetrico/codigo/${allPredios[allPredios.length - 1].codigo}`);
  };

  // Zoom del reporte (documento)
  const [reportZoom, setReportZoom] = useState(window.innerWidth <= 768 ? 0.4 : 1);
  const [showToolsPanel, setShowToolsPanel] = useState(false);
  const [textAngleOffset, setTextAngleOffset] = useState(0);
  const [isPrinting, setIsPrinting] = useState(false);

  useEffect(() => {
    const handleBeforePrint = () => {
      setIsPrinting(true);
      document.body.classList.add('is-printing-report');
    };
    const handleAfterPrint = () => {
      setIsPrinting(false);
      document.body.classList.remove('is-printing-report');
    };
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('is-printing-report');
    };
  }, []);

  const handlePrint = () => {
    setReportZoom(1);
    setIsPrinting(true);
    document.body.classList.add('is-printing-report');
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('is-printing-report');
        setIsPrinting(false);
      }, 500);
    }, 250);
  };

  useEffect(() => {
    if (predio?.angulo_texto && predio.angulo_texto !== 0) {
      setTextAngleOffset(predio.angulo_texto);
    } else if (centerInfo?.mainAngle !== undefined) {
      setTextAngleOffset(Math.round(centerInfo.mainAngle));
    }
  }, [predio, centerInfo?.mainAngle]);

  // Etiqueta central del plano: textos, tamaño y posición. Se guarda en la BD con "Guardar"
  // (junto con el ángulo); los predios sin registro en la BD la guardan en este navegador.
  const [labelCfg, setLabelCfg] = useState(ETIQUETA_VACIA);
  const labelKey = predio?.id ?? predio?.offline_id ?? predio?.cod_catastral ?? predio?.codigo ?? null;
  useEffect(() => {
    setLabelCfg(cargarEtiqueta(predio));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelKey]);
  const updateLabelCfg = (patch) => setLabelCfg(prev => {
    const next = { ...prev, ...patch };
    if (etiquetaEsLocal(predio)) guardarEtiquetaLocal(predio, next);
    return next;
  });
  const labelDefaults = textosEtiquetaPorDefecto(predio);
  const setLabelLinea = (i, valor) => {
    const lineas = [...(labelCfg.lineas || [null, null, null])];
    lineas[i] = valor;
    updateLabelCfg({ lineas });
  };

  const handleSaveAngle = async () => {
    if (etiquetaEsLocal(predio)) {
      showSuccess('Etiqueta guardada en este navegador (predio sin registro en la BD)');
      return;
    }
    try {
      const token = localStorage.getItem('catastro_token');
      const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
      // Ángulo y etiqueta (textos, tamaño, posición) se guardan juntos
      const [resAng, resEtq] = await Promise.all([
        fetch(`${API_URL}/api/gis/predios/${predio.id}/angulo`, {
          method: 'PUT', headers,
          body: JSON.stringify({ angulo_texto: textAngleOffset === 0 ? 360 : textAngleOffset })
        }),
        fetch(`${API_URL}/api/gis/predios/${predio.id}/etiqueta`, {
          method: 'PUT', headers,
          body: JSON.stringify({ etiqueta_plano: etiquetaParaBd(labelCfg) })
        })
      ]);
      if (resAng.ok && resEtq.ok) {
        predio.etiqueta_plano = etiquetaParaBd(labelCfg); // que el lote/recarga use lo guardado
        showSuccess('Etiqueta y ángulo guardados correctamente');
      } else if (resAng.ok) {
        showError('Se guardó el ángulo, pero no la etiqueta');
      } else {
        showError('No se pudo guardar la etiqueta');
      }
    } catch (e) {
      console.error("Error al guardar ángulo:", e);
      showError('Error de red al guardar');
    }
  };

  useEffect(() => {
    if (autoBatch && allPredios.length > 0) {
      const pFrom = parseInt(searchParams.get('from'));
      const pTo = parseInt(searchParams.get('to'));
      const pLote = parseInt(searchParams.get('lote'));
      if (pFrom && pTo) {
        handleStartBatch(pFrom, pTo, true, pLote || Math.ceil(pFrom / 200));
      } else {
        setShowBatchModal(true);
      }
    }
  }, [autoBatch, allPredios.length]);

  const handleStartBatch = async (fromIdx, toIdx, isDuplex = true, currentLoteNum = null) => {
    try {
      const BATCH_SIZE = 200;
      const calcLoteNum = currentLoteNum || Math.ceil(fromIdx / BATCH_SIZE);
      const totalLotes = Math.max(1, Math.ceil(allPredios.length / BATCH_SIZE));
      setCurrentLoteInfo({
        loteNum: calcLoteNum,
        fromIdx,
        toIdx,
        totalLotes
      });

      setDuplexMode(isDuplex);
      setBatchLoading(true);
      const token = localStorage.getItem('catastro_token');
      const targetList = allPredios.slice(fromIdx - 1, toIdx);
      const results = new Array(targetList.length);
      const cadCache = {};
      let loadedCount = 0;

      // Carga concurrente en grupos de 8 para máxima velocidad sin saturar
      const isTransientBatch = String(codigo || id || '').startsWith('TEMP_PRINT');
      let transientBatchItems = [];
      if (isTransientBatch) {
        try {
          transientBatchItems = JSON.parse(sessionStorage.getItem('catastro_transient_batch_list') || '[]');
        } catch (e) { }
      }

      const concurrency = 8;
      for (let i = 0; i < targetList.length; i += concurrency) {
        const chunk = targetList.slice(i, i + concurrency);
        await Promise.all(chunk.map(async (item, chunkIdx) => {
          const globalIdx = i + chunkIdx;
          try {
            let json = null;
            if (isTransientBatch) {
              const rawIdx = parseInt(String(item.codigo || '').replace('TEMP_PRINT_', ''), 10);
              const memItem = transientBatchItems[!isNaN(rawIdx) ? rawIdx : (fromIdx - 1 + globalIdx)];
              if (memItem) {
                json = JSON.parse(JSON.stringify(memItem));
              }
            } else {
              const res = await fetch(`${API_URL}/api/gis/predios/detalle/${encodeURIComponent(item.codigo)}`, {
                headers: { 'Authorization': `Bearer ${token}` }
              });
              if (res.ok) {
                json = await res.json();
              }
            }

            if (json) {
              // Determinar archivo CAD para este predio específico
              let targetCadFile = selectedCadFile;
              if (json.predio?.nombre_carta || json.predio?.codigo_carta) {
                const nomClean = (json.predio.nombre_carta || '').toUpperCase().trim();
                const codClean = (json.predio.codigo_carta || '').toUpperCase().trim();
                const matchCad = cadArchivosList.find(a =>
                  (nomClean && a.nombre && a.nombre.toUpperCase() === nomClean) ||
                  (codClean && a.codigo && a.codigo.toUpperCase() === codClean) ||
                  (nomClean && a.nombre_archivo && a.nombre_archivo.toUpperCase().includes(nomClean)) ||
                  (codClean && a.nombre_archivo && a.nombre_archivo.toUpperCase().includes(codClean))
                );
                if (matchCad) targetCadFile = matchCad.nombre_archivo;
              }
              if (fondoMinimapa === 'cad' && json.predio?.geom_wkt) {
                const poly = parseWktPolygonCoords(json.predio.geom_wkt);
                if (poly.length > 0) {
                  const lats = poly.map(p => p[0]);
                  const lngs = poly.map(p => p[1]);
                  const cLat = (Math.min(...lats) + Math.max(...lats)) / 2;
                  const cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
                  if (!isNaN(cLat) && !isNaN(cLng)) {
                    const cacheKey = `${targetCadFile || ''}_${cLat.toFixed(3)}_${cLng.toFixed(3)}`;
                    if (!cadCache[cacheKey]) {
                      cadCache[cacheKey] = await fetchCadGeoJsonForCenter(API_URL, token, targetCadFile || '', [cLat, cLng]);
                    }
                    json._cadGeoJson = cadCache[cacheKey];
                    json._selectedCadFile = targetCadFile;
                  }
                }
              }
              results[globalIdx] = json;
            }
          } catch (err) {
            console.error(`Error cargando predio ${item.codigo}:`, err);
          } finally {
            loadedCount++;
            setBatchProgress({
              current: loadedCount,
              total: targetList.length,
              message: `Cargando Lote ${calcLoteNum} (${loadedCount} de ${targetList.length}): ${item.labelCodigo || item.codigo || item.nombre_posesionario || ''}`
            });
          }
        }));
      }

      const validResults = results.filter(Boolean);
      if (validResults.length === 0) {
        showError('No se pudo cargar ningún predio para el lote de impresión');
        setBatchLoading(false);
        return;
      }

      setBatchDataList(validResults);
      setIsBatchPrinting(true);
      setReportZoom(1);

      setBatchProgress({
        current: validResults.length,
        total: validResults.length,
        message: `Renderizando ${validResults.length} láminas cartográficas del Lote ${calcLoteNum}... Por favor espere.`
      });

      // Tiempo de montaje en DOM optimizado
      const renderWaitMs = Math.max(2000, Math.min(6000, validResults.length * 30));

      setTimeout(() => {
        setBatchLoading(false);
        setShowBatchModal(false);
        setTimeout(() => {
          window.__BATCH_READY__ = true;
          window.__BATCH_DATA_COUNT__ = validResults.length;
          setTimeout(() => {
            window.print();
          }, 400);
        }, 1200);
      }, renderWaitMs);
    } catch (e) {
      console.error('Error en lote de impresión:', e);
      showError('Error al preparar el lote de impresión');
      setBatchLoading(false);
    }
  };

  return (
    <div className="report-wrapper" style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* HEADER BAR SLIM & MODERNO (1 SOLA FILA) */}
      <header className="report-header-bar no-print">
        {/* Izquierda: Volver */}
        <div className="rh-left">
          <button className="rh-btn" onClick={() => navigate('/geoportal')} title="Regresar al Geoportal / Mapa">
            <ChevronLeft size={16} /> Volver al Geoportal
          </button>
          <button
            className="rh-btn-subtle"
            onClick={() => navigate('/reporteria')}
            title="Ir al listado de reportes"
          >
            Reportería
          </button>
        </div>

        {/* Centro: Navegador Atlas Rápido */}
        <div className="rh-center">
          <span className="rh-atlas-tag">ATLAS</span>
          <button className="rh-nav-btn" onClick={goFirst} disabled={currentIndex <= 0} title="Primer predio">
            <ChevronsLeft size={15} />
          </button>
          <button className="rh-nav-btn" onClick={goPrev} disabled={currentIndex <= 0} title="Predio anterior">
            <ChevronLeft size={15} />
          </button>
          <select
            className="rh-select-predio"
            value={codigo || predio?.id || predio?.codigo || ''}
            onChange={(e) => navigate(`/reporte/planimetrico/codigo/${e.target.value}`)}
          >
            {allPredios.map(p => (
              <option key={p.codigo} value={p.codigo}>
                {p.labelCodigo || p.codigo} - {p.nombre_posesionario || 'SIN NOMBRE'}
              </option>
            ))}
          </select>
          <span className="rh-counter">{currentIndex + 1} / {allPredios.length}</span>
          <button className="rh-nav-btn" onClick={goNext} disabled={currentIndex >= allPredios.length - 1} title="Siguiente predio">
            <ChevronRight size={15} />
          </button>
          <button className="rh-nav-btn" onClick={goLast} disabled={currentIndex >= allPredios.length - 1} title="Último predio">
            <ChevronsRight size={15} />
          </button>
        </div>

        {/* Derecha: Botón de Herramientas y Botones Imprimir */}
        <div className="rh-right">
          <button
            type="button"
            className={`rh-btn-toggle ${showToolsPanel ? 'active' : ''}`}
            onClick={() => setShowToolsPanel(prev => !prev)}
            title="Abrir u ocultar panel flotante de herramientas"
          >
            <Layers size={16} color={showToolsPanel ? '#2563eb' : '#475569'} />
            <span>Opciones / Capas</span>
          </button>
          <button
            type="button"
            className="rh-btn-print"
            onClick={handlePrint}
            disabled={!data}
            title="Imprimir plano actual en PDF"
          >
            <Printer size={16} />
            <span>Imprimir PDF</span>
          </button>
          <button
            type="button"
            className="rh-btn-print-all"
            onClick={() => setShowBatchModal(true)}
            disabled={allPredios.length === 0}
            title="Imprimir todos los reportes del catálogo en lote"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 14px',
              background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '13px',
              boxShadow: '0 2px 5px rgba(16, 185, 129, 0.25)',
              transition: 'all 0.2s',
              marginLeft: '4px'
            }}
          >
            <Printer size={16} />
            <span>Imprimir Todos ({allPredios.length})</span>
          </button>
        </div>
      </header>

      {/* VENTANA FLOTANTE TIPO CAPAS (HERRAMIENTAS DEL ATLAS) */}
      {showToolsPanel && (
        <div className="report-floating-panel no-print">
          <div className="rfp-header">
            <div className="rfp-title">
              <Layers size={16} color="#2563eb" />
              <span>Opciones del Atlas</span>
            </div>
            <button
              type="button"
              className="rfp-close-btn"
              onClick={() => setShowToolsPanel(false)}
              title="Minimizar panel"
            >
              <X size={16} />
            </button>
          </div>

          <div className="rfp-body">
            {/* Sección 1: Escala Cartográfica */}
            <div className="rfp-group">
              <label className="rfp-label">Escala Cartográfica:</label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <select className="rfp-select" value={scale} onChange={(e) => setScale(e.target.value)}>
                  {predefinedScales.map(s => <option key={s} value={s}>{s}</option>)}
                  <option value="custom">Manual...</option>
                </select>
                {scale === 'custom' && (
                  <input
                    type="text"
                    className="rfp-input"
                    placeholder="1:..."
                    value={customScale}
                    onChange={(e) => setCustomScale(e.target.value)}
                    style={{ width: '85px' }}
                  />
                )}
              </div>
            </div>

            {/* Sección 2: Simbología (Punto y Texto) */}
            <div className="rfp-group">
              <label className="rfp-label">Simbología en Mapa:</label>
              <div className="rfp-grid-2">
                <div>
                  <span className="rfp-sublabel">Punto (px)</span>
                  <input
                    type="number"
                    className="rfp-input"
                    min="1"
                    max="20"
                    value={pointSize}
                    onChange={(e) => setPointSize(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <span className="rfp-sublabel">Texto (pt)</span>
                  <input
                    type="number"
                    className="rfp-input"
                    min="5"
                    max="30"
                    value={textSize}
                    onChange={(e) => setTextSize(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>
            </div>

            {/* Sección 3: Etiqueta del predio en el plano (textos, tamaño, ángulo y posición) */}
            <div className="rfp-group">
              <label className="rfp-label">Etiqueta del Predio (Plano):</label>
              {['Línea 1 (posesionario)', 'Línea 2 (C.C. / código)', 'Línea 3 (área)'].map((titulo, i) => (
                <div key={i} style={{ marginBottom: '5px' }}>
                  <span className="rfp-sublabel">{titulo}</span>
                  <input
                    type="text"
                    className="rfp-input"
                    value={labelCfg.lineas?.[i] ?? labelDefaults[i]}
                    onChange={(e) => setLabelLinea(i, e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', fontSize: '11px' }}
                  />
                </div>
              ))}
              <span className="rfp-sublabel">Tamaño del texto (px)</span>
              <div className="rfp-stepper-row" style={{ marginBottom: '6px' }}>
                <button type="button" className="rfp-step-btn" onClick={() => updateLabelCfg({ size: Math.max(4, (labelCfg.size || 8) - 1) })}>-</button>
                <div className="rfp-stepper-val">
                  <input
                    type="number"
                    className="rfp-stepper-input"
                    min="4"
                    max="40"
                    value={labelCfg.size || 8}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      updateLabelCfg({ size: Number.isFinite(v) ? Math.max(4, Math.min(40, v)) : 8 });
                    }}
                  />
                  <span style={{ fontSize: '11px', color: '#64748b' }}>px</span>
                </div>
                <button type="button" className="rfp-step-btn" onClick={() => updateLabelCfg({ size: Math.min(40, (labelCfg.size || 8) + 1) })}>+</button>
              </div>
              <span className="rfp-sublabel">Ángulo de rotación</span>
              <div className="rfp-stepper-row">
                <button type="button" className="rfp-step-btn" onClick={() => setTextAngleOffset(a => (a - 15 + 360) % 360 || 360)}>-</button>
                <div className="rfp-stepper-val">
                  <input
                    type="number"
                    className="rfp-stepper-input"
                    value={textAngleOffset}
                    onChange={(e) => {
                      let val = parseInt(e.target.value);
                      if (isNaN(val)) val = 0;
                      setTextAngleOffset((val % 360 + 360) % 360 || 360);
                    }}
                  />
                  <span style={{ fontSize: '11px', color: '#64748b' }}>°</span>
                </div>
                <button type="button" className="rfp-step-btn" onClick={() => setTextAngleOffset(a => (a + 15) % 360 || 360)}>+</button>
                <button type="button" className="rfp-save-btn" onClick={handleSaveAngle} title="Guardar ángulo, textos, tamaño y posición de la etiqueta en la base de datos">
                  Guardar
                </button>
              </div>
              <div style={{ fontSize: '10px', color: '#64748b', margin: '6px 0 4px', lineHeight: '1.3' }}>
                Arrastra el texto en el plano para moverlo. Pulsa "Guardar" para guardar textos, tamaño, ángulo y posición en la BD.
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="button" className="rfp-save-btn" style={{ flex: 1 }} onClick={() => updateLabelCfg({ pos: null })} disabled={!labelCfg.pos}>
                  Centrar texto
                </button>
                <button type="button" className="rfp-save-btn" style={{ flex: 1 }} onClick={() => updateLabelCfg({ ...ETIQUETA_VACIA })}>
                  Restablecer
                </button>
              </div>
            </div>

            {/* Sección 4: Fondo Carta Referencial (Minimapa) */}
            <div className="rfp-group">
              <label className="rfp-label">Fondo Carta Referencial (Minimapa):</label>
              <select
                className="rfp-select"
                value={fondoMinimapa}
                onChange={(e) => setFondoMinimapa(e.target.value)}
              >
                <option value="cad">Carta Topográfica CAD (.dxf)</option>
                <option value="osm">OpenStreetMap</option>
                <option value="satelital">Ortofoto / Satelital</option>
                <option value="blanco">Solo Cuadrícula</option>
              </select>

              {fondoMinimapa === 'cad' && cadArchivosList.length > 0 && (
                <select
                  className="rfp-select"
                  value={selectedCadFile}
                  onChange={(e) => setSelectedCadFile(e.target.value)}
                  style={{ marginTop: '6px' }}
                  title="Seleccionar Carta CAD de Fondo"
                >
                  {cadArchivosList.map(a => {
                    const empDef = activeEmpresa?.parametros?.carta_predeterminada;
                    const isDef = Boolean(a.es_predeterminada || (empDef && a.nombre_archivo?.toLowerCase() === empDef.toLowerCase()));
                    return (
                      <option key={a.nombre_archivo} value={a.nombre_archivo}>
                        {isDef ? '⭐ ' : ''}{a.nombre || a.nombre_archivo} ({a.total_elementos || 0} ent.){isDef ? ' [PREDETERMINADA]' : ''}
                      </option>
                    );
                  })}
                </select>
              )}

              {fondoMinimapa === 'cad' && isLoadingCad && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#0284c7', marginTop: '5px' }}>
                  <Loader2 size={12} className="spin" /> Cargando carta CAD...
                </div>
              )}

              <button
                type="button"
                className="rfp-btn-action"
                style={{ marginTop: '8px' }}
                onClick={() => { setModalLayerType(fondoMinimapa); setPreviewModal({ isOpen: true, type: 'minimapa' }); }}
              >
                <Maximize2 size={14} color="#0284c7" /> Previsualizar Carta CAD
              </button>
            </div>

            {/* Sección 5: Textos de Carta Topográfica */}
            <div className="rfp-group">
              <button
                type="button"
                className="rfp-btn-action"
                onClick={() => setShowTextModal(true)}
              >
                Configurar Textos de Carta
              </button>
            </div>

            {/* Sección 6: Zoom del Documento */}
            <div className="rfp-group">
              <label className="rfp-label">Zoom en Pantalla:</label>
              <div className="rfp-stepper-row">
                <button type="button" className="rfp-step-btn" onClick={() => setReportZoom(z => Math.max(0.2, z - 0.2))}>-</button>
                <span className="rfp-zoom-val">{Math.round(reportZoom * 100)}%</span>
                <button type="button" className="rfp-step-btn" onClick={() => setReportZoom(z => Math.min(3, z + 0.2))}>+</button>
                <button type="button" className="rfp-step-btn" onClick={() => setReportZoom(1)} style={{ fontSize: '10px', width: 'auto', padding: '0 8px' }}>100%</button>
              </div>
            </div>

            {/* Sección 7: Modo Dúplex Inteligente */}
            <div className="rfp-group">
              <label
                className="rfp-label"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
                onClick={() => setDuplexMode(prev => !prev)}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Copy size={13} color="#059669" /> Modo Dúplex Inteligente
                </span>
                <input
                  type="checkbox"
                  checked={duplexMode}
                  onChange={(e) => setDuplexMode(e.target.checked)}
                  style={{ accentColor: '#059669', cursor: 'pointer', width: '15px', height: '15px' }}
                  onClick={(e) => e.stopPropagation()}
                />
              </label>
              <div style={{ fontSize: '10px', color: '#64748b', marginTop: '3px', lineHeight: '1.3' }}>
                Inserta hoja en blanco en predios impares para separar expedientes al imprimir a doble cara.
              </div>
            </div>
          </div>
        </div>
      )}

      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh', flexDirection: 'column' }}>
          <Loader2 size={40} className="spin" style={{ animation: 'spin 2s linear infinite' }} />
          <h2>Generando Reporte...</h2>
        </div>
      )}

      {!loading && !data && !isBatchPrinting && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh', flexDirection: 'column', color: '#64748b' }}>
          <AlertCircle size={60} style={{ marginBottom: '20px', color: '#cbd5e1' }} />
          <h2>Predio Sin Mapa</h2>
          <p>El código catastral <b>{codigo}</b> está registrado pero aún no tiene un polígono asociado.</p>
        </div>
      )}

      {(isBatchPrinting || (!loading && data)) && (
        <>
          {showTextModal && (
            <div className="no-print" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', zIndex: 9999, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
              <div style={{ background: 'white', padding: '24px', borderRadius: '12px', width: '450px', maxWidth: '90vw', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px' }}>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 'bold', color: '#0f172a' }}>Configurar Carta Topográfica</h3>
                  <button onClick={() => setShowTextModal(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '18px', color: '#94a3b8', fontWeight: 'bold' }}>✕</button>
                </div>

                {cartasCatalog.length > 0 && (
                  <div style={{ marginBottom: '16px', background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#475569', marginBottom: '6px' }}>
                      Elegir de Cartas Registradas en BD:
                    </label>
                    <select
                      style={{ width: '100%', padding: '7px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                      onChange={(e) => {
                        const selected = cartasCatalog.find(c => String(c.id) === e.target.value);
                        if (selected) {
                          setCodigoCarta(selected.codigo || '');
                          setNombreCarta(selected.nombre || '');
                          if (selected.cuadricula) setNombreCuadricula(selected.cuadricula);
                        }
                      }}
                      defaultValue=""
                    >
                      <option value="" disabled>-- Seleccionar una carta existente --</option>
                      {cartasCatalog.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.codigo ? `${c.codigo} - ` : ''}{c.nombre} ({c.cuadricula || 'ZONA 17S'})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#334155' }}>Código Carta:</label>
                    <input
                      type="text"
                      value={codigoCarta}
                      onChange={(e) => setCodigoCarta(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                      placeholder="Ej: 3862-I o CT-ÑIV-C1"
                    />
                  </div>
                  <div style={{ flex: 1.5 }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#334155' }}>Nombre Carta:</label>
                    <input
                      type="text"
                      value={nombreCarta}
                      onChange={(e) => setNombreCarta(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                      placeholder="Ej: CHONE, ROCAFUERTE"
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#334155' }}>Cuadrícula / Zona:</label>
                  <input
                    type="text"
                    value={nombreCuadricula}
                    onChange={(e) => setNombreCuadricula(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                    placeholder="Ej: ZONA 17S, MALLA 1"
                  />
                </div>

                <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
                  <div style={{ flex: 1.2 }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#334155' }}>Parroquia del Predio:</label>
                    <input
                      type="text"
                      value={parroquiaCarta}
                      onChange={(e) => setParroquiaCarta(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                      placeholder="Ej: CATARAMA, RICAURTE, PIJULLO"
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#334155' }}>Sector del Predio:</label>
                    <input
                      type="text"
                      value={sectorCarta}
                      onChange={(e) => setSectorCarta(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                      placeholder="Ej: ASUNCION"
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '15px' }}>
                  <button
                    type="button"
                    onClick={() => setShowTextModal(false)}
                    style={{ padding: '8px 14px', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', background: '#f8fafc', fontWeight: '600', fontSize: '13px', color: '#64748b' }}
                  >
                    Solo Vista Previa
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCartaToDB}
                    disabled={isSavingCarta}
                    style={{ padding: '8px 16px', border: 'none', borderRadius: '6px', cursor: 'pointer', background: '#2563eb', color: 'white', fontWeight: 'bold', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}
                  >
                    {isSavingCarta ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
                    Guardar en BD
                  </button>
                </div>
              </div>
            </div>
          )}

          {isBatchPrinting ? (
            <div className="report-pages-container" style={isPrinting ? undefined : { zoom: reportZoom }}>
              <div className="no-print" style={{
                background: '#059669',
                color: 'white',
                padding: '14px 20px',
                borderRadius: '8px',
                marginBottom: '20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                boxShadow: '0 4px 12px rgba(5, 150, 105, 0.25)',
                flexWrap: 'wrap',
                gap: '12px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Printer size={24} />
                  <div>
                    <strong style={{ fontSize: '1.05rem' }}>
                      Lote {currentLoteInfo.loteNum} de {currentLoteInfo.totalLotes} ({batchDataList.length} predios: {currentLoteInfo.fromIdx} al {currentLoteInfo.toIdx})
                    </strong>
                    <div style={{ fontSize: '0.82rem', opacity: 0.9, marginTop: '2px' }}>
                      Total de páginas en este lote: {batchDataList.reduce((acc, item) => acc + 1 + Math.max(1, Math.ceil((item.vertices?.length || 0) / 24)), 0)} páginas (A4 Horizontal).
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* Botón Lote Anterior */}
                  <button
                    disabled={currentLoteInfo.loteNum <= 1}
                    onClick={() => {
                      const prevLote = currentLoteInfo.loteNum - 1;
                      const prevFrom = (prevLote - 1) * 200 + 1;
                      const prevTo = Math.min(allPredios.length, prevLote * 200);
                      handleStartBatch(prevFrom, prevTo, duplexMode, prevLote);
                    }}
                    style={{
                      background: currentLoteInfo.loteNum <= 1 ? 'rgba(255, 255, 255, 0.1)' : 'rgba(255, 255, 255, 0.25)',
                      color: currentLoteInfo.loteNum <= 1 ? 'rgba(255, 255, 255, 0.4)' : 'white',
                      border: '1px solid rgba(255, 255, 255, 0.4)',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontWeight: 'bold',
                      fontSize: '0.82rem',
                      cursor: currentLoteInfo.loteNum <= 1 ? 'not-allowed' : 'pointer'
                    }}
                  >
                    ⬅ Lote Anterior
                  </button>

                  {/* Botón Imprimir Lote */}
                  <button
                    onClick={handlePrint}
                    style={{
                      background: 'white',
                      color: '#059669',
                      border: 'none',
                      padding: '8px 18px',
                      borderRadius: '6px',
                      fontWeight: 'bold',
                      fontSize: '0.88rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 5px rgba(0,0,0,0.1)'
                    }}
                  >
                    <Printer size={16} /> Imprimir Lote {currentLoteInfo.loteNum}
                  </button>

                  {/* Botón Siguiente Lote */}
                  <button
                    disabled={currentLoteInfo.loteNum >= currentLoteInfo.totalLotes}
                    onClick={() => {
                      const nextLote = currentLoteInfo.loteNum + 1;
                      const nextFrom = (nextLote - 1) * 200 + 1;
                      const nextTo = Math.min(allPredios.length, nextLote * 200);
                      handleStartBatch(nextFrom, nextTo, duplexMode, nextLote);
                    }}
                    style={{
                      background: currentLoteInfo.loteNum >= currentLoteInfo.totalLotes ? 'rgba(255, 255, 255, 0.1)' : '#10b981',
                      color: 'white',
                      border: '1px solid rgba(255, 255, 255, 0.6)',
                      padding: '8px 14px',
                      borderRadius: '6px',
                      fontWeight: 'bold',
                      fontSize: '0.82rem',
                      cursor: currentLoteInfo.loteNum >= currentLoteInfo.totalLotes ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Siguiente Lote ➡
                  </button>

                  {/* Botón Cambiar Lote */}
                  <button
                    onClick={() => setShowBatchModal(true)}
                    style={{
                      background: 'rgba(255, 255, 255, 0.15)',
                      color: 'white',
                      border: '1px solid rgba(255, 255, 255, 0.3)',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontWeight: '600',
                      fontSize: '0.82rem',
                      cursor: 'pointer'
                    }}
                  >
                    Seleccionar otro lote
                  </button>

                  {/* Volver */}
                  <button
                    onClick={() => { setIsBatchPrinting(false); setBatchDataList([]); }}
                    style={{
                      background: 'rgba(0, 0, 0, 0.2)',
                      color: 'white',
                      border: '1px solid rgba(255, 255, 255, 0.3)',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      fontWeight: '600',
                      fontSize: '0.82rem',
                      cursor: 'pointer'
                    }}
                  >
                    Salir
                  </button>
                </div>
              </div>

              {batchDataList.map((item, idx) => (
                <PlanimetricoSheet
                  key={item.predio?.id || item.predio?.cod_catastral || idx}
                  data={item}
                  duplexMode={duplexMode}
                  activeEmpresa={activeEmpresa}
                  scale={scale}
                  customScale={customScale}
                  pointSize={pointSize}
                  textSize={textSize}
                  textAngleOffset={item.predio?.angulo_texto || textAngleOffset}
                  labelConfig={cargarEtiqueta(item.predio)}
                  fondoMinimapa={fondoMinimapa}
                  selectedCadFile={item._selectedCadFile || selectedCadFile}
                  cadGeoJson={item._cadGeoJson || null}
                  codigoCarta={item.predio?.codigo_carta || codigoCarta}
                  nombreCarta={item.predio?.nombre_carta || nombreCarta}
                  nombreCuadricula={item.predio?.cuadricula_carta || nombreCuadricula}
                  parroquiaCarta={item.predio?.parroquia || parroquiaCarta}
                  sectorCarta={item.predio?.sector || sectorCarta}
                  MapScaleUpdater={MapScaleUpdater}
                  UtmGrid={UtmGrid}
                  isPrinting={isPrinting}
                />
              ))}
            </div>
          ) : (
            <div className="report-pages-container" style={isPrinting ? undefined : { zoom: reportZoom }}>
              <PlanimetricoSheet
                data={data}
                duplexMode={duplexMode}
                activeEmpresa={activeEmpresa}
                scale={scale}
                customScale={customScale}
                pointSize={pointSize}
                textSize={textSize}
                textAngleOffset={textAngleOffset}
                labelConfig={labelCfg}
                onLabelMove={(pos) => updateLabelCfg({ pos })}
                fondoMinimapa={fondoMinimapa}
                selectedCadFile={selectedCadFile}
                cadGeoJson={cadGeoJson}
                codigoCarta={codigoCarta}
                nombreCarta={nombreCarta}
                nombreCuadricula={nombreCuadricula}
                parroquiaCarta={parroquiaCarta}
                sectorCarta={sectorCarta}
                onPrevisualizarPlano={() => { setModalLayerType('blanco'); setPreviewModal({ isOpen: true, type: 'plano' }); }}
                onPrevisualizarMinimapa={() => { setModalLayerType(fondoMinimapa); setPreviewModal({ isOpen: true, type: 'minimapa' }); }}
                MapScaleUpdater={MapScaleUpdater}
                UtmGrid={UtmGrid}
                isPrinting={isPrinting}
              />
            </div>
          )}

          {/* VENTANA EMERGENTE DE PREVISUALIZACIÓN INTERACTIVA */}
          {previewModal.isOpen && (
            <div
              className="no-print"
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.75)',
                backdropFilter: 'blur(6px)',
                zIndex: 99999,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                padding: '20px'
              }}
              onClick={() => setPreviewModal({ isOpen: false, type: 'plano' })}
            >
              <div
                style={{
                  background: 'white',
                  borderRadius: '12px',
                  width: '95vw',
                  maxWidth: '1200px',
                  height: '88vh',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                  border: '1px solid #e2e8f0',
                  overflow: 'hidden'
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header Modal - Tema Claro */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 20px', background: '#ffffff', borderBottom: '1px solid #e2e8f0', color: '#0f172a' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px', color: '#0f172a' }}>
                      <ZoomIn size={18} color="#0284c7" />
                      {previewModal.type === 'plano' ? 'Previsualización Interactiva: Levantamiento Planimétrico' : 'Previsualización Interactiva: Carta Topográfica (Ubicación 1:50000)'}
                    </h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '11px', color: '#64748b' }}>
                      Rueda del mouse o botones para acercar (+), alejar (-) y mover. La lámina del reporte permanecerá fija con su escala oficial.
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {/* Selector de capa en modal */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#f8fafc', border: '1px solid #cbd5e1', padding: '4px 8px', borderRadius: '6px' }}>
                      <span style={{ fontSize: '11px', fontWeight: '600', color: '#475569' }}>Capa:</span>
                      <select
                        value={modalLayerType}
                        onChange={(e) => setModalLayerType(e.target.value)}
                        style={{ background: 'white', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '11px', padding: '2px 6px', fontWeight: '500' }}
                      >
                        <option value="cad">Carta CAD (.dxf)</option>
                        <option value="satelital">Ortofoto / Satelital</option>
                        <option value="osm">OpenStreetMap</option>
                        <option value="blanco">Plano Blanco</option>
                      </select>
                    </div>

                    <button
                      onClick={() => setPreviewModal({ isOpen: false, type: 'plano' })}
                      style={{ background: '#fee2e2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: '6px', padding: '6px 12px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}
                    >
                      <X size={14} /> Cerrar
                    </button>
                  </div>
                </div>

                {/* Contenedor del Mapa Interactivo */}
                <div style={{ flex: 1, position: 'relative', width: '100%', height: '100%' }}>
                  {!isNaN(center[0]) && !isNaN(center[1]) && (
                    <MapContainer
                      preferCanvas={true}
                      center={center}
                      zoom={previewModal.type === 'plano' ? 18 : 14}
                      style={{ width: '100%', height: '100%' }}
                      zoomControl={true}
                      scrollWheelZoom={true}
                      doubleClickZoom={true}
                      dragging={true}
                      touchZoom={true}
                    >
                      {modalLayerType === 'osm' && (
                        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap contributors" />
                      )}
                      {modalLayerType === 'satelital' && (
                        <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" />
                      )}
                      {modalLayerType === 'cad' && cadGeoJson && (
                        <GeoJSON
                          key={'modal_cad_' + selectedCadFile + (cadGeoJson?.features?.length || 0)}
                          data={cadGeoJson}
                          filter={(feature) => {
                            if (feature?.geometry?.type === 'Point' || feature?.geometry?.type === 'MultiPoint') {
                              const textVal = feature?.properties?.texto || feature?.properties?.text;
                              return Boolean(textVal && String(textVal).trim());
                            }
                            return true;
                          }}
                          style={(feature) => {
                            const capa = (feature?.properties?.capa_cad || feature?.properties?.capa || feature?.properties?.layer || '').toUpperCase();
                            if (capa.includes('CUADRICULA')) return { color: '#94a3b8', weight: 0.8, opacity: 0.6 };
                            if (capa.includes('RIO') || capa.includes('AGUA') || capa.includes('CAUCE')) return { color: '#0284c7', weight: 1.4, opacity: 0.9 };
                            if (capa.includes('CAMINO') || capa.includes('VIA')) return { color: '#b45309', weight: 1.2, opacity: 0.9 };
                            if (capa.includes('CURVA') || capa.includes('NIVEL')) return { color: '#ca8a04', weight: 0.7, opacity: 0.8 };
                            return { color: '#475569', weight: 0.8, opacity: 0.7 };
                          }}
                          pointToLayer={(feature, latlng) => {
                            const textVal = feature?.properties?.texto || feature?.properties?.text;
                            if (textVal && String(textVal).trim()) {
                              return L.marker(latlng, {
                                icon: L.divIcon({
                                  className: 'cad-text-label',
                                  html: `<div style="font-size: 8px; font-weight: bold; color: #0f172a; white-space: nowrap; text-shadow: 1px 1px 0 #fff, -1px 1px 0 #fff; transform: translate(-50%, -50%);">${escapeHtml(textVal)}</div>`,
                                  iconSize: [0, 0]
                                })
                              });
                            }
                            return L.circleMarker(latlng, { radius: 0, opacity: 0, fillOpacity: 0 });
                          }}
                        />
                      )}

                      <UtmGrid isMinimap={previewModal.type === 'minimapa'} />
                      <Polygon
                        positions={polygonCoords}
                        pathOptions={{
                          color: previewModal.type === 'minimapa' ? '#b91c1c' : '#0f172a',
                          weight: 3,
                          fillColor: previewModal.type === 'minimapa' ? '#ef4444' : '#f97316',
                          fillOpacity: previewModal.type === 'minimapa' ? 0.9 : 0.35
                        }}
                      />

                      {/* Resaltado con círculo y etiqueta de código catastral en el mapa de ubicación */}
                      {previewModal.type === 'minimapa' && (
                        <>
                          <CircleMarker
                            center={center}
                            radius={30}
                            pathOptions={{
                              color: '#dc2626',
                              weight: 2.5,
                              dashArray: '5, 4',
                              fillColor: '#ef4444',
                              fillOpacity: 0.12
                            }}
                          />
                        </>
                      )}

                      {/* Vértices del Predio solo en plano principal */}
                      {previewModal.type === 'plano' && vertices.map(v => {
                        let lat = 0, lng = 0;
                        if (v.geom_wkt) {
                          const pt = parseWktPointCoords(v.geom_wkt);
                          if (pt) {
                            lat = pt.lat;
                            lng = pt.lng;
                          }
                        }
                        if (!lat || !lng || isNaN(lat) || isNaN(lng)) return null;
                        return (
                          <Marker key={v.id} position={[lat, lng]} icon={createTextIcon(v.codigo, 'vertex-label', 7, 11, lat, lng, center[0], center[1])} />
                        );
                      })}
                    </MapContainer>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* MODAL DE IMPRESIÓN MASIVA */}
      <BatchPrintModal
        isOpen={showBatchModal}
        onClose={() => setShowBatchModal(false)}
        allPredios={allPredios}
        onStartBatch={handleStartBatch}
        loading={batchLoading}
        progress={batchProgress}
        initialDuplex={duplexMode}
      />
    </div>
  );
}
