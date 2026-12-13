import { openDB } from 'idb';

const DB_NAME = 'catastro_offline_db';
const STORE_NAME = 'offline_predios';

// Campos de control internos del registro offline (no se envían tal cual al backend)
//  - _op:         'create' | 'update'  (registros antiguos sin _op se tratan como 'create')
//  - _predio_id:  id del predio en el servidor cuando _op === 'update'
//  - _user:       username (claim `sub` del JWT) que capturó el registro
//  - _empresa_id: empresa activa al momento de la captura
export const OFFLINE_META_FIELDS = ['_op', '_predio_id', '_user', '_empresa_id'];

// Se conserva el prefijo 'offline_' porque otras vistas (reportes) lo usan para detectar registros locales.
// Este mismo valor viaja al backend como `offline_id` (clave de idempotencia).
export const generateOfflineId = () => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `offline_${crypto.randomUUID()}`;
    }
  } catch { /* contexto no seguro: usar respaldo */ }
  return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
};

export const initDB = async () => {
  return openDB(DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'offline_id' });
      }
    },
  });
};

/**
 * Guarda (o actualiza) un predio pendiente de sincronizar.
 * @param {object} predioData datos del predio (puede incluir offline_id si ya existía)
 * @param {object} meta { op, predioId, user, empresaId } — si el registro ya existía se conservan sus metadatos
 */
export const saveOfflinePredio = async (predioData, meta = {}) => {
  const db = await initDB();
  const offlineId = predioData.offline_id || generateOfflineId();
  const existing = predioData.offline_id ? await db.get(STORE_NAME, offlineId) : null;

  const payload = {
    ...predioData,
    offline_id: offlineId,
    timestamp: Date.now(),
    _op: existing?._op || meta.op || predioData._op || 'create',
    _predio_id: existing?._predio_id ?? meta.predioId ?? predioData._predio_id ?? null,
    _user: existing?._user ?? meta.user ?? predioData._user ?? null,
    _empresa_id: existing?._empresa_id ?? meta.empresaId ?? predioData._empresa_id ?? null
  };
  await db.put(STORE_NAME, payload);
  return payload;
};

export const getOfflinePredios = async () => {
  const db = await initDB();
  return db.getAll(STORE_NAME);
};

export const removeOfflinePredio = async (offlineId) => {
  const db = await initDB();
  return db.delete(STORE_NAME, offlineId);
};

export const getOfflinePredioById = async (offlineId) => {
  const db = await initDB();
  return db.get(STORE_NAME, offlineId);
};

export const getOfflinePrediosCount = async () => {
  const db = await initDB();
  return db.count(STORE_NAME);
};

export const clearOfflinePredios = async () => {
  const db = await initDB();
  return db.clear(STORE_NAME);
};
