import proj4 from 'proj4';
import shpwrite from '@mapbox/shp-write';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

const PRJ_32717 =
  'PROJCS["WGS_1984_UTM_Zone_17S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-81.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

export const QGIS_CATEGORY_PALETTE = [
  '#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2',
  '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#9333ea'
];

export function getCategoryColor(rawVal) {
  const s = String(rawVal ?? 'SIN_DATO').trim();
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
  }
  return QGIS_CATEGORY_PALETTE[Math.abs(hash) % QGIS_CATEGORY_PALETTE.length];
}

export function toLatLngPair(c) {
  if (!c || c.length < 2) return [0, 0];
  if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
    const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
    return [pt[1], pt[0]];
  }
  return [c[1], c[0]];
}

export function toUtmPair(c) {
  if (!c || c.length < 2) return [0, 0];
  if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
    return [Number(c[0]), Number(c[1])];
  }
  const pt = proj4('EPSG:4326', 'EPSG:32717', [c[0], c[1]]);
  return [pt[0], pt[1]];
}

/**
 * Genera etiquetas dinámicas estilo QGIS a partir de cualquier columna de atributos
 * de un GeoJSON (Polígono -> centroide, Línea -> punto medio + ángulo paralelo, Punto -> posición).
 */
export function buildDynamicLayerLabels(geojson, fieldName, color = '#0f172a') {
  if (!geojson?.features || !fieldName) return [];
  const items = [];
  const feats = geojson.features;

  for (let i = 0; i < feats.length; i++) {
    const f = feats[i];
    if (!f?.geometry || !f?.properties) continue;
    const rawVal = f.properties[fieldName];
    if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') continue;
    const displayText = typeof rawVal === 'number' && !Number.isInteger(rawVal)
      ? Number(rawVal).toFixed(2)
      : String(rawVal).trim();

    const gType = f.geometry.type;
    let latLng = null;
    let angle = 0;

    if (gType === 'Point') {
      latLng = toLatLngPair(f.geometry.coordinates);
      angle = Number(f.properties.txtangle ?? 0) || 0;
    } else if (gType === 'LineString' || gType === 'MultiLineString') {
      const coords = gType === 'LineString' ? f.geometry.coordinates : f.geometry.coordinates?.[0];
      if (coords && coords.length >= 2) {
        const midIdx = Math.floor((coords.length - 1) / 2);
        const p1 = toLatLngPair(coords[midIdx]);
        const p2 = toLatLngPair(coords[Math.min(coords.length - 1, midIdx + 1)]);
        latLng = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
        let deg = Math.atan2(-(p2[0] - p1[0]), p2[1] - p1[1]) * (180 / Math.PI);
        if (deg > 90) deg -= 180;
        if (deg < -90) deg += 180;
        angle = Math.round(deg * 10) / 10;
      }
    } else if (gType === 'Polygon' || gType === 'MultiPolygon') {
      const ring = gType === 'Polygon' ? f.geometry.coordinates?.[0] : f.geometry.coordinates?.[0]?.[0];
      if (ring && ring.length >= 3) {
        let sumLat = 0;
        let sumLng = 0;
        const count = ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] ? ring.length - 1 : ring.length;
        for (let k = 0; k < count; k++) {
          const ll = toLatLngPair(ring[k]);
          sumLat += ll[0];
          sumLng += ll[1];
        }
        latLng = [sumLat / count, sumLng / count];
      }
    }

    if (latLng) {
      items.push({
        idx: i,
        key: `dyn_${fieldName}_${i}`,
        latLng,
        displayText,
        angle,
        fontSize: 11,
        fontColor: color
      });
    }
  }
  return items;
}

/**
 * Snapping magnético multi-capa (vértices y segmentos visibles en pantalla).
 */
