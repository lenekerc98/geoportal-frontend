import L from 'leaflet';
import proj4 from 'proj4';
import JSZip from 'jszip';
import shp, { parseShp, parseDbf, combine } from 'shpjs';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

/**
 * Normaliza y limpia cualquier valor de ángulo a grados (0 a 360 o -180 a 180).
 * Soporta DXF radians o DBF degrees.
 */
export function normalizeTextAngle(rawAngle) {
  if (rawAngle === null || rawAngle === undefined || rawAngle === '') return 0;
  const num = parseFloat(rawAngle);
  if (isNaN(num)) return 0;

  // Si el valor está entre -2*PI y 2*PI pero no es un entero común, verificar si son radianes
  // En DXF/Shapefile normalmente ya viene en grados (ej: 45, 90, 135)
  let deg = num;
  // Normalizar entre -180 y 180 para legibilidad horizontal en pantalla
  deg = deg % 360;
  if (deg > 180) deg -= 360;
  if (deg < -180) deg += 360;
  return deg;
}

/**
 * Normaliza las coordenadas de cualquier geometría a WGS84 [lat, lng] y UTM [x, y].
 */
export function extractLeafletAndUtm(coords, isPolygon = false) {
  const toUtm = (lng, lat) => proj4('EPSG:4326', 'EPSG:32717', [lng, lat]);
  const toLatLng = (x, y) => {
    const pt = proj4('EPSG:32717', 'EPSG:4326', [x, y]);
    return [pt[1], pt[0]];
  };

  const isUtmPoint = (x, y) => Math.abs(x) > 180 || Math.abs(y) > 90;

  if (!Array.isArray(coords) || coords.length === 0) return { latLngs: [], utmCoords: [] };

  // Caso Punto
  if (typeof coords[0] === 'number') {
    const [c1, c2] = coords;
    if (isUtmPoint(c1, c2)) {
      const ll = toLatLng(c1, c2);
      return { latLngs: [ll], utmCoords: [[c1, c2]] };
    } else {
      const utm = toUtm(c1, c2);
      return { latLngs: [[c2, c1]], utmCoords: [utm] };
    }
  }

  // Caso Línea o Polígono
  const latLngs = [];
  const utmCoords = [];

  coords.forEach(pt => {
    if (Array.isArray(pt) && pt.length >= 2) {
      const [c1, c2] = pt;
      if (isUtmPoint(c1, c2)) {
        const ll = toLatLng(c1, c2);
        latLngs.push(ll);
        utmCoords.push([c1, c2]);
      } else {
        const utm = toUtm(c1, c2);
        latLngs.push([c2, c1]);
        utmCoords.push(utm);
      }
    }
  });

  return { latLngs, utmCoords };
}

/**
 * Clasifica de forma inteligente las geometrías de un Shapefile (único o multi-capa .zip)
 * separando en:
 * - Predios (Polígonos)
 * - Linderos (Líneas y Polilíneas)
 * - Texto / Nombres (Puntos con rótulos y txtangle)
 * - Puntos / Vértices (Puntos de referencia)
 */
