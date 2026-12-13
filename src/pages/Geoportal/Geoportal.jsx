import ShapefileAtlasModal from '../../components/MapViewer/ShapefileAtlasModal';
import React, { useState, useEffect, useRef, useContext, useCallback, useMemo } from 'react';
import Swal from 'sweetalert2';
import { useNavigate, useLocation } from 'react-router-dom';
import { MapContainer, TileLayer, GeoJSON, ScaleControl, useMapEvents, useMap, Polyline, CircleMarker, Polygon, Popup, Marker, LayerGroup } from 'react-leaflet';
import L from 'leaflet';
import { Plus, Maximize, Search, Save, Layers, Target, Eye, EyeOff, Trash2, X, Download, User, TableProperties, MousePointer2, UploadCloud, Loader2, FolderSearch, AlertCircle, CheckCircle2, Ruler, Edit, Menu, Navigation, ChevronDown, ChevronRight, DownloadCloud, Upload, ZoomIn, ZoomOut, Scan, Hexagon, Minus, MapPin, Clock, Database, Image, Map, Settings, Info, Boxes, Check, Sparkles, FileSpreadsheet, Scissors, RotateCw, FileText, Shield, ShieldAlert, Square, Palette, Sliders, MoreVertical, Edit3 } from 'lucide-react';
import proj4 from 'proj4';
import shpwrite from '@mapbox/shp-write';

import * as XLSX from 'xlsx';
import { API_URL, safeDecodeJwt } from '../../services/api';
import { getOfflinePredios, saveOfflinePredio, removeOfflinePredio, getOfflinePrediosCount, generateOfflineId, OFFLINE_META_FIELDS } from '../../services/offlineDB';
import { confirmDelete, showSuccess, showError } from '../../utils/swal';
import { saveTemporalLayer, getTemporalLayers, deleteTemporalLayer } from '../../utils/indexedDB';
import './Geoportal.css';
import { AppContext } from '../../context/AppContext';
import PredioForm from '../../components/MapViewer/PredioForm';
import AttributeTable from '../../components/AttributeTable';
import MeasureTool from '../../components/MapViewer/MeasureTool';
import DrawPolygonTool from '../../components/MapViewer/DrawPolygonTool';
import QgisStatusBar from '../../components/MapViewer/QgisStatusBar';
import S3BrowserModal from '../../components/S3BrowserModal';
import ShapefileUploader from '../../components/MapViewer/ShapefileUploader';
import SplitPolygonTool from '../../components/MapViewer/SplitPolygonTool';
import SplitPredioModal from '../../components/MapViewer/SplitPredioModal';
import QgisLinderosEditor from '../../components/MapViewer/QgisLinderosEditor';
import { classifyGeoJsonGeometries, parseShapefileZipSafe, normalizeTextAngle } from '../../utils/cadMultiGeometryUtils';
import { escapeHtml } from '../../utils/sanitize';
import { detectarUbicacionCliente } from '../../utils/geoDetection';
import { buildTransientPredioReportData } from '../../utils/geometryUtils';
import { cleanCadastralCode } from '../../utils/cadastralUtils';

// Prevención definitiva de TypeError: Cannot read properties of null (reading '_leaflet_pos') en Leaflet
if (typeof window !== 'undefined' && L && L.Popup && L.Popup.prototype._adjustPan) {
  const origAdjustPan = L.Popup.prototype._adjustPan;
  L.Popup.prototype._adjustPan = function (...args) {
    if (!this._container || !this._map) return;
    try {
      return origAdjustPan.apply(this, args);
    } catch (err) {
      // Evitar crash si el popup se desmonta o se cierra durante una animación de mapa
      return;
    }
  };
}

const getGeometryIcon = (tipo) => {
  if (!tipo) return <Layers size={14} style={{ marginRight: '6px', color: 'var(--text-muted)' }} />;
  const t = tipo.toUpperCase();
  if (t.includes('POLYGON')) return <Hexagon size={14} style={{ marginRight: '6px', color: '#10b981' }} />;
  if (t.includes('LINE')) return <Minus size={14} style={{ marginRight: '6px', color: '#3b82f6' }} />;
  if (t.includes('POINT')) return <MapPin size={14} style={{ marginRight: '6px', color: '#ef4444' }} />;
  return <Layers size={14} style={{ marginRight: '6px', color: 'var(--text-muted)' }} />;
};

import InteractiveZoomHandler from './components/Map/InteractiveZoomHandler';

import InteractiveSelectionHandler from './components/Map/InteractiveSelectionHandler';

import { MapContextMenu, MapInteractionHandler } from './components/Toolbars/MapContextMenu';

import SectorColorPickerButton from './components/Map/SectorColorPickerButton';


import FeatureContextMenuComponent, { getFeatureDisplayName } from './components/Toolbars/FeatureContextMenu';

import FreeDrawHandler from './components/Map/FreeDrawHandler';

// Define UTM Zone 17S
proj4.defs("EPSG:32717", "+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs");

import { FeatureEditor, PredioVertexEditor } from './components/Map/FeatureEditor';
import SidebarContextMenu from './components/Sidebar/SidebarContextMenu';
import GeoportalSidebar from './components/Sidebar/GeoportalSidebar';
import { usePermisos } from '../../utils/permisos';

// Funciones optimizadas para popups bajo demanda (Lazy Popups) para reducir uso de RAM
const buildPredioPopupHtml = (properties = {}) => {
  const { id, cod_catastral, area_ha, nombre_posesionario, isOffline } = properties;
  return `
    <div style="font-family: Inter, sans-serif;">
      ${isOffline ? `
        <div style="background: #fef3c7; color: #b45309; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; margin-bottom: 8px; display: inline-block;">
          ⚠️ PREDIO OFFLINE (Memoria Teléfono)
        </div>
      ` : ''}
      <h4 style="margin:0 0 5px 0; color: #1e293b;">Código: ${escapeHtml(cod_catastral || 'Pendiente')}</h4>
      <p style="margin:0 0 5px 0; font-size: 13px;"><b>Área:</b> ${area_ha ? Number(area_ha).toFixed(2) + ' ha' : 'Calculando...'}</p>
      <p style="margin:0; font-size: 13px;"><b>Propietario:</b> ${escapeHtml(nombre_posesionario || 'Sin registrar')}</p>
      ${isOffline ? `<p style="margin: 6px 0 0 0; font-size: 11px; color: #d97706; font-weight: 500;">Se subirá a la base de datos central al recuperar internet.</p>` : ''}
      <button
        type="button"
        data-popup-action="open-predio-table"
        data-predio-id="${escapeHtml(id)}"
        style="margin-top: 8px; width: 100%; background: #2563eb; color: #ffffff; border: none; padding: 6px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px; box-shadow: 0 2px 4px rgba(37,99,235,0.25);"
      >
        📋 Ver Tabla de Atributos
      </button>
    </div>
  `;
};

const ensurePredioPopup = (layer, feature) => {
  if (!layer || !feature) return;
  if (layer.getPopup && layer.getPopup()) return;
  if (layer.bindPopup && feature.properties) {
    layer.bindPopup(buildPredioPopupHtml(feature.properties), { autoPan: false });
  }
};

