import { useCallback, useEffect, useState } from 'react';
import { API_URL, safeDecodeJwt } from '../services/api';

// Catálogo granular v2 (debe coincidir con backend/app/core/permisos.py)
export const PERMISSION_GROUPS = [
  {
    id: 'consulta', label: 'Consulta', items: [
      { key: 'ver_geoportal', label: 'Ver geoportal / mapa', desc: 'Acceso al visor del mapa.' },
      { key: 'buscar_predio', label: 'Buscar predios', desc: 'Buscador de predios y fichas.' },
      { key: 'catastro_4d', label: 'Catastro histórico (4D)', desc: 'Consultar el mapa en fechas pasadas.' },
      { key: 'ver_referencias_sql', label: 'Puntos de referencia', desc: 'Capa de referencias predial (SQL Server).' },
    ]
  },
  {
    id: 'predios', label: 'Predios', items: [
      { key: 'crear_predio', label: 'Crear predios', desc: 'Dibujar y registrar predios nuevos.' },
      { key: 'editar_predio', label: 'Editar predios', desc: 'Editar datos, vértices y linderos.' },
      { key: 'fraccionar_predio', label: 'Fraccionar predios', desc: 'Dividir un predio en lotes.' },
      { key: 'baja_predio', label: 'Dar de baja / eliminar', desc: 'Eliminar o dar de baja predios.' },
    ]
  },
  {
    id: 'qgis', label: 'Edición QGIS', items: [
      { key: 'edicion_qgis', label: 'Editor tipo QGIS', desc: 'Dibujo libre de linderos y polígonos.' },
      { key: 'guardar_textos', label: 'Textos / etiquetas', desc: 'Guardar textos y subir shapes de texto.' },
    ]
  },
  {
    id: 'datos', label: 'Datos', items: [
      { key: 'capas_adicionales', label: 'Capas adicionales', desc: 'Ver y gestionar capas adicionales.' },
      { key: 'importar_shapefile', label: 'Importar shapefiles', desc: 'Subir shapefiles / Excel Atlas.' },
      { key: 'ortofotos', label: 'Ortofotos', desc: 'Subir, catalogar y ver ortofotos.' },
      { key: 'capas_limitrofes', label: 'Capas limítrofes', desc: 'Límites cantonales y parroquiales.' },
      { key: 'exportar_datos', label: 'Exportar datos', desc: 'Descargar la base de datos.' },
    ]
  },
  {
    id: 'admin', label: 'Administración', items: [
      { key: 'gestion_usuarios', label: 'Usuarios y roles', desc: 'Administrar cuentas y permisos.' },
      { key: 'gestion_empresas', label: 'Empresas y proyectos', desc: 'Administrar GADs y proyectos.' },
      { key: 'cartas_topograficas', label: 'Cartas topográficas y CAD', desc: 'Módulo de cartas y archivos CAD.' },
      { key: 'parametros_sistema', label: 'Parámetros del sistema', desc: 'Configuración general.' },
      { key: 'qgis_sync', label: 'Conexión QGIS Desktop (ver)', desc: 'Cuenta de solo lectura en QGIS (datos de su empresa).' },
      { key: 'qgis_editar', label: 'Editar desde QGIS Desktop', desc: 'Crear, editar y dar de baja predios desde QGIS (requiere también "Conexión QGIS").' },
    ]
  },
];

export const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.items.map(i => i.key));
export const PERMISOS_VERSION = 2;

export const isSuperadminRole = (role) => {
  const r = String(role || '').toLowerCase();
  return r === 'superadmin' || r === 'superadministrador';
};

/** v2: lo no marcado se niega. Formato antiguo: se permite si no está definido. */
export const checkPermiso = (permisos, role, key) => {
  if (isSuperadminRole(role)) return true;
  if (!permisos || typeof permisos !== 'object') return true;
  if (permisos._v === PERMISOS_VERSION) return permisos[key] === true;
  if (permisos[key] !== undefined) return Boolean(permisos[key]);
  return true;
};

/** Hook: permisos efectivos del usuario actual (token + /users/me). */
export function usePermisos() {
  const [state, setState] = useState(() => {
    const payload = safeDecodeJwt(localStorage.getItem('catastro_token') || '') || {};
    return { role: payload.role || '', permisos: payload.permisos || null };
  });

  const refresh = useCallback(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    fetch(`${API_URL}/api/users/me/`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(u => {
        if (u?.rol) setState({ role: u.rol.nombre || '', permisos: u.rol.permisos || null });
      })
      .catch(() => { /* sin conexión: se mantiene lo del token */ });
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('catastro_permissions_updated', refresh);
    return () => window.removeEventListener('catastro_permissions_updated', refresh);
  }, [refresh]);

  const can = useCallback((key) => checkPermiso(state.permisos, state.role, key), [state]);
  return { can, role: state.role, permisos: state.permisos };
}
