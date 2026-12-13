import { useState, useEffect, useRef, useCallback } from 'react';
import { API_URL, safeDecodeJwt } from '../../../services/api';
import { getOfflinePredios, removeOfflinePredio, getOfflinePrediosCount, OFFLINE_META_FIELDS } from '../../../services/offlineDB';
import { showSuccess } from '../../../utils/swal';

/**
 * Predios capturados sin conexión (IndexedDB) y su subida al servidor.
 *
 * - Escucha los eventos online/offline del navegador.
 * - Al montar (o cambiar el token) intenta sincronizar.
 * - Candado para no lanzar dos sincronizaciones a la vez.
 *
 * notify(msg)  -> muestra un toast ({ type, title, message })
 * onSynced()   -> se llama cuando se subió al menos un predio (p. ej. recargar el mapa)
 * Ambos se leen siempre en su versión más reciente (ref), así que pueden ser funciones en línea.
 */
export default function useOfflineSync({ authToken, notify, onSynced }) {
  const [offlineCount, setOfflineCount] = useState(0);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);

  const notifyRef = useRef(notify);
  const onSyncedRef = useRef(onSynced);
  useEffect(() => {
    notifyRef.current = notify;
    onSyncedRef.current = onSynced;
  });

  const isSyncingRef = useRef(false);

  const refreshOfflineCount = useCallback(async () => {
    try {
      const count = await getOfflinePrediosCount();
      setOfflineCount(count);
    } catch (e) {
      console.warn('Error leyendo offline count:', e);
    }
  }, []);

  const syncOfflineData = useCallback(async (manual = false) => {
    const toast = (msg) => notifyRef.current?.(msg);
    if (!navigator.onLine || !authToken) {
      if (manual) {
        toast({ type: 'warning', title: 'Sin Conexión', message: 'No hay conexión a internet para sincronizar en este momento.' });
      }
      return;
    }
    if (isSyncingRef.current) {
      if (manual) {
        toast({ type: 'info', title: 'Sincronización en curso', message: 'Ya se están subiendo los predios pendientes. Espera a que termine.' });
      }
      return;
    }
    isSyncingRef.current = true;

    setIsSyncing(true);
    try {
      const offlinePredios = await getOfflinePredios();
      setOfflineCount(offlinePredios.length);
      if (offlinePredios.length === 0) {
        if (manual) {
          toast({ type: 'info', title: 'Al Día', message: 'No hay predios pendientes de sincronizar en tu teléfono.' });
        }
        return;
      }

      const currentUsername = safeDecodeJwt(authToken)?.sub || null;

      let synced = 0;
      let skippedOtherUser = 0;
      let newPosesionarios = 0;
      let linkedPosesionarios = 0;

      for (const p of offlinePredios) {
        const offlineId = p.offline_id;

        // No enviar registros capturados por otro usuario con la sesión actual
        if (p._user && currentUsername && p._user !== currentUsername) {
          skippedOtherUser++;
          continue;
        }

        // Registros antiguos sin _op se tratan como creación
        const op = p._op === 'update' && p._predio_id ? 'update' : 'create';

        const payload = { ...p };
        delete payload.offline_id;
        delete payload.isOffline;
        delete payload.timestamp;
        OFFLINE_META_FIELDS.forEach(k => delete payload[k]);
        if (payload.id === offlineId || (typeof payload.id === 'string' && payload.id.startsWith('offline_'))) {
          delete payload.id;
        }

        if (payload.cedula_temporal && payload.nombre_temporal && !payload.posesionario_id) {
          try {
            // 1. Buscar si el posesionario ya existe en la BD
            const checkRes = await fetch(`${API_URL}/api/gis/posesionarios/buscar/${encodeURIComponent(payload.cedula_temporal)}`, {
              headers: { 'Authorization': `Bearer ${authToken}` }
            });

            if (checkRes.ok) {
              const existingData = await checkRes.json();
              payload.posesionario_id = existingData.id;
              linkedPosesionarios++;
            } else {
              // 2. Si no existe, crearlo
              const posRes = await fetch(`${API_URL}/api/gis/posesionarios`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
                body: JSON.stringify({ cedula: payload.cedula_temporal, nombre: payload.nombre_temporal })
              });
              if (posRes.ok) {
                const posData = await posRes.json();
                payload.posesionario_id = posData.id;
                newPosesionarios++;
              }
            }
          } catch (e) {
            console.error('Error sincronizando posesionario', e);
          }
        }

        delete payload.cedula_temporal;
        delete payload.nombre_temporal;

        // Clave de idempotencia: el backend omite el alta si ya registró este offline_id
        if (op === 'create') payload.offline_id = offlineId;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);
        try {
          const res = await fetch(
            op === 'update' ? `${API_URL}/api/gis/predios/${encodeURIComponent(p._predio_id)}` : `${API_URL}/api/gis/predios`,
            {
              method: op === 'update' ? 'PUT' : 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
              body: JSON.stringify(payload),
              signal: controller.signal
            }
          );
          clearTimeout(timeoutId);

          let isDuplicate = res.status === 409;
          if (res.ok && !isDuplicate) {
            const body = await res.clone().json().catch(() => null);
            isDuplicate = !!(body && (body.duplicate === true || body.duplicado === true));
          }

          if (res.ok || isDuplicate) {
            // Éxito o ya registrado previamente (reintento idempotente): eliminar copia local
            await removeOfflinePredio(offlineId);
            synced++;
          } else {
            // Timeout/5xx/validación: conservar el registro local para reintentar
            console.warn(`Predio offline ${offlineId} no sincronizado (HTTP ${res.status}); se conserva localmente.`);
          }
        } catch (e) {
          clearTimeout(timeoutId);
          console.error('Error sincronizando predio (se conserva localmente)', offlineId, e);
        }
      }

      await refreshOfflineCount();

      if (synced > 0) {
        let msg = `Se sincronizaron ${synced} predios a la base de datos con éxito.`;
        if (newPosesionarios > 0) msg += `\nSe crearon ${newPosesionarios} posesionarios nuevos.`;
        if (linkedPosesionarios > 0) msg += `\nSe enlazaron ${linkedPosesionarios} posesionarios ya existentes.`;

        showSuccess(msg);
        onSyncedRef.current?.();
      } else if (manual) {
        toast({ type: 'warning', title: 'Sincronización Incompleta', message: 'No se pudieron subir los predios. Verifica la señal y reintenta.' });
      }
      if (skippedOtherUser > 0 && manual) {
        toast({ type: 'warning', title: 'Predios de otro usuario', message: `${skippedOtherUser} predio(s) pendientes fueron capturados por otro usuario y no se subirán con tu sesión.` });
      }
    } catch (err) {
      console.error('Error during sync', err);
    } finally {
      isSyncingRef.current = false;
      setIsSyncing(false);
    }
  }, [authToken, refreshOfflineCount]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineData(false);
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Intentar sincronizar al montar y verificar conteo local
    refreshOfflineCount();
    syncOfflineData(false);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncOfflineData, refreshOfflineCount]);

  return { offlineCount, setOfflineCount, isOnline, isSyncing, refreshOfflineCount, syncOfflineData };
}