export function classifyGeoJsonGeometries(rawGeoJson) {
  const collections = Array.isArray(rawGeoJson) ? rawGeoJson : [rawGeoJson];

  const polygons = [];
  const lines = [];
  const texts = [];
  const points = [];

  const textKeys = ['TEXT', 'TEXTO', 'STRING', 'TXT', 'NOMBRE', 'NOMBRES', 'LABEL', 'ETIQUETA', 'ROTULO', 'VALOR', 'DESCRIP', 'NAME'];
  const angleKeys = ['TXTANGLE', 'ANGLE', 'ROTATION', 'ANGULO', 'ROT', 'DIR', 'RUMBO', 'ANG'];
  const sizeKeys = ['HEIGHT', 'SIZE', 'ALTURA', 'TAMANO', 'FONTSIZE', 'SCALE'];

  for (let fcIdx = 0; fcIdx < collections.length; fcIdx++) {
    const fc = collections[fcIdx];
    if (!fc || !fc.features) continue;
    const layerName = (fc.fileName || fc.name || `capa_${fcIdx + 1}`).trim().toUpperCase();

    const isExplicitLineLayer = layerName.includes('LINDERO') || layerName.includes('LINEA') || layerName.includes('VIA') || layerName.includes('CALLE') || layerName.includes('EJE');
    const isExplicitTextLayer = layerName.includes('NOMBRE') || layerName.includes('TEXT') || layerName.includes('ROTULO') || layerName.includes('LABEL') || layerName.includes('ANOTAC');

    // Resolver columnas una sola vez por capa para velocidad O(1) por feature
    let resolvedTextKey = null;
    let resolvedAngleKey = null;
    let resolvedSizeKey = null;
    if (fc.features.length > 0 && fc.features[0]?.properties) {
      const sampleKeys = Object.keys(fc.features[0].properties);
      const upperMap = new Map(sampleKeys.map(k => [k.toUpperCase(), k]));
      for (const tk of textKeys) {
        if (upperMap.has(tk)) { resolvedTextKey = upperMap.get(tk); break; }
        const partial = sampleKeys.find(k => k.toUpperCase().includes(tk));
        if (partial) { resolvedTextKey = partial; break; }
      }
      for (const ak of angleKeys) {
        if (upperMap.has(ak)) { resolvedAngleKey = upperMap.get(ak); break; }
        const partial = sampleKeys.find(k => k.toUpperCase().includes(ak));
        if (partial) { resolvedAngleKey = partial; break; }
      }
      for (const sk of sizeKeys) {
        if (upperMap.has(sk)) { resolvedSizeKey = upperMap.get(sk); break; }
      }
    }

    const feats = fc.features;
    for (let featIdx = 0; featIdx < feats.length; featIdx++) {
      const feat = feats[featIdx];
      if (!feat || !feat.geometry) continue;
      const geomType = feat.geometry.type;

      // Camino rápido para Polígonos y Líneas sin loops innecesarios
      if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
        polygons.push(feat);
        continue;
      }
      if (geomType === 'LineString' || geomType === 'MultiLineString') {
        const parts = geomType === 'MultiLineString' ? (feat.geometry.coordinates || []) : [feat.geometry.coordinates || []];
        const props = feat.properties || {};
        const rawLt = String(props.Linetype || props.LINETYPE || props.linetype || '').toUpperCase();
        let dashType = 'solid';
        if (rawLt.includes('HIDDEN') || rawLt.includes('OCULTA')) dashType = 'dotted';
        else if (rawLt.includes('DASH') || rawLt.includes('ISO')) dashType = 'dashed';

        const rawColor = (props.color && /^#[0-9a-fA-F]{6}$/.test(props.color)) ? props.color : '#475569';
        const lineStyle = { color: rawColor, weight: 2.0, dashType };

        for (let pIdx = 0; pIdx < parts.length; pIdx++) {
          const partCoords = parts[pIdx];
          if (!partCoords || partCoords.length < 2) continue;
          const pt0 = partCoords[0];
          // Filtrar geometrías vacías o basura CAD en origen (0,0) fuera de Ecuador/UTM
          if (!pt0 || pt0.length < 2 || isNaN(pt0[0]) || isNaN(pt0[1])) continue;
          const isUtm = Math.abs(pt0[0]) > 180 || Math.abs(pt0[1]) > 90;
          if (isUtm) {
            if (pt0[0] < 400000 || pt0[0] > 1200000 || pt0[1] < 9000000 || pt0[1] > 10200000) continue;
          } else {
            if (pt0[0] < -93 || pt0[0] > -70 || pt0[1] < -10 || pt0[1] > 5) continue;
          }
          lines.push({
            ...feat,
            _id: parts.length > 1 ? `${feat._id || feat.id || `lin_${fcIdx}_${featIdx}`}_p${pIdx}` : (feat._id || feat.id || `lin_${fcIdx}_${featIdx}`),
            _style: feat._style || lineStyle,
            geometry: { type: 'LineString', coordinates: partCoords }
          });
        }
        continue;
      }

      if (geomType === 'Point' || geomType === 'MultiPoint') {
        const props = feat.properties || {};
        let detectedText = resolvedTextKey && props[resolvedTextKey] != null ? String(props[resolvedTextKey]).trim() : '';
        if (!detectedText && props.texto) detectedText = String(props.texto).trim();
        if (!detectedText && props.TEXTO) detectedText = String(props.TEXTO).trim();

        const detectedAngle = resolvedAngleKey && props[resolvedAngleKey] != null
          ? normalizeTextAngle(props[resolvedAngleKey])
          : normalizeTextAngle(props.txtangle ?? props.TXTANGLE ?? 0);

        const detectedHeight = resolvedSizeKey && !isNaN(parseFloat(props[resolvedSizeKey]))
          ? Math.max(9, Math.min(28, parseFloat(props[resolvedSizeKey])))
          : 11;

        if (detectedText && detectedText.toLowerCase() !== 'null' && detectedText.toLowerCase() !== 'undefined') {
          texts.push({
            ...feat,
            _id: feat._id || feat.id || `txt_${fcIdx}_${featIdx}`,
            _layerSource: layerName,
            _parsedText: detectedText,
            _parsedAngle: detectedAngle,
            _parsedHeight: detectedHeight,
            properties: {
              ...props,
              texto: detectedText,
              txtangle: detectedAngle
            }
          });
        } else {
          points.push(feat);
        }
      }
    }
  }

  return {
    polygons,
    lines,
    texts,
    points,
    totalCount: polygons.length + lines.length + texts.length + points.length,
    layerSummary: {
      poligonosCount: polygons.length,
      linesCount: lines.length,
      textsCount: texts.length,
      pointsCount: points.length
    }
  };
}

