import { useState, useEffect, useCallback } from 'react';
import { API_URL } from '../../../services/api';

const FEATURE_STYLES_KEY = 'catastro_feature_styles';

const guardarEstilosLocales = (estilos) => {
  try {
    localStorage.setItem(FEATURE_STYLES_KEY, JSON.stringify(estilos));
  } catch { /* almacenamiento lleno o bloqueado: no es crítico */ }
};

const estiloPorDefectoCapa = (c) => ({
  color: c.color || (c.tipo_capa === 'limite_cantonal' ? '#ef4444' : c.tipo_capa === 'limite_parroquial' ? '#06b6d4' : '#a855f7'),
  borderColor: c.borde_color || (c.tipo_capa === 'limite_cantonal' ? '#b91c1c' : c.tipo_capa === 'limite_parroquial' ? '#0891b2' : '#7e22ce'),
  opacity: c.opacidad !== undefined ? Number(c.opacidad) : 0.35,
  weight: c.borde_grosor || 2
});

/**
 * Capas adicionales y límites (cantonal/parroquial) que vienen del servidor:
 * catálogo, capas activas, GeoJSON descargado (caché), estilos de capa y de cada elemento.
 */
export default function useCapasAdicionales({ authToken }) {
  const [capasAdicionales, setCapasAdicionales] = useState([]);
  const [activeCapasAdicionales, setActiveCapasAdicionales] = useState({});
  const [geoJsonCacheAdicionales, setGeoJsonCacheAdicionales] = useState({});
  const [expandedCapasAdicionales, setExpandedCapasAdicionales] = useState({});
  const [layerStyles, setLayerStyles] = useState({});
  const [featureStyles, setFeatureStyles] = useState(() => {
    try {
      const saved = localStorage.getItem(FEATURE_STYLES_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [featureStylesRevision, setFeatureStylesRevision] = useState(0);

  const authHeaders = useCallback(() => ({ 'Authorization': `Bearer ${authToken}` }), [authToken]);

  // ---------- Estilos ----------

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

  const esIdDeBase = (featId) => featId && (typeof featId === 'number' || !isNaN(Number(featId)));

  const handleUpdateFeatureStyle = async (capaTabla, featId, newStyle) => {
    const featKey = `${capaTabla}_${featId}`;
    setFeatureStyles(prev => {
      const current = prev[featKey] || prev[String(featId)] || {};
      const updated = { ...prev, [featKey]: { ...current, ...newStyle } };
      guardarEstilosLocales(updated);
      return updated;
    });
    setFeatureStylesRevision(r => r + 1);

    if (esIdDeBase(featId)) {
      try {
        await fetch(`${API_URL}/api/gis/elemento-adicional/${featId}/estilo`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(newStyle)
        });
      } catch (err) {
        console.warn('No se pudo persistir el estilo individual en backend:', err);
      }
    }
  };

  const handleResetFeatureStyle = async (capaTabla, featId) => {
    const featKey = `${capaTabla}_${featId}`;
    setFeatureStyles(prev => {
      const next = { ...prev };
      delete next[featKey];
      delete next[String(featId)];
      guardarEstilosLocales(next);
      return next;
    });
    setFeatureStylesRevision(r => r + 1);

    if (esIdDeBase(featId)) {
      try {
        await fetch(`${API_URL}/api/gis/elemento-adicional/${featId}/estilo`, {
          method: 'DELETE',
          headers: authHeaders()
        });
      } catch (err) {
        console.warn('No se pudo resetear el estilo individual en backend:', err);
      }
    }
  };

  const handleUpdateLayerStyle = async (tabla_db, newStyle) => {
    const normalizedStyle = { ...newStyle };
    if (normalizedStyle.opacidad !== undefined && normalizedStyle.opacity === undefined) {
      normalizedStyle.opacity = Number(normalizedStyle.opacidad);
    } else if (normalizedStyle.opacity !== undefined && normalizedStyle.opacidad === undefined) {
      normalizedStyle.opacidad = Number(normalizedStyle.opacity);
    }
    setLayerStyles(prev => ({ ...prev, [tabla_db]: { ...(prev[tabla_db] || {}), ...normalizedStyle } }));
    // Persistir en backend las columnas estándar si vienen en el cambio
    const backendPayload = {};
    if (normalizedStyle.color !== undefined) backendPayload.color = normalizedStyle.color;
    if (normalizedStyle.borderColor !== undefined) backendPayload.borde_color = normalizedStyle.borderColor;
    if (normalizedStyle.opacidad !== undefined) backendPayload.opacidad = normalizedStyle.opacidad;
    if (normalizedStyle.weight !== undefined) backendPayload.borde_grosor = normalizedStyle.weight;
    if (Object.keys(backendPayload).length > 0) {
      try {
        await fetch(`${API_URL}/api/gis/capas-adicionales/${encodeURIComponent(tabla_db)}/estilo`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(backendPayload)
        });
      } catch (err) {
        console.warn('No se pudo persistir el estilo de la capa:', err);
      }
    }
  };

  // ---------- Datos ----------

  /**
   * Descarga el GeoJSON de una capa, lo guarda en caché y carga los estilos por elemento.
   * Devuelve el GeoJSON, o null si la respuesta no es válida. Lanza si falla la red.
   */
  const descargarCapa = async (tabla_db) => {
    const res = await fetch(`${API_URL}/api/gis/capa-adicional/${encodeURIComponent(tabla_db)}`, { headers: authHeaders() });
    if (!res.ok) return null;
    const geojson = await res.json();
    if (!geojson || (geojson.type !== 'FeatureCollection' && geojson.type !== 'Feature')) {
      console.error('Invalid GeoJSON returned:', geojson);
      return null;
    }
    setGeoJsonCacheAdicionales(prev => ({ ...prev, [tabla_db]: geojson }));
    const loadedStyles = {};
    geojson.features?.forEach(feat => {
      if (feat.properties?._estilo) {
        const fId = feat.properties.id ?? feat.id;
        if (fId) loadedStyles[`${tabla_db}_${fId}`] = feat.properties._estilo;
      }
    });
    if (Object.keys(loadedStyles).length > 0) {
      setFeatureStyles(prev => ({ ...loadedStyles, ...prev }));
    }
    return geojson;
  };

  const fetchCapasAdicionales = async () => {
    try {
      const res = await fetch(`${API_URL}/api/gis/capas-adicionales`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setCapasAdicionales(data);
        const styles = {};
        data.forEach(c => { styles[c.tabla_db] = estiloPorDefectoCapa(c); });
        setLayerStyles(prev => ({ ...styles, ...prev }));
      }
    } catch (err) {
      console.error('Error fetching capas adicionales', err);
    }
  };

  useEffect(() => {
    if (authToken) fetchCapasAdicionales();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  // ---------- Mostrar / ocultar ----------

  const toggleExpandCapaAdicional = async (tabla_db) => {
    const isExp = !!expandedCapasAdicionales[tabla_db];
    setExpandedCapasAdicionales(prev => ({ ...prev, [tabla_db]: !isExp }));
    if (!isExp && !geoJsonCacheAdicionales[tabla_db]) {
      try {
        await descargarCapa(tabla_db);
      } catch (err) {
        console.error('Error fetching capa adicional GeoJSON on expand', err);
      }
    }
  };

  const toggleCapaAdicional = async (tabla_db) => {
    const isCurrentlyActive = activeCapasAdicionales[tabla_db];
    setActiveCapasAdicionales(prev => ({ ...prev, [tabla_db]: !isCurrentlyActive }));

    if (!isCurrentlyActive && !geoJsonCacheAdicionales[tabla_db]) {
      let ok = false;
      try {
        ok = !!(await descargarCapa(tabla_db));
      } catch (err) {
        console.error('Error fetching capa adicional GeoJSON', err);
      }
      if (!ok) setActiveCapasAdicionales(prev => ({ ...prev, [tabla_db]: false }));
    }
  };

  const handleShowAllCapasAdicionales = async () => {
    const updates = {};
    for (const c of capasAdicionales) {
      updates[c.tabla_db] = true;
      if (!geoJsonCacheAdicionales[c.tabla_db]) {
        try {
          const res = await fetch(`${API_URL}/api/gis/capa-adicional/${encodeURIComponent(c.tabla_db)}`, { headers: authHeaders() });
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

  return {
    capasAdicionales, setCapasAdicionales,
    activeCapasAdicionales, setActiveCapasAdicionales,
    geoJsonCacheAdicionales, setGeoJsonCacheAdicionales,
    expandedCapasAdicionales, setExpandedCapasAdicionales,
    layerStyles, setLayerStyles,
    featureStyles, setFeatureStyles,
    featureStylesRevision,
    getFeatureCustomStyle,
    handleUpdateFeatureStyle, handleResetFeatureStyle, handleUpdateLayerStyle,
    fetchCapasAdicionales, toggleCapaAdicional, toggleExpandCapaAdicional,
    handleShowAllCapasAdicionales, handleHideAllCapasAdicionales,
  };
}