export function findMagneticSnap(latLngPair, map, { lines = [], polygons = [], externalGeoJsons = [] } = {}, pixelTol = 12) {
  if (!map || !latLngPair) return { snapped: false, latLng: latLngPair };
  const targetPx = map.latLngToContainerPoint(latLngPair);
  const bounds = map.getBounds().pad(0.08);

  let bestVertex = null;
  let bestVertexDist = pixelTol;
  let bestSegPt = null;
  let bestSegDist = pixelTol;

  const considerRingOrLine = (latLngList) => {
    if (!latLngList || latLngList.length === 0) return;
    for (let i = 0; i < latLngList.length; i++) {
      const ll = latLngList[i];
      if (!bounds.contains(ll)) continue;
      const p = map.latLngToContainerPoint(ll);
      const d = Math.hypot(p.x - targetPx.x, p.y - targetPx.y);
      if (d < bestVertexDist) {
        bestVertexDist = d;
        bestVertex = ll;
      }
    }
    for (let i = 0; i < latLngList.length - 1; i++) {
      const a = latLngList[i];
      const b = latLngList[i + 1];
      if (!bounds.contains(a) && !bounds.contains(b)) continue;
      const p1 = map.latLngToContainerPoint(a);
      const p2 = map.latLngToContainerPoint(b);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1) continue;
      const t = Math.max(0, Math.min(1, ((targetPx.x - p1.x) * dx + (targetPx.y - p1.y) * dy) / lenSq));
      const projX = p1.x + t * dx;
      const projY = p1.y + t * dy;
      const d = Math.hypot(projX - targetPx.x, projY - targetPx.y);
      if (d < bestSegDist) {
        bestSegDist = d;
        const snappedLL = map.containerPointToLatLng([projX, projY]);
        bestSegPt = [snappedLL.lat, snappedLL.lng];
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const lf = lines[i];
    const pts = lf._cachedLatLngs || lf.geometry?.coordinates?.map(toLatLngPair);
    if (pts) considerRingOrLine(pts);
  }
  for (let i = 0; i < polygons.length; i++) {
    const pf = polygons[i];
    const ring = pf._cachedLatLngs || (pf.geometry?.type === 'Polygon' ? pf.geometry.coordinates?.[0]?.map(toLatLngPair) : null);
    if (ring) considerRingOrLine(ring);
  }
  for (let g = 0; g < externalGeoJsons.length; g++) {
    const feats = externalGeoJsons[g]?.features || [];
    const maxScan = Math.min(feats.length, 1500);
    for (let fIdx = 0; fIdx < maxScan; fIdx++) {
      const geom = feats[fIdx]?.geometry;
      if (!geom) continue;
      if (geom.type === 'Polygon' && geom.coordinates?.[0]) {
        // Filtrado rápido por primer punto
        const firstLL = toLatLngPair(geom.coordinates[0][0]);
        if (bounds.contains(firstLL)) considerRingOrLine(geom.coordinates[0].map(toLatLngPair));
      } else if (geom.type === 'MultiPolygon' && geom.coordinates?.[0]?.[0]) {
        const firstLL = toLatLngPair(geom.coordinates[0][0][0]);
        if (bounds.contains(firstLL)) considerRingOrLine(geom.coordinates[0][0].map(toLatLngPair));
      } else if (geom.type === 'LineString' && geom.coordinates?.length) {
        const firstLL = toLatLngPair(geom.coordinates[0]);
        if (bounds.contains(firstLL)) considerRingOrLine(geom.coordinates.map(toLatLngPair));
      }
    }
  }

  // Priorizar siempre vértice exacto sobre segmento (estándar QGIS)
  if (bestVertex) return { snapped: true, latLng: bestVertex, kind: 'vertex' };
  if (bestSegPt) return { snapped: true, latLng: bestSegPt, kind: 'segment' };
  return { snapped: false, latLng: latLngPair, kind: null };
}

/**
 * Calcula el ángulo en pantalla (-90° a 90°) paralelo al segmento de lindero o polígono más cercano.
 */
export function computeParallelLineAngle(latLngPair, map, { lines = [], polygons = [] } = {}) {
  if (!map || !latLngPair) return null;
  const ptPx = map.latLngToContainerPoint(latLngPair);
  let bestDistSq = Infinity;
  let bestAngle = null;

  const scanSegments = (pts) => {
    if (!pts || pts.length < 2) return;
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = map.latLngToContainerPoint(pts[i]);
      const p2 = map.latLngToContainerPoint(pts[i + 1]);
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1) continue;
      const t = Math.max(0, Math.min(1, ((ptPx.x - p1.x) * dx + (ptPx.y - p1.y) * dy) / lenSq));
      const dSq = (ptPx.x - (p1.x + t * dx)) ** 2 + (ptPx.y - (p1.y + t * dy)) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        let deg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (deg > 90) deg -= 180;
        if (deg < -90) deg += 180;
        bestAngle = Math.round(deg * 10) / 10;
      }
    }
  };

  lines.forEach(lf => scanSegments(lf._cachedLatLngs || lf.geometry?.coordinates?.map(toLatLngPair)));
  polygons.forEach(pf => {
    const ring = pf._cachedLatLngs || (pf.geometry?.type === 'Polygon' ? pf.geometry.coordinates?.[0]?.map(toLatLngPair) : null);
    scanSegments(ring);
  });

  return bestAngle;
}

