// Etiqueta central del predio en el plano planimétrico (posesionario, C.C./código, área).
// Textos, tamaño y posición se guardan en la BD (catastro.predio.etiqueta_plano) con el botón
// "Guardar" del panel, junto con el ángulo. Los predios sin registro en la BD (temporales u
// offline) la guardan en este navegador.

export const ETIQUETA_VACIA = { lineas: null, size: 8, pos: null };

const claveEtiqueta = (predio) => {
  const id = predio?.id ?? predio?.offline_id ?? predio?.cod_catastral ?? predio?.codigo;
  return id != null ? `planimetrico_etiqueta_${id}` : null;
};

export function textosEtiquetaPorDefecto(predio) {
  const area = Number(predio?.area_ha);
  return [
    `POSESIONARIO: ${predio?.nombre_posesionario || 'SIN NOMBRE'}`,
    `C.C.: ${predio?.cedula || 'S/D'} | CÓDIGO: ${predio?.codigo || predio?.cod_catastral || 'S/D'}`,
    `ÁREA: ${Number.isFinite(area) ? area.toFixed(4) : '0.0000'} Ha`,
  ];
}

// true si el predio no está en la BD (su etiqueta vive en este navegador)
export const etiquetaEsLocal = (predio) => !predio?.id || !!predio?.isTransient || !!predio?.offline_id;

const normalizar = (raw) => {
  if (!raw || typeof raw !== 'object') return { ...ETIQUETA_VACIA };
  return {
    lineas: Array.isArray(raw.lineas) ? raw.lineas.map(l => (typeof l === 'string' ? l : null)) : null,
    size: Number.isFinite(raw.size) ? raw.size : ETIQUETA_VACIA.size,
    pos: Array.isArray(raw.pos) && raw.pos.length === 2 && raw.pos.every(Number.isFinite) ? raw.pos : null,
  };
};

export function cargarEtiqueta(predio) {
  if (!etiquetaEsLocal(predio)) return normalizar(predio?.etiqueta_plano);
  const k = claveEtiqueta(predio);
  if (!k) return { ...ETIQUETA_VACIA };
  try {
    return normalizar(JSON.parse(localStorage.getItem(k) || 'null'));
  } catch {
    return { ...ETIQUETA_VACIA };
  }
}

// Lo que se envía a la BD: null si es la etiqueta automática
export function etiquetaParaBd(cfg) {
  const vacia = !cfg.pos && cfg.size === ETIQUETA_VACIA.size && !(cfg.lineas || []).some(l => l != null);
  return vacia ? null : { lineas: cfg.lineas, size: cfg.size, pos: cfg.pos };
}

// Solo para predios sin registro en la BD
export function guardarEtiquetaLocal(predio, cfg) {
  const k = claveEtiqueta(predio);
  if (!k) return;
  const vacia = !cfg.pos && cfg.size === ETIQUETA_VACIA.size && !(cfg.lineas || []).some(l => l != null);
  try {
    if (vacia) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(cfg));
  } catch { /* almacenamiento lleno o bloqueado */ }
}

// Textos finales: lo editado por el usuario o, si no hay, el valor automático.
export function textosEtiqueta(predio, cfg) {
  const def = textosEtiquetaPorDefecto(predio);
  return def.map((d, i) => (cfg?.lineas?.[i] != null ? cfg.lineas[i] : d));
}