export default function Geoportal() {
  const navigate = useNavigate();
  const location = useLocation();
  const authToken = localStorage.getItem('catastro_token');
  const { can } = usePermisos();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarContextMenu, setSidebarContextMenu] = useState(null);
  const [map, setMap] = useState(null);
  const mapRef = useRef(null);
  useEffect(() => {
    mapRef.current = map;
  }, [map]);
  const [theme, setTheme] = useState(document.documentElement.getAttribute('data-theme') || 'light');
  const [showShapefileUploader, setShowShapefileUploader] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportCodigo, setReportCodigo] = useState('');

  // Current user info might be stored in localStorage or available via context/props
  // Attempting to decode JWT token to get user info if not passed down:
  const getDecodedUser = () => {
    try {
      const token = localStorage.getItem('catastro_token');
      if (!token) return null;
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(atob(base64).split('').map(function (c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(''));
      return JSON.parse(jsonPayload);
    } catch (e) {
      return null;
    }
  };

  const [currentUser] = useState(getDecodedUser());

  useEffect(() => {
    if (window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }

    // Observar cambios en el tema
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === 'data-theme') {
          setTheme(document.documentElement.getAttribute('data-theme') || 'light');
        }
      });
    });
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!authToken) {
      window.location.href = "/";
    }
  }, [authToken]);

  const [activeTasks, setActiveTasks] = useState([]);
  const [catalogData, setCatalogData] = useState(null);
  const [activeTableData, setActiveTableData] = useState(null);

  // Custom Layers State
  const [capasAdicionales, setCapasAdicionales] = useState([]);
  const [activeCapasAdicionales, setActiveCapasAdicionales] = useState({});
  const [temporalLayers, setTemporalLayers] = useState([]);
  const [activeTemporalLayers, setActiveTemporalLayers] = useState({});

  // Capa Linderos y Texto con edicion estilo QGIS (100% Local)
  const [isQgisEditing, setIsQgisEditing] = useState(false);
  const [qgisLinderosLines, setQgisLinderosLines] = useState([]);
  const [qgisTextoFeatures, setQgisTextoFeatures] = useState([]);
  const [qgisPrediosPolygons, setQgisPrediosPolygons] = useState([]);
  const [qgisActiveLayerName, setQgisActiveLayerName] = useState('Linderos');
  const [atlasClassifiedData, setAtlasClassifiedData] = useState(null);
  const [showLocalLinderos, setShowLocalLinderos] = useState(true);
  const [showLocalTexts, setShowLocalTexts] = useState(true);
  const [showLocalLinderosTable, setShowLocalLinderosTable] = useState(false);
  const [layerStyles, setLayerStyles] = useState({});
  const [shapefileInitialType, setShapefileInitialType] = useState('catastro_base');
  const [activeStylePopover, setActiveStylePopover] = useState(null);
  const [featureStyles, setFeatureStyles] = useState(() => {
    try {
      const saved = localStorage.getItem('catastro_feature_styles');
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });
  const [featureStylesRevision, setFeatureStylesRevision] = useState(0);
  const [activeFeatureStylePopover, setActiveFeatureStylePopover] = useState(null);

  const getFeatureCustomStyle = (capaTabla, featId, feature) => {
    const key1 = `${capaTabla}_${featId}`;
    const key2 = String(featId);
    if (featureStyles[key1]) return featureStyles[key1];
    if (featureStyles[key2]) return featureStyles[key2];
    if (feature?.properties?._estilo) return feature.properties._estilo;
    if (feature?.properties?.color) {
      return {
        color: feature.properties.color,
        borderColor: feature.properties.borde_color || feature.properties.color,
        opacidad: feature.properties.opacidad
      };
    }
    return null;
  };

  const handleUpdateFeatureStyle = async (capaTabla, featId, newStyle) => {
    const featKey = `${capaTabla}_${featId}`;
    setFeatureStyles(prev => {
      const current = prev[featKey] || prev[String(featId)] || {};
      const updated = {
        ...prev,
        [featKey]: {
          ...current,
          ...newStyle
        }
      };
      try {
        localStorage.setItem('catastro_feature_styles', JSON.stringify(updated));
      } catch (e) { }
      return updated;
    });
    setFeatureStylesRevision(r => r + 1);

    if (featId && (typeof featId === 'number' || !isNaN(Number(featId)))) {
      try {
        await fetch(`${API_URL}/api/gis/elemento-adicional/${featId}/estilo`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`
          },
          body: JSON.stringify(newStyle)
        });
      } catch (err) {
        console.warn("No se pudo persistir el estilo individual en backend:", err);
      }
    }
  };

  const handleResetFeatureStyle = async (capaTabla, featId) => {
    const featKey = `${capaTabla}_${featId}`;
    setFeatureStyles(prev => {
      const next = { ...prev };
      delete next[featKey];
      delete next[String(featId)];
      try {
        localStorage.setItem('catastro_feature_styles', JSON.stringify(next));
      } catch (e) { }
      return next;
    });
    setFeatureStylesRevision(r => r + 1);

    if (featId && (typeof featId === 'number' || !isNaN(Number(featId)))) {
      try {
        await fetch(`${API_URL}/api/gis/elemento-adicional/${featId}/estilo`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${authToken}`
          }
        });
      } catch (err) {
        console.warn("No se pudo resetear el estilo individual en backend:", err);
      }
    }
  };

  const handleUpdateLayerStyle = async (tabla_db, newStyle) => {
    setLayerStyles(prev => ({
      ...prev,
      [tabla_db]: {
        ...(prev[tabla_db] || {}),
        ...newStyle
      }
    }));

    try {
      await fetch(`${API_URL}/api/gis/capas-adicionales/${tabla_db}/estilo`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify(newStyle)
      });
    } catch (err) {
      console.warn("No se pudo persistir el estilo de la capa:", err);
    }
  };

  const handleAddTemporalLayer = async (geojson, name, classifiedData = null) => {
    const id = `temp_${Date.now()}`;
    const color = `#${Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0')}`;

    // Si viene informacion clasificada tipo QGIS (Lineas, Textos con txtangle, Poligonos)
    if (classifiedData) {
      if (classifiedData.lines && classifiedData.lines.length > 0) setQgisLinderosLines(classifiedData.lines);
      if (classifiedData.texts && classifiedData.texts.length > 0) setQgisTextoFeatures(classifiedData.texts);
      if (classifiedData.polygons && classifiedData.polygons.length > 0 && classifiedData.polygons.length <= 150) {
        setQgisPrediosPolygons(classifiedData.polygons);
      }
      setQgisActiveLayerName(name || "Linderos");
      setIsQgisEditing(true);
    }

    const layer = {
      id,
      name: name || "Linderos",
      geojson,
      color,
      classifiedData: classifiedData || null,
      isQgisLayer: !!classifiedData
    };

    try {
      await saveTemporalLayer(layer);
      setTemporalLayers(prev => [...prev, layer]);
      setActiveTemporalLayers(prev => ({ ...prev, [id]: true }));
      setToastMsg({ type: 'success', title: 'Capa Linderos', message: `Capa "${name || 'Linderos'}" guardada localmente.` });
    } catch (e) {
      console.error("Error guardando capa temporal", e);
      setToastMsg({ type: 'error', title: 'Error', message: 'No se pudo guardar la capa temporal.' });
    }
  };

  useEffect(() => {
    getTemporalLayers().then(layers => {
      if (layers && layers.length > 0) {
        setTemporalLayers(layers);
        const activeMap = {};
        // La capa del editor ('qgis_linderos_local') es la versión guardada más reciente:
        // se procesa al final y se restaura completa (aunque alguna lista esté vacía),
        // para que capas QGIS antiguas no la pisen según el orden de IndexedDB.
        const ordered = [...layers.filter(l => l.id !== 'qgis_linderos_local'), ...layers.filter(l => l.id === 'qgis_linderos_local')];
        ordered.forEach(l => {
          activeMap[l.id] = true;
          if (l.isQgisLayer && l.classifiedData) {
            if (l.id === 'qgis_linderos_local') {
              setQgisLinderosLines(l.classifiedData.lines || []);
              // Los textos los manda la base de datos (catastro.texto): si ya llegaron, solo se
              // agregan los locales aún no subidos (sin _dbId), sin pisar la versión de la BD.
              const localTexts = l.classifiedData.texts || [];
              setQgisTextoFeatures(prev => (textosDbLoadedRef.current
                ? [...prev.filter(t => t._dbId), ...localTexts.filter(t => !t._dbId)]
                : localTexts));
              setQgisPrediosPolygons(l.classifiedData.polygons || []);
            } else {
              if (l.classifiedData.lines?.length) setQgisLinderosLines(l.classifiedData.lines);
              if (l.classifiedData.texts?.length) setQgisTextoFeatures(l.classifiedData.texts);
              if (l.classifiedData.polygons?.length) setQgisPrediosPolygons(l.classifiedData.polygons);
            }
            if (l.name) setQgisActiveLayerName(l.name);
          }
        });
        setActiveTemporalLayers(activeMap);
      }
    }).catch(console.error);
  }, []);
  const [geoJsonCacheAdicionales, setGeoJsonCacheAdicionales] = useState({});
  const [expandedPredios, setExpandedPredios] = useState(false);
  const [expandedCapasAdicionales, setExpandedCapasAdicionales] = useState({});
  const [visibleCounts, setVisibleCounts] = useState({});

  const toggleExpandCapaAdicional = async (tabla_db) => {
    const isExp = !!expandedCapasAdicionales[tabla_db];
    setExpandedCapasAdicionales(prev => ({
      ...prev,
      [tabla_db]: !isExp
    }));

    if (!isExp && !geoJsonCacheAdicionales[tabla_db]) {
      try {
        const res = await fetch(`${API_URL}/api/gis/capa-adicional/${tabla_db}`, {
          headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
          const geojson = await res.json();
          if (geojson && (geojson.type === 'FeatureCollection' || geojson.type === 'Feature')) {
            setGeoJsonCacheAdicionales(prev => ({
              ...prev,
              [tabla_db]: geojson
            }));
            const loadedStyles = {};
            geojson.features?.forEach(feat => {
              if (feat.properties?._estilo) {
                const fId = feat.properties.id ?? feat.id;
                if (fId) {
                  loadedStyles[`${tabla_db}_${fId}`] = feat.properties._estilo;
                }
              }
            });
            if (Object.keys(loadedStyles).length > 0) {
              setFeatureStyles(prev => ({ ...loadedStyles, ...prev }));
            }
          }
        }
      } catch (err) {
        console.error("Error fetching capa adicional GeoJSON on expand", err);
      }
    }
  };

  const fetchCapasAdicionales = async () => {
    try {
      const res = await fetch(`${API_URL}/api/gis/capas-adicionales`, {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setCapasAdicionales(data);
        const styles = {};
        data.forEach(c => {
          styles[c.tabla_db] = {
            color: c.color || (c.tipo_capa === 'limite_cantonal' ? '#ef4444' : c.tipo_capa === 'limite_parroquial' ? '#06b6d4' : '#a855f7'),
            borderColor: c.borde_color || (c.tipo_capa === 'limite_cantonal' ? '#b91c1c' : c.tipo_capa === 'limite_parroquial' ? '#0891b2' : '#7e22ce'),
            opacity: c.opacidad !== undefined ? Number(c.opacidad) : 0.35,
            weight: c.borde_grosor || 2
          };
        });
        setLayerStyles(prev => ({ ...styles, ...prev }));
      }
    } catch (err) {
      console.error("Error fetching capas adicionales", err);
    }
  };

  useEffect(() => {
    if (authToken) {
      fetchCapasAdicionales();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  const toggleCapaAdicional = async (tabla_db) => {
    const isCurrentlyActive = activeCapasAdicionales[tabla_db];

    setActiveCapasAdicionales(prev => ({
      ...prev,
      [tabla_db]: !isCurrentlyActive
    }));

    if (!isCurrentlyActive && !geoJsonCacheAdicionales[tabla_db]) {
      try {
        const res = await fetch(`${API_URL}/api/gis/capa-adicional/${tabla_db}`, {
          headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
          const geojson = await res.json();
          if (geojson && (geojson.type === 'FeatureCollection' || geojson.type === 'Feature')) {
            setGeoJsonCacheAdicionales(prev => ({
              ...prev,
              [tabla_db]: geojson
            }));
            const loadedStyles = {};
            geojson.features?.forEach(feat => {
              if (feat.properties?._estilo) {
                const fId = feat.properties.id ?? feat.id;
                if (fId) {
                  loadedStyles[`${tabla_db}_${fId}`] = feat.properties._estilo;
                }
              }
            });
            if (Object.keys(loadedStyles).length > 0) {
              setFeatureStyles(prev => ({ ...loadedStyles, ...prev }));
            }
          } else {
            console.error("Invalid GeoJSON returned:", geojson);
            setActiveCapasAdicionales(prev => ({ ...prev, [tabla_db]: false }));
          }
        } else {
          setActiveCapasAdicionales(prev => ({ ...prev, [tabla_db]: false }));
        }
      } catch (err) {
        console.error("Error fetching capa adicional GeoJSON", err);
        setActiveCapasAdicionales(prev => ({ ...prev, [tabla_db]: false }));
      }
    }
  };

  const [collapsedCategories, setCollapsedCategories] = useState({
    vectores: false,
    capas_generales: false,
    capas_adicionales: false,
    capas_limites: false,
    raster: false,
    ortofotos: true,
    metadatos: true,
    basemap: false,
    escala: false,
    buscar: false,
    gestion: true,
    historico: false
  });
  const toggleCategory = (cat) => setCollapsedCategories(prev => ({ ...prev, [cat]: !prev[cat] }));

  const [isDrawingPredio, setIsDrawingPredio] = useState(false);
  const [drawPolygonTarget, setDrawPolygonTarget] = useState('predio'); // 'predio' | 'predio_form' | 'qgis' | 'free'
  const [drawingMode, setDrawingMode] = useState(null); // 'Point', 'Line', 'Polyline', 'Polygon', 'Select'
  const [freeDrawings, setFreeDrawings] = useState([]); // Array de bosquejos dibujados
  const [currentFreeDrawing, setCurrentFreeDrawing] = useState([]);
  const [showDrawingTools, setShowDrawingTools] = useState(false);
  const [selectedFeatureIds, setSelectedFeatureIds] = useState([]);
  const [editingFeatureId, setEditingFeatureId] = useState(null);
  const [showContextVertices, setShowContextVertices] = useState(false);
  const [, setHistoryTick] = useState(0);

  // Pilas de historial Undo / Redo (Ctrl+Z / Ctrl+Y)
  const freeDrawUndoRef = useRef([]);
  const freeDrawRedoRef = useRef([]);
  const currentFreeDrawRedoRef = useRef([]);
  const drawPointsUndoRef = useRef([]);
  const drawPointsRedoRef = useRef([]);
  const editingVerticesUndoRef = useRef([]);
  const editingVerticesRedoRef = useRef([]);

  const cloneDrawingsSnapshot = (list) =>
    (Array.isArray(list) ? list : []).map(item => ({
      ...item,
      positions: Array.isArray(item.positions)
        ? item.positions.map(p => (Array.isArray(p) ? [...p] : { lat: p.lat, lng: p.lng }))
        : []
    }));

  const pushFreeDrawSnapshot = (snapshotList) => {
    freeDrawUndoRef.current = [...freeDrawUndoRef.current.slice(-59), cloneDrawingsSnapshot(snapshotList)];
    freeDrawRedoRef.current = [];
    setHistoryTick(t => t + 1);
  };

  const addCompletedDrawing = (drawing) => {
    const drawingWithId = { ...drawing, id: drawing.id || `fd_${Date.now()}_${Math.random().toString(36).substr(2, 9)}` };
    currentFreeDrawRedoRef.current = [];
    setFreeDrawings(prev => {
      pushFreeDrawSnapshot(prev);
      return [...prev, drawingWithId];
    });
    return drawingWithId.id;
  };

  const removeLastDrawing = () => {
    setFreeDrawings(prev => {
      if (prev.length === 0) return prev;
      pushFreeDrawSnapshot(prev);
      return prev.slice(0, -1);
    });
  };

  const [selectionContextMenu, setSelectionContextMenu] = useState(null);

  const getFeatureUTMCoords = (feature) => {
    proj4.defs("EPSG:32717", "+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs");
    let rawCoords = [];
    if (feature.positions && feature.positions.length > 0) {
      rawCoords = feature.positions.map(p => {
        const lat = Array.isArray(p) ? p[0] : (p.lat !== undefined ? p.lat : p[0]);
        const lng = Array.isArray(p) ? p[1] : (p.lng !== undefined ? p.lng : p[1]);
        return { lat, lng };
      });
    } else if (feature.geometry && feature.geometry.coordinates) {
      const ring = feature.geometry.type === 'Polygon' ? feature.geometry.coordinates[0] : feature.geometry.coordinates;
      rawCoords = ring.map(pt => ({ lng: pt[0], lat: pt[1] }));
    }
    return rawCoords.map(pt => {
      const utm = proj4('EPSG:4326', 'EPSG:32717', [pt.lng, pt.lat]);
      return [utm[0], utm[1]];
    });
  };

  // Cálculo geométrico inteligente en UTM 17S (Punto, Línea/Polilínea, Polígono con regla 0.500 ha)
  const computeFreeFeatureStats = useCallback((feature) => {
    if (!feature) return null;
    const utmCoords = getFeatureUTMCoords(feature);
    if (!utmCoords || utmCoords.length === 0) return null;

    const toLatLng = (utmPt) => {
      const wgs = proj4('EPSG:32717', 'EPSG:4326', [utmPt[0], utmPt[1]]);
      return [wgs[1], wgs[0]];
    };

    const type = feature.type || 'Polygon';

    if (type === 'Point') {
      const [x, y] = utmCoords[0];
      return {
        type: 'Point',
        label: 'Punto Dibujado',
        x,
        y,
        utmCoords,
        copyText: `Este (X): ${x.toFixed(2)}, Norte (Y): ${y.toFixed(2)}`
      };
    }

    if (type === 'Line' || type === 'Polyline') {
      const segLengths = [];
      let totalLengthM = 0;
      for (let i = 1; i < utmCoords.length; i++) {
        const len = Math.hypot(utmCoords[i][0] - utmCoords[i - 1][0], utmCoords[i][1] - utmCoords[i - 1][1]);
        segLengths.push(len);
        totalLengthM += len;
      }

      const startPt = utmCoords[0];
      const endPt = utmCoords[utmCoords.length - 1];
      let midPt = [(startPt[0] + endPt[0]) / 2, (startPt[1] + endPt[1]) / 2];

      if (totalLengthM > 0 && segLengths.length > 0) {
        const halfDist = totalLengthM / 2;
        let acc = 0;
        for (let i = 0; i < segLengths.length; i++) {
          const segLen = segLengths[i];
          if (acc + segLen >= halfDist) {
            const ratio = segLen > 0 ? (halfDist - acc) / segLen : 0.5;
            midPt = [
              utmCoords[i][0] + (utmCoords[i + 1][0] - utmCoords[i][0]) * ratio,
              utmCoords[i][1] + (utmCoords[i + 1][1] - utmCoords[i][1]) * ratio
            ];
            break;
          }
          acc += segLen;
        }
      }

      return {
        type,
        label: type === 'Line' ? 'Línea Simple' : `Polilínea (${utmCoords.length} vértices)`,
        totalLengthM,
        startPt,
        midPt,
        endPt,
        startLatLng: toLatLng(startPt),
        midLatLng: toLatLng(midPt),
        endLatLng: toLatLng(endPt),
        utmCoords,
        copyText:
          `Longitud: ${totalLengthM.toFixed(2)} m\n` +
          `Punto Inicial: X=${startPt[0].toFixed(2)}, Y=${startPt[1].toFixed(2)}\n` +
          `Punto Medio:   X=${midPt[0].toFixed(2)}, Y=${midPt[1].toFixed(2)}\n` +
          `Punto Final:   X=${endPt[0].toFixed(2)}, Y=${endPt[1].toFixed(2)}`
      };
    }

    // Polígono
    const n = utmCoords.length;
    let signedArea2 = 0;
    let perimeterM = 0;
    let cxAcc = 0;
    let cyAcc = 0;

    for (let i = 0; i < n; i++) {
      const [x0, y0] = utmCoords[i];
      const [x1, y1] = utmCoords[(i + 1) % n];
      const cross = x0 * y1 - x1 * y0;
      signedArea2 += cross;
      cxAcc += (x0 + x1) * cross;
      cyAcc += (y0 + y1) * cross;
      perimeterM += Math.hypot(x1 - x0, y1 - y0);
    }

    const signedArea = signedArea2 / 2;
    const areaM2 = Math.abs(signedArea);
    const areaHa = areaM2 / 10000;
    let centroidPt;
    if (Math.abs(signedArea) > 1e-6) {
      centroidPt = [cxAcc / (6 * signedArea), cyAcc / (6 * signedArea)];
    } else {
      const sum = utmCoords.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
      centroidPt = [sum[0] / n, sum[1] / n];
    }

    // Regla solicitada: > 0.500 ha -> mostrar en hectáreas; <= 0.500 ha -> mostrar en metros cuadrados
    const isOverHalfHa = areaHa > 0.5;
    const formattedM2 = `${areaM2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²`;
    const formattedHa = `${areaHa.toFixed(4)} ha`;

    return {
      type: 'Polygon',
      label: `Polígono (${n} vértices)`,
      areaM2,
      areaHa,
      isOverHalfHa,
      primaryAreaText: isOverHalfHa ? formattedHa : formattedM2,
      secondaryAreaText: isOverHalfHa ? `${formattedM2} (> 0.500 ha)` : `${formattedHa} (≤ 0.500 ha)`,
      perimeterM,
      centroidPt,
      centroidLatLng: toLatLng(centroidPt),
      utmCoords,
      copyText:
        `Área: ${isOverHalfHa ? formattedHa : formattedM2} (${isOverHalfHa ? formattedM2 : formattedHa})\n` +
        `Perímetro: ${perimeterM.toFixed(2)} m\n` +
        `Punto Medio (Centroide): X=${centroidPt[0].toFixed(2)}, Y=${centroidPt[1].toFixed(2)}\n` +
        utmCoords.map((pt, idx) => `P${String(idx + 1).padStart(2, '0')}: ${pt[0].toFixed(2)} ${pt[1].toFixed(2)}`).join('\n')
    };
  }, []);

  const openSmartFeatureContextMenu = (clientX, clientY, latlng, feature) => {
    const menuWidth = 315;
    const menuHeight = 410;
    const safeX = typeof window !== 'undefined' ? Math.max(12, Math.min(clientX + 8, window.innerWidth - menuWidth)) : clientX;
    const safeY = typeof window !== 'undefined' ? Math.max(12, Math.min(clientY + 6, window.innerHeight - menuHeight)) : clientY;
    setShowContextVertices(false);
    setSelectedFeatureIds([feature.id]);
    setSelectionContextMenu({
      x: safeX,
      y: safeY,
      latlng,
      featureId: feature.id
    });
  };

  const exportFeatureToShapefile = (feature) => {
    try {
      const utmCoords = getFeatureUTMCoords(feature);
      if (utmCoords.length === 0) {
        Swal.fire('Error', 'No hay coordenadas válidas para exportar.', 'error');
        return;
      }

      const typeName = feature.type || 'Polygon';
      let geojsonGeometry = null;

      if (typeName === 'Point') {
        geojsonGeometry = { type: 'Point', coordinates: utmCoords[0] };
      } else if (typeName === 'Line' || typeName === 'Polyline') {
        geojsonGeometry = { type: 'LineString', coordinates: utmCoords };
      } else {
        const closed = [...utmCoords];
        if (closed[0][0] !== closed[closed.length - 1][0] || closed[0][1] !== closed[closed.length - 1][1]) {
          closed.push([...closed[0]]);
        }
        geojsonGeometry = { type: 'Polygon', coordinates: [closed] };
      }

      const singleGeoJSON = {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          properties: { id: feature.id, tipo: typeName },
          geometry: geojsonGeometry
        }]
      };

      const prj32717 = 'PROJCS["WGS_1984_UTM_Zone_17S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-81.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
      const cleanName = `dibujo_${typeName.toLowerCase()}_${Date.now()}`;
      const options = {
        outputType: 'blob',
        compression: 'STORE',
        prj: prj32717,
        types: {
          point: `${cleanName}_pto`,
          multipoint: `${cleanName}_pto`,
          line: `${cleanName}_lin`,
          multiline: `${cleanName}_lin`,
          linestring: `${cleanName}_lin`,
          multilinestring: `${cleanName}_lin`,
          polygon: `${cleanName}_pol`,
          multipolygon: `${cleanName}_pol`
        }
      };

      Promise.resolve(shpwrite.zip(singleGeoJSON, options)).then(content => {
        if (content && typeof content.generateAsync === 'function') return content.generateAsync({ type: 'blob', compression: 'STORE' });
        if (content && typeof content.generate === 'function') return content.generate({ type: 'blob', compression: 'STORE' });
        return content;
      }).then(blob => {
        const finalBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'application/zip' });
        const url = URL.createObjectURL(finalBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${cleanName}.zip`;
        a.click();
        URL.revokeObjectURL(url);
        setToastMsg({ type: 'success', title: 'Exportado', message: 'Shapefile (.zip) descargado en EPSG:32717.' });
      }).catch(err => {
        console.error("SHP Export Error:", err);
        Swal.fire({ title: 'Error', text: 'Error al exportar Shapefile: ' + err.message, icon: 'error' });
      });
    } catch (err) {
      Swal.fire({ title: 'Error', text: 'Error al generar Shapefile: ' + err.message, icon: 'error' });
    }
  };

  const exportFeatureToCAD = (feature) => {
    try {
      const utmCoords = getFeatureUTMCoords(feature);
      if (utmCoords.length === 0) {
        Swal.fire('Error', 'No hay coordenadas válidas para exportar.', 'error');
        return;
      }

      const typeName = feature.type || 'Polygon';
      let dxf = "0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n";

      if (typeName === 'Point') {
        const [x, y] = utmCoords[0];
        dxf += `0\nPOINT\n8\nCATASTRO_DIBUJO\n10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n30\n0.0\n`;
      } else if (typeName === 'Line' && utmCoords.length === 2) {
        const [x1, y1] = utmCoords[0];
        const [x2, y2] = utmCoords[1];
        dxf += `0\nLINE\n8\nCATASTRO_DIBUJO\n10\n${x1.toFixed(4)}\n20\n${y1.toFixed(4)}\n30\n0.0\n11\n${x2.toFixed(4)}\n21\n${y2.toFixed(4)}\n31\n0.0\n`;
      } else {
        const isClosed = typeName === 'Polygon' ? 1 : 0;
        dxf += `0\nLWPOLYLINE\n8\nCATASTRO_DIBUJO\n90\n${utmCoords.length}\n70\n${isClosed}\n`;
        utmCoords.forEach(([x, y]) => {
          dxf += `10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n`;
        });
      }

      dxf += "0\nENDSEC\n0\nEOF\n";

      const blob = new Blob([dxf], { type: 'application/dxf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const filename = `dibujo_${typeName.toLowerCase()}_${Date.now()}.dxf`;
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setToastMsg({ type: 'success', title: 'Exportado', message: 'Archivo CAD (.dxf) descargado en UTM 17S.' });
    } catch (err) {
      Swal.fire({ title: 'Error', text: 'Error al generar CAD: ' + err.message, icon: 'error' });
    }
  };

  const handleFeatureInteraction = {
    click: (e, d) => {
      if (drawingMode === 'Select' || !drawingMode) {
        if (e.originalEvent) { L.DomEvent.stop(e.originalEvent); }
        if (e.originalEvent && e.originalEvent.shiftKey) {
          setSelectionContextMenu(null);
          setSelectedFeatureIds(prev => prev.includes(d.id) ? prev.filter(id => id !== d.id) : [...prev, d.id]);
          return;
        }
        const clientX = e.originalEvent ? e.originalEvent.clientX : 260;
        const clientY = e.originalEvent ? e.originalEvent.clientY : 180;
        openSmartFeatureContextMenu(clientX, clientY, e.latlng, d);
      }
    },
    dblclick: (e, d) => {
      if (e.originalEvent) { L.DomEvent.stop(e.originalEvent); }
      setSelectionContextMenu(null);
      setEditingFeatureId(d.id);
      setDrawingMode(null);
    },
    contextmenu: (e, d) => {
      if (e.originalEvent) {
        L.DomEvent.stop(e.originalEvent);
        e.originalEvent.stopPropagation();
      }
      const clientX = e.originalEvent ? e.originalEvent.clientX : 260;
      const clientY = e.originalEvent ? e.originalEvent.clientY : 180;
      openSmartFeatureContextMenu(clientX, clientY, e.latlng, d);
    }
  };

  const [coordInput, setCoordInput] = useState('');

  // Delete key listener for local shapes
  useEffect(() => {
    const handleGlobalKey = (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedFeatureIds.length > 0 && !editingFeatureId) {
        // Prevent if typing in an input
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

        Swal.fire({
          title: '¿Eliminar dibujo(s)?',
          text: 'Esta acción borrará la figura del mapa (puedes restaurarla con Ctrl+Z).',
          icon: 'warning',
          showCancelButton: true,
          confirmButtonColor: '#ef4444',
          cancelButtonColor: '#cbd5e1',
          confirmButtonText: 'Sí, eliminar',
          cancelButtonText: 'Cancelar'
        }).then((result) => {
          if (result.isConfirmed) {
            setFreeDrawings(prev => {
              pushFreeDrawSnapshot(prev);
              return prev.filter(f => !selectedFeatureIds.includes(f.id));
            });
            setSelectedFeatureIds([]);
            setSelectionContextMenu(null);
            setToastMsg({ type: 'success', title: 'Eliminado', message: 'Figura eliminada (Ctrl+Z para deshacer).' });
          }
        });
      }
      if (e.key === 'Escape' || e.key === 'Esc') {
        setFeatureContextMenu(null);
        setSidebarContextMenu(null);
        if (selectionContextMenu) setSelectionContextMenu(null);
        if (editingFeatureId) setEditingFeatureId(null);
        if (selectedFeatureIds.length > 0) setSelectedFeatureIds([]);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [selectedFeatureIds, editingFeatureId, selectionContextMenu]);

  const handleManualCoordSubmit = (e) => {
    e.preventDefault();
    if (!coordInput) return;

    const parts = coordInput.split(',').map(p => parseFloat(p.trim()));
    if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) {
      setToastMsg({ type: 'error', title: 'Error', message: 'Formato inválido. Use "Lat, Lng" o "X, Y" (UTM)' });
      return;
    }

    let latlng;
    if (Math.abs(parts[0]) > 1000) {
      const wgs = proj4('EPSG:32717', 'EPSG:4326', [parts[0], parts[1]]);
      latlng = { lat: wgs[1], lng: wgs[0] };
    } else {
      latlng = { lat: parts[0], lng: parts[1] };
    }

    if (drawingMode === 'Point') {
      addCompletedDrawing({ type: 'Point', positions: [latlng] });
      setDrawingMode(null);
    } else if (drawingMode === 'Line') {
      if (currentFreeDrawing.length === 0) {
        setCurrentFreeDrawing([latlng]);
      } else {
        addCompletedDrawing({ type: 'Line', positions: [currentFreeDrawing[0], latlng] });
        setCurrentFreeDrawing([]);
      }
    } else if (drawingMode === 'Polyline' || drawingMode === 'Polygon') {
      setCurrentFreeDrawing(prev => [...prev, latlng]);
    }
    setCoordInput('');
    if (map) {
      map.panTo(latlng);
    }
  };

  const [isSnapped, setIsSnapped] = useState(false);
  const [drawPoints, setDrawPoints] = useState([]);
  const [tempPredioFormData, setTempPredioFormData] = useState(null);

  const deleteOrthophoto = async (filename) => {
    const isConfirmed = await confirmDelete(`¿Eliminar permanentemente ${filename} del servidor?`);
    if (!isConfirmed) return;
    try {
      const res = await fetch(`${API_URL}/api/gis/ortofotos/${filename}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        setToastMsg({ type: 'success', title: 'Eliminado', message: `${filename} borrado` });
        const catRes = await fetch(`${API_URL}/api/gis/catalog`, { headers: { 'Authorization': `Bearer ${authToken}` } });
        setCatalogData(await catRes.json());
      } else {
        setToastMsg({ type: 'error', title: 'Error', message: 'No se pudo borrar' });
      }
    } catch (e) { console.error(e); }
  };

  // Datos Vectoriales Catastrales
  const [prediosData, setPrediosData] = useState(null);
  const [verticesData, setVerticesData] = useState(null);
  const [lineasData, setLineasData] = useState(null);
  const [importedShapes, setImportedShapes] = useState(null);
  const [showAtlasModal, setShowAtlasModal] = useState(false);
  const [atlasFileName, setAtlasFileName] = useState('');
  const [atlasInitialIndex, setAtlasInitialIndex] = useState(0);
  const [showImportedShapes, setShowImportedShapes] = useState(true);
  const shapefileInputRef = useRef(null);

  // Filtros y Visibilidad
  const [fechaInicio, setFechaInicio] = useState('');
  const [fechaFin, setFechaFin] = useState('');
  const [fechaHistorica, setFechaHistorica] = useState('');
  const [hiddenFeatureIds, setHiddenFeatureIds] = useState([]);
  const [loadingPredios, setLoadingPredios] = useState(false);
  const [listDisplayMode, setListDisplayMode] = useState('codigo'); // 'codigo', 'nombre', 'sector', 'agrupado'
  const [selectedYear, setSelectedYear] = useState('Todos');
  const [colorBySector, setColorBySector] = useState(true);
  const [customSectorColors, setCustomSectorColors] = useState(() => {
    try {
      const saved = localStorage.getItem('geoportal_sector_colors');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [predioViewTab, setPredioViewTab] = useState('sectores'); // 'sectores' | 'predios'
  const [disabledSectors, setDisabledSectors] = useState(new Set());
  const [sectorSearchTerm, setSectorSearchTerm] = useState('');
  const [expandedSectors, setExpandedSectors] = useState({});
  const [selectedSectorFilter, setSelectedSectorFilter] = useState('Todos');
  const [isEditingPredioVertices, setIsEditingPredioVertices] = useState(false);
  const [editingVerticesPositions, setEditingVerticesPositions] = useState([]);
  const [editingVerticesOriginalText, setEditingVerticesOriginalText] = useState('');

  // Visibilidades
  const [showFootprints, setShowFootprints] = useState(false);
  const [showMasterOrthophoto, setShowMasterOrthophoto] = useState(false);
  const [ortofotoOpacity, setOrtofotoOpacity] = useState(1);
  const [baseMap, setBaseMap] = useState('osm');
  const [showCartoLabels, setShowCartoLabels] = useState(false);
  const [showPredios, setShowPredios] = useState(() => {
    if (location.state?.selectPredioId) return true;
    try {
      const savedEmp = localStorage.getItem('catastro_active_empresa');
      if (savedEmp) {
        const parsed = JSON.parse(savedEmp);
        if (parsed?.parametros?.capa_predios_activa !== undefined) {
          return Boolean(parsed.parametros.capa_predios_activa);
        }
      }
    } catch (e) { }
    return true; // Encendida por defecto
  });
  const [showVertices, setShowVertices] = useState(false);
  const [showLineas, setShowLineas] = useState(false);
  const [showReferenciasSql, setShowReferenciasSql] = useState(false);
  const [referenciasSqlData, setReferenciasSqlData] = useState(null);
  const [loadingReferenciasSql, setLoadingReferenciasSql] = useState(false);

  // CRUD Predios
  const [isAddingPredio, setIsAddingPredio] = useState(false);
  const [editingPredio, setEditingPredio] = useState(null);
  const [featureContextMenu, setFeatureContextMenu] = useState(null);
  const [reporteLinderacionCode, setReporteLinderacionCode] = useState(null);
  const [userLocation, setUserLocation] = useState(null);
  const [userAccuracy, setUserAccuracy] = useState(null);
  const [offlineCount, setOfflineCount] = useState(0);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);

  // Fraccionamiento de Predios
  const [isSplittingPredio, setIsSplittingPredio] = useState(false);
  const [splitTargetPredio, setSplitTargetPredio] = useState(null);
  const [splitDataResult, setSplitDataResult] = useState(null);
  const [showSplitModal, setShowSplitModal] = useState(false);

  // Búsqueda
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState(null);
  const [selectedPredioId, setSelectedPredioId] = useState(null);

  // Optimizaciones de rendimiento O(1) para capas masivas
  const hiddenFeatureSet = useMemo(() => new Set(hiddenFeatureIds.map(String)), [hiddenFeatureIds]);
  const searchResultSet = useMemo(() => searchResults ? new Set(searchResults.map(String)) : null, [searchResults]);

  const disabledSectorsHash = useMemo(() => {
    return Array.from(disabledSectors).sort().join('|');
  }, [disabledSectors]);

  const filteredPrediosGeoJSON = useMemo(() => {
    if (!prediosData || !prediosData.features) return null;
    // Optimización masiva: si no hay ningún filtro activo, retornar el objeto base directamente sin iterar 4,524 predios
    if (hiddenFeatureIds.length === 0 && !searchResults && selectedYear === 'Todos' && disabledSectors.size === 0) {
      return prediosData;
    }
    const filtered = (prediosData.features || []).filter(f => {
      if (!f || !f.geometry || !f.properties) return false;
      const pid = String(f.properties.id);
      if (hiddenFeatureSet.has(pid)) return false;
      if (searchResultSet && !searchResultSet.has(pid)) return false;
      if (selectedYear !== 'Todos' && (!f.properties.fecha_creacion || !String(f.properties.fecha_creacion).startsWith(selectedYear))) return false;
      // Filtro por sector desactivado (ojo apagado en la lista de sectores)
      const sec = f.properties.sector ? f.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
      if (disabledSectors.has(sec)) return false;
      return true;
    });
    return { ...prediosData, features: filtered };
  }, [prediosData, hiddenFeatureSet, searchResultSet, selectedYear, disabledSectors, hiddenFeatureIds.length, searchResults]);

  useEffect(() => {
    if (location.state?.selectPredioId) {
      setSelectedPredioId(location.state.selectPredioId);
    }
  }, [location.state]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const searchCodigo = params.get('codigo');
    const searchPredioId = params.get('predio_id');

    if (!searchCodigo && !searchPredioId) return;

    setShowPredios(true);

    const zoomToFeature = (feature) => {
      if (!feature || !map) return;
      try {
        const tempLayer = L.geoJSON(feature);
        const bounds = tempLayer.getBounds();
        if (bounds && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [80, 80], maxZoom: 19 });
        }
      } catch (err) {
        console.error("Error al enfocar predio:", err);
      }
    };

    // 1. Si ya se cargó prediosData en memoria, buscarlo directamente
    if (prediosData?.features?.length > 0) {
      const match = prediosData.features.find(f => {
        const c1 = String(f.properties?.cod_catastral || f.properties?.codigo || '').trim().toLowerCase();
        const c2 = String(searchCodigo || '').trim().toLowerCase();
        return (searchCodigo && c1 === c2) || (searchPredioId && f.properties?.id === Number(searchPredioId));
      });

      if (match) {
        setSelectedPredioId(match.properties.id);
        zoomToFeature(match);
        return;
      }
    }

    // 2. Si aún no está en features (o prediosData no cargó o está en otra empresa), consultar por código
    if (searchCodigo) {
      const token = localStorage.getItem('catastro_token');
      fetch(`${API_URL}/api/gis/predios/detalle/${encodeURIComponent(searchCodigo.trim())}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      })
        .then(r => r.ok ? r.json() : null)
        .then(det => {
          if (det && det.predio) {
            setSelectedPredioId(det.predio.id);
            if (det.predio.geom_geojson) {
              const geom = typeof det.predio.geom_geojson === 'string'
                ? JSON.parse(det.predio.geom_geojson)
                : det.predio.geom_geojson;
              zoomToFeature({ type: 'Feature', geometry: geom, properties: det.predio });
            }
          }
        })
        .catch(console.error);
    }
  }, [location.search, prediosData, map]);

  const activePredioLayerRef = useRef(null);

  useEffect(() => {
    window.openPredioAttributeTable = (id) => {
      setSelectedPredioId(id);
      setActiveTableData('predios');
    };

    window.usarReferenciaSql = (cod, titular, prop, sitio, rcx, rcy) => {
      const sqlCod = String(cod || '').trim();

      setTempPredioFormData({
        cod_catastral: sqlCod,
        cedula: titular,
        nombre_posesionario: prop,
        sector: sitio,
        geom_text: ''
      });
      setIsAddingPredio(true);
      setToastMsg({
        type: 'info',
        title: 'Referencia SQL Seleccionada',
        message: `Clave SQL ${sqlCod} asignada. Ahora puedes ingresar coordenadas o dibujar el polígono.`
      });
    };

    // Delegación de eventos para botones dentro de popups Leaflet (sin onclick inline: evita XSS)
    const handlePopupActionClick = (ev) => {
      const target = ev.target && ev.target.closest ? ev.target.closest('[data-popup-action]') : null;
      if (!target) return;
      const action = target.getAttribute('data-popup-action');
      if (action === 'open-predio-table') {
        ev.preventDefault();
        window.openPredioAttributeTable(target.getAttribute('data-predio-id'));
      } else if (action === 'usar-referencia-sql') {
        ev.preventDefault();
        const d = target.dataset;
        window.usarReferenciaSql(d.cod, d.titular, d.prop, d.sitio, Number(d.rcx), Number(d.rcy));
      }
    };
    document.addEventListener('click', handlePopupActionClick, true);

    return () => {
      document.removeEventListener('click', handlePopupActionClick, true);
      delete window.openPredioAttributeTable;
      delete window.usarReferenciaSql;
    };
  }, []);
  const prediosGeoJsonRef = useRef(null);

  useEffect(() => {
    if (selectedPredioId && map) {
      if (prediosGeoJsonRef.current && prediosGeoJsonRef.current.getLayers) {
        const layers = prediosGeoJsonRef.current.getLayers();
        const targetLayer = layers.find(l => l.feature?.properties?.id === selectedPredioId || String(l.feature?.properties?.id) === String(selectedPredioId));

        if (targetLayer) {
          if (activePredioLayerRef.current && activePredioLayerRef.current !== targetLayer) {
            activePredioLayerRef.current.setStyle({ color: '#3b82f6', weight: 2, fillColor: '#3b82f6', fillOpacity: 0.15 });
          }

          targetLayer.setStyle({ color: '#00ffff', weight: 4, fillColor: '#00ffff', fillOpacity: 0.4 });
          activePredioLayerRef.current = targetLayer;

          if (targetLayer.openPopup) {
            ensurePredioPopup(targetLayer, targetLayer.feature);
            targetLayer.openPopup();
          }

          if (targetLayer.getBounds && targetLayer.getBounds().isValid()) {
            map.fitBounds(targetLayer.getBounds(), { padding: [80, 80], maxZoom: 19 });
          }
        }
      }
    }
  }, [selectedPredioId, map, prediosData]);

  useEffect(() => {
    if (searchQuery.trim() === '') {
      setSearchResults(null);
    }
  }, [searchQuery]);

  const sanitizeForShp = (features) => {
    return features.map(f => {
      const newProps = {};
      if (f.properties) {
        Object.keys(f.properties).forEach(k => {
          let val = f.properties[k];
          if (val === null || val === undefined) {
            val = '';
          } else if (typeof val === 'object') {
            val = JSON.stringify(val);
          }
          newProps[k] = val;
        });
      }
      return { ...f, properties: newProps };
    });
  };

  const handleExportAll = () => {
    let allFeatures = [];
    if (prediosData && prediosData.features) allFeatures = [...allFeatures, ...prediosData.features];
    if (lineasData && lineasData.features) allFeatures = [...allFeatures, ...lineasData.features];
    if (verticesData && verticesData.features) allFeatures = [...allFeatures, ...verticesData.features];

    if (allFeatures.length === 0) {
      setToastMsg({ type: 'error', title: 'Exportar', message: 'No hay datos para exportar' });
      return;
    }
    const combinedGeoJSON = {
      type: 'FeatureCollection',
      features: sanitizeForShp(allFeatures)
    };
    const options = {
      outputType: 'blob',
      types: {
        point: 'vertices',
        polygon: 'predios',
        line: 'linderos'
      }
    };
    Promise.resolve(shpwrite.zip(combinedGeoJSON, options)).then(content => {
      if (content && typeof content.generateAsync === 'function') return content.generateAsync({ type: 'blob' });
      if (content && typeof content.generate === 'function') return content.generate({ type: 'blob' });
      return content;
    }).then(blob => {
      const finalBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'application/zip' });
      const url = URL.createObjectURL(finalBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'catastro_export.zip';
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const handleImportShapefile = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setAtlasFileName(file.name);
    const isExcel = /\.(xlsx|xls|csv)$/i.test(file.name);

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        let geojson;
        if (isExcel) {
          const data = new Uint8Array(evt.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
          if (!rows || rows.length < 2) {
            throw new Error('El archivo Excel no contiene suficientes filas.');
          }

          // Detectar columnas
          const headerRow = rows[0].map(h => (h !== undefined && h !== null ? String(h).trim() : ''));
          let codCol = -1, verticeCol = -1, xCol = -1, yCol = -1, colindantesCol = -1, propCol = -1, sectorCol = -1;

          headerRow.forEach((colName, idx) => {
            const c = colName.toUpperCase();
            if (c.includes('COD') || c.includes('CLAVE') || c.includes('CATAST')) codCol = idx;
            else if (c.includes('VERT') || c.includes('PUNTO') || c === 'N°' || c === 'NUM' || c === 'N') verticeCol = idx;
            else if (c.includes('ESTE') || c.includes('COORDENADA X') || c === 'X') xCol = idx;
            else if (c.includes('NORTE') || c.includes('COORDENADA Y') || c === 'Y') yCol = idx;
            else if (c.includes('COLINDANT')) colindantesCol = idx;
            else if (c.includes('PROP') || c.includes('NOMBRE')) propCol = idx;
            else if (c.includes('SECTOR') || c.includes('ZONA')) sectorCol = idx;
          });

          if (xCol === -1) xCol = 0;
          if (yCol === -1) yCol = 1;

          // Agrupar filas por código catastral
          const prediosMap = new globalThis.Map();
          for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (!row || row.length === 0) continue;

            const cod = (codCol !== -1 && row[codCol]) ? String(row[codCol]).trim() : 'PREDIO_01';
            const vOrder = (verticeCol !== -1 && !isNaN(Number(row[verticeCol]))) ? Number(row[verticeCol]) : i;
            const x = parseFloat(row[xCol]);
            const y = parseFloat(row[yCol]);
            if (isNaN(x) || isNaN(y)) continue;

            if (!prediosMap.has(cod)) {
              prediosMap.set(cod, {
                cod_catastral: cod,
                propietario: (propCol !== -1 && row[propCol]) ? String(row[propCol]).trim() : 'Propietario no asignado',
                sector: (sectorCol !== -1 && row[sectorCol]) ? String(row[sectorCol]).trim() : 'RURAL',
                vertices: []
              });
            }
            prediosMap.get(cod).vertices.push({ vOrder, x, y, colindante: (colindantesCol !== -1 && row[colindantesCol]) ? String(row[colindantesCol]).trim() : '' });
          }

          if (prediosMap.size === 0) {
            throw new Error('No se encontraron coordenadas válidas en el Excel.');
          }

          const features = [];
          prediosMap.forEach((pData, cod) => {
            pData.vertices.sort((a, b) => a.vOrder - b.vOrder);
            if (pData.vertices.length < 3) return;

            // Coordenadas WGS84 para Leaflet GeoJSON
            const wgsCoords = pData.vertices.map(v => {
              const [lng, lat] = proj4('EPSG:32717', 'EPSG:4326', [v.x, v.y]);
              return [lng, lat];
            });

            // Cerrar polígono
            if (wgsCoords[0][0] !== wgsCoords[wgsCoords.length - 1][0] || wgsCoords[0][1] !== wgsCoords[wgsCoords.length - 1][1]) {
              wgsCoords.push([...wgsCoords[0]]);
            }

            features.push({
              type: 'Feature',
              properties: {
                id: `excel_${cod}_${Date.now()}`,
                cod_catastral: cod,
                nombre_posesionario: pData.propietario,
                sector: pData.sector,
                area_ha: 0
              },
              geometry: {
                type: 'Polygon',
                coordinates: [wgsCoords]
              }
            });
          });

          geojson = {
            type: 'FeatureCollection',
            features
          };
        } else {
          const buffer = evt.target.result;
          geojson = await parseShapefileZipSafe(buffer);
          const normalizedGeo = Array.isArray(geojson) ? geojson[0] : geojson;
          if (normalizedGeo && normalizedGeo.features) {
            normalizedGeo.features.forEach(feat => {
              if (feat && feat.properties) {
                Object.entries(feat.properties).forEach(([k, v]) => {
                  if (typeof v === 'number' || (typeof v === 'string' && /e[+-]?\d+/i.test(v))) {
                    feat.properties[k] = cleanCadastralCode(v);
                  }
                });
              }
            });
            geojson = normalizedGeo;
          }
        }

        setImportedShapes(geojson);
        setShowImportedShapes(true);
        setShowAtlasModal(true);
        setToastMsg({ type: 'success', title: isExcel ? 'Excel Masivo Cargado' : 'Shapefile Atlas', message: `Se cargaron ${geojson.features.length} polígonos exitosamente.` });

        if (map && geojson.features && geojson.features.length > 0) {
          const group = L.geoJSON(geojson);
          map.fitBounds(group.getBounds());
        }
      } catch (err) {
        console.error(err);
        setToastMsg({ type: 'error', title: 'Error', message: 'Error procesando archivo: ' + (err.message || 'Formato no soportado') });
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = null;
  };

  const handleCancelTempShapes = () => {
    Swal.fire({
      title: '¿Descartar Shapefile Temporal?',
      text: 'Se retirarán los polígonos cargados del mapa y se cerrará el Asistente Atlas.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Sí, descartar',
      cancelButtonText: 'Cancelar'
    }).then((result) => {
      if (result.isConfirmed) {
        setImportedShapes(null);
        setAtlasFileName('');
        setShowAtlasModal(false);
        setShowImportedShapes(true);
        if (shapefileInputRef.current) {
          shapefileInputRef.current.value = '';
        }
        setToastMsg({ type: 'info', title: 'Atlas', message: 'Shapefile temporal cancelado y retirado del mapa.' });
      }
    });
  };

  const handlePrintTransientLayerOrFeature = (featuresArray, targetIndex = 0, layerName = 'Capa Adicional', batchAll = false) => {
    const rawList = Array.isArray(featuresArray) ? featuresArray : (featuresArray ? [featuresArray] : []);
    const builtList = rawList
      .map((f, idx) => buildTransientPredioReportData(f, {}, idx, layerName))
      .filter(Boolean);

    if (builtList.length === 0) {
      showError('El elemento o capa seleccionada no contiene polígonos válidos para imprimir.');
      return;
    }

    const safeIdx = Math.min(Math.max(0, targetIndex), builtList.length - 1);
    try {
      sessionStorage.setItem('catastro_transient_batch_list', JSON.stringify(builtList));
      sessionStorage.setItem('catastro_transient_print', JSON.stringify(builtList[safeIdx]));
    } catch (e) {
      sessionStorage.removeItem('catastro_transient_batch_list');
      sessionStorage.setItem('catastro_transient_print', JSON.stringify(builtList[safeIdx]));
    }

    if (batchAll && builtList.length > 1) {
      navigate(`/reporte/planimetrico/codigo/TEMP_PRINT_0?batch=true&from=1&to=${builtList.length}`);
    } else {
      navigate(`/reporte/planimetrico/codigo/TEMP_PRINT_${safeIdx}`);
    }
  };

  // Exportar ÚNICAMENTE el elemento seleccionado al Asistente Atlas (1 de 1)
  const handleExportSingleFeatureToAtlas = (feature, index = 0, layerName = '') => {
    if (!feature || !feature.geometry) {
      showError('El elemento seleccionado no contiene una geometría válida.');
      return;
    }
    const props = feature.properties || {};
    const name = props.nombre || props.name || props.codigo || props.cod_catastral || props.id || `Elemento ${index + 1}`;
    const singleGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: feature.geometry,
          properties: { ...props }
        }
      ]
    };
    setAtlasInitialIndex(0);
    setAtlasFileName(`${layerName ? layerName + ' - ' : ''}${name}`);
    setImportedShapes(singleGeoJson);
    setShowAtlasModal(true);
  };

  // Exportar capa completa a Atlas posicionándose en el elemento targetIndex
  const handleExportLayerToAtlas = async (tabla, capaNombre = '', targetIndex = 0) => {
    let geojsonData = geoJsonCacheAdicionales[tabla];
    if (!geojsonData) {
      Swal.fire({
        title: 'Cargando Capa...',
        text: 'Descargando y preparando geometrías para el Asistente Atlas...',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
      });
      try {
        const res = await fetch(`${API_URL}/api/gis/capa-adicional/${tabla}`, {
          headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
          geojsonData = await res.json();
          setGeoJsonCacheAdicionales(prev => ({ ...prev, [tabla]: geojsonData }));
        }
      } catch (err) {
        console.error("Error al cargar capa para Atlas:", err);
      } finally {
        Swal.close();
      }
    }

    if (geojsonData && geojsonData.features && geojsonData.features.length > 0) {
      const safeIndex = (targetIndex >= 0 && targetIndex < geojsonData.features.length) ? targetIndex : 0;
      setAtlasInitialIndex(safeIndex);
      setAtlasFileName(capaNombre || tabla);
      setImportedShapes(geojsonData);
      setShowAtlasModal(true);
    } else {
      showError('No se encontraron elementos en esta capa adicional.');
    }
  };

  // Operaciones de Grupo Vectoriales
  const handleShowAllVectorLayers = () => {
    if (!showPredios) setShowPredios(true);
    if (!showLineas) toggleLineas();
    if (!showVertices) toggleVertices();
  };

  const handleHideAllVectorLayers = () => {
    if (showPredios) setShowPredios(false);
    if (showLineas) toggleLineas();
    if (showVertices) toggleVertices();
  };

  // Operaciones de Grupo Capas Adicionales
  const handleShowAllCapasAdicionales = async () => {
    const updates = {};
    for (const c of capasAdicionales) {
      updates[c.tabla_db] = true;
      if (!geoJsonCacheAdicionales[c.tabla_db]) {
        try {
          const res = await fetch(`${API_URL}/api/gis/capa-adicional/${c.tabla_db}`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
          });
          if (res.ok) {
            const gj = await res.json();
            setGeoJsonCacheAdicionales(prev => ({ ...prev, [c.tabla_db]: gj }));
          }
        } catch (e) {
          console.error(e);
        }
      }
    }
    setActiveCapasAdicionales(prev => ({ ...prev, ...updates }));
  };

  const handleHideAllCapasAdicionales = () => {
    const updates = {};
    capasAdicionales.forEach(c => { updates[c.tabla_db] = false; });
    setActiveCapasAdicionales(updates);
  };

  // Operaciones de Grupo Capas Temporales
  const handleShowAllTemporalLayers = () => {
    const updates = {};
    temporalLayers.forEach(c => { updates[c.id] = true; });
    setActiveTemporalLayers(updates);
  };

  const handleHideAllTemporalLayers = () => {
    const updates = {};
    temporalLayers.forEach(c => { updates[c.id] = false; });
    setActiveTemporalLayers(updates);
  };

  const handleDeleteAllTemporalLayers = async () => {
    const confirmed = await Swal.fire({
      title: '¿Eliminar todas las capas temporales?',
      text: 'Se eliminarán del almacenamiento local y memoria del navegador.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Sí, eliminar todas',
      cancelButtonText: 'Cancelar'
    });
    if (confirmed.isConfirmed) {
      for (const c of temporalLayers) {
        try {
          await deleteTemporalLayer(c.id);
        } catch (e) {
          console.error(e);
        }
      }
      setTemporalLayers([]);
      setActiveTemporalLayers({});
      showSuccess('Capas temporales eliminadas.');
    }
  };

  const handleZoomToTemporalLayer = (capaObj) => {
    if (!map || !capaObj || !capaObj.geojson) return;
    try {
      const geoLayer = L.geoJSON(capaObj.geojson);
      const bounds = geoLayer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
      }
    } catch (err) {
      console.error("Error al centrar capa temporal:", err);
    }
  };

  // Ubicación en tiempo real
  useEffect(() => {
    if (!map) return;
    map.on('locationfound', (e) => {
      setUserLocation(e.latlng);
      if (e.accuracy) setUserAccuracy(e.accuracy);

      // Solo centramos la cámara la primera vez
      if (!window.isFirstLocationFound) {
        map.flyTo(e.latlng, 18);
        window.isFirstLocationFound = true;
      }

      // Solo mostramos el toast una vez
      if (!window.hasShownLocationToast) {
        setToastMsg({ type: 'success', title: 'Ubicación Activa', message: 'Mostrando tu posición en tiempo real' });
        window.hasShownLocationToast = true;
      }
    });
    map.on('locationerror', (e) => {
      if (!window.isSecureContext) {
        setToastMsg({ type: 'error', title: 'Permiso Denegado', message: 'Por seguridad, los navegadores bloquean la ubicación en conexiones HTTP (no seguras) a menos que sea localhost.' });
      } else {
        setToastMsg({ type: 'error', title: 'Error de Ubicación', message: e.message || "No se pudo obtener la ubicación o fue denegada." });
      }
    });
    return () => {
      map.off('locationfound');
      map.off('locationerror');
    };
  }, [map]);

  const refreshOfflineCount = useCallback(async () => {
    try {
      const count = await getOfflinePrediosCount();
      setOfflineCount(count);
    } catch (e) {
      console.warn("Error leyendo offline count:", e);
    }
  }, []);

  const mapOfflineFeature = useCallback((p) => {
    let geom = null;
    try {
      geom = typeof p.geom_geojson === 'string' ? JSON.parse(p.geom_geojson) : p.geom_geojson;
    } catch (e) {
      geom = null;
    }

    // Convertir coordenadas UTM a WGS84 para que Leaflet pueda mostrarlas correctamente en el mapa
    if (geom && geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
      const ring = geom.coordinates[0];
      const isUtm = p.es_utm || ring.some(c => Array.isArray(c) && (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90));
      if (isUtm) {
        const convertedRing = ring.map(c => {
          if (!Array.isArray(c) || c.length < 2) return c;
          if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
            const ll = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
            return [ll[0], ll[1]];
          }
          return c;
        });
        geom = { ...geom, coordinates: [convertedRing] };
      }
    }

    // Estimar área en hectáreas si no viene provista
    let calculatedArea = p.area_ha;
    if (!calculatedArea && geom && geom.coordinates?.[0]?.length >= 3) {
      try {
        const orig = typeof p.geom_geojson === 'string' ? JSON.parse(p.geom_geojson) : p.geom_geojson;
        const pts = (p.es_utm && orig?.coordinates?.[0]) ? orig.coordinates[0] : null;
        if (pts) {
          let areaM2 = 0;
          for (let i = 0; i < pts.length - 1; i++) {
            areaM2 += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
          }
          areaM2 = Math.abs(areaM2) / 2;
          calculatedArea = (areaM2 / 10000).toFixed(4);
        }
      } catch (e) { }
    }

    return {
      type: "Feature",
      properties: {
        ...p,
        id: p.offline_id,
        area_ha: calculatedArea || p.area_ha,
        nombre_posesionario: p.nombre_temporal || p.nombre_posesionario || 'Posesionario Local (Offline)',
        cedula: p.cedula_temporal || p.cedula || '',
        isOffline: true
      },
      geometry: geom
    };
  }, []);

  const { activeEmpresa, activeProyecto } = useContext(AppContext);

  const fetchMapData = async (isBackground = false) => {
    let url = `${API_URL}/api/gis/predios`;
    const params = new URLSearchParams();
    if (fechaInicio) params.append('fecha_inicio', fechaInicio + ' 00:00:00');
    if (fechaFin) params.append('fecha_fin', fechaFin + ' 23:59:59');
    if (fechaHistorica) params.append('fecha_historica', fechaHistorica + ' 23:59:59');
    if (activeEmpresa) params.append('empresa_id', activeEmpresa.id);
    if (activeProyecto) params.append('proyecto_id', activeProyecto.id);

    if (params.toString()) {
      url += `?${params.toString()}`;
    }

    if (!isBackground) setLoadingPredios(true);
    try {
      const prediosRes = await fetch(url, {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (prediosRes.ok) {
        const prediosGeoJSON = await prediosRes.json();

        // Cargar predios locales (offline) y mezclarlos
        const offlinePredios = await getOfflinePredios();
        setOfflineCount(offlinePredios.length);
        const offlineFeatures = offlinePredios.map(mapOfflineFeature);

        const apiFeatures = Array.isArray(prediosGeoJSON.features) ? prediosGeoJSON.features : [];
        prediosGeoJSON.features = [...apiFeatures, ...offlineFeatures];
        setPrediosData(prev => {
          if (isBackground && prev && Array.isArray(prev.features) && prev.features.length === prediosGeoJSON.features.length) {
            let changed = false;
            const len = prediosGeoJSON.features.length;
            if (len > 0) {
              const pFirst = prev.features[0]?.properties;
              const nFirst = prediosGeoJSON.features[0]?.properties;
              const pLast = prev.features[len - 1]?.properties;
              const nLast = prediosGeoJSON.features[len - 1]?.properties;
              if (pFirst?.id !== nFirst?.id || pLast?.id !== nLast?.id || pFirst?.updated_at !== nFirst?.updated_at || pLast?.updated_at !== nLast?.updated_at) {
                changed = true;
              } else {
                const step = Math.max(1, Math.floor(len / 35));
                for (let i = 0; i < len; i += step) {
                  const f1 = prev.features[i]?.properties;
                  const f2 = prediosGeoJSON.features[i]?.properties;
                  if (!f1 || !f2 || f1.id !== f2.id || f1.updated_at !== f2.updated_at || f1.cod_catastral !== f2.cod_catastral) {
                    changed = true;
                    break;
                  }
                }
              }
            }
            if (!changed) {
              return prev; // Mantiene misma referencia en memoria para no remontar capas Leaflet
            }
          }
          prediosGeoJSON._key = Date.now();
          return prediosGeoJSON;
        });
      } else {
        console.error("Error fetching predios:", await prediosRes.text());
        if (!isBackground) setPrediosData({ type: "FeatureCollection", features: [] });
      }
    } catch (err) {
      console.error("Network error fetching predios:", err);
      // Si hay error de red, cargar al menos los offline
      if (!isBackground) {
        try {
          const offlinePredios = await getOfflinePredios();
          setOfflineCount(offlinePredios.length);
          const offlineFeatures = offlinePredios.map(mapOfflineFeature);
          setPrediosData({ type: "FeatureCollection", features: offlineFeatures, _key: Date.now() });
        } catch (e) {
          setPrediosData({ type: "FeatureCollection", features: [] });
        }
      }
    } finally {
      if (!isBackground) setLoadingPredios(false);
    }
  };

  useEffect(() => {
    if (showPredios && !prediosData && authToken) {
      fetchMapData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPredios, prediosData, authToken]);

  // Auto-recarga periódica de predios optimizada: sólo si la pestaña está activa y con intervalo extendido
  useEffect(() => {
    if (!authToken || !showPredios) return;
    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return; // Suspender si pestaña oculta
      if (!isDrawingPredio && !editingPredio) {
        fetchMapData(true);
      }
    }, 45000); // 45 segundos para liberar CPU y RAM
    return () => clearInterval(intervalId);
  }, [authToken, showPredios, isDrawingPredio, editingPredio, activeEmpresa?.id, activeProyecto?.id]);

  // Sincronizar estado inicial según configuración general/parámetro de empresa
  useEffect(() => {
    if (activeEmpresa?.parametros?.capa_predios_activa !== undefined) {
      setShowPredios(Boolean(activeEmpresa.parametros.capa_predios_activa));
    }
  }, [activeEmpresa?.id, activeEmpresa?.parametros?.capa_predios_activa]);

  // Recargar datos si cambia la empresa o el proyecto activo
  useEffect(() => {
    if (showPredios && authToken) {
      fetchMapData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEmpresa?.id, activeProyecto?.id]);

  const handleStartFraccionamiento = () => {
    if (!isSplittingPredio && !can('fraccionar_predio')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite fraccionar predios.' }); return; }
    if (isSplittingPredio) {
      setIsSplittingPredio(false);
      setSplitTargetPredio(null);
      return;
    }

    let target = null;
    if (selectedPredioId && prediosData?.features) {
      target = prediosData.features.find(f => f.properties.id === selectedPredioId);
    }

    if (!target) {
      Swal.fire({
        icon: 'info',
        title: 'Seleccione un Predio',
        text: 'Haga clic sobre un predio en el mapa para seleccionarlo, o haga clic derecho sobre el predio y elija "Fraccionar / Desmembrar Lote".',
        confirmButtonColor: '#3b82f6'
      });
      return;
    }

    setIsSplittingPredio(true);
    setSplitTargetPredio(target);
    setIsMeasuring(false);
    setIsAddingPredio(false);
    setIsDrawingPredio(false);
    setZoomMode(null);
  };

  const handleConfirmSplit = async (payload) => {
    try {
      Swal.fire({
        title: 'Aplicando Fraccionamiento...',
        text: 'Registrando la desmembración catastral para el siguiente período fiscal.',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
      });

      const targetEmpresaId = payload.lote2.empresa_id || splitTargetPredio?.properties?.empresa_id || activeEmpresa?.id || null;
      const targetProyectoId = payload.lote2.proyecto_id || splitTargetPredio?.properties?.proyecto_id || activeProyecto?.id || null;

      const bodyPayload = {
        matrizId: payload.matrizId,
        lote1: {
          ...payload.lote1,
          empresa_id: targetEmpresaId,
          proyecto_id: targetProyectoId
        },
        lote2: {
          ...payload.lote2,
          empresa_id: targetEmpresaId,
          proyecto_id: targetProyectoId
        }
      };

      const res = await fetch(`${API_URL}/api/gis/predios/fraccionar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
        body: JSON.stringify(bodyPayload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'Error al procesar el fraccionamiento catastral.');
      }

      const resData = await res.json();

      // Cerrar modal de fraccionamiento INMEDIATAMENTE para que no bloquee el SweetAlert
      setShowSplitModal(false);
      setSplitDataResult(null);
      setSplitTargetPredio(null);

      Swal.close();
      await Swal.fire({
        icon: 'success',
        title: '¡Fraccionamiento Registrado con Éxito!',
        html: `
          <div style="text-align: left; font-size: 13px; line-height: 1.6;">
            <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 10px; margin-bottom: 12px;">
              <span style="font-weight: 700; color: #166534;">🗓️ Vigencia Catastral:</span>
              <p style="margin: 4px 0 0 0; color: #15803d; font-size: 12px;">
                El <b>predio general/matriz</b> continúa vigente durante el año fiscal en curso (${new Date().getFullYear()}). Los dos lotes fraccionados entrarán en vigencia oficial a partir del <b>${escapeHtml(resData.vigencia || 'próximo año fiscal')}</b>.
              </p>
            </div>
            <ul style="padding-left: 18px; margin: 0;">
              <li style="margin-bottom: 8px;">
                <b>Lote 1 (Remanente):</b> ${escapeHtml(resData.lote1_cod || payload.lote1.cod_catastral)}<br/>
                <span style="color: #2563eb; font-weight: 600;">Titular:</span> ${escapeHtml(resData.lote1_titular || splitTargetPredio?.properties?.nombre_posesionario || 'Mismo Titular')}<br/>
                <span style="color: #64748b;">Área:</span> <b>${payload.lote1.area_m2.toFixed(1)} m²</b> (${payload.lote1.area_ha.toFixed(4)} ha)
              </li>
              <li>
                <b>Lote 2 (Fracción):</b> ${escapeHtml(resData.lote2_cod || payload.lote2.cod_catastral)}<br/>
                <span style="color: #059669; font-weight: 600;">Titular:</span> ${escapeHtml(resData.lote2_titular || payload.lote2.nombre || 'Nuevo Titular')}<br/>
                <span style="color: #64748b;">Área:</span> <b>${payload.lote2.area_m2.toFixed(1)} m²</b> (${payload.lote2.area_ha.toFixed(4)} ha)
              </li>
            </ul>
          </div>
        `,
        confirmButtonColor: '#059669',
        confirmButtonText: 'Aceptar'
      });

      if (showPredios) fetchMapData();
      return true;
    } catch (err) {
      Swal.close();
      console.error(err);
      Swal.fire({
        icon: 'error',
        title: 'Error al fraccionar',
        text: err.message,
        confirmButtonColor: '#ef4444'
      });
      return false;
    }
  };

  const handleSavePredio = async (predioData) => {
    const isUpdate = !!editingPredio;
    const isOfflineEdit = isUpdate && editingPredio.isOffline;
    // Un registro offline puede ser la edición pendiente de un predio que ya existe en el servidor
    const offlineUpdateTargetId = isOfflineEdit && editingPredio._op === 'update' ? editingPredio._predio_id : null;
    const serverUpdateId = (isUpdate && !isOfflineEdit) ? editingPredio.id : offlineUpdateTargetId;
    const url = serverUpdateId ? `${API_URL}/api/gis/predios/${serverUpdateId}` : `${API_URL}/api/gis/predios`;
    const method = serverUpdateId ? 'PUT' : 'POST';

    // Clave de idempotencia (offline_id): se genera ANTES del primer intento para que, si la petición
    // llegó al servidor pero la respuesta se perdió (timeout), la re-sincronización no duplique el predio.
    const offlineId = isOfflineEdit ? editingPredio.offline_id : generateOfflineId();
    const offlineMeta = isOfflineEdit
      ? {}
      : {
        op: isUpdate ? 'update' : 'create',
        predioId: isUpdate ? editingPredio.id : null,
        user: currentUser?.sub || null,
        empresaId: activeEmpresa?.id ?? null
      };
    const saveLocally = () => {
      const localData = { ...predioData, offline_id: offlineId };
      delete localData.isOffline;
      return saveOfflinePredio(localData, offlineMeta);
    };

    // 1. Si el dispositivo ya detectó que está offline, guardar directo en la memoria del teléfono
    if (!navigator.onLine) {
      try {
        await saveLocally();
        await refreshOfflineCount();
        setToastMsg({
          type: 'warning',
          title: 'Guardado Offline en Teléfono',
          message: 'Sin internet. El predio se guardó localmente en tu teléfono y se subirá automáticamente al recuperar señal.'
        });
        setIsAddingPredio(false);
        setEditingPredio(null);
        if (showPredios) fetchMapData();
        return;
      } catch (dbErr) {
        showError('No se pudo guardar localmente en el teléfono: ' + dbErr.message);
        return;
      }
    }

    // 2. Si hay conexión pero la cobertura es mala, aplicar timeout de 6s para no congelar la pantalla en campo
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    try {
      const requestBody = { ...predioData };
      delete requestBody.isOffline;
      delete requestBody.offline_id;
      delete requestBody.timestamp;
      OFFLINE_META_FIELDS.forEach(k => delete requestBody[k]);
      if (isOfflineEdit && String(requestBody.id) === String(editingPredio.offline_id)) delete requestBody.id;
      if (method === 'POST') requestBody.offline_id = offlineId;

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        if (isOfflineEdit) {
          await removeOfflinePredio(editingPredio.offline_id);
          await refreshOfflineCount();
        }
        showSuccess('Predio guardado y sincronizado con éxito');
        setIsAddingPredio(false);
        setEditingPredio(null);

        // Actualización optimista inmediata en memoria de prediosData
        setPrediosData(prev => {
          if (!prev || !Array.isArray(prev.features)) return prev;
          const editId = editingPredio?.id || predioData.id;
          const updatedFeatures = prev.features.map(feat => {
            const fid = feat.properties?.id ?? feat.id;
            if (String(fid) === String(editId)) {
              return {
                ...feat,
                properties: {
                  ...feat.properties,
                  ...predioData,
                  sector: predioData.sector || '',
                  parroquia: predioData.parroquia || feat.properties?.parroquia || '',
                  cod_catastral: predioData.cod_catastral || feat.properties?.cod_catastral,
                  nombre_posesionario: predioData.nombre_posesionario || feat.properties?.nombre_posesionario || '',
                  cedula: predioData.cedula || predioData.cedula_temporal || feat.properties?.cedula || '',
                  posesionario_id: predioData.posesionario_id ?? feat.properties?.posesionario_id
                }
              };
            }
            return feat;
          });
          return { ...prev, features: updatedFeatures, _key: Date.now() };
        });

        if (showPredios) fetchMapData();
      } else if (res.status === 409) {
        // El servidor ya registró este offline_id (reintento idempotente): no duplicar
        if (isOfflineEdit) {
          await removeOfflinePredio(editingPredio.offline_id);
          await refreshOfflineCount();
        }
        showSuccess('El predio ya estaba registrado en el servidor');
        setIsAddingPredio(false);
        setEditingPredio(null);
        if (showPredios) fetchMapData();
      } else {
        // Si el servidor falla (500, 502, 503, 504 Gateway Timeout por señal celular deficiente), respaldar en local
        if (res.status >= 500 || res.status === 408) {
          await saveLocally();
          await refreshOfflineCount();
          setToastMsg({
            type: 'warning',
            title: 'Guardado Offline (Mala Cobertura)',
            message: `El servidor no respondió a tiempo (Código ${res.status}). El predio quedó guardado en tu teléfono.`
          });
          setIsAddingPredio(false);
          setEditingPredio(null);
          if (showPredios) fetchMapData();
        } else {
          const errorData = await res.json().catch(() => ({}));
          showError('Error al guardar predio: ' + (errorData.detail || JSON.stringify(errorData)));
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      console.warn("Fallo o timeout de red al guardar:", err);
      // Timeout o corte de red -> Guardar en el teléfono
      if (err.name === 'AbortError' || err.message.includes('Failed to fetch') || err.name === 'TypeError' || !navigator.onLine) {
        try {
          await saveLocally();
          await refreshOfflineCount();
          setToastMsg({
            type: 'warning',
            title: 'Guardado Offline en Teléfono',
            message: 'Señal móvil inestable. El predio se guardó de forma segura en tu teléfono y se subirá cuando vuelva el internet.'
          });
          setIsAddingPredio(false);
          setEditingPredio(null);
          if (showPredios) fetchMapData();
        } catch (dbErr) {
          showError('No se pudo guardar localmente: ' + dbErr.message);
        }
      } else {
        showError('Error al guardar predio: ' + err.message);
      }
    }
  };

  // Candado para evitar sincronizaciones concurrentes (evento 'online' + montaje + botón manual)
  const isSyncingRef = useRef(false);

  const syncOfflineData = async (manual = false) => {
    if (!navigator.onLine || !authToken) {
      if (manual) {
        setToastMsg({ type: 'warning', title: 'Sin Conexión', message: 'No hay conexión a internet para sincronizar en este momento.' });
      }
      return;
    }
    if (isSyncingRef.current) {
      if (manual) {
        setToastMsg({ type: 'info', title: 'Sincronización en curso', message: 'Ya se están subiendo los predios pendientes. Espera a que termine.' });
      }
      return;
    }
    isSyncingRef.current = true;

    setIsSyncing(true);
    try {
      const offlinePredios = await getOfflinePredios();
      setOfflineCount(offlinePredios.length);
      if (offlinePredios.length === 0) {
        if (manual) {
          setToastMsg({ type: 'info', title: 'Al Día', message: 'No hay predios pendientes de sincronizar en tu teléfono.' });
        }
        return;
      }

      const currentUsername = safeDecodeJwt(authToken)?.sub || null;

      let synced = 0;
      let skippedOtherUser = 0;
      let newPosesionarios = 0;
      let linkedPosesionarios = 0;

      for (const p of offlinePredios) {
        const offlineId = p.offline_id;

        // No enviar registros capturados por otro usuario con la sesión actual
        if (p._user && currentUsername && p._user !== currentUsername) {
          skippedOtherUser++;
          continue;
        }

        // Registros antiguos sin _op se tratan como creación
        const op = p._op === 'update' && p._predio_id ? 'update' : 'create';

        const payload = { ...p };
        delete payload.offline_id;
        delete payload.isOffline;
        delete payload.timestamp;
        OFFLINE_META_FIELDS.forEach(k => delete payload[k]);
        if (payload.id === offlineId || (typeof payload.id === 'string' && payload.id.startsWith('offline_'))) {
          delete payload.id;
        }

        if (payload.cedula_temporal && payload.nombre_temporal && !payload.posesionario_id) {
          try {
            // 1. Intentar buscar si el posesionario ya existe en la BD
            const checkRes = await fetch(`${API_URL}/api/gis/posesionarios/buscar/${encodeURIComponent(payload.cedula_temporal)}`, {
              headers: { 'Authorization': `Bearer ${authToken}` }
            });

            if (checkRes.ok) {
              const existingData = await checkRes.json();
              payload.posesionario_id = existingData.id;
              linkedPosesionarios++;
            } else {
              // 2. Si no existe, crearlo
              const posRes = await fetch(`${API_URL}/api/gis/posesionarios`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
                body: JSON.stringify({ cedula: payload.cedula_temporal, nombre: payload.nombre_temporal })
              });
              if (posRes.ok) {
                const posData = await posRes.json();
                payload.posesionario_id = posData.id;
                newPosesionarios++;
              }
            }
          } catch (e) {
            console.error("Error sincronizando posesionario", e);
          }
        }

        delete payload.cedula_temporal;
        delete payload.nombre_temporal;

        // Clave de idempotencia: el backend omite el alta si ya registró este offline_id
        if (op === 'create') payload.offline_id = offlineId;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);
        try {
          const res = await fetch(
            op === 'update' ? `${API_URL}/api/gis/predios/${encodeURIComponent(p._predio_id)}` : `${API_URL}/api/gis/predios`,
            {
              method: op === 'update' ? 'PUT' : 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
              body: JSON.stringify(payload),
              signal: controller.signal
            }
          );
          clearTimeout(timeoutId);

          let isDuplicate = res.status === 409;
          if (res.ok && !isDuplicate) {
            const body = await res.clone().json().catch(() => null);
            isDuplicate = !!(body && (body.duplicate === true || body.duplicado === true));
          }

          if (res.ok || isDuplicate) {
            // Éxito o ya registrado previamente (reintento idempotente): eliminar copia local
            await removeOfflinePredio(offlineId);
            synced++;
          } else {
            // Timeout/5xx/validación: conservar el registro local para reintentar
            console.warn(`Predio offline ${offlineId} no sincronizado (HTTP ${res.status}); se conserva localmente.`);
          }
        } catch (e) {
          clearTimeout(timeoutId);
          console.error("Error sincronizando predio (se conserva localmente)", offlineId, e);
        }
      }

      await refreshOfflineCount();

      if (synced > 0) {
        let msg = `Se sincronizaron ${synced} predios a la base de datos con éxito.`;
        if (newPosesionarios > 0) msg += `\nSe crearon ${newPosesionarios} posesionarios nuevos.`;
        if (linkedPosesionarios > 0) msg += `\nSe enlazaron ${linkedPosesionarios} posesionarios ya existentes.`;

        showSuccess(msg);
        if (showPredios) fetchMapData();
      } else if (manual) {
        setToastMsg({ type: 'warning', title: 'Sincronización Incompleta', message: 'No se pudieron subir los predios. Verifica la señal y reintenta.' });
      }
      if (skippedOtherUser > 0 && manual) {
        setToastMsg({ type: 'warning', title: 'Predios de otro usuario', message: `${skippedOtherUser} predio(s) pendientes fueron capturados por otro usuario y no se subirán con tu sesión.` });
      }
    } catch (err) {
      console.error("Error during sync", err);
    } finally {
      isSyncingRef.current = false;
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineData(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Intentar sincronizar al montar y verificar conteo local
    refreshOfflineCount();
    syncOfflineData(false);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [authToken, refreshOfflineCount]);

  const handleDeletePredio = async (id, isOffline = false) => {
    if (!isOffline && !can('baja_predio')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite eliminar o dar de baja predios.' }); return; }
    const isConfirmed = await confirmDelete(`¿Estás seguro de eliminar el predio?`);
    if (!isConfirmed) return;

    if (isOffline) {
      await removeOfflinePredio(id);
      await refreshOfflineCount();
      setToastMsg({ type: 'success', title: 'Éxito', message: 'Predio offline eliminado' });
      if (showPredios) fetchMapData();
      return;
    }

    try {
      const res = await fetch(`${API_URL}/api/gis/predios/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        setToastMsg({ type: 'success', title: 'Éxito', message: 'Predio eliminado' });
        setPrediosData(null);
        if (showPredios) fetchMapData();
      } else {
        const err = await res.json();
        setToastMsg({ type: 'error', title: 'Error', message: err.detail });
      }
    } catch (e) {
      setToastMsg({ type: 'error', title: 'Error', message: e.message });
    }
  };

  // Visibilidad de Ortofotos Individuales { "archivo.tif": true/false }
  const [individualOrthophotos, setIndividualOrthophotos] = useState({});

  // Estados de la Regla
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [zoomMode, setZoomMode] = useState(null); // 'in', 'out', or null
  const [measurePoints, setMeasurePoints] = useState([]);
  const [mousePos, setMousePos] = useState(null);

  // Determinar si hay alguna acción o herramienta activa sobre el mapa
  const isMapActionActive = Boolean(
    isDrawingPredio ||
    isMeasuring ||
    isSplittingPredio ||
    isEditingPredioVertices ||
    drawingMode ||
    zoomMode
  );
  const isMapActionActiveRef = useRef(isMapActionActive);
  useEffect(() => {
    isMapActionActiveRef.current = isMapActionActive;
    if (isMapActionActive && mapRef.current) {
      try {
        mapRef.current.closePopup();
      } catch (err) { }
    }
  }, [isMapActionActive]);

  // Estados del Modal de Procesamiento
  const [toastMsg, setToastMsg] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isS3ModalOpen, setIsS3ModalOpen] = useState(false);



  const storageMode = import.meta.env.VITE_STORAGE_MODE || 's3';

  const handleProcesarClick = async () => {
    if (storageMode === 'local') {
      setToastMsg({ type: 'info', title: 'Aviso', message: 'Abriendo selector de archivos de Windows (revisa tu barra de tareas)...' });
      try {
        const res = await fetch(`${API_URL}/api/gis/seleccionar-archivo`);
        if (!res.ok) {
          setToastMsg({ type: 'warning', title: 'Cancelado', message: 'No se seleccionó ningún archivo' });
          return;
        }
        const data = await res.json();
        if (data.ruta) {
          handleS3FileSelect(data.ruta);
        }
      } catch (e) {
        setToastMsg({ type: 'error', title: 'Error', message: 'Fallo de conexión al buscar archivo' });
      }
    } else {
      setIsS3ModalOpen(true);
    }
  };

  const handleS3FileSelect = async (filename) => {
    setIsS3ModalOpen(false);
    setToastMsg({ type: 'info', title: 'Procesando', message: 'Iniciando generación de pirámides...' });
    try {
      const processRes = await fetch(`${API_URL}/api/gis/ortofotos/procesar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
        body: JSON.stringify({ nombre_archivo: filename })
      });
      const processData = await processRes.json();
      if (processRes.ok) {
        setToastMsg({ type: 'success', title: 'Éxito', message: 'Procesando en segundo plano' });
        setActiveTasks(prev => [...prev, { id: processData.task_id, progress: 0, status: 'procesando', minimized: false, filename }]);
      } else {
        setToastMsg({ type: 'error', title: 'Error', message: processData.detail || 'Fallo al procesar' });
      }
    } catch (e) {
      setToastMsg({ type: 'error', title: 'Error', message: 'Fallo de conexión al enviar archivo' });
    }
  };


  const handleCatalogarMasivo = async () => {
    if (!window.confirm('¿Iniciar la catalogación masiva de toda la carpeta de ortofotos? Esto podría tardar varios minutos.')) return;
    try {
      setToastMsg({ type: 'info', title: 'Catalogación', message: 'Iniciando...' });
      const res = await fetch(`${API_URL}/api/gis/ortofotos/catalogar-masivo`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (res.ok) {
        setToastMsg({ type: 'success', title: 'Éxito', message: 'Catalogación en curso' });
        setActiveTasks(prev => [...prev, { id: data.task_id, progress: 0, status: 'procesando', minimized: false, filename: 'Carpeta Entera' }]);
      } else {
        setToastMsg({ type: 'error', title: 'Error', message: 'No se pudo iniciar' });
      }
    } catch (e) { console.error(e); }
  };

  const defaultCenter = currentUser?.defaultCenter || [-1.5833, -79.4667];
  const defaultZoom = currentUser?.defaultZoom || 14;

  const handleDeleteCapaAdicional = async (tabla_db) => {
    if (!window.confirm("¿Estás seguro de eliminar esta capa? Esta acción no se puede deshacer.")) return;
    try {
      const res = await fetch(`${API_URL}/api/gis/capa-adicional/${tabla_db}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        setToastMsg({ type: 'success', title: 'Éxito', message: 'Capa eliminada' });
        fetchCapasAdicionales();
      } else {
        const errorData = await res.json();
        setToastMsg({ type: 'error', title: 'Error', message: errorData.detail || 'No se pudo eliminar la capa' });
      }
    } catch (e) {
      console.error(e);
      setToastMsg({ type: 'error', title: 'Error', message: 'Fallo al conectar con el servidor' });
    }
  };

  const zoomToFeature = (feature) => {
    if (map && feature && feature.geometry) {
      const tempGroup = L.geoJSON(feature);
      const bounds = tempGroup.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], animate: true, maxZoom: 19, duration: 0.4 });
      }

      // Resaltar el elemento al hacer zoom desde la lista o tabla
      const p = feature.properties || {};
      const featId = p.id ?? feature.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL ?? p.clave_cata ?? p.CLAVE_CATA ?? p.codigo ?? p.CODIGO;
      if (featId) {
        setSelectedPredioId(featId);
      }
      if (feature._layer) {
        ensurePredioPopup(feature._layer, feature);
        if (feature._layer.openPopup) feature._layer.openPopup();
      }
    }
  };

  const togglePredios = async () => {
    const newState = !showPredios;
    setShowPredios(newState);
    if (newState && (!prediosData || !prediosData.features || prediosData.features.length === 0) && authToken) {
      fetchMapData();
    }
  };

  const toggleVertices = async () => {
    const newState = !showVertices;
    setShowVertices(newState);
    if (newState && !verticesData && authToken) {
      let url = `${API_URL}/api/gis/vertices`;
      const params = new URLSearchParams();
      if (fechaInicio) params.append('fecha_inicio', fechaInicio + ' 00:00:00');
      if (fechaFin) params.append('fecha_fin', fechaFin + ' 23:59:59');
      if (fechaHistorica) params.append('fecha_historica', fechaHistorica + ' 23:59:59');
      if (activeEmpresa) params.append('empresa_id', activeEmpresa.id);
      if (params.toString()) url += `?${params.toString()}`;

      try {
        const res = await fetch(url, {
          headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
          setVerticesData(await res.json());
        } else {
          console.error("Error fetching vertices", await res.text());
        }
      } catch (err) { console.error(err); }
    }
  };

  const toggleLineas = async () => {
    const newState = !showLineas;
    setShowLineas(newState);
    if (newState && !lineasData && authToken) {
      let url = `${API_URL}/api/gis/lineas`;
      const params = new URLSearchParams();
      if (fechaInicio) params.append('fecha_inicio', fechaInicio + ' 00:00:00');
      if (fechaFin) params.append('fecha_fin', fechaFin + ' 23:59:59');
      if (fechaHistorica) params.append('fecha_historica', fechaHistorica + ' 23:59:59');
      if (activeEmpresa) params.append('empresa_id', activeEmpresa.id);
      if (params.toString()) url += `?${params.toString()}`;

      try {
        const res = await fetch(url, {
          headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
          setLineasData(await res.json());
        } else {
          console.error("Error fetching lineas", await res.text());
        }
      } catch (err) { console.error(err); }
    }
  };

  const toggleReferenciasSql = async () => {
    const nextState = !showReferenciasSql;
    setShowReferenciasSql(nextState);
    if (nextState && !referenciasSqlData) {
      try {
        setLoadingReferenciasSql(true);
        const token = localStorage.getItem('catastro_token');
        const res = await fetch(`${API_URL}/api/gis/referencias-prediales-sql`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setReferenciasSqlData(data);
          setToastMsg({
            type: 'success',
            title: 'Puntos de Referencia',
            message: `Se cargaron ${data.total || data.features?.length || 0} puntos desde SQL Server.`
          });
        } else {
          setToastMsg({
            type: 'error',
            title: 'Error SQL Server',
            message: 'No se pudieron obtener los puntos de SQL Server.'
          });
        }
      } catch (err) {
        console.error('Error cargando puntos SQL Server:', err);
        setToastMsg({
          type: 'error',
          title: 'Error de Conexión',
          message: 'No se pudo conectar con el servidor SQL Server.'
        });
      } finally {
        setLoadingReferenciasSql(false);
      }
    }
  };

  const toggleIndividualOrthophoto = (filename) => {
    setIndividualOrthophotos(prev => ({
      ...prev,
      [filename]: !prev[filename]
    }));
  };

  const availableSectors = useMemo(() => {
    if (!prediosData?.features) return [];
    const mapCounts = {};
    prediosData.features.forEach(f => {
      if (!f || !f.properties) return;
      const sec = f.properties.sector ? f.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
      mapCounts[sec] = (mapCounts[sec] || 0) + 1;
    });
    const palette = [
      '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2',
      '#e11d48', '#0d9488', '#ea580c', '#4f46e5', '#65a30d',
      '#c026d3', '#059669', '#dc2626', '#0284c7', '#7c3aed'
    ];
    return Object.entries(mapCounts)
      .sort(([a, countA], [b, countB]) => {
        if (a === 'SIN SECTOR') return 1;
        if (b === 'SIN SECTOR') return -1;
        return countB - countA;
      })
      .map(([name, count], index) => {
        const isSinSector = name === 'SIN SECTOR';
        const defaultColor = isSinSector ? '#94a3b8' : palette[index % palette.length];
        const color = customSectorColors[name] || defaultColor;
        const displayName = isSinSector ? 'Sin sector asignado' : name;
        return { name, displayName, count, color, isSinSector };
      });
  }, [prediosData, customSectorColors]);

  const customColorsKey = useMemo(() => {
    return Object.entries(customSectorColors).map(([k, v]) => `${k}:${v}`).join('|');
  }, [customSectorColors]);

  const filteredAvailableSectors = useMemo(() => {
    if (!sectorSearchTerm.trim()) return availableSectors;
    const q = sectorSearchTerm.trim().toLowerCase();
    return availableSectors.filter(s => s.displayName.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
  }, [availableSectors, sectorSearchTerm]);

  const prediosBySector = useMemo(() => {
    if (!prediosData?.features) return {};
    const map = {};
    for (const f of prediosData.features) {
      if (!f || !f.properties) continue;
      const sec = f.properties.sector ? f.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
      if (!map[sec]) map[sec] = [];
      map[sec].push(f);
    }
    return map;
  }, [prediosData]);

  const sectorColorMap = useMemo(() => {
    const map = {};
    availableSectors.forEach(s => {
      map[s.name] = s.color;
    });
    return map;
  }, [availableSectors]);

  // Estilo memoizado para los 4,524 predios: evita recalcular y re-aplicar estilos SVG en cada render
  const getPredioStyle = useCallback((feature) => {
    if (!feature || !feature.properties) return {};
    const isSelected = (selectedPredioId && String(selectedPredioId) === String(feature.properties?.id)) || (searchResultSet && searchResultSet.has(String(feature.properties?.id)));
    const isOffline = feature.properties?.isOffline;
    const sec = feature.properties?.sector ? feature.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
    const sectorColor = (colorBySector && sectorColorMap[sec]) ? sectorColorMap[sec] : '#3b82f6';
    const baseColor = isOffline ? '#f59e0b' : sectorColor;
    return {
      color: isSelected ? '#00ffff' : baseColor,
      weight: isSelected ? 4 : (isOffline ? 3 : 2),
      dashArray: isOffline ? '6, 6' : undefined,
      fillColor: isSelected ? '#00ffff' : baseColor,
      fillOpacity: isSelected ? 0.4 : (isOffline ? 0.3 : 0.18)
    };
  }, [selectedPredioId, searchResultSet, colorBySector, sectorColorMap]);

  const pendingColorFrameRef = useRef(null);

  const handleSectorColorChange = useCallback((sectorName, val, isFinal) => {
    if (isFinal) {
      try {
        const saved = JSON.parse(localStorage.getItem('geoportal_sector_colors') || '{}');
        saved[sectorName] = val;
        localStorage.setItem('geoportal_sector_colors', JSON.stringify(saved));
      } catch (err) { }
    }

    if (pendingColorFrameRef.current) {
      cancelAnimationFrame(pendingColorFrameRef.current);
    }
    pendingColorFrameRef.current = requestAnimationFrame(() => {
      setCustomSectorColors(prev => ({ ...prev, [sectorName]: val }));
    });
  }, []);

  // Actualizar estilos SVG de predios al vuelo cuando cambian los colores de sectores SIN remontar la capa
  useEffect(() => {
    if (prediosGeoJsonRef.current && typeof prediosGeoJsonRef.current.setStyle === 'function') {
      prediosGeoJsonRef.current.setStyle(getPredioStyle);
    }
  }, [sectorColorMap, colorBySector, getPredioStyle]);

  const importedShapesStyle = useMemo(() => ({
    color: '#10b981',
    weight: 2,
    fillColor: '#10b981',
    fillOpacity: 0.3,
    dashArray: '4, 4'
  }), []);

  const lineasStyle = useMemo(() => ({
    color: '#f97316',
    weight: 3,
    dashArray: '5, 5'
  }), []);

  const toggleSectorVisibility = (sectorName) => {
    setDisabledSectors(prev => {
      const next = new Set(prev);
      if (next.has(sectorName)) {
        next.delete(sectorName);
      } else {
        next.add(sectorName);
      }
      return next;
    });
  };

  const zoomToSector = (sectorName) => {
    if ((!map && !mapRef.current) || !prediosData?.features) return;
    const activeM = mapRef.current || map;
    const sectorFeatures = prediosData.features.filter(f => {
      if (!f || !f.properties) return false;
      const sec = f.properties.sector ? f.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
      return sec === sectorName;
    });
    if (sectorFeatures.length > 0) {
      try {
        const bounds = L.geoJSON({ type: 'FeatureCollection', features: sectorFeatures }).getBounds();
        if (bounds.isValid()) {
          activeM.fitBounds(bounds, { padding: [50, 50], animate: true, duration: 1.5 });
        }
      } catch (err) {
        console.warn('Error al hacer zoom al sector:', err);
      }
    }
  };

  const handleStartEditVerticesOnMap = (coordsText) => {
    if (!can('editar_predio')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite editar predios.' }); return; }
    if (!coordsText) {
      setToastMsg({ type: 'warning', title: 'Sin coordenadas', message: 'No hay coordenadas en el predio para editar en el mapa.' });
      return;
    }

    const lines = coordsText.trim().split(/\r?\n/);
    const latlngs = [];
    lines.forEach(line => {
      const parts = line.trim().split(/[\s,;\t]+/).filter(Boolean);
      if (parts.length >= 2) {
        const c0 = parseFloat(parts[0]);
        const c1 = parseFloat(parts[1]);
        if (!isNaN(c0) && !isNaN(c1)) {
          if (Math.abs(c0) > 180 || Math.abs(c1) > 90) {
            try {
              const wgs = proj4('EPSG:32717', 'EPSG:4326', [c0, c1]);
              latlngs.push({ lat: wgs[1], lng: wgs[0] });
            } catch (err) {
              console.warn('Error proyectando coord:', err);
            }
          } else {
            latlngs.push({ lat: c1, lng: c0 });
          }
        }
      }
    });

    if (latlngs.length === 0) {
      setToastMsg({ type: 'error', title: 'Error', message: 'No se pudieron extraer coordenadas válidas.' });
      return;
    }

    if (latlngs.length > 3) {
      const pFirst = latlngs[0];
      const pLast = latlngs[latlngs.length - 1];
      if (Math.abs(pFirst.lat - pLast.lat) < 0.000001 && Math.abs(pFirst.lng - pLast.lng) < 0.000001) {
        latlngs.pop();
      }
    }

    setEditingVerticesOriginalText(coordsText);
    setEditingVerticesPositions(latlngs);
    setIsEditingPredioVertices(true);

    const activeM = mapRef.current || map;
    if (activeM && latlngs.length > 0) {
      const bounds = L.latLngBounds(latlngs.map(p => [p.lat, p.lng]));
      if (bounds.isValid()) {
        activeM.fitBounds(bounds, { padding: [80, 80], maxZoom: 19 });
      }
    }
  };

  const handleApplyVertexEditing = () => {
    if (editingVerticesPositions.length < 3) {
      setToastMsg({ type: 'error', title: 'Vértices insuficientes', message: 'Se requieren al menos 3 vértices para formar un polígono.' });
      return;
    }

    let newCoordsLines = [];
    editingVerticesPositions.forEach(pt => {
      const utm = proj4('EPSG:4326', 'EPSG:32717', [pt.lng, pt.lat]);
      newCoordsLines.push(`${utm[0].toFixed(2)} ${utm[1].toFixed(2)}`);
    });

    const newCoordsText = newCoordsLines.join('\n');

    if (editingPredio) {
      setEditingPredio(prev => ({
        ...prev,
        geom_geojson: newCoordsText,
        geom_text: newCoordsText
      }));
    } else if (tempPredioFormData) {
      setTempPredioFormData(prev => ({
        ...prev,
        geom_geojson: newCoordsText,
        geom_text: newCoordsText
      }));
    }

    setIsEditingPredioVertices(false);
    setEditingVerticesPositions([]);
    setToastMsg({ type: 'success', title: 'Vértices actualizados', message: 'Las coordenadas han sido recalculadas con éxito.' });
  };

  const handleCancelVertexEditing = () => {
    setIsEditingPredioVertices(false);
    setEditingVerticesPositions([]);
  };

  // Atajo desde la barra QGIS ("Editar Vértices"): clic en un predio de la BD abre su ficha
  // en modo edición y arranca directamente el editor de vértices sobre el mapa.
  // Al pulsar "Aplica y Volver a Ficha" el usuario guarda con el flujo normal (validaciones + historial).
  const qgisVertexToolActiveRef = useRef(false);
  const quickVertexEditRef = useRef(null);
  const handleQuickEditPredioVertices = (feature) => {
    if (!can('editar_predio')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite editar predios.' }); return; }
    if (isEditingPredioVertices) {
      setToastMsg({ type: 'warning', title: 'Edición en curso', message: 'Aplica o cancela la edición de vértices actual antes de elegir otro predio.' });
      return;
    }
    const geom = feature?.geometry;
    if (!geom || !['Polygon', 'MultiPolygon'].includes(geom.type)) {
      setToastMsg({ type: 'warning', title: 'Sin geometría', message: 'Este predio no tiene un polígono editable.' });
      return;
    }
    if (geom.type === 'MultiPolygon' && geom.coordinates.length > 1) {
      setToastMsg({ type: 'warning', title: 'Predio multiparte', message: 'Este predio tiene varias partes; solo se editará la primera.' });
    }
    const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0][0];
    const isUtm = !!ring?.[0] && (Math.abs(ring[0][0]) > 180 || Math.abs(ring[0][1]) > 90);
    const coordsText = (ring || []).map(c => {
      const utm = isUtm ? c : proj4('EPSG:4326', 'EPSG:32717', [c[0], c[1]]);
      return `${utm[0].toFixed(2)} ${utm[1].toFixed(2)}`;
    }).join('\n');

    const p = feature.properties || {};
    const featId = p.id ?? feature.id ?? p.predio_id;
    setIsAddingPredio(false);
    setTempPredioFormData(null);
    setEditingPredio({
      id: featId,
      predio_id: featId,
      posesionario_id: p.posesionario_id || null,
      cod_catastral: p.cod_catastral || p.codigo || '',
      cedula: p.cedula || p.cedula_posesionario || '',
      nombre_posesionario: p.nombre_posesionario || '',
      empresa_id: p.empresa_id,
      proyecto_id: p.proyecto_id,
      sector: p.sector || '',
      parroquia: p.parroquia || '',
      geom_geojson: JSON.stringify(geom, null, 2),
      isOffline: p.isOffline,
      offline_id: p.offline_id || featId
    });
    editingVerticesUndoRef.current = [];
    editingVerticesRedoRef.current = [];
    handleStartEditVerticesOnMap(coordsText);
  };
  quickVertexEditRef.current = handleQuickEditPredioVertices;

  // === Control de sesión de edición QGIS: "¿Guardar cambios antes de terminar la edición?" ===
  // Al iniciar la edición se toma una foto de la capa local; si al terminar difiere, se pregunta
  // Guardar / Descartar (revierte a la foto) / Cancelar, igual que QGIS.
  const qgisEditSnapshotRef = useRef(null);
  useEffect(() => {
    if (isQgisEditing) {
      qgisEditSnapshotRef.current = { lines: qgisLinderosLines, texts: qgisTextoFeatures, polygons: qgisPrediosPolygons };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isQgisEditing]);

  const hasUnsavedQgisChanges = () => {
    const snap = qgisEditSnapshotRef.current;
    if (!snap) return false;
    return snap.lines !== qgisLinderosLines || snap.texts !== qgisTextoFeatures || snap.polygons !== qgisPrediosPolygons;
  };

  // === Persistencia de la capa de TEXTOS en la base de datos (tabla catastro.texto, API /api/textos) ===
  // dbTextosSyncedRef: dbId -> objeto feature tal como se cargó/sincronizó por última vez.
  // Un texto se considera modificado si su objeto ya no es el mismo (el editor crea objetos nuevos al editar).
  const dbTextosSyncedRef = useRef(new globalThis.Map());
  const textosDbLoadedRef = useRef(false);

  const mapTextoDbToFeature = (f) => {
    const p = f.properties || {};
    const [lng, lat] = f.geometry.coordinates;
    const ang = normalizeTextAngle(p.angulo || 0);
    return {
      type: 'Feature',
      _id: `db_txt_${p.id}`,
      _dbId: p.id,
      _layerSource: p.capa_origen || 'BD',
      _parsedText: p.texto,
      _parsedAngle: ang,
      _parsedHeight: 11,
      _fontScale: p.escala || 1,
      _fontColor: p.color || '#0f172a',
      _hideSymbol: p.sin_simbolo,
      _latLng: [lat, lng],
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { ...(p.atributos || {}), texto: p.texto, txtangle: ang }
    };
  };

  const fetchTextosDB = async () => {
    const params = new URLSearchParams();
    if (activeEmpresa?.id) params.append('empresa_id', activeEmpresa.id);
    if (activeProyecto?.id) params.append('proyecto_id', activeProyecto.id);
    const res = await fetch(`${API_URL}/api/textos?${params.toString()}`, { headers: { 'Authorization': `Bearer ${authToken}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const mapped = (data.features || []).map(mapTextoDbToFeature);
    dbTextosSyncedRef.current = new globalThis.Map(mapped.map(t => [t._dbId, t]));
    textosDbLoadedRef.current = true;
    return mapped;
  };

  // Envía solo lo nuevo/modificado/eliminado y devuelve la capa recargada desde la BD
  const syncTextosDB = async (texts) => {
    const synced = dbTextosSyncedRef.current;
    const currentIds = new Set();
    const upserts = [];
    for (const t of texts) {
      if (t._dbId) currentIds.add(t._dbId);
      if (t._dbId && synced.get(t._dbId) === t) continue; // sin cambios
      const c = t.geometry?.coordinates;
      const x = Number(c?.[0]);
      const y = Number(c?.[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const txt = String(t.properties?.texto ?? t._parsedText ?? '').trim();
      if (!txt) continue;
      // eslint-disable-next-line no-unused-vars
      const { texto, txtangle, ...atributos } = t.properties || {};
      upserts.push({
        id: t._dbId || null,
        texto: txt.slice(0, 500),
        angulo: normalizeTextAngle(t.properties?.txtangle ?? t._parsedAngle ?? 0),
        escala: Math.max(0.2, Math.min(5, Number(t._fontScale) || 1)),
        color: /^#[0-9a-fA-F]{6}$/.test(t._fontColor || '') ? t._fontColor : '#0f172a',
        sin_simbolo: t._hideSymbol ?? true,
        capa_origen: t._layerSource ? String(t._layerSource).slice(0, 255) : null,
        atributos: Object.keys(atributos).length ? atributos : null,
        x,
        y,
        srid: (Math.abs(x) > 180 || Math.abs(y) > 90) ? 32717 : 4326
      });
    }
    const deleted_ids = [...synced.keys()].filter(id => !currentIds.has(id));
    if (upserts.length === 0 && deleted_ids.length === 0) return texts; // nada que guardar

    const res = await fetch(`${API_URL}/api/textos/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
      body: JSON.stringify({
        empresa_id: activeEmpresa?.id || null,
        proyecto_id: activeProyecto?.id || null,
        upserts,
        deleted_ids
      })
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(typeof j.detail === 'string' ? j.detail : `HTTP ${res.status}`);
    }
    return await fetchTextosDB();
  };

  // Carga de textos desde la BD al abrir el geoportal o cambiar de empresa/proyecto.
  // Los textos locales aún no subidos (sin _dbId) se conservan para enviarse en el próximo guardado.
  useEffect(() => {
    if (!authToken) return;
    let cancelled = false;
    fetchTextosDB()
      .then(mapped => {
        if (cancelled) return;
        setQgisTextoFeatures(prev => [...mapped, ...prev.filter(t => !t._dbId)]);
      })
      .catch(err => console.warn('No se pudieron cargar los textos desde la base de datos:', err));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, activeEmpresa?.id, activeProyecto?.id]);

  // overrides: permite guardar valores recién calculados (antes de que React aplique el setState)
  // Devuelve { dbOk, dbError }: la capa siempre se guarda en el navegador; los textos además en la BD.
  const saveQgisLocalLayer = async (overrides = {}) => {
    const lines = overrides.lines ?? qgisLinderosLines;
    let texts = overrides.texts ?? qgisTextoFeatures;
    const polygons = overrides.polygons ?? qgisPrediosPolygons;
    let dbOk = true;
    let dbError = null;
    try {
      const fromDb = await syncTextosDB(texts);
      if (fromDb && fromDb !== texts) {
        texts = fromDb;
        setQgisTextoFeatures(fromDb);
      }
    } catch (err) {
      dbOk = false;
      dbError = err?.message || String(err);
      console.error('No se pudieron guardar los textos en la base de datos:', err);
    }
    await saveTemporalLayer({
      id: 'qgis_linderos_local',
      name: qgisActiveLayerName || 'Linderos',
      isQgisLayer: true,
      savedAt: new Date().toISOString(),
      classifiedData: { polygons, lines, texts },
      geojson: { type: 'FeatureCollection', features: [...polygons, ...lines, ...texts] }
    });
    qgisEditSnapshotRef.current = { lines, texts, polygons };
    return { dbOk, dbError };
  };

  const requestSetQgisEditing = async (next) => {
    if (next && !can('edicion_qgis')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite usar el editor tipo QGIS.' }); return; }
    if (next || !isQgisEditing || !hasUnsavedQgisChanges()) {
      setIsQgisEditing(next);
      return;
    }
    const res = await Swal.fire({
      title: 'Terminar edición',
      text: '¿Deseas guardar los cambios de la capa local (linderos, textos y polígonos) antes de terminar la edición?',
      icon: 'question',
      showDenyButton: true,
      showCancelButton: true,
      confirmButtonText: '💾 Guardar',
      denyButtonText: 'Descartar cambios',
      cancelButtonText: 'Seguir editando',
      confirmButtonColor: '#16a34a',
      denyButtonColor: '#dc2626'
    });
    if (res.isConfirmed) {
      try {
        const r = await saveQgisLocalLayer();
        setToastMsg(r.dbOk
          ? { type: 'success', title: 'Cambios guardados', message: 'Textos guardados en la base de datos; linderos y polígonos en este navegador.' }
          : { type: 'warning', title: 'Guardado solo en el navegador', message: `Los textos no se pudieron guardar en la base de datos (${r.dbError}). Se reintentará en el próximo guardado.` });
        setIsQgisEditing(false);
      } catch (err) {
        console.error(err);
        Swal.fire('Error', 'No se pudo guardar localmente. La edición sigue abierta.', 'error');
      }
    } else if (res.isDenied) {
      const snap = qgisEditSnapshotRef.current;
      if (snap) {
        setQgisLinderosLines(snap.lines);
        setQgisTextoFeatures(snap.texts);
        setQgisPrediosPolygons(snap.polygons);
      }
      setToastMsg({ type: 'info', title: 'Cambios descartados', message: 'La capa volvió al estado previo a la edición.' });
      setIsQgisEditing(false);
    }
    // Cancelar: la edición continúa
  };

  // Subida de Shape de PUNTOS a la capa local "Nombres / Texto" con propiedades de etiqueta tipo QGIS
  // (Etiquetar con, Rotación, Tamaño, Color, Sin símbolo, Agregar/Reemplazar).
  const handleUploadTextShapefile = async (file) => {
    if (!file) return;
    if (!can('guardar_textos')) { setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite subir textos.' }); return; }
    const lower = file.name.toLowerCase();
    let rawGeo;
    try {
      const buffer = await file.arrayBuffer();
      rawGeo = (lower.endsWith('.json') || lower.endsWith('.geojson'))
        ? JSON.parse(new TextDecoder().decode(buffer))
        : await parseShapefileZipSafe(buffer);
    } catch (err) {
      console.error('Error leyendo shape de textos:', err);
      Swal.fire('Error', 'No se pudo leer el archivo. Sube un .zip de Shapefile o un GeoJSON.', 'error');
      return;
    }

    // Extraer solo puntos (MultiPoint se separa en puntos individuales)
    const collections = Array.isArray(rawGeo) ? rawGeo : [rawGeo];
    const pointFeats = [];
    let nonPoint = 0;
    collections.forEach(fc => (fc?.features || []).forEach(f => {
      const g = f?.geometry;
      if (!g) return;
      if (g.type === 'Point') pointFeats.push(f);
      else if (g.type === 'MultiPoint') (g.coordinates || []).forEach(c => pointFeats.push({ ...f, geometry: { type: 'Point', coordinates: c } }));
      else nonPoint++;
    }));

    if (pointFeats.length === 0) {
      Swal.fire('Sin puntos', `El archivo no contiene geometrías de punto${nonPoint ? ` (se encontraron ${nonPoint} líneas/polígonos; súbelos con "Shape (.zip)" de la barra QGIS)` : ''}.`, 'warning');
      return;
    }

    const fields = Array.from(new Set(pointFeats.slice(0, 200).flatMap(f => Object.keys(f.properties || {}))));
    const guess = (keys) => fields.find(fl => keys.includes(fl.toUpperCase())) || fields.find(fl => keys.some(k => fl.toUpperCase().includes(k))) || '';
    const labelGuess = guess(['TEXT', 'TEXTO', 'STRING', 'NOMBRE', 'NOMBRES', 'LABEL', 'ETIQUETA', 'ROTULO', 'NAME']) || fields[0] || '';
    const angleGuess = guess(['TXTANGLE', 'ANGLE', 'ROTATION', 'ANGULO', 'ROT']);
    const opts = (sel, withNone) => (withNone ? `<option value="">— Ninguno (ángulo fijo) —</option>` : '') +
      fields.map(fl => `<option value="${escapeHtml(fl)}" ${fl === sel ? 'selected' : ''}>${escapeHtml(fl)}</option>`).join('');
    const sampleOf = (fl) => escapeHtml(String(pointFeats.find(f => f.properties?.[fl] != null)?.properties?.[fl] ?? ''));

    const res = await Swal.fire({
      title: 'Propiedades de etiquetas',
      width: 460,
      html: `
        <div style="text-align:left;font-size:13px;display:flex;flex-direction:column;gap:10px;">
          <div style="background:#f1f5f9;border-radius:6px;padding:6px 8px;font-size:12px;color:#475569;">
            📍 <b>${pointFeats.length}</b> puntos en <b>${escapeHtml(file.name)}</b>${nonPoint ? ` · ${nonPoint} geometrías no puntuales ignoradas` : ''}
          </div>
          <label><b>Etiquetar con</b> (campo)
            <select id="lbl-field" class="swal2-select" style="width:100%;margin:4px 0 0 0;">${opts(labelGuess, false)}</select>
            <small id="lbl-sample" style="color:#64748b;">Ejemplo: ${sampleOf(labelGuess)}</small>
          </label>
          <label><b>Rotación</b> (campo)
            <select id="lbl-angle-field" class="swal2-select" style="width:100%;margin:4px 0 0 0;">${opts(angleGuess, true)}</select>
          </label>
          <div style="display:flex;gap:10px;align-items:flex-end;">
            <label style="flex:1;">Ángulo fijo (°)
              <input id="lbl-angle-fixed" type="number" value="0" min="-180" max="180" class="swal2-input" style="width:100%;margin:4px 0 0 0;">
            </label>
            <label style="flex:1;">Tamaño (×)
              <input id="lbl-size" type="number" value="1" min="0.5" max="3" step="0.1" class="swal2-input" style="width:100%;margin:4px 0 0 0;">
            </label>
            <label>Color<br>
              <input id="lbl-color" type="color" value="#0f172a" style="width:46px;height:38px;margin-top:4px;border:none;background:transparent;cursor:pointer;">
            </label>
          </div>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input id="lbl-nosymbol" type="checkbox" checked> <b>Sin símbolo</b> (solo etiqueta, sin el punto)
          </label>
          <label><b>Modo</b>
            <select id="lbl-mode" class="swal2-select" style="width:100%;margin:4px 0 0 0;">
              <option value="append">Agregar a los textos existentes (${qgisTextoFeatures.length})</option>
              <option value="replace">Reemplazar los textos existentes</option>
            </select>
          </label>
        </div>`,
      didOpen: () => {
        const sel = document.getElementById('lbl-field');
        const sample = document.getElementById('lbl-sample');
        if (sel && sample) sel.addEventListener('change', () => { sample.textContent = 'Ejemplo: ' + String(pointFeats.find(f => f.properties?.[sel.value] != null)?.properties?.[sel.value] ?? ''); });
      },
      showCancelButton: true,
      confirmButtonText: 'Cargar etiquetas',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#d97706',
      preConfirm: () => {
        const labelField = document.getElementById('lbl-field').value;
        if (!labelField) { Swal.showValidationMessage('Elige el campo con el que etiquetar'); return false; }
        return {
          labelField,
          angleField: document.getElementById('lbl-angle-field').value,
          angleFixed: parseFloat(document.getElementById('lbl-angle-fixed').value) || 0,
          sizeScale: Math.max(0.5, Math.min(3, parseFloat(document.getElementById('lbl-size').value) || 1)),
          color: document.getElementById('lbl-color').value || '#0f172a',
          hideSymbol: document.getElementById('lbl-nosymbol').checked,
          mode: document.getElementById('lbl-mode').value
        };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    const cfg = res.value;

    const stamp = Date.now();
    let skipped = 0;
    const newTexts = [];
    pointFeats.forEach((f, i) => {
      const props = f.properties || {};
      const raw = props[cfg.labelField];
      const txt = raw == null ? '' : String(raw).trim();
      if (!txt || ['null', 'undefined'].includes(txt.toLowerCase())) { skipped++; return; }
      const c = f.geometry.coordinates;
      if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(Number(c[0])) || !Number.isFinite(Number(c[1]))) { skipped++; return; }
      const angRaw = cfg.angleField ? parseFloat(props[cfg.angleField]) : cfg.angleFixed;
      const ang = normalizeTextAngle(Number.isFinite(angRaw) ? angRaw : cfg.angleFixed);
      newTexts.push({
        type: 'Feature',
        _id: `txtshp_${stamp}_${i}`,
        _layerSource: file.name,
        _parsedText: txt,
        _parsedAngle: ang,
        _parsedHeight: 11,
        _fontScale: cfg.sizeScale,
        _fontColor: cfg.color,
        _hideSymbol: cfg.hideSymbol,
        geometry: { type: 'Point', coordinates: [Number(c[0]), Number(c[1])] },
        properties: { ...props, texto: txt, txtangle: ang }
      });
    });

    if (newTexts.length === 0) {
      Swal.fire({ title: 'Sin etiquetas', text: `Ningún punto tiene valor en el campo "${cfg.labelField}".`, icon: 'warning' });
      return;
    }

    const mergedTexts = cfg.mode === 'replace' ? newTexts : [...qgisTextoFeatures, ...newTexts];
    setQgisTextoFeatures(mergedTexts);
    setShowLocalTexts(true);

    // Guardar de inmediato en el navegador: la importación no se pierde al recargar
    // y no cuenta como "cambio sin guardar" (no se revierte con "Descartar cambios").
    let savedOk = true;
    let dbOk = false;
    let dbError = null;
    try {
      const r = await saveQgisLocalLayer({ texts: mergedTexts });
      dbOk = r.dbOk;
      dbError = r.dbError;
    } catch (err) {
      savedOk = false;
      console.error('No se pudo guardar la capa de textos:', err);
    }

    // Zoom a las etiquetas cargadas (UTM 17S o WGS84)
    const activeM = mapRef.current || map;
    if (activeM) {
      const latlngs = newTexts.slice(0, 2000).map(t => {
        const [x, y] = t.geometry.coordinates;
        if (Math.abs(x) > 180 || Math.abs(y) > 90) {
          const w = proj4('EPSG:32717', 'EPSG:4326', [x, y]);
          return [w[1], w[0]];
        }
        return [y, x];
      });
      const b = L.latLngBounds(latlngs);
      if (b.isValid()) activeM.fitBounds(b, { padding: [60, 60], maxZoom: 18 });
    }

    const estado = dbOk
      ? 'Guardadas en la base de datos.'
      : (savedOk ? `Guardadas solo en este navegador: la base de datos respondió "${dbError}". Se reintentará al pulsar "Guardar".` : 'No se pudieron guardar: usa "Guardar" en la barra QGIS.');
    setToastMsg({
      type: dbOk ? 'success' : 'warning',
      title: dbOk ? 'Etiquetas cargadas y guardadas' : 'Etiquetas cargadas',
      message: `${newTexts.length} etiquetas desde "${file.name}"${skipped ? ` · ${skipped} puntos sin valor omitidos` : ''}. ${estado} Se ven a partir de zoom 16 (o con "Zoom + (Ver Nombres)").`
    });
  };

  const zoomToVectorLayer = (data) => {
    if (map && data) {
      const bounds = L.geoJSON(data).getBounds();
      map.fitBounds(bounds, { padding: [50, 50], animate: true, duration: 1.5 });
    }
  };

  const zoomToOrtofoto = (filename) => {
    if (map && catalogData) {
      const feature = catalogData.features.find(f => f.properties.nombre_archivo === filename);
      if (feature) {
        const bounds = L.geoJSON(feature).getBounds();
        map.flyToBounds(bounds, { padding: [50, 50], animate: true, duration: 1.5, easeLinearity: 0.25 });
      }
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    let dataToSearch = prediosData;
    if (!dataToSearch && authToken) {
      setToastMsg({ type: 'info', title: 'Buscando...', message: 'Cargando base de predios...' });
      try {
        let currentUrl = `${API_URL}/api/gis/predios`;
        const params = new URLSearchParams();
        if (activeEmpresa) params.append('empresa_id', activeEmpresa.id);
        if (activeProyecto) params.append('proyecto_id', activeProyecto.id);
        if (params.toString()) currentUrl += `?${params.toString()}`;

        const res = await fetch(currentUrl, { headers: { 'Authorization': `Bearer ${authToken}` } });
        dataToSearch = await res.json();
        dataToSearch._key = Date.now();
        setPrediosData(dataToSearch);
        setShowPredios(true);
      } catch (err) {
        setToastMsg({ type: 'error', title: 'Error', message: 'No se pudo cargar la base' });
        return;
      }
    }

    if (!dataToSearch?.features) return;

    const normalizeStr = (str) =>
      (str || '')
        .toString()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();

    const query = normalizeStr(searchQuery);
    const queryWords = query.split(/\s+/).filter(Boolean);

    const matches = dataToSearch.features.filter(f => {
      if (!f || !f.properties) return false;
      const p = f.properties;
      const cod = normalizeStr(p.cod_catastral || p.codigo || p.clave || f.id);
      const cedula = normalizeStr(p.cedula || p.identificacion || p.dni);
      const nombre = normalizeStr(
        p.nombre_posesionario ||
        p.propietario ||
        p.posesionario ||
        p.nombre ||
        p.nombres ||
        `${p.nombres || ''} ${p.apellidos || ''}`.trim()
      );
      const sector = normalizeStr(p.sector);
      const parroquia = normalizeStr(p.parroquia);
      const pid = normalizeStr(p.id ?? f.id);

      // Cadena combinada de todos los atributos buscables
      const fullSearchableText = `${cod} ${cedula} ${nombre} ${sector} ${parroquia} ${pid}`.trim();

      // 1. Coincidencia directa con la frase completa
      if (fullSearchableText.includes(query)) {
        return true;
      }

      // 2. Si el usuario escribió varias palabras (ej. "ABRIL SAGNAY ERMELAGILD"), verificar que todas coincidan en los datos del predio
      if (queryWords.length > 0 && queryWords.every(w => fullSearchableText.includes(w))) {
        return true;
      }

      return false;
    });

    if (matches.length === 0) {
      setToastMsg({ type: 'error', title: 'Sin resultados', message: `No se encontraron predios para: ${searchQuery}` });
      setSearchResults(null);
      return;
    }

    // Asegurar que la capa de predios esté encendida
    setShowPredios(true);

    // Si hay un filtro de sector restrictivo, restablecer a 'Todos' para visualizar el resultado
    if (selectedSectorFilter !== 'Todos') {
      setSelectedSectorFilter('Todos');
    }

    // Si los predios encontrados pertenecen a sectores desactivados, reactivarlos automáticamente para que sean visibles
    if (disabledSectors.size > 0) {
      setDisabledSectors(prev => {
        const next = new Set(prev);
        matches.forEach(m => {
          const sec = m.properties?.sector ? m.properties.sector.trim().toUpperCase() : 'SIN SECTOR';
          next.delete(sec);
        });
        return next;
      });
    }

    const matchIds = matches.map(m => m.properties.id);
    setSearchResults(matchIds);

    // Si es un solo resultado, seleccionarlo y enfocarlo de inmediato
    if (matches.length === 1 && matches[0].properties?.id) {
      setSelectedPredioId(matches[0].properties.id);
    }

    const featureCollection = { type: "FeatureCollection", features: matches };
    const bounds = L.geoJSON(featureCollection).getBounds();

    if (map && bounds.isValid()) {
      map.flyToBounds(bounds, { duration: 1.5, easeLinearity: 0.25, padding: [50, 50], maxZoom: 19 });
    }

    if (window.innerWidth <= 768) {
      setIsSidebarOpen(false);
    } else {
      setCollapsedCategories({
        vectoriales: true,
        raster: true,
        ortofotos: true,
        metadatos: true
      });
    }

    const firstProp = matches[0].properties || {};
    const firstDisplayName = firstProp.nombre_posesionario || firstProp.propietario || firstProp.cod_catastral || '';
    if (matches.length === 1) {
      setToastMsg({
        type: 'success',
        title: 'Predio Encontrado',
        message: firstDisplayName ? `${firstDisplayName} (${firstProp.cod_catastral || firstProp.cedula || ''})` : '1 predio localizado'
      });
    } else {
      setToastMsg({
        type: 'success',
        title: 'Predios Encontrados',
        message: `Se encontraron ${matches.length} predio(s) coincidentes.`
      });
    }
  };

  const onDragOver = (e) => {
    e.preventDefault();
    if (showShapefileUploader || showReportModal || isAddingPredio || editingPredio) {
      return;
    }
    setIsDragging(true);
  };

  const onDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const onDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);

    if (showShapefileUploader || showReportModal || isAddingPredio || editingPredio) {
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const formData = new FormData();
      formData.append("file", file);

      setToastMsg({ type: 'info', title: 'Subiendo archivo...', message: `Procesando ${file.name}` });

      try {
        const response = await fetch(`${API_URL}/api/gis/upload`, {
          method: 'POST',
          body: formData,
        });

        const data = await response.json();

        if (response.ok) {
          setToastMsg({ type: 'success', title: 'Éxito', message: data.mensaje });
          if (data.tipo === 'raster') {
            setActiveTasks(prev => [...prev, { id: data.task_id, progress: 0, status: 'procesando', minimized: false, filename: file.name }]);
          } else if (data.tipo === 'vector') {
            if (data.capa === 'predio') { setPrediosData(null); if (showPredios) fetchMapData(); }
            if (data.capa === 'linea_lindero') { setLineasData(null); if (showLineas) toggleLineas(); }
            if (data.capa === 'vertice') { setVerticesData(null); if (showVertices) toggleVertices(); }
          }
        } else {
          setToastMsg({ type: 'error', title: 'Error', message: data.detail });
        }
      } catch (err) {
        setToastMsg({ type: 'error', title: 'Error de Red', message: err.message });
      }
    }
  };

  useEffect(() => {
    let intervalId;
    const processingTasks = activeTasks.filter(t => t.status === 'procesando');
    if (processingTasks.length > 0) {
      intervalId = setInterval(async () => {
        try {
          await Promise.all(processingTasks.map(async (task) => {
            const res = await fetch(`${API_URL}/api/gis/ortofotos/progreso/${task.id}`);
            if (res.ok) {
              const data = await res.json();
              setActiveTasks(prev => prev.map(t => {
                if (t.id === task.id) {
                  const updatedTask = { ...t, progress: data.progreso, status: data.estado };
                  if (data.estado === 'completado') {
                    setToastMsg({ type: 'success', title: '¡Ortofoto Lista!', message: `Generación exitosa para ${t.filename}.` });
                    setTimeout(() => setToastMsg(null), 8000);

                    if (t.filename !== 'Carpeta Entera') {
                      setIndividualOrthophotos(prevOrto => ({ ...prevOrto, [t.filename]: true }));
                    }

                    fetch(`${API_URL}/api/gis/catalog`, { headers: { 'Authorization': `Bearer ${authToken}` } }).then(r => r.json()).then(d => {
                      if (d.type === 'FeatureCollection') setCatalogData(d);
                    });
                  } else if (data.estado === 'error') {
                    setToastMsg({ type: 'error', title: 'Error en GDAL', message: `Fallo al procesar ${t.filename}.` });
                    setTimeout(() => setToastMsg(null), 8000);
                  }
                  return updatedTask;
                }
                return t;
              }));
            }
          }));
        } catch (e) {
          console.error("Error consultando progreso", e);
        }
      }, 3000);
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [activeTasks, authToken]);

  useEffect(() => {
    if (!authToken) return;
    fetch(`${API_URL}/api/gis/catalog`, { headers: { 'Authorization': `Bearer ${authToken}` } })
      .then(res => res.json())
      .then(data => {
        if (data.type === 'FeatureCollection') {
          setCatalogData(data);
        }
      })
      .catch(err => console.error("Error fetching catalog:", err));
  }, [authToken]);

  let totalDistance = 0;
  for (let i = 1; i < measurePoints.length; i++) {
    totalDistance += L.latLng(measurePoints[i - 1]).distanceTo(L.latLng(measurePoints[i]));
  }
  let dynamicDistance = 0;
  if (isMeasuring && measurePoints.length > 0 && mousePos) {
    dynamicDistance = L.latLng(measurePoints[measurePoints.length - 1]).distanceTo(L.latLng(mousePos));
  }
  const displayDistance = totalDistance + dynamicDistance;

  const handleFinishDrawing = (points) => {
    const safePoints = (Array.isArray(points) ? points : []).map(p => {
      if (!p) return null;
      if (typeof p.lat === 'number' && typeof p.lng === 'number') return p;
      if (Array.isArray(p) && p.length >= 2) return L.latLng(p[0], p[1]);
      return null;
    }).filter(Boolean);

    // Si viene vacío (ej. tecla Escape), cancelar limpiamente sin forzar modal vacío
    if (safePoints.length === 0) {
      setIsDrawingPredio(false);
      setDrawPoints([]);
      drawPointsUndoRef.current = [];
      drawPointsRedoRef.current = [];
      setMousePos(null);
      if (drawPolygonTarget === 'predio_form') {
        setIsAddingPredio(true);
      }
      return;
    }

    if (safePoints.length < 3) {
      setToastMsg({ type: 'warning', title: 'Vértices insuficientes', message: 'Un polígono requiere al menos 3 vértices.' });
      return;
    }

    let coordsText = '';
    safePoints.forEach(pt => {
      const utm = proj4('EPSG:4326', 'EPSG:32717', [pt.lng, pt.lat]);
      coordsText += `${utm[0].toFixed(2)} ${utm[1].toFixed(2)}\n`;
    });

    const targetMode = drawPolygonTarget;
    setIsDrawingPredio(false);
    setDrawPoints([]);
    drawPointsUndoRef.current = [];
    drawPointsRedoRef.current = [];
    setMousePos(null);

    // 1. Si se inició desde Herramientas -> Polígono
    if (targetMode === 'free') {
      const newPolyId = addCompletedDrawing({ type: 'Polygon', positions: safePoints });
      setDrawingMode('Select');
      setSelectedFeatureIds([newPolyId]);
      setToastMsg({
        type: 'success',
        title: 'Polígono Creado',
        message: 'Haz clic o clic derecho sobre el polígono para ver su área, centroide y opciones.'
      });
      return;
    }

    // 2. Si se inició desde la barra QGIS (+ Polígono / Predio)
    if (targetMode === 'qgis') {
      const ring = safePoints.map(pt => [pt.lng, pt.lat]);
      if (ring.length > 0 && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
        ring.push([...ring[0]]);
      }
      const qgisFeature = {
        type: 'Feature',
        properties: {
          id: `qgis_poly_${Date.now()}`,
          nombre: `Polígono #${qgisPrediosPolygons.length + 1}`
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring]
        }
      };

      Swal.fire({
        title: 'Polígono Finalizado',
        text: '¿Cómo deseas guardar el polígono construido?',
        icon: 'question',
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: '💾 Guardar como Predio (BD)',
        denyButtonText: '📐 Agregar a Capa Local QGIS',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#0284c7',
        denyButtonColor: '#7c3aed'
      }).then((res) => {
        if (res.isConfirmed) {
          const detected = detectarUbicacionCliente(safePoints);
          setTempPredioFormData(prev => ({
            ...prev,
            geom_text: coordsText,
            es_utm: true,
            parroquia: detected ? detected.parroquia : (prev?.parroquia || ''),
            cod_catastral: detected ? (detected.prefijo_clave + '        ') : (prev?.cod_catastral || '')
          }));
          setIsAddingPredio(true);
        } else if (res.isDenied) {
          setQgisPrediosPolygons(prev => [...prev, qgisFeature]);
          setToastMsg({
            type: 'success',
            title: 'Agregado a Capa QGIS',
            message: 'Polígono incorporado al entorno QGIS local para edición o impresión en Atlas.'
          });
        }
      });
      return;
    }

    // 3. Flujo estándar: Nuevo Predio Catastral
    const detected = detectarUbicacionCliente(safePoints);
    setTempPredioFormData(prev => ({
      ...prev,
      geom_text: coordsText,
      es_utm: true,
      parroquia: detected ? detected.parroquia : (prev?.parroquia || ''),
      cod_catastral: detected ? (detected.prefijo_clave + '        ') : (prev?.cod_catastral || '')
    }));
    setIsAddingPredio(true);
  };

  // Wrapper con historial Undo/Redo para drawPoints (P01, P02...)
  const cloneDrawPointsList = (pts) =>
    (Array.isArray(pts) ? pts : []).map(p => {
      if (!p) return null;
      if (typeof p.lat === 'number' && typeof p.lng === 'number') return L.latLng(p.lat, p.lng);
      if (Array.isArray(p) && p.length >= 2) return L.latLng(p[0], p[1]);
      return null;
    }).filter(Boolean);

  const updateDrawPointsWithHistory = useCallback((updater) => {
    setDrawPoints(prev => {
      const safePrev = cloneDrawPointsList(prev);
      const rawNext = typeof updater === 'function' ? updater(safePrev) : updater;
      const safeNext = cloneDrawPointsList(rawNext);
      const changed =
        safePrev.length !== safeNext.length ||
        safePrev.some((pt, idx) => Math.abs(pt.lat - safeNext[idx].lat) > 1e-8 || Math.abs(pt.lng - safeNext[idx].lng) > 1e-8);
      if (changed) {
        drawPointsUndoRef.current = [...drawPointsUndoRef.current.slice(-59), safePrev];
        drawPointsRedoRef.current = [];
        setHistoryTick(t => t + 1);
      }
      return safeNext;
    });
  }, []);

  const handleUndoDrawPoint = useCallback(() => {
    setDrawPoints(prev => {
      const safePrev = cloneDrawPointsList(prev);
      if (drawPointsUndoRef.current.length > 0) {
        const previousSnap = drawPointsUndoRef.current[drawPointsUndoRef.current.length - 1];
        drawPointsUndoRef.current = drawPointsUndoRef.current.slice(0, -1);
        drawPointsRedoRef.current = [...drawPointsRedoRef.current.slice(-59), safePrev];
        setHistoryTick(t => t + 1);
        return cloneDrawPointsList(previousSnap);
      }
      if (safePrev.length > 0) {
        drawPointsRedoRef.current = [...drawPointsRedoRef.current.slice(-59), safePrev];
        setHistoryTick(t => t + 1);
        return safePrev.slice(0, -1);
      }
      return safePrev;
    });
  }, []);

  const handleRedoDrawPoint = useCallback(() => {
    if (drawPointsRedoRef.current.length === 0) return;
    const nextSnap = drawPointsRedoRef.current[drawPointsRedoRef.current.length - 1];
    drawPointsRedoRef.current = drawPointsRedoRef.current.slice(0, -1);
    setDrawPoints(prev => {
      drawPointsUndoRef.current = [...drawPointsUndoRef.current.slice(-59), cloneDrawPointsList(prev)];
      setHistoryTick(t => t + 1);
      return cloneDrawPointsList(nextSnap);
    });
  }, []);

  const startUnifiedPolygonDrawing = useCallback((target = 'predio') => {
    drawPointsUndoRef.current = [];
    drawPointsRedoRef.current = [];
    setDrawPoints([]);
    setDrawPolygonTarget(target);
    setDrawingMode(null);
    setCurrentFreeDrawing([]);
    setSelectionContextMenu(null);
    setEditingFeatureId(null);
    setIsMeasuring(false);
    setZoomMode(null);
    setIsAddingPredio(false);
    setIsSnapped(false);
    setMousePos(null);
    setIsDrawingPredio(true);
  }, []);

  // Selector de Capas Subidas / Puntos SQL para el Entorno QGIS Local
  const handleOpenQgisServerLayersPicker = useCallback(async () => {
    const optionsHtml = [];
    if (capasAdicionales && capasAdicionales.length > 0) {
      const items = capasAdicionales.map(c => {
        const title = c.nombre_visible || c.nombre || c.tabla_db;
        const badge = c.tipo_capa === 'limite_cantonal' ? ' [Límite Cantonal]' : c.tipo_capa === 'limite_parroquial' ? ' [Límite Parroquial]' : '';
        return `<option value="capa:${escapeHtml(c.tabla_db)}">${escapeHtml(title)}${badge}</option>`;
      }).join('');
      optionsHtml.push(`<optgroup label="1.2 / 1.3 Capas Subidas (Shapefiles)">${items}</optgroup>`);
    }
    optionsHtml.push(
      `<optgroup label="1.1 Capas Generales / SQL">` +
      `<option value="sql:referencias">📍 Puntos de Ref. (SQL) — Nombres / Posesionarios</option>` +
      `<option value="base:predios">📐 Predios visibles actuales (máx. 150 polígonos)</option>` +
      `</optgroup>`
    );

    const { value: formValues, isConfirmed } = await Swal.fire({
      title: '📂 Cargar Capa Subida en QGIS',
      html: `
        <div style="text-align:left; font-size:13px; color:#334155;">
          <label style="display:block; font-weight:700; margin-bottom:6px;">Selecciona la capa del Geoportal:</label>
          <select id="swal-qgis-layer-select" class="swal2-input" style="width:100%; margin:0 0 12px 0; font-size:13px; height:40px;">
            ${optionsHtml.join('')}
          </select>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:12.5px; color:#475569;">
            <input type="checkbox" id="swal-qgis-append" checked />
            Combinar con elementos actuales del lienzo QGIS (no reemplazar)
          </label>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Cargar en Editor QGIS',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#2563eb',
      preConfirm: () => {
        const sel = document.getElementById('swal-qgis-layer-select')?.value;
        const append = document.getElementById('swal-qgis-append')?.checked;
        return { sel, append };
      }
    });

    if (!isConfirmed || !formValues?.sel) return;

    const { sel, append } = formValues;
    try {
      setToastMsg({ type: 'info', title: 'Cargando capa...', message: 'Importando geometrías y etiquetas al editor QGIS...' });

      if (sel === 'sql:referencias') {
        let sqlGeo = referenciasSqlData;
        if (!sqlGeo || !sqlGeo.features) {
          const res = await fetch(`${API_URL}/api/gis/referencias-prediales-sql`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
          });
          if (!res.ok) throw new Error('No se pudieron obtener los Puntos de Ref. (SQL).');
          sqlGeo = await res.json();
          setReferenciasSqlData(sqlGeo);
        }
        const rawFeatures = (sqlGeo?.features || []).slice(0, 600);
        const newTexts = rawFeatures.map((f, idx) => {
          const p = f.properties || {};
          const label =
            p.propietario || p.posesionario || p.nombre_posesionario || p.nombre ||
            p.titular || p.sitio || p.cod_catastral || p.codigo || `Punto ${idx + 1}`;
          return {
            type: 'Feature',
            geometry: f.geometry,
            properties: {
              ...p,
              id: p.id || `sql_txt_${Date.now()}_${idx}`,
              texto: String(label).trim(),
              txtangle: Number(p.txtangle || 0)
            }
          };
        }).filter(f => f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates));

        setQgisTextoFeatures(prev => append ? [...prev, ...newTexts] : newTexts);
        setShowLocalTexts(true);
        setIsQgisEditing(true);
        setToastMsg({
          type: 'success',
          title: 'Puntos SQL Cargados',
          message: `${newTexts.length} etiquetas cargadas en QGIS (puedes moverlas, rotarlas u ocultar puntos).`
        });
        return;
      }

      if (sel === 'base:predios') {
        const sourceFeats = (filteredPrediosGeoJSON?.features || prediosData?.features || []).slice(0, 150);
        if (sourceFeats.length === 0) {
          Swal.fire('Sin predios', 'Activa primero la capa de Predios o filtra un sector para importarlos.', 'info');
          return;
        }
        setQgisPrediosPolygons(prev => append ? [...prev, ...sourceFeats] : sourceFeats);
        setQgisActiveLayerName('Predios Catastrales');
        setIsQgisEditing(true);
        setToastMsg({
          type: 'success',
          title: 'Predios Importados',
          message: `${sourceFeats.length} polígonos cargados en el editor QGIS.`
        });
        return;
      }

      if (sel.startsWith('capa:')) {
        const tabla_db = sel.replace('capa:', '');
        const capaMeta = capasAdicionales.find(c => c.tabla_db === tabla_db);
        const layerTitle = capaMeta?.nombre_visible || capaMeta?.nombre || tabla_db;
        let geojson = geoJsonCacheAdicionales[tabla_db];

        if (!geojson) {
          const res = await fetch(`${API_URL}/api/gis/capa-adicional/${tabla_db}`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
          });
          if (!res.ok) throw new Error(`No se pudo descargar la capa "${layerTitle}".`);
          geojson = await res.json();
          setGeoJsonCacheAdicionales(prev => ({ ...prev, [tabla_db]: geojson }));
        }

        const classified = classifyGeoJsonGeometries(geojson, layerTitle);
        let loadedTexts = classified.texts || [];

        // Si el shapefile es de puntos sin columna txtangle, convertirlos también en etiquetas editables
        if (loadedTexts.length === 0 && Array.isArray(geojson?.features)) {
          const pointFeats = geojson.features.filter(f => f.geometry?.type === 'Point');
          if (pointFeats.length > 0) {
            loadedTexts = pointFeats.map((f, idx) => {
              const p = f.properties || {};
              const lbl = p.texto || p.TEXTO || p.nombre || p.NOMBRE || p.name || p.NAME || p.propietario || p.label || p.codigo || `P${idx + 1}`;
              return {
                type: 'Feature',
                geometry: f.geometry,
                properties: {
                  ...p,
                  id: p.id || `pt_txt_${Date.now()}_${idx}`,
                  texto: String(lbl).trim(),
                  txtangle: Number(p.txtangle ?? p.TXTANGLE ?? 0)
                }
              };
            });
          }
        }

        if ((classified.polygons?.length || 0) > 0) {
          setQgisPrediosPolygons(prev => append ? [...prev, ...classified.polygons] : classified.polygons);
        }
        if ((classified.lines?.length || 0) > 0) {
          setQgisLinderosLines(prev => append ? [...prev, ...classified.lines] : classified.lines);
        }
        if (loadedTexts.length > 0) {
          setQgisTextoFeatures(prev => append ? [...prev, ...loadedTexts] : loadedTexts);
        }

        setQgisActiveLayerName(layerTitle);
        setIsQgisEditing(true);

        if (mapRef.current && geojson?.features?.length > 0) {
          try {
            const bounds = L.geoJSON(geojson).getBounds();
            if (bounds.isValid()) mapRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
          } catch (e) { }
        }

        setToastMsg({
          type: 'success',
          title: `Capa "${layerTitle}" en QGIS`,
          message: `Cargados: ${classified.polygons?.length || 0} polígonos, ${classified.lines?.length || 0} líneas y ${loadedTexts.length} textos/puntos.`
        });
      }
    } catch (err) {
      console.error('Error cargando capa en QGIS:', err);
      Swal.fire({ title: 'Error', text: err.message || 'No se pudo cargar la capa seleccionada.', icon: 'error' });
    }
  }, [
    capasAdicionales,
    geoJsonCacheAdicionales,
    referenciasSqlData,
    filteredPrediosGeoJSON,
    prediosData,
    authToken
  ]);

  // Atajo Global Ctrl+Z (Deshacer) y Ctrl+Y / Ctrl+Shift+Z (Rehacer) para todas las herramientas de dibujo
  useEffect(() => {
    const handleGlobalUndoRedo = (e) => {
      if (e.defaultPrevented) return;
      const activeTag = document.activeElement?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag) || document.activeElement?.isContentEditable) return;

      const isUndo = (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z');
      const isRedo =
        ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'));

      if (!isUndo && !isRedo) return;

      // 1. Construcción de Polígono / Predio (P01, P02...): el atajo lo maneja EXCLUSIVAMENTE
      //    DrawPolygonTool (montado solo cuando isDrawingPredio). Aquí no se procesa para evitar
      //    que un solo Ctrl+Z elimine dos vértices.
      if (isDrawingPredio) return;

      // 1b. El fraccionamiento (SplitPolygonTool) gestiona su propio Ctrl+Z de puntos de corte
      if (isSplittingPredio) return;

      // 2. Edición interactiva de vértices de Predio existente
      if (isEditingPredioVertices) {
        if (isUndo && editingVerticesUndoRef.current.length > 0) {
          e.preventDefault();
          const prevPos = editingVerticesUndoRef.current[editingVerticesUndoRef.current.length - 1];
          editingVerticesUndoRef.current = editingVerticesUndoRef.current.slice(0, -1);
          editingVerticesRedoRef.current = [...editingVerticesRedoRef.current.slice(-39), editingVerticesPositions];
          setEditingVerticesPositions(prevPos);
          setHistoryTick(t => t + 1);
          return;
        }
        if (isRedo && editingVerticesRedoRef.current.length > 0) {
          e.preventDefault();
          const nextPos = editingVerticesRedoRef.current[editingVerticesRedoRef.current.length - 1];
          editingVerticesRedoRef.current = editingVerticesRedoRef.current.slice(0, -1);
          editingVerticesUndoRef.current = [...editingVerticesUndoRef.current.slice(-39), editingVerticesPositions];
          setEditingVerticesPositions(nextPos);
          setHistoryTick(t => t + 1);
          return;
        }
      }

      // 3. Trazo en curso en Herramientas (Línea / Polilínea antes de finalizar)
      if (isUndo && currentFreeDrawing.length > 0) {
        e.preventDefault();
        const removedPt = currentFreeDrawing[currentFreeDrawing.length - 1];
        currentFreeDrawRedoRef.current = [...currentFreeDrawRedoRef.current, removedPt];
        setCurrentFreeDrawing(prev => prev.slice(0, -1));
        return;
      }
      if (isRedo && drawingMode && currentFreeDrawRedoRef.current.length > 0) {
        e.preventDefault();
        const restoredPt = currentFreeDrawRedoRef.current[currentFreeDrawRedoRef.current.length - 1];
        currentFreeDrawRedoRef.current = currentFreeDrawRedoRef.current.slice(0, -1);
        setCurrentFreeDrawing(prev => [...prev, restoredPt]);
        return;
      }

      // 4. Si el editor QGIS está activo y visible, QgisLinderosEditor maneja su propio historial
      if (isQgisEditing) return;

      // 5. Historial general de figuras en Herramientas (Puntos, Líneas, Polilíneas, Polígonos, ediciones y borrados)
      if (isUndo && freeDrawUndoRef.current.length > 0) {
        e.preventDefault();
        const prevSnapshot = freeDrawUndoRef.current[freeDrawUndoRef.current.length - 1];
        freeDrawUndoRef.current = freeDrawUndoRef.current.slice(0, -1);
        freeDrawRedoRef.current = [...freeDrawRedoRef.current.slice(-59), cloneDrawingsSnapshot(freeDrawings)];
        setFreeDrawings(prevSnapshot);
        setSelectionContextMenu(null);
        setEditingFeatureId(null);
        setSelectedFeatureIds(prevIds => prevIds.filter(id => prevSnapshot.some(f => f.id === id)));
        setHistoryTick(t => t + 1);
        setToastMsg({ type: 'info', title: '↶ Deshacer (Ctrl+Z)', message: 'Se revirtió la última acción de dibujo.' });
        return;
      }

      if (isRedo && freeDrawRedoRef.current.length > 0) {
        e.preventDefault();
        const nextSnapshot = freeDrawRedoRef.current[freeDrawRedoRef.current.length - 1];
        freeDrawRedoRef.current = freeDrawRedoRef.current.slice(0, -1);
        freeDrawUndoRef.current = [...freeDrawUndoRef.current.slice(-59), cloneDrawingsSnapshot(freeDrawings)];
        setFreeDrawings(nextSnapshot);
        setSelectionContextMenu(null);
        setHistoryTick(t => t + 1);
        setToastMsg({ type: 'info', title: '↷ Rehacer (Ctrl+Y)', message: 'Se restauró la acción de dibujo.' });
      }
    };

    window.addEventListener('keydown', handleGlobalUndoRedo);
    return () => window.removeEventListener('keydown', handleGlobalUndoRedo);
  }, [
    isDrawingPredio,
    isSplittingPredio,
    isEditingPredioVertices,
    editingVerticesPositions,
    currentFreeDrawing,
    drawingMode,
    isQgisEditing,
    freeDrawings
  ]);

  const handleCaptureGPSVertex = () => {
    if (!navigator.geolocation) {
      setToastMsg({ type: 'error', title: 'GPS no soportado', message: 'Tu dispositivo o navegador no soporta geolocalización.' });
      return;
    }

    setToastMsg({ type: 'info', title: 'Obteniendo GPS...', message: 'Calculando coordenadas de alta precisión...' });

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const latlng = L.latLng(latitude, longitude);
        updateDrawPointsWithHistory(prev => [...prev, latlng]);
        setUserLocation(latlng);
        setUserAccuracy(accuracy);
        if (map) {
          map.panTo(latlng);
        }
        setToastMsg({
          type: 'success',
          title: `Vértice #${drawPoints.length + 1} Capturado`,
          message: `Coordenada GPS agregada (${accuracy ? '±' + accuracy.toFixed(1) + 'm' : 'Alta precisión'})`
        });
      },
      (err) => {
        if (userLocation) {
          updateDrawPointsWithHistory(prev => [...prev, userLocation]);
          setToastMsg({
            type: 'warning',
            title: `Vértice #${drawPoints.length + 1} Agregado`,
            message: 'Usando la última posición GPS conocida en el mapa.'
          });
        } else {
          setToastMsg({
            type: 'error',
            title: 'Error de GPS',
            message: err.message || 'No se pudo obtener la posición satelital actual.'
          });
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleGeneratePredioAtPoint = (targetLatLng, sizeMeters = 20) => {
    const latlng = targetLatLng || userLocation;
    if (!latlng) {
      if (navigator.geolocation) {
        setToastMsg({ type: 'info', title: 'Consultando GPS...', message: 'Obteniendo tu ubicación satelital...' });
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const current = L.latLng(pos.coords.latitude, pos.coords.longitude);
            setUserLocation(current);
            if (pos.coords.accuracy) setUserAccuracy(pos.coords.accuracy);
            handleGeneratePredioAtPoint(current, sizeMeters);
          },
          (err) => {
            setToastMsg({ type: 'error', title: 'Sin Ubicación', message: 'No se pudo determinar el punto GPS para crear el predio.' });
          },
          { enableHighAccuracy: true, timeout: 8000 }
        );
        return;
      }
      setToastMsg({ type: 'error', title: 'Sin Ubicación', message: 'No se detectó un punto o ubicación GPS válida.' });
      return;
    }

    const [utmX, utmY] = proj4('EPSG:4326', 'EPSG:32717', [latlng.lng, latlng.lat]);
    const half = sizeMeters / 2;
    // Vértices en sentido horario
    const coords = [
      [utmX - half, utmY + half],
      [utmX + half, utmY + half],
      [utmX + half, utmY - half],
      [utmX - half, utmY - half],
      [utmX - half, utmY + half]
    ];
    const coordsText = coords.map(c => `${c[0].toFixed(2)} ${c[1].toFixed(2)}`).join('\n');

    const detected = detectarUbicacionCliente([[utmX, utmY]]);
    setTempPredioFormData({
      geom_text: coordsText,
      es_utm: true,
      parroquia: detected ? detected.parroquia : '',
      cod_catastral: detected ? (detected.prefijo_clave + '             ') : ''
    });
    setIsAddingPredio(true);
    setIsDrawingPredio(false);
    setDrawPoints([]);

    if (map) {
      map.flyTo(latlng, 19);
    }

    setToastMsg({
      type: 'success',
      title: 'Predio Creado en el Punto',
      message: `Polígono base de ${sizeMeters}x${sizeMeters}m (${(sizeMeters * sizeMeters).toLocaleString()} m²) generado en el punto seleccionado.`
    });
  };

  const geojsonStyle = {
    color: '#ff0000',
    weight: 4,
    fillColor: '#ff0000',
    fillOpacity: 0.15,
  };

  // Determinar si hay alguna acción o herramienta activa en el sistema
  const hasActiveAction = Boolean(
    isMeasuring ||
    isDrawingPredio ||
    isAddingPredio ||
    editingPredio ||
    isSplittingPredio ||
    isEditingPredioVertices ||
    drawingMode ||
    zoomMode ||
    editingFeatureId ||
    sidebarContextMenu ||
    featureContextMenu ||
    selectionContextMenu ||
    selectedPredioId ||
    (selectedFeatureIds && selectedFeatureIds.length > 0) ||
    activeTableData ||
    showAtlasModal ||
    showShapefileUploader ||
    isS3ModalOpen ||
    showSplitModal ||
    showReportModal
  );

  // CANCELADOR UNIVERSAL: Cancela cualquier acción, herramienta, modal o menú activo
  const handleCancelAllActions = useCallback(() => {
    let hadAction = false;

    // 1. Herramientas interactivas de mapa
    if (isMeasuring) {
      setIsMeasuring(false);
      setMeasurePoints([]);
      setMousePos(null);
      hadAction = true;
    }
    if (isDrawingPredio) {
      setIsDrawingPredio(false);
      setIsSnapped(false);
      setDrawPoints([]);
      setMousePos(null);
      hadAction = true;
    }
    if (isEditingPredioVertices) {
      setIsEditingPredioVertices(false);
      setEditingVerticesPositions([]);
      hadAction = true;
    }
    if (isAddingPredio) {
      setIsAddingPredio(false);
      setTempPredioFormData(null);
      hadAction = true;
    }
    if (editingPredio) {
      setEditingPredio(null);
      hadAction = true;
    }
    if (isSplittingPredio) {
      setIsSplittingPredio(false);
      setSplitTargetPredio(null);
      hadAction = true;
    }
    if (drawingMode) {
      setDrawingMode(null);
      setCurrentFreeDrawing([]);
      hadAction = true;
    }
    if (zoomMode) {
      setZoomMode(null);
      hadAction = true;
    }
    if (editingFeatureId) {
      setEditingFeatureId(null);
      hadAction = true;
    }

    // 2. Menús contextuales
    if (sidebarContextMenu) {
      setSidebarContextMenu(null);
      hadAction = true;
    }
    if (featureContextMenu) {
      setFeatureContextMenu(null);
      hadAction = true;
    }
    if (selectionContextMenu) {
      setSelectionContextMenu(null);
      hadAction = true;
    }
    if (activeStylePopover) {
      setActiveStylePopover(null);
      hadAction = true;
    }
    if (activeFeatureStylePopover) {
      setActiveFeatureStylePopover(null);
      hadAction = true;
    }

    // 3. Selección activa en mapa
    if (selectedPredioId) {
      setSelectedPredioId(null);
      if (activePredioLayerRef.current) {
        try {
          const prevColor = activePredioLayerRef.current._originalColor || '#10b981';
          activePredioLayerRef.current.setStyle({ color: prevColor, weight: 2, fillColor: prevColor, fillOpacity: 0.2 });
        } catch (e) { }
        activePredioLayerRef.current = null;
      }
      hadAction = true;
    }
    if (selectedFeatureIds && selectedFeatureIds.length > 0) {
      setSelectedFeatureIds([]);
      hadAction = true;
    }

    // 4. Modales y paneles inferiores
    if (activeTableData) {
      setActiveTableData(null);
      hadAction = true;
    }
    if (showSplitModal) {
      setShowSplitModal(false);
      setSplitDataResult(null);
      setSplitTargetPredio(null);
      hadAction = true;
    }
    if (showShapefileUploader) {
      setShowShapefileUploader(false);
      hadAction = true;
    }
    if (isS3ModalOpen) {
      setIsS3ModalOpen(false);
      hadAction = true;
    }
    if (showReportModal) {
      setShowReportModal(false);
      hadAction = true;
    }
    if (showAtlasModal) {
      setShowAtlasModal(false);
      hadAction = true;
    }

    // 5. SweetAlert2 emergente si está activo
    if (Swal.isVisible && Swal.isVisible()) {
      Swal.close();
      hadAction = true;
    }

    // 6. Cerrar popup de información de predio o capas si está abierto en el mapa
    if (mapRef.current) {
      try { mapRef.current.closePopup(); } catch (e) { }
    }
    const popupCloseBtn = document.querySelector('.leaflet-popup-close-button');
    if (popupCloseBtn) {
      try { popupCloseBtn.click(); } catch (e) { }
      hadAction = true;
    }

    if (hadAction) {
      setToastMsg({
        type: 'info',
        title: 'Acción Cancelada',
        message: 'Se han cancelado todas las herramientas y acciones activas (Esc).'
      });
    }
  }, [
    isMeasuring, isDrawingPredio, isAddingPredio, editingPredio, isSplittingPredio,
    drawingMode, zoomMode, editingFeatureId, sidebarContextMenu, featureContextMenu,
    selectionContextMenu, selectedPredioId, selectedFeatureIds, activeTableData,
    showSplitModal, showShapefileUploader, isS3ModalOpen, showReportModal, showAtlasModal
  ]);

  // Listener global de teclado para tecla Escape con niveles de prioridad
  useEffect(() => {
    const handleGlobalEscape = (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        // Nivel 0: Cerrar popup emergente del mapa de forma inmediata
        let closedPopup = false;
        if (mapRef.current) {
          try {
            if (document.querySelector('.leaflet-popup')) {
              mapRef.current.closePopup();
              closedPopup = true;
            }
          } catch (err) { }
        }
        const popupCloseBtn = document.querySelector('.leaflet-popup-close-button');
        if (popupCloseBtn) {
          try {
            popupCloseBtn.click();
            closedPopup = true;
          } catch (err) { }
        }
        if (activePredioLayerRef.current) {
          try {
            const prevDef = activePredioLayerRef.current._originalColor || '#3b82f6';
            activePredioLayerRef.current.setStyle({ color: prevDef, weight: 2, fillColor: prevDef, fillOpacity: 0.15 });
          } catch (err) { }
          activePredioLayerRef.current = null;
        }
        if (selectedPredioId) {
          setSelectedPredioId(null);
        }
        if (closedPopup) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // Nivel 0.5: Si está en modo de edición de vértices en el mapa, cancelarlo
        if (isEditingPredioVertices) {
          handleCancelVertexEditing();
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        // Nivel 1: Si hay menús contextuales o popovers de estilo abiertos, cerrarlos únicamente
        if (featureContextMenu || sidebarContextMenu || selectionContextMenu || activeStylePopover || activeFeatureStylePopover) {
          setFeatureContextMenu(null);
          setSidebarContextMenu(null);
          setSelectionContextMenu(null);
          setActiveStylePopover(null);
          setActiveFeatureStylePopover(null);
          return;
        }

        // Nivel 2: Si hay modales abiertos, cerrarlos primero
        if (showSplitModal || showShapefileUploader || isS3ModalOpen || showReportModal || showAtlasModal) {
          setShowSplitModal(false);
          setShowShapefileUploader(false);
          setIsS3ModalOpen(false);
          setShowReportModal(false);
          setShowAtlasModal(false);
          return;
        }

        // Nivel 3: Cancelar acciones o herramientas activas
        handleCancelAllActions();
      }
    };
    window.addEventListener('keydown', handleGlobalEscape, true);
    document.addEventListener('keydown', handleGlobalEscape, true);
    return () => {
      window.removeEventListener('keydown', handleGlobalEscape, true);
      document.removeEventListener('keydown', handleGlobalEscape, true);
    };
  }, [
    featureContextMenu, sidebarContextMenu, selectionContextMenu,
    showSplitModal, showShapefileUploader, isS3ModalOpen, showReportModal, showAtlasModal,
    handleCancelAllActions
  ]);


  const capasGenericas = capasAdicionales.filter(c => !c.tipo_capa || c.tipo_capa === 'adicional' || c.tipo_capa === 'capa_adicional');
  const capasCantonales = capasAdicionales.filter(c => c.tipo_capa === 'limite_cantonal');
  const capasParroquiales = capasAdicionales.filter(c => c.tipo_capa === 'limite_parroquial');

  return (
    <div className="app-wrapper" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {isDragging && !showShapefileUploader && !showReportModal && (
        <div className="drag-overlay" style={{
          position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(59, 130, 246, 0.4)', zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          backdropFilter: 'blur(5px)', border: '4px dashed #3b82f6',
          pointerEvents: 'none'
        }}>
          <h1 style={{ color: 'white', textShadow: '0 2px 10px rgba(0,0,0,0.5)', fontSize: '2.5rem', pointerEvents: 'none' }}>
            Suelta tu archivo aquí (Ortofoto o ZIP)
          </h1>
        </div>
      )}

      {showSplitModal && splitDataResult && (
        <SplitPredioModal
          isOpen={showSplitModal}
          onClose={() => {
            setShowSplitModal(false);
            setSplitDataResult(null);
            setSplitTargetPredio(null);
          }}
          splitData={splitDataResult}
          onConfirmSplit={handleConfirmSplit}
          authToken={authToken}
          API_URL={API_URL}
        />
      )}

      {(isAddingPredio || editingPredio) && !isDrawingPredio && !isEditingPredioVertices && (
        <PredioForm
          initialData={editingPredio || tempPredioFormData}
          onSubmit={handleSavePredio}
          onCancel={() => { setIsAddingPredio(false); setEditingPredio(null); setTempPredioFormData(null); }}
          onStartDrawing={() => {
            startUnifiedPolygonDrawing('predio_form');
          }}
          onEditOnMap={handleStartEditVerticesOnMap}
        />
      )}

      {isEditingPredioVertices && (
        <div style={{
          position: 'absolute',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 1000,
          background: 'var(--bg-panel, #ffffff)',
          backdropFilter: 'blur(12px)',
          padding: '10px 22px',
          borderRadius: '30px',
          border: '1.5px solid #3b82f6',
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
          maxWidth: '96vw',
          overflowX: 'auto'
        }}>
          <span style={{ color: 'var(--text-main)', fontWeight: 'bold', fontSize: '13px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <MousePointer2 size={16} color="#3b82f6" />
            Arrastra los puntos azules para mover · arrastra un punto medio para insertar · clic derecho para eliminar ({editingVerticesPositions.length} puntos)
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={handleApplyVertexEditing}
              style={{
                background: '#10b981',
                color: '#ffffff',
                border: 'none',
                padding: '6px 16px',
                borderRadius: '20px',
                fontSize: '12px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)'
              }}
            >
              <Check size={14} /> Aplicar
            </button>
            <button
              type="button"
              onClick={handleCancelVertexEditing}
              style={{
                background: 'var(--bg-main)',
                color: 'var(--text-main)',
                border: '1px solid var(--card-border)',
                padding: '6px 14px',
                borderRadius: '20px',
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {isDrawingPredio && (
        <div style={{
          position: 'absolute',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 1005,
          background: 'var(--bg-panel)',
          backdropFilter: 'blur(12px)',
          padding: '8px 18px',
          borderRadius: '30px',
          border: '1.5px solid var(--accent-color)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          boxShadow: '0 8px 30px rgba(0,0,0,0.45)',
          maxWidth: '96vw',
          overflowX: 'auto'
        }}>
          <MousePointer2 size={16} color="var(--accent-color)" />
          <span style={{
            background: drawPolygonTarget === 'qgis' ? '#ede9fe' : drawPolygonTarget === 'free' ? '#e0f2fe' : '#dcfce7',
            color: drawPolygonTarget === 'qgis' ? '#6d28d9' : drawPolygonTarget === 'free' ? '#0369a1' : '#15803d',
            padding: '2px 8px',
            borderRadius: '999px',
            fontSize: '11px',
            fontWeight: 800,
            whiteSpace: 'nowrap',
            border: '1px solid rgba(0,0,0,0.08)'
          }}>
            {drawPolygonTarget === 'qgis' ? 'QGIS · Polígono' : drawPolygonTarget === 'free' ? 'Dibujo · Polígono' : 'Nuevo Predio'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{
              background: drawPoints.length === 0 ? '#f59e0b' : '#0284c7',
              color: '#ffffff',
              padding: '2px 8px',
              borderRadius: '6px',
              fontWeight: '800',
              fontSize: '11.5px',
              whiteSpace: 'nowrap',
              boxShadow: '0 2px 5px rgba(0,0,0,0.25)'
            }}>
              📍 Próximo Vértice: P{String(drawPoints.length + 1).padStart(2, '0')}
            </span>
            <span style={{ color: 'var(--text-main)', fontWeight: '600', fontSize: '12px', whiteSpace: 'nowrap' }}>
              {drawPoints.length === 0 ? '(Vértice de Inicio)' : `(${drawPoints.length} vértice${drawPoints.length > 1 ? 's construidos' : ' construido'})`}
            </span>
          </div>

          <button
            type="button"
            style={{
              padding: '6px 14px',
              fontSize: '12px',
              borderRadius: '20px',
              background: '#10b981',
              color: 'white',
              border: 'none',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontWeight: '700',
              whiteSpace: 'nowrap',
              boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)'
            }}
            onClick={handleCaptureGPSVertex}
            title="Registrar mi ubicación física GPS actual como vértice"
          >
            <MapPin size={14} /> Vértice GPS {userAccuracy ? `(±${userAccuracy.toFixed(0)}m)` : ''}
          </button>

          <button
            type="button"
            disabled={drawPoints.length === 0 && drawPointsUndoRef.current.length === 0}
            style={{
              padding: '6px 11px',
              fontSize: '12px',
              borderRadius: '20px',
              background: 'rgba(255, 255, 255, 0.1)',
              color: 'var(--text-main)',
              border: '1px solid var(--card-border)',
              cursor: (drawPoints.length > 0 || drawPointsUndoRef.current.length > 0) ? 'pointer' : 'not-allowed',
              opacity: (drawPoints.length > 0 || drawPointsUndoRef.current.length > 0) ? 1 : 0.45,
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              whiteSpace: 'nowrap'
            }}
            onClick={handleUndoDrawPoint}
            title="Deshacer último vértice o movimiento (Ctrl+Z)"
          >
            <RotateCw size={13} style={{ transform: 'scaleX(-1)' }} /> Deshacer
          </button>

          <button
            type="button"
            disabled={drawPointsRedoRef.current.length === 0}
            style={{
              padding: '6px 10px',
              fontSize: '12px',
              borderRadius: '20px',
              background: 'rgba(255, 255, 255, 0.1)',
              color: 'var(--text-main)',
              border: '1px solid var(--card-border)',
              cursor: drawPointsRedoRef.current.length > 0 ? 'pointer' : 'not-allowed',
              opacity: drawPointsRedoRef.current.length > 0 ? 1 : 0.45,
              display: 'flex',
              alignItems: 'center',
              whiteSpace: 'nowrap'
            }}
            onClick={handleRedoDrawPoint}
            title="Rehacer vértice (Ctrl+Y)"
          >
            <RotateCw size={13} />
          </button>

          {drawPolygonTarget === 'predio' && (
            <button
              type="button"
              style={{
                padding: '6px 11px',
                fontSize: '12px',
                borderRadius: '20px',
                background: 'rgba(37, 99, 235, 0.12)',
                color: 'var(--accent-color)',
                border: '1px solid rgba(37, 99, 235, 0.3)',
                cursor: 'pointer',
                fontWeight: 700,
                whiteSpace: 'nowrap'
              }}
              onClick={() => {
                setIsDrawingPredio(false);
                setIsSnapped(false);
                setDrawPoints([]);
                drawPointsUndoRef.current = [];
                drawPointsRedoRef.current = [];
                setMousePos(null);
                setIsAddingPredio(true);
              }}
              title="Ingresar coordenadas UTM manualmente en el formulario"
            >
              Ficha Manual
            </button>
          )}

          <button
            type="button"
            disabled={drawPoints.length < 3}
            style={{
              padding: '6px 15px',
              fontSize: '12px',
              borderRadius: '20px',
              background: drawPoints.length >= 3 ? 'var(--accent-color)' : 'rgba(100, 116, 139, 0.3)',
              color: 'white',
              border: 'none',
              cursor: drawPoints.length >= 3 ? 'pointer' : 'not-allowed',
              fontWeight: 'bold',
              whiteSpace: 'nowrap'
            }}
            onClick={() => handleFinishDrawing(drawPoints)}
          >
            Finalizar ({drawPoints.length})
          </button>
          <button
            type="button"
            className="btn-cancel"
            style={{ padding: '6px 14px', fontSize: '12px', borderRadius: '20px', whiteSpace: 'nowrap' }}
            onClick={() => {
              const prevTarget = drawPolygonTarget;
              setIsDrawingPredio(false);
              setIsSnapped(false);
              setDrawPoints([]);
              drawPointsUndoRef.current = [];
              drawPointsRedoRef.current = [];
              setMousePos(null);
              if (prevTarget === 'predio_form') {
                setIsAddingPredio(true);
              }
            }}
          >
            Cancelar
          </button>
        </div>
      )}

      <div className="ui-overlay" style={{ pointerEvents: 'none' }}>
        <SidebarContextMenu
          sidebarContextMenu={sidebarContextMenu}
          onClose={() => setSidebarContextMenu(null)}
          handleShowAllVectorLayers={handleShowAllVectorLayers}
          handleHideAllVectorLayers={handleHideAllVectorLayers}
          prediosData={prediosData}
          showPredios={showPredios}
          setShowPredios={setShowPredios}
          zoomToVectorLayer={zoomToVectorLayer}
          setActiveTableData={setActiveTableData}
          fetchMapData={fetchMapData}
          showError={showError}
          showSuccess={showSuccess}
          capasAdicionales={capasAdicionales}
          handleShowAllCapasAdicionales={handleShowAllCapasAdicionales}
          handleHideAllCapasAdicionales={handleHideAllCapasAdicionales}
          setShowShapefileUploader={setShowShapefileUploader}
          fetchCapasAdicionales={fetchCapasAdicionales}
          temporalLayers={temporalLayers}
          handleShowAllTemporalLayers={handleShowAllTemporalLayers}
          handleHideAllTemporalLayers={handleHideAllTemporalLayers}
          handleDeleteAllTemporalLayers={handleDeleteAllTemporalLayers}
          handleZoomToTemporalLayer={handleZoomToTemporalLayer}
          setAtlasInitialIndex={setAtlasInitialIndex}
          setAtlasFileName={setAtlasFileName}
          setImportedShapes={setImportedShapes}
          setShowAtlasModal={setShowAtlasModal}
          handlePrintTransientLayerOrFeature={handlePrintTransientLayerOrFeature}
          deleteTemporalLayer={deleteTemporalLayer}
          setTemporalLayers={setTemporalLayers}
          geoJsonCacheAdicionales={geoJsonCacheAdicionales}
          setGeoJsonCacheAdicionales={setGeoJsonCacheAdicionales}
          lineasData={lineasData}
          verticesData={verticesData}
          handleExportLayerToAtlas={handleExportLayerToAtlas}
          handleDeleteCapaAdicional={handleDeleteCapaAdicional}
          API_URL={API_URL}
          authToken={authToken}
        />

        <FeatureContextMenuComponent
          context={featureContextMenu}
          hiddenFeatureIds={hiddenFeatureIds}
          onClose={() => setFeatureContextMenu(null)}
          onAction={(action, feature) => {
            if (action === 'zoom') {
              zoomToFeature(feature);
            } else if (action === 'custom_style') {
              const feat = feature?.feature || feature || featureContextMenu?.feature;
              const p = feat?.properties || {};
              const featId = featureContextMenu?.featureId ?? p.id ?? feat?.id;
              const tabla = featureContextMenu?.layerType || feature?.layerType;
              const name = getFeatureDisplayName(feat, featureContextMenu?.featureIndex || 0);
              setActiveFeatureStylePopover({
                id: featId,
                capa: tabla,
                name: name
              });
            } else if (action === 'table_layer') {
              if (featureContextMenu?.layerType) {
                const feat = featureContextMenu.feature;
                const p = feat?.properties || {};
                const featId = p.id ?? feat?.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL;
                if (featId) setSelectedPredioId(featId);
                const tabla = featureContextMenu.layerType;
                if (!geoJsonCacheAdicionales[tabla]) {
                  fetch(`${API_URL}/api/gis/capa-adicional/${tabla}`, {
                    headers: { 'Authorization': `Bearer ${authToken}` }
                  })
                    .then(r => r.json())
                    .then(data => {
                      if (data && data.features) {
                        setGeoJsonCacheAdicionales(prev => ({ ...prev, [tabla]: data }));
                      }
                    })
                    .catch(err => console.error("Error al precargar capa para tabla de atributos:", err));
                }
                setActiveTableData(tabla);
              }
            } else if (action === 'popup') {
              if (featureContextMenu?.layer && featureContextMenu.layer.openPopup) {
                ensurePredioPopup(featureContextMenu.layer, featureContextMenu.feature);
                featureContextMenu.layer.openPopup();
              }
            } else if (action === 'atlas_single') {
              handleExportSingleFeatureToAtlas(
                feature,
                featureContextMenu?.featureIndex || 0,
                featureContextMenu?.layerName || ''
              );
            } else if (action === 'atlas_layer_at_index') {
              const targetIdx = featureContextMenu?.featureIndex || 0;
              if (featureContextMenu?.temporalLayerId) {
                const tempCapa = temporalLayers.find(c => c.id === featureContextMenu.temporalLayerId);
                if (tempCapa && tempCapa.geojson) {
                  setAtlasInitialIndex(targetIdx);
                  setAtlasFileName(tempCapa.name || "Capa Temporal");
                  setImportedShapes(tempCapa.geojson);
                  setShowAtlasModal(true);
                }
              } else {
                const tabla = featureContextMenu?.layerType || feature?.layerType;
                const capaObj = capasAdicionales.find(c => c.tabla_db === tabla);
                handleExportLayerToAtlas(tabla, capaObj?.nombre_capa || tabla, targetIdx);
              }
            } else if (action === 'atlas') {
              const tabla = feature?.layerType || featureContextMenu?.layerType;
              const capaObj = capasAdicionales.find(c => c.tabla_db === tabla);
              let geojsonData = geoJsonCacheAdicionales[tabla];
              if (geojsonData && geojsonData.features && geojsonData.features.length > 0) {
                setAtlasInitialIndex(0);
                setImportedShapes(geojsonData);
                setAtlasFileName(capaObj?.nombre_capa || tabla || "Capa Adicional");
                setShowAtlasModal(true);
              } else if (tabla) {
                Swal.fire({
                  title: 'Cargando Capa...',
                  text: 'Descargando geometrías para el Asistente Atlas...',
                  allowOutsideClick: false,
                  didOpen: () => Swal.showLoading()
                });
                fetch(`${API_URL}/api/gis/capa-adicional/${tabla}`, {
                  headers: { 'Authorization': `Bearer ${authToken}` }
                })
                  .then(r => r.json())
                  .then(data => {
                    Swal.close();
                    if (data && data.features && data.features.length > 0) {
                      setGeoJsonCacheAdicionales(prev => ({ ...prev, [tabla]: data }));
                      setAtlasInitialIndex(0);
                      setImportedShapes(data);
                      setAtlasFileName(capaObj?.nombre_capa || tabla || "Capa Adicional");
                      setShowAtlasModal(true);
                    } else {
                      showError('No se encontraron elementos en esta capa.');
                    }
                  })
                  .catch(err => {
                    Swal.close();
                    console.error(err);
                    showError('Error al conectar con el servidor.');
                  });
              }
            } else if (action === 'table') {
              const p = feature.properties || {};
              const featId = p.id ?? feature.id ?? p.cod_catastral;
              if (featId) setSelectedPredioId(featId);
              setActiveTableData('predios');
            } else if (action === 'split') {
              setIsSplittingPredio(true);
              setSplitTargetPredio(feature);
              setIsMeasuring(false);
              setIsAddingPredio(false);
              setIsDrawingPredio(false);
              setZoomMode(null);
            } else if (action === 'edit') {
              const p = feature?.properties || {};
              const featId = p.id ?? feature?.id ?? p.predio_id ?? p.OBJECTID ?? p.gid ?? p.fid;
              const featCod = p.cod_catastral || p.codigo || '';
              const featNombre = p.nombre_posesionario || (p.sector && p.sector.includes(' ') && !p.sector.toUpperCase().startsWith('SECTOR') ? p.sector : '') || '';
              const featCedula = p.cedula || p.cedula_posesionario || '';
              setIsAddingPredio(false);
              setTempPredioFormData(null);
              setEditingPredio({
                id: featId,
                predio_id: featId,
                posesionario_id: p.posesionario_id || null,
                cod_catastral: featCod,
                cedula: featCedula,
                nombre_posesionario: featNombre,
                empresa_id: p.empresa_id,
                proyecto_id: p.proyecto_id,
                sector: p.sector || '',
                parroquia: p.parroquia || '',
                geom_geojson: feature?.geometry ? JSON.stringify(feature.geometry, null, 2) : '',
                isOffline: p.isOffline,
                offline_id: p.offline_id || featId
              });
            } else if (action === 'hide') {
              const featProps = feature.properties || {};
              const featId = featProps.id ?? feature.id ?? featProps.OBJECTID ?? featProps.objectid ?? featProps.ObjectId ?? featProps.gid ?? featProps.fid ?? featProps.FID ?? featProps.cod_catastral ?? featProps.COD_CATASTRAL ?? featProps.codigo_dpa;
              if (featId !== undefined && featId !== null) {
                setHiddenFeatureIds(prev => prev.includes(featId) ? prev.filter(x => x !== featId) : [...prev, featId]);
              }
            } else if (action === 'report_linderacion') {
              const isGenericOrTemp = featureContextMenu?.type === 'generico' || Boolean(featureContextMenu?.temporalLayerId);
              const cod = feature.properties?.cod_catastral || feature.properties?.codigo;
              const existsInPredios = cod && (prediosData?.features || []).some(f => (f.properties?.cod_catastral || f.properties?.codigo) === cod);

              if (isGenericOrTemp || !existsInPredios) {
                let allLayerFeatures = [feature];
                let targetIdx = 0;
                const lName = featureContextMenu?.layerName || 'Capa Adicional';
                if (featureContextMenu?.temporalLayerId) {
                  const tCapa = temporalLayers.find(c => c.id === featureContextMenu.temporalLayerId);
                  if (tCapa?.geojson?.features?.length > 0) {
                    allLayerFeatures = tCapa.geojson.features;
                    targetIdx = featureContextMenu.featureIndex || 0;
                  }
                } else if (featureContextMenu?.layerType && geoJsonCacheAdicionales[featureContextMenu.layerType]?.features?.length > 0) {
                  allLayerFeatures = geoJsonCacheAdicionales[featureContextMenu.layerType].features;
                  targetIdx = featureContextMenu.featureIndex || 0;
                }
                handlePrintTransientLayerOrFeature(allLayerFeatures, targetIdx, lName, false);
              } else {
                setReporteLinderacionCode(cod || feature.properties?.id);
              }
            } else if (action === 'export') {
              proj4.defs("EPSG:32717", "+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs");
              const featProps = feature.properties || {};
              const featId = featProps.id ?? feature.id ?? 'item';
              let expName = featProps.nombre || featProps.parroquia || featProps.canton || featProps.nombre_posesionario || featProps.cod_catastral || `poligono_${featId}`;
              const cleanName = String(expName).trim().replace(/[^a-zA-Z0-9_-]/g, '_');

              const relatedLines = (lineasData?.features || []).filter(f => f.properties?.predio_id === featProps.id);
              const relatedPoints = (verticesData?.features || []).filter(f => f.properties?.predio_id === featProps.id);

              const transformCoords = (coords) => {
                if (Array.isArray(coords) && typeof coords[0] === 'number') {
                  return proj4('EPSG:4326', 'EPSG:32717', coords);
                }
                return coords.map(c => transformCoords(c));
              };

              const featuresToExport = [feature, ...relatedLines, ...relatedPoints].map(f => {
                const sanitized = { ...f, properties: { ...f.properties } };
                if (sanitized.properties) {
                  Object.keys(sanitized.properties).forEach(k => {
                    let val = sanitized.properties[k];
                    if (val === null || val === undefined) val = '';
                    else if (typeof val === 'object') val = JSON.stringify(val);
                    sanitized.properties[k] = val;
                  });
                }
                if (sanitized.geometry && sanitized.geometry.coordinates) {
                  sanitized.geometry = {
                    ...sanitized.geometry,
                    coordinates: transformCoords(sanitized.geometry.coordinates)
                  };
                }
                return sanitized;
              });

              const singleGeoJSON = {
                type: 'FeatureCollection',
                features: featuresToExport
              };

              const prj32717 = 'PROJCS["WGS_1984_UTM_Zone_17S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-81.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

              const options = {
                outputType: 'blob',
                compression: 'STORE',
                prj: prj32717,
                types: {
                  point: `${cleanName}_punto`,
                  multipoint: `${cleanName}_punto`,
                  line: `${cleanName}_linea`,
                  multiline: `${cleanName}_linea`,
                  linestring: `${cleanName}_linea`,
                  multilinestring: `${cleanName}_linea`,
                  polygon: `${cleanName}_poligono`,
                  multipolygon: `${cleanName}_poligono`
                }
              };

              Promise.resolve(shpwrite.zip(singleGeoJSON, options)).then(content => {
                if (content && typeof content.generateAsync === 'function') return content.generateAsync({ type: 'blob', compression: 'STORE' });
                if (content && typeof content.generate === 'function') return content.generate({ type: 'blob', compression: 'STORE' });
                return content;
              }).then(blob => {
                const finalBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'application/zip' });
                const url = URL.createObjectURL(finalBlob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${cleanName}.zip`;
                a.click();
                URL.revokeObjectURL(url);
                showSuccess(`Shapefile ${cleanName}.zip descargado`);
              }).catch(err => {
                console.error("SHP Export Error:", err);
                showError("Error al exportar: " + err.message);
              });
              return;
            } else if (action === 'delete') {
              if (feature.properties?.cod_catastral || featureContextMenu?.type !== 'generico') {
                handleDeletePredio(feature.properties.id, feature.properties.isOffline);
              } else {
                const featId = feature.properties?.id ?? feature.id;
                const featName = getFeatureDisplayName(feature, featureContextMenu?.featureIndex || 0);
                Swal.fire({
                  title: '¿Eliminar elemento?',
                  text: `¿Estás seguro de que deseas eliminar "${featName}" de esta capa?`,
                  icon: 'warning',
                  showCancelButton: true,
                  confirmButtonColor: '#ef4444',
                  cancelButtonColor: '#64748b',
                  confirmButtonText: 'Sí, eliminar',
                  cancelButtonText: 'Cancelar'
                }).then(async (result) => {
                  if (result.isConfirmed) {
                    try {
                      if (featId) {
                        const res = await fetch(`${API_URL}/api/gis/elemento-adicional/${featId}`, {
                          method: 'DELETE',
                          headers: { 'Authorization': `Bearer ${authToken}` }
                        });
                        if (res.ok) {
                          showSuccess(`"${featName}" eliminado correctamente`);
                        }
                      }
                      const tabla = featureContextMenu?.layerType;
                      if (tabla && geoJsonCacheAdicionales[tabla]) {
                        setGeoJsonCacheAdicionales(prev => ({
                          ...prev,
                          [tabla]: {
                            ...prev[tabla],
                            features: (prev[tabla].features || []).filter(f => (f.properties?.id ?? f.id) !== featId)
                          }
                        }));
                      }
                    } catch (e) {
                      console.error(e);
                    }
                  }
                });
              }
            }
          }}
        />

        {/* WIDGET DE ESTADO OFFLINE & SINCRONIZACIÓN */}
        <div style={{
          position: 'absolute',
          top: '20px',
          left: '20px',
          zIndex: 1000,
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          background: 'var(--bg-panel)',
          border: '1px solid var(--card-border)',
          borderRadius: '30px',
          padding: '6px 14px',
          boxShadow: '0 4px 15px rgba(0,0,0,0.25)',
          backdropFilter: 'blur(10px)',
          fontSize: '12px',
          color: 'var(--text-main)',
          userSelect: 'none'
        }}>
          <div style={{
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            backgroundColor: isOnline ? '#10b981' : '#f59e0b',
            boxShadow: `0 0 8px ${isOnline ? '#10b981' : '#f59e0b'}`
          }} />
          <span style={{ fontWeight: '600' }}>
            {isOnline ? 'En Línea' : 'Modo Campo Offline'}
          </span>

          {offlineCount > 0 && (
            <span style={{
              background: '#fef3c7',
              color: '#b45309',
              padding: '2px 8px',
              borderRadius: '12px',
              fontWeight: '700',
              fontSize: '11px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px'
            }}>
              💾 {offlineCount} local{offlineCount > 1 ? 'es' : ''}
            </span>
          )}

          {offlineCount > 0 && isOnline && (
            <button
              onClick={() => syncOfflineData(true)}
              disabled={isSyncing}
              style={{
                marginLeft: '4px',
                padding: '4px 10px',
                borderRadius: '15px',
                border: 'none',
                background: '#10b981',
                color: 'white',
                fontSize: '11px',
                fontWeight: 'bold',
                cursor: isSyncing ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
              title="Subir predios guardados localmente a la base de datos central"
            >
              {isSyncing ? <Loader2 size={12} className="spin" /> : <UploadCloud size={12} />}
              {isSyncing ? 'Subiendo...' : `Subir (${offlineCount})`}
            </button>
          )}
        </div>

        {!isSidebarOpen && (
          <button
            onClick={() => setIsSidebarOpen(true)}
            style={{
              pointerEvents: 'auto',
              position: 'absolute',
              top: '20px',
              right: '20px',
              zIndex: 1000,
              background: 'var(--bg-panel)',
              border: '1px solid var(--card-border)',
              color: 'var(--text-main)',
              padding: '10px',
              borderRadius: '8px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(10px)',
              boxShadow: '0 4px 6px rgba(0,0,0,0.3)'
            }}
            title="Mostrar panel de Capas"
          >
            <Layers size={20} />
            <span style={{ marginLeft: '8px', fontWeight: 'bold', fontSize: '14px' }}>Capas</span>
          </button>
        )}

        {/* PREMIUM FLOATING TOOLBAR DOCK */}
        <div className="floating-dock">
          <button
            onClick={() => { setIsMeasuring(false); setIsDrawingPredio(false); setIsSnapped(false); setIsAddingPredio(false); setZoomMode(null); }}
            className={`dock-button navegar ${(!isMeasuring && !isAddingPredio && !isDrawingPredio && !zoomMode) ? 'active' : ''}`}
            title="Navegar por el mapa (Modo estándar)"
          >
            <MousePointer2 size={18} /> <span className="dock-button-text">Navegar</span>
          </button>

          <div className="dock-divider"></div>

          <button
            onClick={() => {
              setZoomMode(zoomMode === 'in' ? null : 'in');
              setIsMeasuring(false); setIsDrawingPredio(false); setIsSnapped(false); setIsAddingPredio(false);
            }}
            className={`dock-button ${zoomMode === 'in' ? 'active' : ''}`}
            title="Acercar (Zoom In - Haga clic o dibuje un recuadro)"
          >
            <ZoomIn size={18} />
          </button>
          <button
            onClick={() => {
              setZoomMode(zoomMode === 'out' ? null : 'out');
              setIsMeasuring(false); setIsDrawingPredio(false); setIsSnapped(false); setIsAddingPredio(false);
            }}
            className={`dock-button ${zoomMode === 'out' ? 'active' : ''}`}
            title="Alejar (Zoom Out - Haga clic)"
          >
            <ZoomOut size={18} />
          </button>

          <div className="dock-divider"></div>

          {can('crear_predio') && (<>
          <button
            onClick={() => {
              startUnifiedPolygonDrawing('predio');
              setToastMsg({
                type: 'info',
                title: 'Dibujo de Predio Activo',
                message: 'Haz clic en el mapa para marcar los vértices (Ctrl+Z para deshacer). Doble clic o Enter para finalizar.'
              });
            }}
            className={`dock-button agregar ${(isAddingPredio || (isDrawingPredio && drawPolygonTarget !== 'free')) ? 'active' : ''}`}
            title="Dibujar predio en el mapa (Doble clic o Enter para finalizar y abrir formulario)"
          >
            <Plus size={18} /> <span className="dock-button-text">Agregar Predio</span>
          </button>

          <button
            onClick={() => handleGeneratePredioAtPoint(null, 20)}
            className="dock-button"
            title="Crear un predio base (20x20m) en mi posición satelital GPS actual"
            style={{ color: '#10b981' }}
          >
            <MapPin size={18} /> <span className="dock-button-text">Predio GPS</span>
          </button>
          </>)}

          <div className="dock-divider"></div>

          {can('fraccionar_predio') && (<>
          <button
            onClick={handleStartFraccionamiento}
            className={`dock-button fraccionar ${isSplittingPredio ? 'active' : ''}`}
            title="Fraccionar / Desmembrar Lote (Seleccione un lote en el mapa)"
          >
            <Scissors size={18} /> <span className="dock-button-text">Fraccionar</span>
          </button>
          </>)}

          <div className="dock-divider"></div>

          {/* Boton Lapiz Amarillo: Conmutar Edicion tipo QGIS */}
          {can('edicion_qgis') && (<>
          <button
            onClick={() => {
              const nextState = !isQgisEditing;
              if (!nextState) {
                requestSetQgisEditing(false);
                return;
              }
              setIsQgisEditing(nextState);
              if (nextState && qgisPrediosPolygons.length === 0 && qgisLinderosLines.length === 0 && qgisTextoFeatures.length === 0 && temporalLayers.length > 0) {
                const activeFcs = temporalLayers.filter(l => activeTemporalLayers[l.id] && l.geojson);
                if (activeFcs.length > 0) {
                  const classified = classifyGeoJsonGeometries(activeFcs.map(l => l.geojson));
                  if (classified.lines.length > 0) setQgisLinderosLines(classified.lines);
                  if (classified.texts.length > 0) setQgisTextoFeatures(classified.texts);
                  if (classified.polygons.length > 0 && classified.polygons.length <= 150) {
                    setQgisPrediosPolygons(classified.polygons);
                  }
                  setToastMsg({ type: 'info', title: 'Edición QGIS', message: 'Capas temporales cargadas en el editor de Linderos.' });
                }
              }
            }}
            className={`dock-button ${isQgisEditing ? 'active' : ''}`}
            style={{
              color: isQgisEditing ? '#eab308' : 'inherit',
              borderBottom: isQgisEditing ? '2.5px solid #eab308' : 'none'
            }}
            title={isQgisEditing ? "Pausar Edición QGIS (Bloquear geometrías)" : "Conmutar Edición tipo QGIS (Linderos, Textos y Vértices)"}
          >
            <Edit3 size={18} /> <span className="dock-button-text">Edición</span>
          </button>
          </>)}

          <div className="dock-divider"></div>

          <button
            onClick={() => { setIsMeasuring(!isMeasuring); setIsAddingPredio(false); setIsDrawingPredio(false); setIsSnapped(false); setMeasurePoints([]); setMousePos(null); }}
            className={`dock-button medir ${isMeasuring ? 'active' : ''}`}
            title="Medir distancias en el mapa"
          >
            <Ruler size={18} /> <span className="dock-button-text">Medir</span>
          </button>

          <div className="dock-divider"></div>

          <button
            onClick={() => {
              if (map) {
                // Alternar rastreo
                if (window.isTrackingLocation) {
                  map.stopLocate();
                  window.isTrackingLocation = false;
                  setUserLocation(null);
                  window.hasShownLocationToast = false;
                  setToastMsg({ type: 'info', title: 'Rastreo Detenido', message: 'Se ha detenido el seguimiento de tu ubicación.' });
                } else {
                  window.isFirstLocationFound = false; // Reset flag
                  map.locate({ setView: false, maxZoom: 18, enableHighAccuracy: true, watch: true });
                  window.isTrackingLocation = true;
                }
              }
            }}
            className={`dock-button ubicacion ${userLocation ? 'active' : ''}`}
            title="Mi Ubicación GPS (Rastreo en tiempo real)"
          >
            <Navigation size={18} /> <span className="dock-button-text">Mi Ubicación</span>
          </button>

          <div className="dock-divider"></div>

          <button
            onClick={handleCancelAllActions}
            className={`dock-button cancelar-esc ${hasActiveAction ? 'active-warning' : ''}`}
            title="Cancelar cualquier acción o herramienta activa (Tecla Esc)"
            style={{
              border: hasActiveAction ? '1px solid #ef4444' : '1px solid rgba(239, 68, 68, 0.3)',
              color: hasActiveAction ? '#ffffff' : '#f87171',
              background: hasActiveAction ? '#ef4444' : 'rgba(239, 68, 68, 0.1)',
              fontWeight: '700'
            }}
          >
            <X size={18} /> <span className="dock-button-text">Esc</span>
          </button>
        </div>



        <S3BrowserModal
          isOpen={isS3ModalOpen}
          onClose={() => setIsS3ModalOpen(false)}
          onSelect={handleS3FileSelect}
          authToken={authToken}
        />

        {/* INFO WINDOW PARA LA REGLA */}
        {isMeasuring && (
          <div style={{
            position: 'absolute', bottom: '100px', left: '50%', transform: 'translateX(-50%)', zIndex: 1000, pointerEvents: 'auto',
            background: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(10px)', border: '1px solid #f59e0b', borderRadius: '12px', padding: '12px 20px', textAlign: 'center', boxShadow: '0 10px 25px rgba(0,0,0,0.5)'
          }}>
            <div style={{ color: '#cbd5e1', fontSize: '0.85rem', marginBottom: '5px' }}>Distancia Total</div>
            <div style={{ color: '#fbbf24', fontSize: '1.5rem', fontWeight: 'bold' }}>{displayDistance.toFixed(2)} m</div>
            <div style={{ color: '#64748b', fontSize: '0.75rem', marginTop: '5px' }}>(Clic derecho en el mapa para limpiar)</div>
          </div>
        )}

        <GeoportalSidebar
          can={can}
          isSidebarOpen={isSidebarOpen}
          setIsSidebarOpen={setIsSidebarOpen}
          collapsedCategories={collapsedCategories}
          toggleCategory={toggleCategory}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          handleSearch={handleSearch}
          setSearchResults={setSearchResults}
          handleProcesarClick={handleProcesarClick}
          shapefileInputRef={shapefileInputRef}
          handleImportShapefile={handleImportShapefile}
          setShowShapefileUploader={setShowShapefileUploader}
          importedShapes={importedShapes}
          atlasFileName={atlasFileName}
          setShowAtlasModal={setShowAtlasModal}
          showImportedShapes={showImportedShapes}
          setShowImportedShapes={setShowImportedShapes}
          handleCancelTempShapes={handleCancelTempShapes}
          handleExportAll={handleExportAll}
          handleCatalogarMasivo={handleCatalogarMasivo}
          fechaHistorica={fechaHistorica}
          setFechaHistorica={setFechaHistorica}
          selectedYear={selectedYear}
          setSelectedYear={setSelectedYear}
          prediosData={prediosData}
          setPrediosData={setPrediosData}
          fetchMapData={fetchMapData}
          activeEmpresa={activeEmpresa}
          activeProyecto={activeProyecto}
          API_URL={API_URL}
          authToken={authToken}
          setSidebarContextMenu={setSidebarContextMenu}
          showPredios={showPredios}
          togglePredios={togglePredios}
          expandedPredios={expandedPredios}
          setExpandedPredios={setExpandedPredios}
          showLineas={showLineas}
          toggleLineas={toggleLineas}
          showVertices={showVertices}
          toggleVertices={toggleVertices}
          showReferenciasSql={showReferenciasSql}
          toggleReferenciasSql={toggleReferenciasSql}
          referenciasSqlData={referenciasSqlData}
          loadingReferenciasSql={loadingReferenciasSql}
          isQgisEditing={isQgisEditing}
          setIsQgisEditing={requestSetQgisEditing}
          showLocalLinderos={showLocalLinderos}
          setShowLocalLinderos={setShowLocalLinderos}
          showLocalTexts={showLocalTexts}
          setShowLocalTexts={setShowLocalTexts}
          qgisLinderosLines={qgisLinderosLines}
          qgisTextoFeatures={qgisTextoFeatures}
          onUploadTextShape={handleUploadTextShapefile}
          showLocalLinderosTable={showLocalLinderosTable}
          setShowLocalLinderosTable={setShowLocalLinderosTable}
          predioViewTab={predioViewTab}
          setPredioViewTab={setPredioViewTab}
          availableSectors={availableSectors}
          disabledSectors={disabledSectors}
          setDisabledSectors={setDisabledSectors}
          colorBySector={colorBySector}
          setColorBySector={setColorBySector}
          expandedSectors={expandedSectors}
          setExpandedSectors={setExpandedSectors}
          filteredAvailableSectors={filteredAvailableSectors}
          sectorSearchTerm={sectorSearchTerm}
          setSectorSearchTerm={setSectorSearchTerm}
          prediosBySector={prediosBySector}
          searchResults={searchResults}
          visibleCounts={visibleCounts}
          setVisibleCounts={setVisibleCounts}
          handleSectorColorChange={handleSectorColorChange}
          zoomToSector={zoomToSector}
          toggleSectorVisibility={toggleSectorVisibility}
          hiddenFeatureIds={hiddenFeatureIds}
          setHiddenFeatureIds={setHiddenFeatureIds}
          listDisplayMode={listDisplayMode}
          setListDisplayMode={setListDisplayMode}
          zoomToFeature={zoomToFeature}
          setFeatureContextMenu={setFeatureContextMenu}
          setEditingPredio={setEditingPredio}
          selectedSectorFilter={selectedSectorFilter}
          setSelectedSectorFilter={setSelectedSectorFilter}
          loadingPredios={loadingPredios}
          capasGenericas={capasGenericas}
          capasCantonales={capasCantonales}
          capasParroquiales={capasParroquiales}
          setShapefileInitialType={setShapefileInitialType}
          activeCapasAdicionales={activeCapasAdicionales}
          expandedCapasAdicionales={expandedCapasAdicionales}
          layerStyles={layerStyles}
          activeStylePopover={activeStylePopover}
          setActiveStylePopover={setActiveStylePopover}
          activeFeatureStylePopover={activeFeatureStylePopover}
          setActiveFeatureStylePopover={setActiveFeatureStylePopover}
          toggleExpandCapaAdicional={toggleExpandCapaAdicional}
          toggleCapaAdicional={toggleCapaAdicional}
          handleUpdateLayerStyle={handleUpdateLayerStyle}
          geoJsonCacheAdicionales={geoJsonCacheAdicionales}
          selectedPredioId={selectedPredioId}
          setSelectedPredioId={setSelectedPredioId}
          getFeatureCustomStyle={getFeatureCustomStyle}
          handleUpdateFeatureStyle={handleUpdateFeatureStyle}
          handleResetFeatureStyle={handleResetFeatureStyle}
          handleExportSingleFeatureToAtlas={handleExportSingleFeatureToAtlas}
          temporalLayers={temporalLayers}
          activeTemporalLayers={activeTemporalLayers}
          setActiveTemporalLayers={setActiveTemporalLayers}
          deleteTemporalLayer={deleteTemporalLayer}
          setTemporalLayers={setTemporalLayers}
          baseMap={baseMap}
          setBaseMap={setBaseMap}
          theme={theme}
          showCartoLabels={showCartoLabels}
          setShowCartoLabels={setShowCartoLabels}
          showMasterOrthophoto={showMasterOrthophoto}
          setShowMasterOrthophoto={setShowMasterOrthophoto}
          ortofotoOpacity={ortofotoOpacity}
          setOrtofotoOpacity={setOrtofotoOpacity}
          catalogData={catalogData}
          individualOrthophotos={individualOrthophotos}
          toggleIndividualOrthophoto={toggleIndividualOrthophoto}
          deleteOrthophoto={deleteOrthophoto}
          zoomToOrtofoto={zoomToOrtofoto}
          showFootprints={showFootprints}
          setShowFootprints={setShowFootprints}
        />
      </div>

      <MapContainer
        center={defaultCenter}
        zoom={defaultZoom}
        zoomSnap={0}
        maxZoom={32}
        preferCanvas={true}
        ref={setMap}
        className={`map-container ${isMeasuring ? 'measuring-active' : ''} ${isMapActionActive ? 'map-action-active' : ''}`}
        zoomControl={false}
      >
        <MeasureTool
          isMeasuring={isMeasuring}
          measurePoints={measurePoints}
          setMeasurePoints={setMeasurePoints}
          setMousePos={setMousePos}
        />

        {/* Editor Vectorial de Linderos y Textos con txtangle tipo QGIS */}
        {(isQgisEditing || qgisLinderosLines.length > 0 || qgisTextoFeatures.length > 0 || qgisPrediosPolygons.length > 0 || showLocalLinderosTable) && (
          <QgisLinderosEditor
            isEditing={isQgisEditing}
            hideFloatingBar={isDrawingPredio}
            onStartUnifiedPolygonDraw={() => startUnifiedPolygonDrawing('qgis')}
            onOpenServerLayersPicker={handleOpenQgisServerLayersPicker}
            onToggleEditing={() => requestSetQgisEditing(!isQgisEditing)}
            onCloseBar={() => requestSetQgisEditing(false)}
            onSaveLayer={saveQgisLocalLayer}
            linderosLines={qgisLinderosLines}
            onUpdateLines={setQgisLinderosLines}
            textoFeatures={qgisTextoFeatures}
            onUpdateTexts={setQgisTextoFeatures}
            prediosPolygons={qgisPrediosPolygons}
            onUpdatePredios={setQgisPrediosPolygons}
            onActiveToolChange={(tool) => { qgisVertexToolActiveRef.current = tool === 'edit_vertex'; }}
            layerName={qgisActiveLayerName}
            showLinderos={showLocalLinderos}
            showTexts={showLocalTexts}
            externalShowTable={showLocalLinderosTable}
            setExternalShowTable={setShowLocalLinderosTable}
            onOpenAtlas={() => {
              let targetPolygons = [...qgisPrediosPolygons];
              // Fallback 1: predio seleccionado actualmente en el mapa oficial
              if (targetPolygons.length === 0 && selectedPredioId && prediosData?.features) {
                const match = prediosData.features.find(f => String(f.properties?.id) === String(selectedPredioId));
                if (match) targetPolygons = [match];
              }
              // Fallback 2: capas temporales activas
              if (targetPolygons.length === 0 && temporalLayers.length > 0) {
                temporalLayers.forEach(tl => {
                  if (activeTemporalLayers[tl.id] && tl.geojson?.features) {
                    const polys = tl.geojson.features.filter(f => f.geometry?.type?.includes('Polygon'));
                    targetPolygons.push(...polys);
                  }
                });
              }
              // Fallback 3: polígonos dibujados manualmente (freeDrawings)
              if (targetPolygons.length === 0 && freeDrawings.some(d => d.type === 'Polygon')) {
                const fdPolys = freeDrawings.filter(d => d.type === 'Polygon').map((d, idx) => {
                  const ring = d.positions.map(p => [p.lng ?? p[1], p.lat ?? p[0]]);
                  if (ring.length > 2) ring.push(ring[0]);
                  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { nombre: `Poligono Dibujado #${idx + 1}` } };
                });
                targetPolygons.push(...fdPolys);
              }

              if (targetPolygons.length > 0) {
                setAtlasInitialIndex(0);
                setAtlasFileName(qgisActiveLayerName || 'Linderos');
                setImportedShapes({ type: 'FeatureCollection', features: targetPolygons });
                setAtlasClassifiedData({
                  polygons: targetPolygons,
                  lines: qgisLinderosLines,
                  texts: qgisTextoFeatures
                });
                setShowAtlasModal(true);
              } else {
                Swal.fire('Sin polígonos', 'Sube un Shapefile (.zip) desde el botón "Subir Shape" de esta barra, o dibuja un "+ Polígono" / selecciona un predio en el mapa para abrir en Atlas.', 'info');
              }
            }}
          />
        )}

        {!isMapActionActive && (
          <MapContextMenu
            isFeatureMenuOpen={!!featureContextMenu}
            onAction={(action, latlng) => {
              if (action === 'generate_predio_at_point') {
                handleGeneratePredioAtPoint(latlng);
              } else if (action === 'add_predio') {
                setIsAddingPredio(true);
              } else if (action === 'measure') {
                setIsMeasuring(true);
                setMeasurePoints([latlng]);
              }
            }}
          />
        )}

        <InteractiveSelectionHandler
          mode={drawingMode}
          freeDrawings={freeDrawings}
          setSelectedFeatureIds={setSelectedFeatureIds}
        />




        {/* Barra Flotante de Dibujo Libre */}
        {/* Botón para abrir herramientas si están ocultas */}
        {!showDrawingTools && (
          <div style={{ position: 'absolute', top: '80px', left: '20px', zIndex: 1000 }}>
            <button
              className="tools-toggle-btn"
              onClick={() => setShowDrawingTools(true)}
              title="Mostrar Herramientas de Dibujo"
            >
              <Boxes size={20} color="var(--accent-color)" />
            </button>
          </div>
        )}

        {/* Barra Flotante de Dibujo Libre (Diseño Moderno & Paleta Actual) */}
        {showDrawingTools && (
          <div className="floating-tools-panel">
            <div className="tools-header">
              <h4 className="tools-header-title">
                <Boxes size={18} className="tools-header-icon" /> Herramientas
              </h4>
              <button
                onClick={() => setShowDrawingTools(false)}
                className="tools-close-btn"
                title="Ocultar herramientas"
              >
                <X size={15} />
              </button>
            </div>

            <div className="tools-divider" />

            <div className="tools-btn-list">
              <button
                onClick={() => setDrawingMode(drawingMode === 'Select' ? null : 'Select')}
                className={`tool-action-btn ${drawingMode === 'Select' ? 'active' : ''}`}
              >
                <MousePointer2 size={16} /> <span>Seleccionar</span>
              </button>

              <button
                onClick={() => setDrawingMode(drawingMode === 'Point' ? null : 'Point')}
                className={`tool-action-btn ${drawingMode === 'Point' ? 'active' : ''}`}
              >
                {drawingMode === 'Point' ? <Plus size={16} /> : <MapPin size={16} />} <span>Punto</span>
              </button>

              <button
                onClick={() => setDrawingMode(drawingMode === 'Line' ? null : 'Line')}
                className={`tool-action-btn ${drawingMode === 'Line' ? 'active' : ''}`}
              >
                <Minus size={16} /> <span>Línea</span>
              </button>

              <button
                onClick={() => setDrawingMode(drawingMode === 'Polyline' ? null : 'Polyline')}
                className={`tool-action-btn ${drawingMode === 'Polyline' ? 'active' : ''}`}
              >
                <Layers size={16} /> <span>Polilínea</span>
              </button>

              {/* Polígono unificado con la barra superior de vértices P01, P02... */}
              <button
                onClick={() => {
                  if (isDrawingPredio && drawPolygonTarget === 'free') {
                    setIsDrawingPredio(false);
                    setDrawPoints([]);
                    setMousePos(null);
                  } else {
                    startUnifiedPolygonDrawing('free');
                  }
                }}
                className={`tool-action-btn ${(isDrawingPredio && drawPolygonTarget === 'free') || drawingMode === 'Polygon' ? 'active' : ''}`}
                title="Construir polígono con barra superior unificada (P01, P02..., GPS y Ctrl+Z)"
              >
                <Hexagon size={16} /> <span>Polígono</span>
              </button>
            </div>

            <div style={{ display: 'flex', gap: '6px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--card-border)' }}>
              <button
                type="button"
                disabled={freeDrawUndoRef.current.length === 0 && currentFreeDrawing.length === 0}
                onClick={() => {
                  if (currentFreeDrawing.length > 0) {
                    const removedPt = currentFreeDrawing[currentFreeDrawing.length - 1];
                    currentFreeDrawRedoRef.current = [...currentFreeDrawRedoRef.current, removedPt];
                    setCurrentFreeDrawing(prev => prev.slice(0, -1));
                  } else if (freeDrawUndoRef.current.length > 0) {
                    const prevSnapshot = freeDrawUndoRef.current[freeDrawUndoRef.current.length - 1];
                    freeDrawUndoRef.current = freeDrawUndoRef.current.slice(0, -1);
                    freeDrawRedoRef.current = [...freeDrawRedoRef.current.slice(-59), cloneDrawingsSnapshot(freeDrawings)];
                    setFreeDrawings(prevSnapshot);
                    setSelectionContextMenu(null);
                    setHistoryTick(t => t + 1);
                  }
                }}
                style={{
                  flex: 1,
                  padding: '5px 8px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  borderRadius: '8px',
                  border: '1px solid var(--card-border)',
                  background: 'var(--bg-main)',
                  color: 'var(--text-main)',
                  cursor: (freeDrawUndoRef.current.length > 0 || currentFreeDrawing.length > 0) ? 'pointer' : 'not-allowed',
                  opacity: (freeDrawUndoRef.current.length > 0 || currentFreeDrawing.length > 0) ? 1 : 0.45,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px'
                }}
                title="Deshacer dibujo (Ctrl+Z)"
              >
                <RotateCw size={12} style={{ transform: 'scaleX(-1)' }} /> Ctrl+Z
              </button>
              <button
                type="button"
                disabled={freeDrawRedoRef.current.length === 0 && currentFreeDrawRedoRef.current.length === 0}
                onClick={() => {
                  if (drawingMode && currentFreeDrawRedoRef.current.length > 0) {
                    const restoredPt = currentFreeDrawRedoRef.current[currentFreeDrawRedoRef.current.length - 1];
                    currentFreeDrawRedoRef.current = currentFreeDrawRedoRef.current.slice(0, -1);
                    setCurrentFreeDrawing(prev => [...prev, restoredPt]);
                  } else if (freeDrawRedoRef.current.length > 0) {
                    const nextSnapshot = freeDrawRedoRef.current[freeDrawRedoRef.current.length - 1];
                    freeDrawRedoRef.current = freeDrawRedoRef.current.slice(0, -1);
                    freeDrawUndoRef.current = [...freeDrawUndoRef.current.slice(-59), cloneDrawingsSnapshot(freeDrawings)];
                    setFreeDrawings(nextSnapshot);
                    setSelectionContextMenu(null);
                    setHistoryTick(t => t + 1);
                  }
                }}
                style={{
                  flex: 1,
                  padding: '5px 8px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  borderRadius: '8px',
                  border: '1px solid var(--card-border)',
                  background: 'var(--bg-main)',
                  color: 'var(--text-main)',
                  cursor: (freeDrawRedoRef.current.length > 0 || currentFreeDrawRedoRef.current.length > 0) ? 'pointer' : 'not-allowed',
                  opacity: (freeDrawRedoRef.current.length > 0 || currentFreeDrawRedoRef.current.length > 0) ? 1 : 0.45,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px'
                }}
                title="Rehacer dibujo (Ctrl+Y)"
              >
                <RotateCw size={12} /> Ctrl+Y
              </button>
            </div>

            {drawingMode && drawingMode !== 'Select' && (
              <div className="tool-subcard">
                <div className="tool-subcard-header">
                  <span className="tool-subcard-title">
                    {drawingMode === 'Point' && 'Añadiendo punto'}
                    {drawingMode === 'Line' && 'Añadiendo línea'}
                    {drawingMode === 'Polyline' && 'Añadiendo polilínea'}
                    {drawingMode === 'Polygon' && 'Añadiendo polígono'}
                  </span>
                  <button
                    onClick={() => { setDrawingMode(null); setCurrentFreeDrawing([]); }}
                    className="tool-subcard-close"
                    title="Cancelar"
                  >
                    <X size={12} />
                  </button>
                </div>

                <form onSubmit={handleManualCoordSubmit} className="tool-subcard-form">
                  <input
                    type="text"
                    value={coordInput}
                    onChange={e => setCoordInput(e.target.value)}
                    placeholder="Lat, Long o X, Y"
                    className="tool-subcard-input"
                    autoFocus
                  />
                  <button type="submit" className="tool-subcard-btn" title="Añadir coordenada">
                    <Plus size={16} strokeWidth={2.5} />
                  </button>
                </form>

                {(drawingMode === 'Polyline' || drawingMode === 'Polygon') && currentFreeDrawing.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '2px', paddingTop: '6px', borderTop: '1px dashed var(--card-border)' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {currentFreeDrawing.length} punto(s)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (currentFreeDrawing.length > (drawingMode === 'Polygon' ? 2 : 1)) {
                          addCompletedDrawing({ type: drawingMode, positions: currentFreeDrawing });
                          setCurrentFreeDrawing([]);
                        } else {
                          setToastMsg({ type: 'warning', title: 'Puntos insuficientes', message: `Se requieren al menos ${drawingMode === 'Polygon' ? 3 : 2} puntos.` });
                        }
                      }}
                      style={{
                        background: 'var(--accent-color)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '3px 8px',
                        fontSize: '11px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      <Check size={12} /> Finalizar
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {isDrawingPredio && (
          <DrawPolygonTool
            isDrawing={isDrawingPredio}
            drawPoints={drawPoints}
            setDrawPoints={updateDrawPointsWithHistory}
            onUndoDrawPoint={handleUndoDrawPoint}
            onRedoDrawPoint={handleRedoDrawPoint}
            setMousePos={setMousePos}
            onFinish={handleFinishDrawing}
            setIsSnapped={setIsSnapped}
          />
        )}

        {isSplittingPredio && splitTargetPredio && (
          <SplitPolygonTool
            activePredio={splitTargetPredio}
            onSplitComplete={(result) => {
              setIsSplittingPredio(false);
              setSplitDataResult(result);
              setShowSplitModal(true);
            }}
            onCancel={() => {
              setIsSplittingPredio(false);
              setSplitTargetPredio(null);
            }}
            setMousePos={setMousePos}
          />
        )}

        {selectionContextMenu && (() => {
          const activeFeature =
            freeDrawings.find(f => f.id === (selectionContextMenu.featureId || selectedFeatureIds[0])) ||
            freeDrawings.find(f => f.id === selectedFeatureIds[0]);
          const stats = activeFeature ? computeFreeFeatureStats(activeFeature) : null;

          if (!activeFeature || !stats) return null;

          return (
            <>
              <div
                style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'transparent' }}
                onClick={() => setSelectionContextMenu(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelectionContextMenu(null);
                }}
              />
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  top: selectionContextMenu.y,
                  left: selectionContextMenu.x,
                  zIndex: 9999,
                  background: '#ffffff',
                  boxShadow: '0 12px 32px rgba(15, 23, 42, 0.22)',
                  borderRadius: '12px',
                  padding: '10px',
                  width: '305px',
                  maxHeight: '82vh',
                  overflowY: 'auto',
                  border: '1px solid #cbd5e1',
                  fontFamily: 'Inter, system-ui, sans-serif',
                  color: '#0f172a'
                }}
              >
                {/* Encabezado */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '7px', marginBottom: '8px', borderBottom: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{
                      width: '9px',
                      height: '9px',
                      borderRadius: stats.type === 'Point' ? '2px' : '50%',
                      background: stats.type === 'Point' ? '#16a34a' : stats.type === 'Polygon' ? '#0284c7' : '#f59e0b',
                      display: 'inline-block'
                    }} />
                    <span style={{ fontWeight: 800, fontSize: '12.5px', color: '#0f172a' }}>
                      {stats.label}
                    </span>
                    <span style={{ fontSize: '10px', fontWeight: 700, background: '#f1f5f9', color: '#475569', padding: '1px 5px', borderRadius: '4px' }}>
                      UTM 17S
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectionContextMenu(null)}
                    style={{ background: '#f1f5f9', border: 'none', borderRadius: '6px', width: '22px', height: '22px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569' }}
                    title="Cerrar menú"
                  >
                    <X size={13} />
                  </button>
                </div>

                {/* Bloque de Coordenadas y Métricas según Geometría */}
                {stats.type === 'Point' && (
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 10px', marginBottom: '8px', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ color: '#64748b', fontWeight: 600 }}>Este (X):</span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#0f172a' }}>{stats.x.toFixed(2)} m</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#64748b', fontWeight: 600 }}>Norte (Y):</span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#0f172a' }}>{stats.y.toFixed(2)} m</span>
                    </div>
                  </div>
                )}

                {(stats.type === 'Line' || stats.type === 'Polyline') && (
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 10px', marginBottom: '8px', fontSize: '11.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '6px', marginBottom: '6px', borderBottom: '1px dashed #cbd5e1' }}>
                      <span style={{ color: '#475569', fontWeight: 700 }}>Longitud Total:</span>
                      <span style={{ fontWeight: 800, color: '#0284c7' }}>{stats.totalLengthM.toFixed(2)} m</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      <div>
                        <span style={{ color: '#16a34a', fontWeight: 700 }}>● Punto Inicial:</span>
                        <div style={{ fontFamily: 'monospace', color: '#1e293b', paddingLeft: '12px' }}>
                          X: {stats.startPt[0].toFixed(2)} | Y: {stats.startPt[1].toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <span style={{ color: '#d97706', fontWeight: 700 }}>● Punto Medio (50%):</span>
                        <div style={{ fontFamily: 'monospace', color: '#1e293b', paddingLeft: '12px' }}>
                          X: {stats.midPt[0].toFixed(2)} | Y: {stats.midPt[1].toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <span style={{ color: '#dc2626', fontWeight: 700 }}>● Punto Final:</span>
                        <div style={{ fontFamily: 'monospace', color: '#1e293b', paddingLeft: '12px' }}>
                          X: {stats.endPt[0].toFixed(2)} | Y: {stats.endPt[1].toFixed(2)}
                        </div>
                      </div>
                    </div>

                    {stats.utmCoords.length > 2 && (
                      <div style={{ marginTop: '7px', paddingTop: '6px', borderTop: '1px dashed #cbd5e1' }}>
                        <button
                          type="button"
                          onClick={() => setShowContextVertices(v => !v)}
                          style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', fontWeight: 700, fontSize: '11px', cursor: 'pointer' }}
                        >
                          {showContextVertices ? '▲ Ocultar vértices' : `▼ Ver todos los vértices (${stats.utmCoords.length})`}
                        </button>
                        {showContextVertices && (
                          <div style={{ maxHeight: '110px', overflowY: 'auto', marginTop: '5px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '4px 6px', fontFamily: 'monospace', fontSize: '10.5px' }}>
                            {stats.utmCoords.map((pt, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '1px 0' }}>
                                <b style={{ color: '#0284c7' }}>P{String(idx + 1).padStart(2, '0')}</b>
                                <span>{pt[0].toFixed(2)}, {pt[1].toFixed(2)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {stats.type === 'Polygon' && (
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 10px', marginBottom: '8px', fontSize: '11.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '2px' }}>
                      <span style={{ color: '#475569', fontWeight: 700 }}>Área ({stats.isOverHalfHa ? 'Hectáreas' : 'm²'}):</span>
                      <span style={{ fontWeight: 800, fontSize: '13.5px', color: stats.isOverHalfHa ? '#15803d' : '#0284c7' }}>
                        {stats.primaryAreaText}
                      </span>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '10.5px', color: '#64748b', marginBottom: '6px' }}>
                      Equiv.: {stats.secondaryAreaText}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '6px', marginBottom: '6px', borderBottom: '1px dashed #cbd5e1' }}>
                      <span style={{ color: '#475569', fontWeight: 600 }}>Perímetro:</span>
                      <span style={{ fontWeight: 700, color: '#0f172a' }}>{stats.perimeterM.toFixed(2)} m</span>
                    </div>
                    <div>
                      <span style={{ color: '#d97706', fontWeight: 700 }}>● Punto Medio (Centroide):</span>
                      <div style={{ fontFamily: 'monospace', color: '#1e293b', paddingLeft: '12px', marginTop: '2px' }}>
                        X: {stats.centroidPt[0].toFixed(2)} | Y: {stats.centroidPt[1].toFixed(2)}
                      </div>
                    </div>

                    <div style={{ marginTop: '7px', paddingTop: '6px', borderTop: '1px dashed #cbd5e1' }}>
                      <button
                        type="button"
                        onClick={() => setShowContextVertices(v => !v)}
                        style={{ background: 'none', border: 'none', padding: 0, color: '#2563eb', fontWeight: 700, fontSize: '11px', cursor: 'pointer' }}
                      >
                        {showContextVertices ? '▲ Ocultar vértices' : `▼ Ver todos los vértices (${stats.utmCoords.length})`}
                      </button>
                      {showContextVertices && (
                        <div style={{ maxHeight: '115px', overflowY: 'auto', marginTop: '5px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '4px 6px', fontFamily: 'monospace', fontSize: '10.5px' }}>
                          {stats.utmCoords.map((pt, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '1px 0' }}>
                              <b style={{ color: '#0284c7' }}>P{String(idx + 1).padStart(2, '0')}</b>
                              <span>{pt[0].toFixed(2)}, {pt[1].toFixed(2)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Acciones */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(stats.copyText);
                      setToastMsg({ type: 'success', title: 'Coordenadas copiadas', message: 'Datos UTM 17S copiados al portapapeles.' });
                      setSelectionContextMenu(null);
                    }}
                    style={{ width: '100%', padding: '7px 10px', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', color: '#334155', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '7px' }}
                    onMouseOver={(e) => { e.currentTarget.style.background = '#f1f5f9'; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    📋 Copiar coordenadas (X, Y)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      exportFeatureToShapefile(activeFeature);
                      setSelectionContextMenu(null);
                    }}
                    style={{ width: '100%', padding: '7px 10px', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', color: '#16a34a', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '7px' }}
                    onMouseOver={(e) => { e.currentTarget.style.background = '#f0fdf4'; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    📁 Exportar a Shapefile (.zip)
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      exportFeatureToCAD(activeFeature);
                      setSelectionContextMenu(null);
                    }}
                    style={{ width: '100%', padding: '7px 10px', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', color: '#ea580c', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '7px' }}
                    onMouseOver={(e) => { e.currentTarget.style.background = '#fff7ed'; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    📐 Exportar a CAD (.dxf)
                  </button>

                  {stats.type === 'Polygon' && (
                    <button
                      type="button"
                      onClick={() => {
                        let coordsText = '';
                        stats.utmCoords.forEach(utm => {
                          coordsText += `${utm[0].toFixed(2)} ${utm[1].toFixed(2)}\n`;
                        });
                        const detected = detectarUbicacionCliente(coordsText);
                        setTempPredioFormData({
                          geometry: activeFeature,
                          latlng: selectionContextMenu.latlng,
                          geom_text: coordsText,
                          geom_geojson: coordsText,
                          es_utm: true,
                          parroquia: detected ? detected.parroquia : '',
                          cod_catastral: detected ? (detected.prefijo_clave + '             ') : ''
                        });
                        setIsAddingPredio(true);
                        setSelectionContextMenu(null);
                      }}
                      style={{ width: '100%', padding: '7px 10px', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', color: '#0369a1', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '7px' }}
                      onMouseOver={(e) => { e.currentTarget.style.background = '#e0f2fe'; }}
                      onMouseOut={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      💾 Guardar en BD (Predio)
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setFreeDrawings(prev => {
                        pushFreeDrawSnapshot(prev);
                        return prev.filter(f => f.id !== activeFeature.id);
                      });
                      setSelectedFeatureIds(prev => prev.filter(id => id !== activeFeature.id));
                      setSelectionContextMenu(null);
                      setToastMsg({ type: 'info', title: 'Figura eliminada', message: 'Puedes restaurarla presionando Ctrl + Z.' });
                    }}
                    style={{ width: '100%', padding: '7px 10px', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', color: '#dc2626', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '7px', borderTop: '1px solid #f1f5f9', marginTop: '3px' }}
                    onMouseOver={(e) => { e.currentTarget.style.background = '#fef2f2'; }}
                    onMouseOut={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    🗑️ Eliminar figura
                  </button>
                </div>
              </div>
            </>
          );
        })()}

        <FreeDrawHandler
          drawingMode={drawingMode}
          setDrawingMode={setDrawingMode}
          currentDrawing={currentFreeDrawing}
          setCurrentDrawing={setCurrentFreeDrawing}
          addCompletedDrawing={addCompletedDrawing}
          removeLastDrawing={removeLastDrawing}
          setMousePos={setMousePos}
          freeDrawings={freeDrawings}
          setIsSnapped={setIsSnapped}
        />

        {/* Dibujos Libres Completados */}
        {freeDrawings.map((d) => {
          // Si está siendo editado, lo ocultamos aquí y lo renderizamos en FeatureEditor
          if (d.id === editingFeatureId) return null;

          const isSelected = selectedFeatureIds.includes(d.id);
          const color = isSelected ? '#06b6d4' : '#0284c7'; // Cyan si está seleccionado
          const weight = isSelected ? 4 : 3;

          const handlers = {
            click: (e) => handleFeatureInteraction.click(e, d),
            dblclick: (e) => handleFeatureInteraction.dblclick(e, d),
            contextmenu: (e) => handleFeatureInteraction.contextmenu(e, d)
          };

          const selectedStats = isSelected ? computeFreeFeatureStats(d) : null;

          if (d.type === 'Point') {
            return (
              <React.Fragment key={d.id}>
                {isSelected && (
                  <Marker
                    position={d.positions[0]}
                    interactive={false}
                    icon={L.divIcon({
                      className: 'selected-point-frame',
                      html: '<div style="width:20px;height:20px;border:2.5px solid #16a34a;background:rgba(22,163,74,0.12);border-radius:3px;transform:translate(-50%,-50%);box-shadow:0 0 0 2px rgba(255,255,255,0.85);"></div>',
                      iconSize: [0, 0]
                    })}
                  />
                )}
                <CircleMarker
                  center={d.positions[0]}
                  radius={isSelected ? 6 : 5}
                  color={isSelected ? '#0891b2' : color}
                  fillColor={isSelected ? '#67e8f9' : '#fff'}
                  fillOpacity={1}
                  weight={2}
                  eventHandlers={handlers}
                />
              </React.Fragment>
            );
          }

          if (d.type === 'Line' || d.type === 'Polyline') {
            return (
              <React.Fragment key={d.id}>
                <Polyline positions={d.positions} color={color} weight={weight} eventHandlers={handlers} />
                {isSelected && selectedStats && (
                  <>
                    <CircleMarker center={selectedStats.startLatLng} radius={5} color="#ffffff" fillColor="#16a34a" fillOpacity={1} weight={2} interactive={false} />
                    <CircleMarker center={selectedStats.midLatLng} radius={5} color="#ffffff" fillColor="#f59e0b" fillOpacity={1} weight={2} interactive={false} />
                    <CircleMarker center={selectedStats.endLatLng} radius={5} color="#ffffff" fillColor="#dc2626" fillOpacity={1} weight={2} interactive={false} />
                  </>
                )}
              </React.Fragment>
            );
          }

          if (d.type === 'Polygon') {
            return (
              <React.Fragment key={d.id}>
                <Polygon positions={d.positions} color={color} fillColor={color} weight={weight} fillOpacity={isSelected ? 0.35 : 0.2} eventHandlers={handlers} />
                {isSelected && selectedStats?.centroidLatLng && (
                  <CircleMarker center={selectedStats.centroidLatLng} radius={5.5} color="#ffffff" fillColor="#f59e0b" fillOpacity={1} weight={2} interactive={false} />
                )}
              </React.Fragment>
            );
          }
          return null;
        })}

        {/* Feature Editor (Doble Clic) */}
        {editingFeatureId && (() => {
          const feature = freeDrawings.find(f => f.id === editingFeatureId);
          if (!feature) return null;
          return (
            <FeatureEditor
              feature={feature}
              onUpdate={(newPositions) => {
                setFreeDrawings(prev => {
                  pushFreeDrawSnapshot(prev);
                  return prev.map(f => f.id === editingFeatureId ? { ...f, positions: newPositions } : f);
                });
              }}
            />
          );
        })()}

        {/* Editor interactivo de vértices para Predio en Edición */}
        {isEditingPredioVertices && editingVerticesPositions.length > 0 && (
          <PredioVertexEditor
            positions={editingVerticesPositions}
            onUpdate={(newPos) => {
              editingVerticesUndoRef.current = [...editingVerticesUndoRef.current.slice(-39), editingVerticesPositions];
              editingVerticesRedoRef.current = [];
              setEditingVerticesPositions(newPos);
              setHistoryTick(t => t + 1);
            }}
          />
        )}

        {/* Dibujo Libre en Progreso */}
        {drawingMode === 'Line' && currentFreeDrawing.length === 1 && mousePos && (
          <Polyline positions={[currentFreeDrawing[0], mousePos]} color="#0284c7" weight={3} dashArray="5, 8" />
        )}
        {drawingMode === 'Polyline' && currentFreeDrawing.length > 0 && mousePos && (
          <Polyline positions={[...currentFreeDrawing, mousePos]} color="#0284c7" weight={3} dashArray="5, 8" />
        )}
        {drawingMode === 'Polygon' && currentFreeDrawing.length > 0 && mousePos && (
          <Polygon positions={[...currentFreeDrawing, mousePos]} color="#0284c7" fillColor="#0284c7" weight={3} fillOpacity={0.2} dashArray="5, 8" />
        )}
        {drawingMode && currentFreeDrawing.map((pt, i) => (
          <CircleMarker key={`pt-${i}`} center={pt} radius={5} color="#0284c7" fillColor="#fff" fillOpacity={1} weight={2} />
        ))}
        {/* Referencia de posición del ratón al dibujar */}
        {drawingMode && mousePos && (
          isSnapped ? (
            <Marker
              position={mousePos}
              icon={L.divIcon({
                className: 'snap-icon',
                html: '<div style="width: 14px; height: 14px; border: 2px solid #22c55e; background: rgba(34,197,94,0.4); transform: translate(-50%, -50%);"></div>',
                iconSize: [0, 0]
              })}
            />
          ) : (
            <CircleMarker center={mousePos} radius={5} color="#fbbf24" fillColor="#fbbf24" fillOpacity={0.8} weight={2} />
          )
        )}

        {/* Línea temporal para medir */}
        {isMeasuring && measurePoints.length > 0 && mousePos && (
          <Polyline positions={[...measurePoints, mousePos]} color="#ef4444" weight={3} dashArray="5, 10" />
        )}

        {/* Polígono temporal y cursor para dibujo gestionados de forma aislada y fluida en DrawPolygonTool */}

        {/* Marcador de Ubicación en Tiempo Real */}
        {userLocation && (
          <CircleMarker
            center={userLocation}
            radius={8}
            color="#ffffff"
            fillColor="#a855f7"
            fillOpacity={0.9}
            weight={3}
          >
            <Popup>Tu ubicación actual</Popup>
          </CircleMarker>
        )}

        {/* MAPAS BASE */}
        {baseMap === 'osm' && (
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            zIndex={1}
            maxNativeZoom={19}
            maxZoom={32}
            keepBuffer={2}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
        )}
        {baseMap === 'esri' && (
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri"
            zIndex={1}
            maxNativeZoom={17}
            maxZoom={32}
            keepBuffer={2}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
        )}
        {baseMap === 'osm-hybrid' && (
          <LayerGroup>
            <TileLayer
              key="esri-base-hybrid"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              attribution="Tiles &copy; Esri"
              zIndex={1}
              maxNativeZoom={17}
              maxZoom={32}
              keepBuffer={2}
              updateWhenIdle={true}
              updateWhenZooming={false}
            />
            <TileLayer
              key="esri-trans-hybrid"
              url="https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}"
              zIndex={2}
              maxNativeZoom={15}
              maxZoom={32}
              keepBuffer={2}
              updateWhenIdle={true}
              updateWhenZooming={false}
            />
            <TileLayer
              key="esri-bound-hybrid"
              url="https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
              zIndex={3}
              maxNativeZoom={15}
              maxZoom={32}
              keepBuffer={2}
              updateWhenIdle={true}
              updateWhenZooming={false}
            />
          </LayerGroup>
        )}
        {baseMap === 'carto' && (
          <TileLayer
            url={theme === 'dark' ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png" : "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"}
            attribution='&copy; CARTO'
            zIndex={1}
            maxNativeZoom={19}
            maxZoom={32}
            keepBuffer={2}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
        )}
        {showCartoLabels && (
          <TileLayer
            url={theme === 'dark' ? "https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png" : "https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png"}
            attribution='&copy; CARTO'
            zIndex={30}
            maxNativeZoom={19}
            maxZoom={32}
            keepBuffer={2}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
        )}

        <ScaleControl position="bottomleft" imperial={false} />

        {/* RASTER: Mosaico Maestro */}
        {showMasterOrthophoto && (
          <TileLayer
            url={`${API_URL}/api/gis/tiles/{z}/{x}/{y}.png?v=3`}
            maxZoom={22}
            maxNativeZoom={20}
            zIndex={10}
            opacity={ortofotoOpacity}
            keepBuffer={2}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
        )}

        {/* RASTER: Ortofotos Individuales (Dinámicas) */}
        {Object.keys(individualOrthophotos).map(filename => {
          if (individualOrthophotos[filename]) {
            return (
              <TileLayer
                key={filename}
                url={`${API_URL}/api/gis/tiles/{z}/{x}/{y}.png?filename=${encodeURIComponent(filename)}&v=5`}
                maxZoom={22}
                maxNativeZoom={20}
                zIndex={20}
                opacity={ortofotoOpacity}
                keepBuffer={2}
                updateWhenIdle={true}
                updateWhenZooming={false}
              />
            );
          }
          return null;
        })}

        {/* VECTOR: Predios */}
        {showPredios && filteredPrediosGeoJSON && filteredPrediosGeoJSON.features && (
          <GeoJSON
            ref={prediosGeoJsonRef}
            key={`predios-${prediosData._key || 'init'}-${showPredios}-${hiddenFeatureIds.length}-${searchResults ? searchResults.length : 'all'}-${selectedYear}-${disabledSectorsHash}-${colorBySector}`}
            data={filteredPrediosGeoJSON}
            style={getPredioStyle}
            onEachFeature={(feature, layer) => {
              if (feature.properties) {
                const { isOffline } = feature.properties;
                const defaultColor = isOffline ? '#f59e0b' : '#3b82f6';
                layer._originalColor = defaultColor;
                try {
                  Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
                } catch (e) {
                  feature._layer = layer;
                }

                // Popup bajo demanda (lazy binding): evita 4,524 instancias DOM al montar
                layer.on('click', (e) => {
                  // Herramienta QGIS "Editar Vértices": abrir edición de vértices del predio en lugar del popup
                  if (qgisVertexToolActiveRef.current && quickVertexEditRef.current && !feature.properties.isOffline) {
                    L.DomEvent.stopPropagation(e);
                    if (layer.closePopup) {
                      try { layer.closePopup(); } catch (err) { }
                    }
                    quickVertexEditRef.current(feature);
                    return;
                  }
                  if (isMapActionActiveRef.current) {
                    if (e.originalEvent && e.originalEvent.stopPropagation) {
                      e.originalEvent.stopPropagation();
                    }
                    if (layer.closePopup) {
                      try { layer.closePopup(); } catch (err) { }
                    }
                    if (mapRef.current) {
                      try { mapRef.current.closePopup(); } catch (err) { }
                      mapRef.current.fire('click', {
                        latlng: e.latlng,
                        layerPoint: e.layerPoint,
                        containerPoint: e.containerPoint,
                        originalEvent: e.originalEvent
                      });
                    }
                    return;
                  }
                  ensurePredioPopup(layer, feature);
                  if (layer.openPopup) layer.openPopup();
                  setSelectedPredioId(prev => {
                    if (prev === feature.properties.id) {
                      layer.setStyle({ color: defaultColor, weight: isOffline ? 3 : 2, fillColor: defaultColor, fillOpacity: isOffline ? 0.3 : 0.15 });
                      if (activePredioLayerRef.current === layer) activePredioLayerRef.current = null;
                      return null;
                    } else {
                      if (activePredioLayerRef.current) {
                        const prevDef = activePredioLayerRef.current._originalColor || '#3b82f6';
                        activePredioLayerRef.current.setStyle({ color: prevDef, weight: 2, fillColor: prevDef, fillOpacity: 0.15 });
                      }
                      layer.setStyle({ color: '#00ffff', weight: 4, fillColor: '#00ffff', fillOpacity: 0.4 });
                      activePredioLayerRef.current = layer;
                      return feature.properties.id;
                    }
                  });
                });

                layer.on('contextmenu', (e) => {
                  if (isMapActionActiveRef.current) {
                    if (mapRef.current) {
                      mapRef.current.fire('contextmenu', e);
                    }
                    return;
                  }
                  if (e.originalEvent) {
                    e.originalEvent._featureHandled = true;
                    if (e.originalEvent.stopPropagation) e.originalEvent.stopPropagation();
                  }
                  e.originalEvent?.preventDefault();
                  setFeatureContextMenu({
                    feature,
                    layer,
                    mouseX: e.originalEvent?.clientX || 400,
                    mouseY: e.originalEvent?.clientY || 300
                  });
                });
              }
            }}
          />
        )}

        {/* VECTOR: Imported Shapefile */}
        {showImportedShapes && importedShapes && importedShapes.features && (
          <GeoJSON
            key={`imported-shapes-${importedShapes.features.length}-${showImportedShapes}`}
            data={importedShapes}
            style={importedShapesStyle}
            onEachFeature={(feature, layer) => {
              layer.on('click', (e) => {
                if (isMapActionActiveRef.current) {
                  if (e.originalEvent && e.originalEvent.stopPropagation) {
                    e.originalEvent.stopPropagation();
                  }
                  if (layer.closePopup) {
                    try { layer.closePopup(); } catch (err) { }
                  }
                  if (mapRef.current) {
                    try { mapRef.current.closePopup(); } catch (err) { }
                    mapRef.current.fire('click', {
                      latlng: e.latlng,
                      layerPoint: e.layerPoint,
                      containerPoint: e.containerPoint,
                      originalEvent: e.originalEvent
                    });
                  }
                  return;
                }
                layer.bindPopup(`
                  <div style="font-family: Inter, sans-serif;">
                    <h4 style="margin:0 0 5px 0; color: #1e293b;">Polígono Importado (Shapefile / Excel)</h4>
                    <p style="margin:0; font-size: 13px;">Haz clic en <b>"Nuevo Predio"</b> en la barra de herramientas para registrar este polígono manualmente. Puedes usar este polígono como referencia visual.</p>
                  </div>
                `, { autoPan: false }).openPopup();
              });
            }}
          />
        )}

        {/* VECTOR: Linderos */}
        {showLineas && lineasData && lineasData.features && (
          <GeoJSON
            key={`lineas-${lineasData._key || 'init'}`}
            data={{ ...lineasData, features: (lineasData.features || []).filter(f => f && f.geometry) }}
            style={lineasStyle}
          />
        )}

        {/* VECTOR: Vértices */}
        {showVertices && verticesData && verticesData.features && (
          <GeoJSON
            key={`vertices-${verticesData._key || 'init'}`}
            data={{ ...verticesData, features: (verticesData.features || []).filter(f => f && f.geometry) }}
            pointToLayer={(feature, latlng) => {
              return L.circleMarker(latlng, {
                radius: 4,
                fillColor: "#eab308", // Amarillo
                color: "#ffffff", // Borde blanco
                weight: 1,
                opacity: 1,
                fillOpacity: 1
              });
            }}
            onEachFeature={(feature, layer) => {
              if (feature.properties) {
                layer.bindPopup(`Vértice: ${escapeHtml(feature.properties.codigo || 'N/A')}`);
              }
            }}
          />
        )}

        {/* VECTOR: Puntos de Referencia Predial (SQL Server) */}
        {showReferenciasSql && referenciasSqlData && referenciasSqlData.features && (
          <GeoJSON
            key={`ref-sql-${referenciasSqlData._key || 'init'}`}
            data={{ ...referenciasSqlData, features: (referenciasSqlData.features || []).filter(f => f && f.geometry) }}
            pointToLayer={(feature, latlng) => {
              return L.circleMarker(latlng, {
                radius: 5,
                fillColor: "#f59e0b",
                color: "#78350f",
                weight: 1.5,
                opacity: 1,
                fillOpacity: 0.85
              });
            }}
            onEachFeature={(feature, layer) => {
              const p = feature.properties || {};
              const popupHtml = `
                <div style="font-family: Inter, sans-serif; min-width: 220px;">
                  <div style="background: #fef3c7; color: #92400e; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; margin-bottom: 6px; display: inline-flex; align-items: center; gap: 4px;">
                    📍 Punto de Ref. (SQL Server)
                  </div>
                  <h4 style="margin: 0 0 5px 0; color: #1e293b; font-size: 13.5px; font-weight: 700;">
                    ${escapeHtml(p.cod_catastral || 'Sin Código')}
                  </h4>
                  <div style="font-size: 12px; color: #334155; line-height: 1.45;">
                    <div><b>Cédula:</b> ${escapeHtml(p.id_titular || 'S/N')}</div>
                    <div><b>Propietario:</b> ${escapeHtml(p.propietario || 'No registrado')}</div>
                    ${p.nombre_predio ? `<div><b>Predio:</b> ${escapeHtml(p.nombre_predio)}</div>` : ''}
                    ${p.sitio ? `<div><b>Sitio:</b> ${escapeHtml(p.sitio)}</div>` : ''}
                  </div>
                  <div style="margin-top: 8px; padding-top: 6px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #64748b; font-family: monospace;">
                    UTM 17S: X=${escapeHtml(p.rcx)} | Y=${escapeHtml(p.rcy)}
                  </div>
                  <button
                    type="button"
                    data-popup-action="usar-referencia-sql"
                    data-cod="${escapeHtml(p.cod_catastral)}"
                    data-titular="${escapeHtml(p.id_titular || '')}"
                    data-prop="${escapeHtml(p.propietario || '')}"
                    data-sitio="${escapeHtml(p.sitio || '')}"
                    data-rcx="${escapeHtml(p.rcx)}"
                    data-rcy="${escapeHtml(p.rcy)}"
                    style="margin-top: 8px; width: 100%; background: #f59e0b; color: #ffffff; border: none; padding: 6px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px; box-shadow: 0 2px 4px rgba(245,158,11,0.25);"
                  >
                    ⚡ Registrar Predio con esta Clave
                  </button>
                </div>
              `;
              layer.bindPopup(popupHtml, { autoPan: false });
            }}
          />
        )}

        {/* VECTOR: Capas Adicionales y Límites Dinámicos */}
        {capasAdicionales.map(capa => {
          if (activeCapasAdicionales[capa.tabla_db] && geoJsonCacheAdicionales[capa.tabla_db]) {
            const getFeatId = (f, l) => {
              if (!f) return l?._leaflet_id;
              const p = f.properties || {};
              return p.id ?? f.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL ?? p.clave_cata ?? p.CLAVE_CATA ?? p.codigo ?? p.CODIGO ?? l?._leaflet_id;
            };

            const st = layerStyles[capa.tabla_db] || {};
            const fColor = st.color || capa.color || (capa.tipo_capa === 'limite_cantonal' ? '#ef4444' : capa.tipo_capa === 'limite_parroquial' ? '#06b6d4' : '#a855f7');
            const bColor = st.borderColor || capa.borde_color || fColor;
            const fOp = st.opacity !== undefined ? Number(st.opacity) : (capa.opacidad !== undefined ? Number(capa.opacidad) : 0.35);
            const bWeight = st.weight || capa.borde_grosor || (capa.tipo_capa?.startsWith('limite') ? 3 : 2);

            return (
              <GeoJSON
                key={`${capa.tabla_db}-${fColor}-${fOp}-${bColor}-${bWeight}-${hiddenFeatureIds.length}-${featureStylesRevision}`}
                data={geoJsonCacheAdicionales[capa.tabla_db]}
                filter={(f) => {
                  const featId = getFeatId(f);
                  return !hiddenFeatureSet.has(String(featId));
                }}
                style={(feature) => {
                  const featId = getFeatId(feature);
                  const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
                  const polyColor = featCustomStyle?.color || fColor;
                  const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
                  const polyOpacity = featCustomStyle?.opacidad !== undefined
                    ? Number(featCustomStyle.opacidad)
                    : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);
                  const polyWeight = featCustomStyle?.borde_grosor || featCustomStyle?.weight || bWeight;

                  const isSelected = featId && String(selectedPredioId) === String(featId);
                  return {
                    color: isSelected ? '#00ffff' : polyBorderColor,
                    weight: isSelected ? 4.5 : polyWeight,
                    fillColor: isSelected ? '#00ffff' : polyColor,
                    fillOpacity: isSelected ? 0.6 : polyOpacity
                  };
                }}
                pointToLayer={(feature, latlng) => {
                  const featId = getFeatId(feature);
                  const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
                  const polyColor = featCustomStyle?.color || fColor;
                  const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
                  const polyOpacity = featCustomStyle?.opacidad !== undefined
                    ? Number(featCustomStyle.opacidad)
                    : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);

                  const isSelected = featId && String(selectedPredioId) === String(featId);
                  return L.circleMarker(latlng, {
                    radius: isSelected ? 8 : 5,
                    fillColor: isSelected ? "#00ffff" : polyColor,
                    color: polyBorderColor,
                    weight: 1.5,
                    opacity: 1,
                    fillOpacity: Math.min(1, polyOpacity + 0.3)
                  });
                }}
                onEachFeature={(feature, layer) => {
                  const featId = getFeatId(feature, layer);
                  const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
                  const polyColor = featCustomStyle?.color || fColor;
                  const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
                  const polyOpacity = featCustomStyle?.opacidad !== undefined
                    ? Number(featCustomStyle.opacidad)
                    : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);
                  const polyWeight = featCustomStyle?.borde_grosor || featCustomStyle?.weight || bWeight;

                  layer._originalColor = polyColor;
                  layer._originalBorder = polyBorderColor;
                  layer._originalOpacity = polyOpacity;
                  layer._originalWeight = polyWeight;
                  try {
                    Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
                  } catch (e) {
                    feature._layer = layer;
                  }

                  if (feature.properties) {
                    const isCantonal = capa.tipo_capa === 'limite_cantonal';
                    const isParroquial = capa.tipo_capa === 'limite_parroquial';
                    const headerBadge = isCantonal
                      ? '<span style="font-size:10px; background:#fee2e2; color:#ef4444; padding:2px 6px; border-radius:10px; font-weight:600;">🏛️ Límite Cantonal</span>'
                      : isParroquial
                        ? '<span style="font-size:10px; background:#cffafe; color:#0891b2; padding:2px 6px; border-radius:10px; font-weight:600;">📍 Límite Parroquial</span>'
                        : '';

                    const displayName = getFeatureDisplayName(feature);
                    let areaText = '';
                    if (feature.properties.area_ha) {
                      areaText = `${Number(feature.properties.area_ha).toFixed(2)} ha`;
                    }

                    let popupContent = `<div style="font-family: Inter, sans-serif; max-height: 280px; overflow-y: auto; min-width: 220px;">
                      <div style="display:flex; justify-content:space-between; align-items:center; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 8px;">
                        <div>
                          <h4 style="margin:0; color: #1e293b; font-size:14px; font-weight:700;">${escapeHtml(displayName)}</h4>
                          <span style="font-size:10px; color:#64748b;">${escapeHtml(capa.nombre_capa)}</span>
                        </div>
                        ${headerBadge}
                      </div>`;

                    if (areaText) {
                      popupContent += `<div style="background:#f8fafc; padding:4px 8px; border-radius:4px; margin-bottom:6px; font-size:12px;"><b>Área:</b> ${escapeHtml(areaText)}</div>`;
                    }

                    Object.entries(feature.properties).forEach(([key, value]) => {
                      if (key !== 'id' && key !== 'geom' && key !== 'nombre' && key !== 'codigo_catastral' && value !== null && value !== undefined && value !== '') {
                        let displayVal = String(value).trim();
                        if (displayVal.includes('1899') || displayVal.includes('1900') || displayVal === 'Invalid Date') {
                          displayVal = 'No registrada';
                        }
                        popupContent += `<p style="margin:0 0 3px 0; font-size: 11px;"><b>${escapeHtml(key)}:</b> ${escapeHtml(displayVal)}</p>`;
                      }
                    });

                    popupContent += `</div>`;
                    layer.bindPopup(popupContent);
                  }

                  const handleHighlight = (e) => {
                    if (isMapActionActiveRef.current) {
                      if (mapRef.current) {
                        try { mapRef.current.closePopup(); } catch (err) { }
                        mapRef.current.fire('click', e);
                      }
                      return;
                    }
                    const featId = getFeatId(feature, layer);
                    if (activePredioLayerRef.current && activePredioLayerRef.current !== layer) {
                      try {
                        const prevColor = activePredioLayerRef.current._originalColor || '#a855f7';
                        const prevBorder = activePredioLayerRef.current._originalBorder || prevColor;
                        const prevOp = activePredioLayerRef.current._originalOpacity !== undefined ? activePredioLayerRef.current._originalOpacity : 0.35;
                        const prevWeight = activePredioLayerRef.current._originalWeight || 2;
                        activePredioLayerRef.current.setStyle({ color: prevBorder, weight: prevWeight, fillColor: prevColor, fillOpacity: prevOp });
                      } catch (e) { }
                    }
                    layer.setStyle({ color: '#00ffff', weight: 4.5, fillColor: '#00ffff', fillOpacity: 0.6 });
                    if (layer.bringToFront) layer.bringToFront();
                    activePredioLayerRef.current = layer;
                    setSelectedPredioId(featId);
                  };

                  layer.on('click', handleHighlight);
                  layer.on('popupopen', handleHighlight);

                  layer.on('popupclose', () => {
                    try {
                      const origColor = layer._originalColor || fColor;
                      const origBorder = layer._originalBorder || bColor;
                      const origOp = layer._originalOpacity !== undefined ? layer._originalOpacity : fOp;
                      const origWeight = layer._originalWeight || bWeight;
                      layer.setStyle({ color: origBorder, weight: origWeight, fillColor: origColor, fillOpacity: origOp });
                      if (activePredioLayerRef.current === layer) {
                        activePredioLayerRef.current = null;
                      }
                    } catch (e) { }
                  });

                  layer.on('contextmenu', (e) => {
                    if (isMapActionActiveRef.current) {
                      if (mapRef.current) {
                        mapRef.current.fire('contextmenu', e);
                      }
                      return;
                    }
                    L.DomEvent.stopPropagation(e);
                    const allFeats = geoJsonCacheAdicionales[capa.tabla_db]?.features || [];
                    const featIdx = allFeats.indexOf(feature);
                    setFeatureContextMenu({
                      mouseX: e.originalEvent.clientX,
                      mouseY: e.originalEvent.clientY,
                      feature: feature,
                      featureIndex: featIdx >= 0 ? featIdx : 0,
                      type: 'generico',
                      layerName: capa.nombre_capa,
                      layerType: capa.tabla_db
                    });
                  });
                }}
              />
            );
          }
          return null;
        })}

        {/* VECTOR: Capas Temporales (Local) */}
        {temporalLayers.map(capa => {
          if (activeTemporalLayers[capa.id] && capa.geojson) {
            const baseColor = capa.color || '#3b82f6';
            const getFeatId = (f, l) => {
              if (!f) return l?._leaflet_id;
              const p = f.properties || {};
              return p.id ?? f.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL ?? p.clave_cata ?? p.CLAVE_CATA ?? p.codigo ?? p.CODIGO ?? l?._leaflet_id;
            };

            return (
              <GeoJSON
                key={capa.id}
                data={capa.geojson}
                style={(feature) => {
                  const featId = getFeatId(feature);
                  const isSelected = featId && String(selectedPredioId) === String(featId);
                  return {
                    color: isSelected ? '#00ffff' : baseColor,
                    weight: isSelected ? 4.5 : 2,
                    fillColor: isSelected ? '#00ffff' : baseColor,
                    fillOpacity: isSelected ? 0.6 : 0.3
                  };
                }}
                pointToLayer={(feature, latlng) => {
                  const featId = getFeatId(feature);
                  const isSelected = featId && String(selectedPredioId) === String(featId);
                  return L.circleMarker(latlng, {
                    radius: isSelected ? 8 : 5,
                    fillColor: isSelected ? "#00ffff" : baseColor,
                    color: "#ffffff",
                    weight: 1.5,
                    opacity: 1,
                    fillOpacity: 0.85
                  });
                }}
                onEachFeature={(feature, layer) => {
                  layer._originalColor = baseColor;
                  try {
                    Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
                  } catch (e) {
                    feature._layer = layer;
                  }

                  if (feature.properties) {
                    let popupContent = `<div style="font-family: Inter, sans-serif; max-height: 220px; overflow-y: auto;">
                      <h4 style="margin:0 0 8px 0; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">${escapeHtml(capa.name)}</h4>`;
                    Object.entries(feature.properties).forEach(([key, value]) => {
                      if (key !== 'id' && value !== null && value !== undefined && value !== '') {
                        let displayVal = String(value).trim();
                        if (displayVal.includes('1899') || displayVal.includes('1900') || displayVal === 'Invalid Date') {
                          displayVal = 'No registrada';
                        }
                        popupContent += `<p style="margin:0 0 4px 0; font-size: 12px;"><b>${escapeHtml(key)}:</b> ${escapeHtml(displayVal)}</p>`;
                      }
                    });
                    popupContent += `</div>`;
                    layer.bindPopup(popupContent);
                  }

                  const handleHighlight = (e) => {
                    if (isMapActionActiveRef.current) {
                      if (mapRef.current) {
                        try { mapRef.current.closePopup(); } catch (err) { }
                        mapRef.current.fire('click', e);
                      }
                      return;
                    }
                    const featId = getFeatId(feature, layer);
                    if (activePredioLayerRef.current && activePredioLayerRef.current !== layer) {
                      try {
                        const prevColor = activePredioLayerRef.current._originalColor || '#3b82f6';
                        activePredioLayerRef.current.setStyle({ color: prevColor, weight: 2, fillColor: prevColor, fillOpacity: 0.3 });
                      } catch (e) { }
                    }
                    layer.setStyle({ color: '#00ffff', weight: 4.5, fillColor: '#00ffff', fillOpacity: 0.6 });
                    if (layer.bringToFront) layer.bringToFront();
                    activePredioLayerRef.current = layer;
                    setSelectedPredioId(featId);
                  };

                  layer.on('click', handleHighlight);
                  layer.on('popupopen', handleHighlight);

                  layer.on('popupclose', () => {
                    try {
                      layer.setStyle({ color: baseColor, weight: 2, fillColor: baseColor, fillOpacity: 0.3 });
                      if (activePredioLayerRef.current === layer) {
                        activePredioLayerRef.current = null;
                      }
                    } catch (e) { }
                  });

                  layer.on('contextmenu', (e) => {
                    if (isMapActionActiveRef.current) {
                      if (mapRef.current) {
                        mapRef.current.fire('contextmenu', e);
                      }
                      return;
                    }
                    L.DomEvent.stopPropagation(e);
                    const allFeats = capa.geojson?.features || [];
                    const featIdx = allFeats.indexOf(feature);
                    setFeatureContextMenu({
                      mouseX: e.originalEvent.clientX,
                      mouseY: e.originalEvent.clientY,
                      feature: feature,
                      featureIndex: featIdx >= 0 ? featIdx : 0,
                      type: 'generico',
                      layerName: capa.name,
                      temporalLayerId: capa.id
                    });
                  });
                }}
              />
            );
          }
          return null;
        })}

        {/* VECTOR: Catálogo de Ortofotos (Footprints) */}
        {showFootprints && catalogData && (
          <GeoJSON
            data={catalogData}
            style={geojsonStyle}
            onEachFeature={(feature, layer) => {
              layer.on('click', (e) => {
                if (isMapActionActiveRef.current) {
                  if (mapRef.current) {
                    try { mapRef.current.closePopup(); } catch (err) { }
                    mapRef.current.fire('click', e);
                  }
                  return;
                }
                layer.bindPopup(`<b>Archivo:</b> ${escapeHtml(feature.properties.nombre_archivo)}`).openPopup();
              });
            }}
          />
        )}


        {/* Líneas de la Regla confirmadas */}
        {measurePoints.length > 1 && (
          <Polyline positions={measurePoints} color="#fbbf24" weight={4} />
        )}

        {/* Línea de la Regla dinámica al mover el ratón */}
        {isMeasuring && measurePoints.length > 0 && mousePos && (
          <Polyline
            positions={[measurePoints[measurePoints.length - 1], mousePos]}
            color="#fbbf24"
            weight={4}
            dashArray="5, 10"
          />
        )}

        {/* Puntos (nodos) de la Regla */}
        {measurePoints.map((pt, idx) => (
          <CircleMarker key={idx} center={pt} radius={5} fillColor="#fbbf24" color="white" weight={2} fillOpacity={1} />
        ))}

        {/* Marcador de Ubicación del Usuario en Tiempo Real */}
        {userLocation && (
          <CircleMarker
            center={userLocation}
            radius={8}
            fillColor="#3b82f6"
            color="#ffffff"
            weight={2}
            fillOpacity={0.8}
            zIndexOffset={1000}
          >
            <Popup>¡Estás aquí!</Popup>
          </CircleMarker>
        )}

        <MapInteractionHandler onInteraction={() => setFeatureContextMenu(null)} />
        <InteractiveZoomHandler mode={zoomMode} setMode={setZoomMode} />

        {/* Escalímetro (Métrico) en la esquina inferior derecha */}
        <ScaleControl position="bottomright" imperial={false} />
      </MapContainer>

      {/* Barra de Estado inferior estilo QGIS */}
      <QgisStatusBar map={map} />

      {/* Modal de Procesamiento de Ortofoto Eliminado */}

      {/* Notificaciones (Toast) */}
      {toastMsg && (
        <div className={`toast ${toastMsg.type}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {toastMsg.type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
            <span className="toast-title">{toastMsg.title}</span>
          </div>
          <span className="toast-message">{toastMsg.message}</span>
        </div>
      )}

      {/* Tracker de Progreso GDAL (Multitask) */}
      <div style={{ position: 'absolute', top: '20px', right: isSidebarOpen ? '340px' : '20px', display: 'flex', flexDirection: 'column', gap: '10px', zIndex: 1000, pointerEvents: 'none', transition: 'right 0.3s ease' }}>
        {activeTasks.map(task => (
          <div key={task.id} className={`gdal-progress-tracker ${task.minimized ? 'minimized' : ''}`} style={{ position: 'relative', bottom: 'auto', right: 'auto', width: task.minimized ? 'auto' : '320px', pointerEvents: 'auto' }}>
            <div className="tracker-header">
              <span className="tracker-title">
                <Loader2 size={16} className={task.status === 'procesando' ? 'spin' : ''} />
                <span style={{ maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={task.filename}>
                  {task.status === 'procesando' ? `Procesando: ${task.filename}` :
                    task.status === 'completado' ? `¡Lista: ${task.filename}!` : `Error: ${task.filename}`}
                </span>
              </span>
              <div style={{ display: 'flex', gap: '5px' }}>
                <button
                  className="tracker-minimize"
                  onClick={() => setActiveTasks(prev => prev.map(t => t.id === task.id ? { ...t, minimized: !t.minimized } : t))}
                >
                  {task.minimized ? '+' : '-'}
                </button>
                <button className="tracker-close" onClick={() => setActiveTasks(prev => prev.filter(t => t.id !== task.id))}>
                  <X size={16} />
                </button>
              </div>
            </div>

            {!task.minimized && (
              <div className="tracker-body">
                <div className="progress-bar-bg">
                  <div
                    className={`progress-bar-fill ${task.status}`}
                    style={{ width: `${Math.max(0, task.progress)}%` }}
                  ></div>
                </div>
                <div className="tracker-details">
                  <span>{task.status === 'error' ? 'Fallo' : `${task.progress}% Completado`}</span>
                  <span>GDAL Engine</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      {activeTableData && (() => {
        let name = 'Vértices';
        let layerData = verticesData;
        if (activeTableData === 'predios') { name = 'Predios'; layerData = prediosData; }
        else if (activeTableData === 'lineas') { name = 'Linderos'; layerData = lineasData; }
        else if (activeTableData !== 'vertices') {
          const capa = capasAdicionales.find(c => c.tabla_db === activeTableData);
          if (capa) {
            name = capa.nombre_capa;
            layerData = geoJsonCacheAdicionales[activeTableData];
          }
        }
        return (
          <AttributeTable
            layerName={name}
            data={layerData}
            onClose={() => setActiveTableData(null)}
            hiddenFeatureIds={hiddenFeatureIds}
            setHiddenFeatureIds={setHiddenFeatureIds}
            selectedId={activeTableData === 'predios' ? selectedPredioId : null}
            onRowClick={(feature) => {
              const p = feature.properties || {};
              const featId = p.id ?? feature.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL;
              if (featId) setSelectedPredioId(featId);
              zoomToFeature(feature);
            }}
            onRowContextMenu={(e, feature) => {
              if (activeTableData !== 'predios') return;
              setFeatureContextMenu({
                feature: feature,
                mouseX: e.clientX,
                mouseY: e.clientY
              });
            }}
          />
        );
      })()}

      {showAtlasModal && importedShapes && (
        <ShapefileAtlasModal
          geoJsonData={importedShapes}
          fileName={atlasFileName || "Capa Adicional"}
          initialIndex={atlasInitialIndex}
          classifiedData={atlasClassifiedData || (qgisLinderosLines.length || qgisTextoFeatures.length ? { lines: qgisLinderosLines, texts: qgisTextoFeatures, polygons: qgisPrediosPolygons } : null)}
          onClose={() => setShowAtlasModal(false)}
          onCancelAll={handleCancelTempShapes}
          onSavedPredio={(savedInfo) => {
            setShowAtlasModal(false);
            fetchMapData();
            if (!showPredios) setShowPredios(true);
            if (showVertices) { setVerticesData(null); toggleVertices(); setTimeout(toggleVertices, 400); }
            if (showLineas) { setLineasData(null); toggleLineas(); setTimeout(toggleLineas, 400); }

            if (savedInfo) {
              if (savedInfo.id) {
                setSelectedPredioId(savedInfo.id);
              }

              const pts = savedInfo.latLngs || savedInfo.positions;
              if (map && pts && pts.length > 0) {
                try {
                  const bounds = L.latLngBounds(pts);
                  if (bounds.isValid()) {
                    map.flyToBounds(bounds, { padding: [80, 80], duration: 1.2, maxZoom: 19 });
                  }
                } catch (e) {
                  console.warn("No se pudo centrar mapa en predio:", e);
                }
              }

              if (savedInfo.batch) {
                setToastMsg({
                  type: 'success',
                  title: 'Predios Incorporados',
                  message: `Se guardaron exitosamente ${savedInfo.count} predios en la base de datos.`
                });
              } else {
                const cod = savedInfo.cod_catastral || '';
                setToastMsg({
                  type: 'success',
                  title: 'Predio Incorporado',
                  message: cod
                    ? `El predio ${cod} fue incorporado exitosamente y se muestra en el mapa.`
                    : 'El predio fue incorporado exitosamente y se muestra en el mapa.'
                });
              }

              // Retirar el polígono temporal para que no se duplique con la capa oficial
              if (importedShapes?.features?.length <= 1) {
                setImportedShapes(null);
                if (shapefileInputRef.current) shapefileInputRef.current.value = '';
              } else if (importedShapes?.features && savedInfo.featureIndex !== undefined) {
                setImportedShapes(prev => {
                  if (!prev || !prev.features) return null;
                  const rem = prev.features.filter((_, idx) => idx !== savedInfo.featureIndex);
                  return rem.length > 0 ? { ...prev, features: rem } : null;
                });
              }
            }
          }}
        />
      )}

      {/* Modal Carga Shapefile Dinámico */}
      {showShapefileUploader && (
        <ShapefileUploader
          initialImportType={shapefileInitialType}
          onClose={() => {
            setShowShapefileUploader(false);
            setShapefileInitialType('catastro_base');
          }}
          authToken={authToken}
          user={currentUser}
          onAddTemporalLayer={handleAddTemporalLayer}
          onOpenAtlasWithoutDB={(geojson, layerTitle, classifiedData = null) => {
            setAtlasInitialIndex(0);
            setAtlasFileName(layerTitle || 'Capa Temporal');
            setImportedShapes(geojson);
            if (classifiedData) {
              setAtlasClassifiedData(classifiedData);
            }
            setShowImportedShapes(true);
            setShowAtlasModal(true);
          }}
          onSuccess={() => {
            setShowShapefileUploader(false);
            setPrediosData(null);
            if (showPredios) fetchMapData();
            // Refrescar capas adicionales si están activas
            fetchCapasAdicionales();
            // Refrescar vértices y líneas si están activos
            if (showVertices) { setVerticesData(null); toggleVertices(); setTimeout(toggleVertices, 500); }
            if (showLineas) { setLineasData(null); toggleLineas(); setTimeout(toggleLineas, 500); }
          }}
        />
      )}

      {/* Modal Reporte Planimétrico */}
      {showReportModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="glass-panel" style={{ padding: '24px', width: '400px', maxWidth: '90%', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--primary)' }}>Reporte Planimétrico</h3>
              <button onClick={() => setShowReportModal(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={20} /></button>
            </div>
            <div>
              <label style={{ fontSize: '0.9rem', marginBottom: '8px', display: 'block' }}>Ingrese el Código Catastral del predio:</label>
              <input
                type="text"
                className="sidebar-input"
                value={reportCodigo}
                onChange={(e) => setReportCodigo(e.target.value)}
                placeholder="Ej. 010101001"
                autoFocus
                onKeyDown={async (e) => {
                  if (e.key === 'Enter') {
                    const cod = reportCodigo.trim();
                    if (!cod) {
                      showError('Por favor ingrese un código catastral válido.');
                      return;
                    }
                    try {
                      const res = await fetch(`${API_URL}/api/gis/codigos/buscar/${cod}`, {
                        headers: { 'Authorization': `Bearer ${authToken}` }
                      });
                      if (res.ok) {
                        setShowReportModal(false);
                        navigate(`/reporte/planimetrico/codigo/${cod}`);
                      } else {
                        showError('El predio con el código especificado no existe en la base de datos.');
                      }
                    } catch (error) {
                      showError('Error al conectar con el servidor.');
                    }
                  }
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
              <button
                className="btn-secondary"
                onClick={() => setShowReportModal(false)}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer' }}
              >
                Cancelar
              </button>
              <button
                className="btn-primary"
                onClick={async () => {
                  const cod = reportCodigo.trim();
                  if (!cod) {
                    showError('Por favor ingrese un código catastral válido.');
                    return;
                  }

                  try {
                    const res = await fetch(`${API_URL}/api/gis/codigos/buscar/${cod}`, {
                      headers: { 'Authorization': `Bearer ${authToken}` }
                    });
                    if (res.ok) {
                      setShowReportModal(false);
                      navigate(`/reporte/planimetrico/codigo/${cod}`);
                    } else {
                      showError('El predio con el código especificado no existe en la base de datos.');
                    }
                  } catch (error) {
                    showError('Error al conectar con el servidor.');
                  }
                }}
                style={{ padding: '8px 16px', borderRadius: '6px' }}
              >
                Generar Reporte
              </button>
            </div>
          </div>
        </div>
      )}

      {reporteLinderacionCode && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 10000
        }}>
          <div style={{
            background: 'var(--bg-panel)',
            padding: '24px',
            borderRadius: '8px',
            minWidth: '350px',
            maxWidth: '500px',
            boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
            border: '1px solid var(--card-border)'
          }}>
            <h3 style={{ margin: '0 0 16px 0', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertCircle color="#8b5cf6" size={24} />
              Reporte Planimétrico
            </h3>
            <p style={{ color: 'var(--text-main)', fontSize: '1rem', marginBottom: '24px' }}>
              Deseas ir al reporte planimétrico para el código catastral: <br />
              <strong style={{ fontSize: '1.1rem', color: '#8b5cf6', display: 'block', marginTop: '8px' }}>{reporteLinderacionCode}</strong>
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                className="btn-secondary"
                onClick={() => setReporteLinderacionCode(null)}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer' }}
              >
                Cancelar
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  const targetCode = String(reporteLinderacionCode).trim();
                  setReporteLinderacionCode(null);
                  if (isNaN(Number(targetCode)) || targetCode.length >= 10 || targetCode.includes('TEMP') || targetCode.startsWith('offline_')) {
                    navigate(`/reporte/planimetrico/codigo/${encodeURIComponent(targetCode)}`);
                  } else {
                    navigate(`/reporte/planimetrico/${targetCode}`);
                  }
                }}
                style={{ padding: '8px 16px', borderRadius: '6px', background: '#8b5cf6', color: '#fff', border: 'none', cursor: 'pointer' }}
              >
                Ir a Reporte
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