/**
 * Exporta todo el espacio de trabajo QGIS (Polígonos, Líneas y Textos rotados con txtangle)
 * a un archivo Shapefile comprimido (.zip) en UTM Zona 17S (EPSG:32717).
 */
export async function exportQgisToShapefileZip({ polygons = [], lines = [], texts = [], layerName = 'proyecto_qgis' }) {
  const features = [];

  polygons.forEach((pf, idx) => {
    const rawRing = pf.geometry?.type === 'Polygon' ? pf.geometry.coordinates?.[0] : pf.geometry?.coordinates?.[0]?.[0];
    if (!rawRing || rawRing.length < 3) return;
    const utmRing = rawRing.map(toUtmPair);
    if (utmRing[0][0] !== utmRing[utmRing.length - 1][0] || utmRing[0][1] !== utmRing[utmRing.length - 1][1]) {
      utmRing.push([...utmRing[0]]);
    }
    features.push({
      type: 'Feature',
      properties: {
        id: idx + 1,
        nombre: String(pf.properties?.nombre || `Poligono_${idx + 1}`).slice(0, 80),
        color: String(pf._style?.color || '#e11d48').slice(0, 12)
      },
      geometry: { type: 'Polygon', coordinates: [utmRing] }
    });
  });

  lines.forEach((lf, idx) => {
    const coords = lf.geometry?.coordinates;
    if (!coords || coords.length < 2) return;
    const utmLine = (lf.geometry.type === 'MultiLineString' ? coords[0] : coords).map(toUtmPair);
    features.push({
      type: 'Feature',
      properties: {
        id: idx + 1,
        nombre: String(lf.properties?.nombre || `Lindero_${idx + 1}`).slice(0, 80),
        trazo: String(lf._style?.dashType || 'solid').slice(0, 16),
        color: String(lf._style?.color || '#475569').slice(0, 12),
        grosor: Number(lf._style?.weight || 2.5)
      },
      geometry: { type: 'LineString', coordinates: utmLine }
    });
  });

  texts.forEach((tf, idx) => {
    const coords = tf.geometry?.coordinates;
    if (!coords || coords.length < 2) return;
    const utmPt = toUtmPair(coords);
    const texto = String(tf.properties?.texto || tf._parsedText || '').trim();
    if (!texto) return;
    features.push({
      type: 'Feature',
      properties: {
        id: idx + 1,
        texto: texto.slice(0, 120),
        txtangle: Number(tf.properties?.txtangle ?? tf._parsedAngle ?? 0),
        escala: Number(tf._fontScale || 1),
        color: String(tf._fontColor || '#0f172a').slice(0, 12)
      },
      geometry: { type: 'Point', coordinates: utmPt }
    });
  });

  if (features.length === 0) {
    throw new Error('No hay geometrías ni textos en el lienzo QGIS para exportar.');
  }

  const safeBase = String(layerName || 'proyecto_qgis').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'proyecto_qgis';
  const fc = { type: 'FeatureCollection', features };
  const options = {
    outputType: 'blob',
    compression: 'STORE',
    prj: PRJ_32717,
    types: {
      point: `${safeBase}_textos`,
      multipoint: `${safeBase}_textos`,
      line: `${safeBase}_linderos`,
      linestring: `${safeBase}_linderos`,
      multilinestring: `${safeBase}_linderos`,
      polygon: `${safeBase}_poligonos`,
      multipolygon: `${safeBase}_poligonos`
    }
  };

  const content = await Promise.resolve(shpwrite.zip(fc, options));
  let blob = content;
  if (content && typeof content.generateAsync === 'function') {
    blob = await content.generateAsync({ type: 'blob', compression: 'STORE' });
  } else if (content && typeof content.generate === 'function') {
    blob = content.generate({ type: 'blob', compression: 'STORE' });
  }
  const finalBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'application/zip' });
  const url = URL.createObjectURL(finalBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}_utm17s.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Exporta Polígonos, Líneas y Textos rotados (entidades TEXT con ángulo nativo) a AutoCAD (.dxf) en UTM 17S.
 */
