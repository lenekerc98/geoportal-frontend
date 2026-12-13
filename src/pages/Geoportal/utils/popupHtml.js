/**
 * Constructores de HTML para popups de Leaflet.
 * TODO valor que venga de la base, de un shapefile o del usuario pasa por escapeHtml.
 * Los botones usan data-popup-action (los maneja un listener en Geoportal), nunca onclick en línea.
 */
import { escapeHtml } from '../../../utils/sanitize';

const FECHA_INVALIDA = (v) => v.includes('1899') || v.includes('1900') || v === 'Invalid Date';

const valorVisible = (value) => {
  const v = String(value).trim();
  return FECHA_INVALIDA(v) ? 'No registrada' : v;
};

// ---------------- Predios ----------------

export const buildPredioPopupHtml = (properties = {}) => {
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

/** Popups bajo demanda (lazy): solo se crean cuando hacen falta, para ahorrar RAM. */
export const ensurePredioPopup = (layer, feature) => {
  if (!layer || !feature) return;
  if (layer.getPopup && layer.getPopup()) return;
  if (layer.bindPopup && feature.properties) {
    layer.bindPopup(buildPredioPopupHtml(feature.properties), { autoPan: false });
  }
};

export const buildPoligonoImportadoPopupHtml = () => `
  <div style="font-family: Inter, sans-serif;">
    <h4 style="margin:0 0 5px 0; color: #1e293b;">Polígono Importado (Shapefile / Excel)</h4>
    <p style="margin:0; font-size: 13px;">Haz clic en <b>"Nuevo Predio"</b> en la barra de herramientas para registrar este polígono manualmente. Puedes usar este polígono como referencia visual.</p>
  </div>
`;

export const buildVerticePopupHtml = (properties = {}) => `Vértice: ${escapeHtml(properties.codigo || 'N/A')}`;

// ---------------- Referencias SQL Server ----------------

export const buildReferenciaSqlPopupHtml = (p = {}) => `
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

// ---------------- Capas adicionales / límites ----------------

const CLAVES_OCULTAS_CAPA = new Set(['id', 'geom', 'nombre', 'codigo_catastral']);

export const buildCapaAdicionalPopupHtml = (feature, capa, displayName) => {
  const props = feature.properties || {};
  const headerBadge = capa.tipo_capa === 'limite_cantonal'
    ? '<span style="font-size:10px; background:#fee2e2; color:#ef4444; padding:2px 6px; border-radius:10px; font-weight:600;">🏛️ Límite Cantonal</span>'
    : capa.tipo_capa === 'limite_parroquial'
      ? '<span style="font-size:10px; background:#cffafe; color:#0891b2; padding:2px 6px; border-radius:10px; font-weight:600;">📍 Límite Parroquial</span>'
      : '';
  const areaText = props.area_ha ? `${Number(props.area_ha).toFixed(2)} ha` : '';

  let html = `<div style="font-family: Inter, sans-serif; max-height: 280px; overflow-y: auto; min-width: 220px;">
    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 8px;">
      <div>
        <h4 style="margin:0; color: #1e293b; font-size:14px; font-weight:700;">${escapeHtml(displayName)}</h4>
        <span style="font-size:10px; color:#64748b;">${escapeHtml(capa.nombre_capa)}</span>
      </div>
      ${headerBadge}
    </div>`;
  if (areaText) {
    html += `<div style="background:#f8fafc; padding:4px 8px; border-radius:4px; margin-bottom:6px; font-size:12px;"><b>Área:</b> ${escapeHtml(areaText)}</div>`;
  }
  Object.entries(props).forEach(([key, value]) => {
    if (!CLAVES_OCULTAS_CAPA.has(key) && value !== null && value !== undefined && value !== '') {
      html += `<p style="margin:0 0 3px 0; font-size: 11px;"><b>${escapeHtml(key)}:</b> ${escapeHtml(valorVisible(value))}</p>`;
    }
  });
  return html + '</div>';
};

/** Capas temporales locales (subidas al navegador). */
export const buildCapaTemporalPopupHtml = (feature, nombreCapa) => {
  let html = `<div style="font-family: Inter, sans-serif; max-height: 220px; overflow-y: auto;">
    <h4 style="margin:0 0 8px 0; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">${escapeHtml(nombreCapa)}</h4>`;
  Object.entries(feature.properties || {}).forEach(([key, value]) => {
    if (key !== 'id' && value !== null && value !== undefined && value !== '') {
      html += `<p style="margin:0 0 4px 0; font-size: 12px;"><b>${escapeHtml(key)}:</b> ${escapeHtml(valorVisible(value))}</p>`;
    }
  });
  return html + '</div>';
};

export const buildOrtofotoPopupHtml = (properties = {}) => `<b>Archivo:</b> ${escapeHtml(properties.nombre_archivo)}`;
