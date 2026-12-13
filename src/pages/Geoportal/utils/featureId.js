/**
 * Id de un elemento de capa (adicional, temporal o shapefile): prueba los nombres de campo
 * habituales y, si no hay ninguno, usa el id interno de Leaflet.
 */
export const getFeatId = (f, l) => {
  if (!f) return l?._leaflet_id;
  const p = f.properties || {};
  return p.id ?? f.id ?? p.OBJECTID ?? p.objectid ?? p.ObjectId ?? p.gid ?? p.fid ?? p.FID ?? p.cod_catastral ?? p.COD_CATASTRAL ?? p.clave_cata ?? p.CLAVE_CATA ?? p.codigo ?? p.CODIGO ?? l?._leaflet_id;
};
