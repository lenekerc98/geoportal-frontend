/**
 * Operaciones de predios contra el servidor, con respaldo en el teléfono (IndexedDB)
 * cuando no hay señal. Sin React: devuelven un resultado y la pantalla decide qué mostrar.
 */
import { API_URL } from '../../../services/api';
import { saveOfflinePredio, removeOfflinePredio, generateOfflineId, OFFLINE_META_FIELDS } from '../../../services/offlineDB';

const TIMEOUT_GUARDADO_MS = 6000;

const jsonHeaders = (authToken) => ({ 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` });

/**
 * Guarda (crea o edita) un predio. Si no hay red, el servidor falla (5xx/408) o la petición
 * expira, lo guarda en el teléfono para subirlo después.
 *
 * Resultado:
 *  { resultado: 'guardado' }                       el servidor lo aceptó
 *  { resultado: 'duplicado' }                      ya estaba registrado (reintento idempotente)
 *  { resultado: 'offline', motivo, status? }       quedó en el teléfono (motivo: sin_red | servidor | red)
 *  { resultado: 'error', mensaje }                 no se pudo guardar
 * tocoOffline: true si se borró o creó un registro local (hay que refrescar el contador).
 */
export async function guardarPredioConRespaldo({ predioData, editingPredio, usuario, empresaId, authToken }) {
  const isUpdate = !!editingPredio;
  const isOfflineEdit = isUpdate && editingPredio.isOffline;
  // Un registro offline puede ser la edición pendiente de un predio que ya existe en el servidor
  const offlineUpdateTargetId = isOfflineEdit && editingPredio._op === 'update' ? editingPredio._predio_id : null;
  const serverUpdateId = (isUpdate && !isOfflineEdit) ? editingPredio.id : offlineUpdateTargetId;
  const url = serverUpdateId ? `${API_URL}/api/gis/predios/${serverUpdateId}` : `${API_URL}/api/gis/predios`;
  const method = serverUpdateId ? 'PUT' : 'POST';

  // Clave de idempotencia (offline_id): se genera ANTES del primer intento para que, si la petición
  // llegó al servidor pero la respuesta se perdió (timeout), la re-sincronización no duplique el predio.
  const offlineId = isOfflineEdit ? editingPredio.offline_id : generateOfflineId();
  const offlineMeta = isOfflineEdit
    ? {}
    : {
      op: isUpdate ? 'update' : 'create',
      predioId: isUpdate ? editingPredio.id : null,
      user: usuario || null,
      empresaId: empresaId ?? null
    };
  const saveLocally = () => {
    const localData = { ...predioData, offline_id: offlineId };
    delete localData.isOffline;
    return saveOfflinePredio(localData, offlineMeta);
  };
  const quitarCopiaLocal = async () => {
    if (isOfflineEdit) await removeOfflinePredio(editingPredio.offline_id);
  };

  // 1. El dispositivo ya sabe que está sin red: guardar directo en el teléfono
  if (!navigator.onLine) {
    try {
      await saveLocally();
      return { resultado: 'offline', motivo: 'sin_red', tocoOffline: true };
    } catch (dbErr) {
      return { resultado: 'error', mensaje: 'No se pudo guardar localmente en el teléfono: ' + dbErr.message };
    }
  }

  // 2. Con red pero mala cobertura: timeout para no congelar la pantalla en campo
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_GUARDADO_MS);

  try {
    const requestBody = { ...predioData };
    delete requestBody.isOffline;
    delete requestBody.offline_id;
    delete requestBody.timestamp;
    OFFLINE_META_FIELDS.forEach(k => delete requestBody[k]);
    if (isOfflineEdit && String(requestBody.id) === String(editingPredio.offline_id)) delete requestBody.id;
    if (method === 'POST') requestBody.offline_id = offlineId;

    const res = await fetch(url, {
      method,
      headers: jsonHeaders(authToken),
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      await quitarCopiaLocal();
      return { resultado: 'guardado', tocoOffline: isOfflineEdit };
    }
    if (res.status === 409) {
      // El servidor ya registró este offline_id: no duplicar
      await quitarCopiaLocal();
      return { resultado: 'duplicado', tocoOffline: isOfflineEdit };
    }
    if (res.status >= 500 || res.status === 408) {
      // Servidor caído o sin respuesta (señal celular deficiente): respaldar en el teléfono
      await saveLocally();
      return { resultado: 'offline', motivo: 'servidor', status: res.status, tocoOffline: true };
    }
    const errorData = await res.json().catch(() => ({}));
    return { resultado: 'error', mensaje: 'Error al guardar predio: ' + (errorData.detail || JSON.stringify(errorData)) };
  } catch (err) {
    clearTimeout(timeoutId);
    console.warn('Fallo o timeout de red al guardar:', err);
    // Timeout o corte de red -> guardar en el teléfono
    if (err.name === 'AbortError' || err.message.includes('Failed to fetch') || err.name === 'TypeError' || !navigator.onLine) {
      try {
        await saveLocally();
        return { resultado: 'offline', motivo: 'red', tocoOffline: true };
      } catch (dbErr) {
        return { resultado: 'error', mensaje: 'No se pudo guardar localmente: ' + dbErr.message };
      }
    }
    return { resultado: 'error', mensaje: 'Error al guardar predio: ' + err.message };
  }
}

/** Mensaje para el usuario cuando el predio quedó guardado en el teléfono. */
export const avisoGuardadoOffline = ({ motivo, status }) => {
  if (motivo === 'servidor') {
    return {
      type: 'warning',
      title: 'Guardado Offline (Mala Cobertura)',
      message: `El servidor no respondió a tiempo (Código ${status}). El predio quedó guardado en tu teléfono.`
    };
  }
  return {
    type: 'warning',
    title: 'Guardado Offline en Teléfono',
    message: motivo === 'sin_red'
      ? 'Sin internet. El predio se guardó localmente en tu teléfono y se subirá automáticamente al recuperar señal.'
      : 'Señal móvil inestable. El predio se guardó de forma segura en tu teléfono y se subirá cuando vuelva el internet.'
  };
};

/**
 * Registra el fraccionamiento de un predio matriz en dos lotes.
 * Devuelve la respuesta del servidor o lanza un Error con el detalle.
 */
export async function fraccionarPredio({ payload, empresaId, proyectoId, authToken }) {
  const lote = (l) => ({ ...l, empresa_id: empresaId, proyecto_id: proyectoId });
  const res = await fetch(`${API_URL}/api/gis/predios/fraccionar`, {
    method: 'POST',
    headers: jsonHeaders(authToken),
    body: JSON.stringify({ matrizId: payload.matrizId, lote1: lote(payload.lote1), lote2: lote(payload.lote2) })
  });
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.detail || 'Error al procesar el fraccionamiento catastral.');
  }
  return res.json();
}

/** Da de baja (elimina) un predio en el servidor. Devuelve { ok, detail }. */
export async function eliminarPredio(id, authToken) {
  const res = await fetch(`${API_URL}/api/gis/predios/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${authToken}` }
  });
  if (res.ok) return { ok: true };
  const err = await res.json().catch(() => ({}));
  return { ok: false, detail: err.detail };
}