/**
 * Crea un DivIcon de Leaflet para renderizar un texto rotado con su ángulo exacto txtangle.
 * En modo visualización: oculta el marcador (halo limpio).
 * En modo edición: muestra un anclaje visible para arrastrarlo.
 */
export function createQgisRotatedTextIcon(text, angle = 0, isEditing = false, options = {}) {
  const safeText = String(text || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fontSize = Number(options.fontSize) || 11;
  // Solo caracteres válidos en un color CSS (evita romper el atributo style con datos externos)
  const color = String(options.color || '#0f172a').replace(/[^#a-zA-Z0-9(),.%\s-]/g, '') || '#0f172a';
  const hideSymbol = !!options.hideSymbol;
  const normAngle = normalizeTextAngle(angle);

  // En edición: si hideSymbol es true, anclaje invisible pero totalmente arrastrable; si no, punto azul visible
  const anchorDotHtml = isEditing
    ? `<div style="
        position: absolute;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        width: ${hideSymbol ? '14px' : '9px'};
        height: ${hideSymbol ? '14px' : '9px'};
        background: ${hideSymbol ? 'transparent' : '#3b82f6'};
        border: ${hideSymbol ? '1px dashed rgba(59, 130, 246, 0.35)' : '2px solid #ffffff'};
        border-radius: 50%;
        box-shadow: ${hideSymbol ? 'none' : '0 1px 4px rgba(0,0,0,0.5)'};
        cursor: grab;
        z-index: 20;
      "></div>`
    : '';

  // Alineación inferior izquierda (bottom-left) al lado del punto de inserción, igual que QGIS/CAD
  const labelHtml = `
    <div class="qgis-text-label-wrapper" style="
      position: relative;
      width: 20px;
      height: 20px;
      user-select: none;
      -webkit-user-select: none;
      cursor: ${isEditing ? 'grab' : 'default'};
    ">
      ${anchorDotHtml}
      <div style="
        position: absolute;
        left: 50%;
        bottom: 50%;
        transform: translate(3px, -2px) rotate(${normAngle}deg);
        transform-origin: bottom left;
        white-space: nowrap;
        font-family: 'Inter', -apple-system, sans-serif;
        font-size: ${fontSize}px;
        font-weight: 600;
        color: ${color};
        text-shadow: 
          1px 1px 0 #ffffff,
          -1px 1px 0 #ffffff,
          1px -1px 0 #ffffff,
          -1px -1px 0 #ffffff,
          0 1px 2px rgba(255,255,255,0.9);
        pointer-events: ${isEditing ? 'auto' : 'none'};
      ">
        ${safeText}
      </div>
    </div>
  `;

  return L.divIcon({
    className: 'qgis-rotated-text-marker',
    html: labelHtml,
    iconSize: [20, 20],
    iconAnchor: [10, 10]
  });
}

/**
 * Empareja automáticamente anotaciones de texto cercanas (ej: "MARIO CUENCA", "MARIA ROSERO", "CALLE SIN NOMBRE")
 * con cada tramo/lindero del polígono en base a distancia perpendicular mínima.
 */
export function matchColindantesFromTexts(polygonLatLngs, textFeatures, maxDistanceMeters = 35) {
  if (!polygonLatLngs || polygonLatLngs.length < 3 || !textFeatures || textFeatures.length === 0) {
    return [];
  }

  const toUtm = (lat, lng) => proj4('EPSG:4326', 'EPSG:32717', [lng, lat]);
  const utmRing = polygonLatLngs.map(p => {
    const lat = Array.isArray(p) ? p[0] : (p.lat ?? p[0]);
    const lng = Array.isArray(p) ? p[1] : (p.lng ?? p[1]);
    return toUtm(lat, lng);
  });

  const n = utmRing.length - (utmRing[0][0] === utmRing[utmRing.length - 1][0] ? 1 : 0);
  const matchedTramos = [];

  for (let i = 0; i < n; i++) {
    const p1 = utmRing[i];
    const p2 = utmRing[(i + 1) % n];
    const midX = (p1[0] + p2[0]) / 2;
    const midY = (p1[1] + p2[1]) / 2;

    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const segLen = Math.sqrt(dx * dx + dy * dy);

    let closestText = '';
    let minD = maxDistanceMeters;

    textFeatures.forEach(tf => {
      if (!tf.geometry || tf.geometry.type !== 'Point') return;
      const coords = tf.geometry.coordinates;
      const isUtm = Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90;
      const [tx, ty] = isUtm ? coords : toUtm(coords[1], coords[0]);

      // Distancia perpendicular de punto (tx, ty) al segmento (p1, p2)
      let dist = Infinity;
      if (segLen > 1e-4) {
        const u = ((tx - p1[0]) * dx + (ty - p1[1]) * dy) / (segLen * segLen);
        if (u >= -0.2 && u <= 1.2) {
          const projX = p1[0] + u * dx;
          const projY = p1[1] + u * dy;
          dist = Math.sqrt((tx - projX) * (tx - projX) + (ty - projY) * (ty - projY));
        }
      }

      if (dist < minD) {
        minD = dist;
        closestText = tf.properties?.texto || tf._parsedText || '';
      }
    });

    matchedTramos.push({
      tramoIndex: i,
      colindante: closestText || ''
    });
  }

  return matchedTramos;
}



/**
 * Parsea de forma resiliente cualquier archivo Shapefile .zip, tolerando
 * vértices NaN/Infinity o registros vacíos (comunes en exportaciones AutoCAD/DXF como LOTES_00.zip).
 */
function attachUnifiedMetadataToGeoJson(geoResult, metaMap) {
  if (!geoResult || !metaMap || typeof metaMap !== 'object') return geoResult;
  const applyToFc = (fc) => {
    if (!fc || !Array.isArray(fc.features)) return fc;
    fc.features.forEach((f) => {
      const refId = String(f?.properties?.REF_ID || f?.properties?.ref_id || '').trim();
      const meta = refId ? metaMap[refId] : null;
      if (meta && f.properties) {
        if (meta.nombre_predio && !f.properties.nombre_predio) f.properties.nombre_predio = meta.nombre_predio;
        if (meta.texto_interno) f.properties.texto_interno = meta.texto_interno;
        if (Array.isArray(meta.textos_internos)) f.properties._textosInternos = meta.textos_internos;
        if (Array.isArray(meta.linderos)) f.properties._linderosMeta = meta.linderos;
      }
    });
    return fc;
  };
  if (Array.isArray(geoResult)) {
    const valid = geoResult.filter(fc => fc && Array.isArray(fc.features)).map(applyToFc); return valid.length === 1 ? valid[0] : valid;
  }
  return applyToFc(geoResult);
}

/**
 * Empareja textos internos dentro de un polígono (Point-in-Polygon) cuando se cargan
 * capas separadas directamente en Atlas sin metadata precalculada.
 */
export function extractInternalTextsFromPoints(polygonLatLngs, textFeatures) {
  if (!Array.isArray(polygonLatLngs) || polygonLatLngs.length < 3 || !Array.isArray(textFeatures) || textFeatures.length === 0) {
    return null;
  }
  const ring = polygonLatLngs.map(p => Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p.lat), Number(p.lng)]);
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  ring.forEach(([la, ln]) => {
    if (la < minLat) minLat = la;
    if (la > maxLat) maxLat = la;
    if (ln < minLng) minLng = ln;
    if (ln > maxLng) maxLng = ln;
  });

  const pointInRing = (lat, lng) => {
    if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][1], yi = ring[i][0];
      const xj = ring[j][1], yj = ring[j][0];
      const intersect = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const inside = [];
  textFeatures.forEach((tf) => {
    const c = tf?.geometry?.coordinates;
    if (!c || c.length < 2) return;
    const isUtm = Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90;
    const ll = isUtm ? (() => { const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]); return [pt[1], pt[0]]; })() : [c[1], c[0]];
    const txt = String(tf.properties?.texto || tf._parsedText || tf.properties?.Text || '').trim();
    if (!txt || /^(?:\d{1,3}|R[ÓO]TULO|NULL)$/i.test(txt)) return;
    if (pointInRing(ll[0], ll[1])) {
      inside.push({
        texto: txt,
        lat: ll[0],
        lng: ll[1],
        angle: normalizeTextAngle(tf.properties?.txtangle ?? tf._parsedAngle ?? tf.properties?.angle ?? 0),
        color: tf._fontColor || tf.properties?.color || '#0f172a'
      });
    }
  });

  if (inside.length === 0) return null;
  let sector = '';
  let nombre_predio = '';
  let cedula = '';
  const nameParts = [];
  inside.forEach((item) => {
    const t = item.texto;
    if (/\b(?:\d{9,10})\b/.test(t) && !cedula) {
      const m = t.match(/\b(\d{9,10})\b/);
      if (m) cedula = m[1].padStart(10, '0');
    } else if (/^(?:SOLAR|LOTE|PARCELA|FINCA|PREDIO)\b/i.test(t) && !nombre_predio) {
      nombre_predio = t;
    } else if (/\d+(?:[.,]\d+)?\s*(?:MTS?2?|M2|M²|HAS?\.?|CDRAS?\.?)$/i.test(t) || /^\$?\s*[\d.,]+\s*DOLARES?$/i.test(t)) {
      // área / nota
    } else if (/^(?:SEC\.?|SECTOR|RCTO\.?|RECINTO|COOP\.)\b/i.test(t) || /^(?:POTOSI|RICAURTE|CATARAMA|PIJULLO|SAN ANTONIO|SAN NICOLAS|POMPEYA|CERRITOS|LA DOLOROSA)$/i.test(t)) {
      if (!sector) sector = t.replace(/^(?:SEC\.?|SECTOR|RCTO\.?|RECINTO)\s*[:.]?\s*/i, '').trim();
    } else if (!/\b(?:CALLE|CAMINO|CARRETERO|ESTERO|RIO)\b/i.test(t)) {
      nameParts.push(t);
    }
  });

  return {
    nombre_posesionario: nameParts.join(' ').trim(),
    nombre_predio,
    sector,
    cedula,
    texto_interno: inside.map(i => i.texto).join('\n'),
    textos_internos_json: inside
  };
}

