import Swal from 'sweetalert2';
import { getOfflinePrediosCount, clearOfflinePredios } from '../services/offlineDB';
import { clearAllTemporalLayers } from './indexedDB';

// Claves de localStorage ligadas al usuario/sesión (las preferencias de UI como el tema NO se borran)
export const USER_SESSION_KEYS = [
  'catastro_token',
  'catastro_user',
  'catastro_role',
  'catastro_username',
  'catastro_active_empresa',
  'catastro_active_proyecto',
  'catastro_permisos',
  'catastro_db_env',
  'catastro_fatal_error'
];

// Nombres de Cache Storage (Workbox) que pueden contener respuestas autenticadas de la API.
// Debe coincidir con runtimeCaching en vite.config.js ('api-geometry-cache'); 'api-cache' es el nombre antiguo.
export const API_CACHE_NAMES = ['api-geometry-cache', 'api-cache'];

const SENSITIVE_URL_PARAMS = ['token', 'access_token'];

/** Devuelve la URL sin parámetros sensibles (token=...). Úsese antes de enviar/registrar URLs. */
export function stripSensitiveUrlParams(rawUrl) {
  try {
    const u = new URL(rawUrl, window.location.origin);
    SENSITIVE_URL_PARAMS.forEach(p => u.searchParams.delete(p));
    return u.toString();
  } catch {
    return String(rawUrl || '').replace(/([?&])(access_token|token)=[^&#]*/gi, '$1').replace(/[?&]+(#|$)/, '$1');
  }
}

/**
 * Acepta `?token=` SOLO en modo de impresión headless (scripts de reportes masivos:
 * /reporte/...?batch=true&token=...). Guarda el token y lo elimina de inmediato de la URL
 * (history.replaceState) para que no quede en historial, logs ni reportes de error.
 * Debe ejecutarse antes de montar el router.
 */
export function consumeHeadlessUrlToken() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (!SENSITIVE_URL_PARAMS.some(p => params.has(p))) return;

    const urlToken = params.get('token') || params.get('access_token');
    const isHeadlessPrint = params.get('batch') === 'true' && window.location.pathname.startsWith('/reporte/');
    if (urlToken && isHeadlessPrint) {
      localStorage.setItem('catastro_token', urlToken);
    }

    // Siempre retirar el token de la URL, se haya aceptado o no
    window.history.replaceState(window.history.state, '', stripSensitiveUrlParams(window.location.href));
  } catch { /* noop */ }
}

/** Borra las cachés de Cache Storage que contienen respuestas de la API. */
export async function clearApiCaches() {
  try {
    if (typeof caches === 'undefined') return;
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(k => API_CACHE_NAMES.includes(k) || k.startsWith('api-'))
        .map(k => caches.delete(k))
    );
  } catch (e) {
    console.warn('No se pudo limpiar la caché de la API:', e);
  }
}

/** Limpia claves de sesión de localStorage y la caché de la API (no toca datos offline). */
export function clearSessionKeys() {
  USER_SESSION_KEYS.forEach(k => {
    try { localStorage.removeItem(k); } catch { /* noop */ }
  });
  try { sessionStorage.clear(); } catch { /* noop */ }
  clearApiCaches();
}

/**
 * Cierre de sesión completo. Si hay predios offline sin sincronizar, pide confirmación antes de
 * borrarlos. Devuelve false si el usuario cancela.
 */
export async function performLogout() {
  let pending = 0;
  try {
    pending = await getOfflinePrediosCount();
  } catch {
    pending = 0;
  }

  if (pending > 0) {
    const result = await Swal.fire({
      icon: 'warning',
      title: 'Predios sin sincronizar',
      text: `Tienes ${pending} predio(s) sin sincronizar; si cierras sesión se perderán.`,
      showCancelButton: true,
      confirmButtonText: 'Cerrar sesión de todos modos',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#ef4444',
      reverseButtons: true
    });
    if (!result.isConfirmed) return false;
  }

  try {
    await clearOfflinePredios();
  } catch (e) {
    console.warn('No se pudieron borrar los predios offline:', e);
  }

  try {
    await clearAllTemporalLayers();
  } catch (e) {
    console.warn('No se pudieron borrar las capas temporales locales:', e);
  }

  clearSessionKeys();
  await clearApiCaches();

  // Recarga completa para descartar el estado en memoria (contexto de empresa/usuario)
  window.location.replace('/');
  return true;
}
