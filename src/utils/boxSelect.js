// Selección por rectángulo (tipo QGIS/ArcGIS): pruebas de intersección en lat/lng.
// Un elemento queda seleccionado si toca el rectángulo (no hace falta que quede dentro entero).

const dentro = (b, lat, lng) =>
  lat >= b.s && lat <= b.n && lng >= b.w && lng <= b.e;

// Recorte de Liang–Barsky: ¿el segmento a→b ([lat,lng]) cruza el rectángulo?
function segmentoCruza(b, a, c) {
  const x0 = a[1], y0 = a[0];
  const dx = c[1] - x0, dy = c[0] - y0;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - b.w, b.e - x0, y0 - b.s, b.n - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
  }
  return true;
}

function puntoEnAnillo(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/** Convierte un L.LatLngBounds a un objeto plano {s, w, n, e}. */
export function boundsPlano(bounds) {
  return { s: bounds.getSouth(), w: bounds.getWest(), n: bounds.getNorth(), e: bounds.getEast() };
}

/** ¿Alguna de las partes (arrays de [lat,lng]) de una línea toca el rectángulo? */
export function lineaTocaRect(b, partes) {
  for (const pts of partes) {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (dentro(b, p[0], p[1])) return true;
      if (i > 0 && segmentoCruza(b, pts[i - 1], p)) return true;
    }
  }
  return false;
}

/** ¿Algún anillo exterior (array de [lat,lng]) de un polígono toca o contiene el rectángulo? */
export function poligonoTocaRect(b, anillos) {
  for (const ring of anillos) {
    if (ring.length < 3) continue;
    const cerrado = ring[0] === ring[ring.length - 1] ? ring : [...ring, ring[0]];
    if (lineaTocaRect(b, [cerrado])) return true;
    // El rectángulo completo dentro del polígono
    if (puntoEnAnillo((b.s + b.n) / 2, (b.w + b.e) / 2, ring)) return true;
  }
  return false;
}