export async function parseShapefileZipSafe(buffer) {
  let metaMap = null;
  try {
    const z = await JSZip.loadAsync(buffer);
    const metaKey = Object.keys(z.files).find(k => !k.includes('__MACOSX') && (k.toLowerCase().endsWith('predios_metadata_completa.cmeta') || k.toLowerCase().endsWith('predios_metadata_completa.json')));
    if (metaKey) {
      const rawJson = await z.files[metaKey].async('string');
      metaMap = JSON.parse(rawJson);
    }
  } catch (e) {}

  try {
    const res = await shp(buffer);
    return attachUnifiedMetadataToGeoJson(res, metaMap);
  } catch (primaryErr) {
    console.warn('shp(buffer) estándar falló, ejecutando parser resiliente JSZip:', primaryErr?.message);
    const zip = await JSZip.loadAsync(buffer);
    const files = Object.keys(zip.files).filter(k => !k.includes('__MACOSX') && !zip.files[k].dir);
    const shpKeys = files.filter(k => k.toLowerCase().endsWith('.shp'));

    if (shpKeys.length === 0) {
      throw new Error('No se encontró ningún archivo .shp dentro del .zip');
    }

    const filterAndReprojectCoords = (geom, trans) => {
      if (!geom || !geom.coordinates) return null;

      const cleanPt = (pt) => {
        if (!Array.isArray(pt) || pt.length < 2) return null;
        const x = Number(pt[0]);
        const y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e12 || Math.abs(y) > 1e12) return null;
        if (trans) {
          try {
            const out = trans.inverse([x, y]);
            if (!out || !Number.isFinite(out[0]) || !Number.isFinite(out[1])) return null;
            return out;
          } catch (e) {
            return null;
          }
        }
        return [x, y];
      };

      const t = geom.type;
      if (t === 'Point') {
        const cl = cleanPt(geom.coordinates);
        return cl ? { type: 'Point', coordinates: cl } : null;
      }
      if (t === 'MultiPoint') {
        const pts = geom.coordinates.map(cleanPt).filter(Boolean);
        return pts.length > 0 ? { type: 'MultiPoint', coordinates: pts } : null;
      }
      if (t === 'LineString') {
        const pts = geom.coordinates.map(cleanPt).filter(Boolean);
        return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
      }
      if (t === 'MultiLineString') {
        const parts = geom.coordinates.map(ring => ring.map(cleanPt).filter(Boolean)).filter(r => r.length >= 2);
        return parts.length > 0 ? { type: 'MultiLineString', coordinates: parts } : null;
      }
      if (t === 'Polygon') {
        const rings = geom.coordinates.map(ring => ring.map(cleanPt).filter(Boolean)).filter(r => r.length >= 3);
        return rings.length > 0 ? { type: 'Polygon', coordinates: rings } : null;
      }
      if (t === 'MultiPolygon') {
        const polys = geom.coordinates.map(poly =>
          poly.map(ring => ring.map(cleanPt).filter(Boolean)).filter(r => r.length >= 3)
        ).filter(p => p.length > 0);
        return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
      }
      return geom;
    };

    const collections = [];
    for (const shpKey of shpKeys) {
      const base = shpKey.slice(0, -4);
      const findExt = (ext) => files.find(f => f.toLowerCase() === (base + ext).toLowerCase());

      const shpBuf = await zip.files[shpKey].async('uint8array');
      const dbfKey = findExt('.dbf');
      const cpgKey = findExt('.cpg');
      const prjKey = findExt('.prj');

      const dbfBuf = dbfKey ? await zip.files[dbfKey].async('uint8array') : null;
      const cpgBuf = cpgKey ? await zip.files[cpgKey].async('uint8array') : null;
      const prjStr = prjKey ? await zip.files[prjKey].async('string') : null;

      let trans = null;
      if (prjStr) {
        try { trans = proj4(prjStr); } catch (e) { trans = null; }
      }

      const rawGeoms = parseShp(shpBuf); // Sin trans para tolerar vértices NaN
      const rawDbf = dbfBuf ? parseDbf(dbfBuf, cpgBuf) : [];
      const fc = combine([rawGeoms, rawDbf]);

      const validFeatures = [];
      for (let i = 0; i < fc.features.length; i++) {
        const f = fc.features[i];
        if (!f || !f.geometry) continue;
        const cleanGeom = filterAndReprojectCoords(f.geometry, trans);
        if (cleanGeom) {
          validFeatures.push({ ...f, geometry: cleanGeom });
        }
      }

      collections.push({
        type: 'FeatureCollection',
        fileName: base.split('/').pop(),
        features: validFeatures
      });
    }

    const out = collections.length === 1 ? collections[0] : collections;
    return attachUnifiedMetadataToGeoJson(out, metaMap);
  }
}