export function exportQgisToDXF({ polygons = [], lines = [], texts = [], layerName = 'proyecto_qgis' }) {
  if (polygons.length === 0 && lines.length === 0 && texts.length === 0) {
    throw new Error('No hay elementos en el lienzo QGIS para exportar a CAD.');
  }

  let dxf = '0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';

  polygons.forEach((pf) => {
    const rawRing = pf.geometry?.type === 'Polygon' ? pf.geometry.coordinates?.[0] : pf.geometry?.coordinates?.[0]?.[0];
    if (!rawRing || rawRing.length < 3) return;
    const utmPts = rawRing.map(toUtmPair);
    dxf += `0\nLWPOLYLINE\n8\nCATASTRO_POLIGONOS\n90\n${utmPts.length}\n70\n1\n`;
    utmPts.forEach(([x, y]) => {
      dxf += `10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n`;
    });
  });

  lines.forEach((lf) => {
    const coords = lf.geometry?.coordinates;
    if (!coords || coords.length < 2) return;
    const utmPts = (lf.geometry.type === 'MultiLineString' ? coords[0] : coords).map(toUtmPair);
    dxf += `0\nLWPOLYLINE\n8\nCATASTRO_LINDEROS\n90\n${utmPts.length}\n70\n0\n`;
    utmPts.forEach(([x, y]) => {
      dxf += `10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n`;
    });
  });

  texts.forEach((tf) => {
    const coords = tf.geometry?.coordinates;
    if (!coords || coords.length < 2) return;
    const [x, y] = toUtmPair(coords);
    const rawTxt = String(tf.properties?.texto || tf._parsedText || '').replace(/[\r\n]+/g, ' ').trim();
    if (!rawTxt) return;
    // En pantalla CSS rotate(+ang) es horario; en AutoCAD DXF código 50 es antihorario
    const cssAng = Number(tf.properties?.txtangle ?? tf._parsedAngle ?? 0);
    const cadAngle = ((-cssAng % 360) + 360) % 360;
    const textHeight = (2.2 * Number(tf._fontScale || 1)).toFixed(2);
    dxf += `0\nTEXT\n8\nCATASTRO_TEXTOS\n10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n30\n0.0\n40\n${textHeight}\n1\n${rawTxt}\n50\n${cadAngle.toFixed(2)}\n`;
  });

  dxf += '0\nENDSEC\n0\nEOF\n';

  const safeBase = String(layerName || 'proyecto_qgis').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'proyecto_qgis';
  const blob = new Blob([dxf], { type: 'application/dxf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}_utm17s.dxf`;
  a.click();
  URL.revokeObjectURL(url);
}
