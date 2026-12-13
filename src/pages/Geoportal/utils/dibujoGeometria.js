/**
 * Geometría de dibujos libres (punto, línea, polígono) en UTM 17S. Funciones puras.
 */
import proj4 from 'proj4';
import './mapSetup';

export const getFeatureUTMCoords = (feature) => {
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

// Cálculo geométrico en UTM 17S (Punto, Línea/Polilínea, Polígono con regla 0.500 ha)
export const computeFreeFeatureStats = (feature) => {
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
};
