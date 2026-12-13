import { useRef, useEffect } from 'react';
import Swal from 'sweetalert2';
import { removeOfflinePredio } from '../../../services/offlineDB';
import { confirmDelete, showSuccess, showError } from '../../../utils/swal';
import { escapeHtml } from '../../../utils/sanitize';
import { guardarPredioConRespaldo, avisoGuardadoOffline, fraccionarPredio, eliminarPredio } from '../services/prediosApi';

const resumenFraccionamientoHtml = (resData, payload, splitTargetPredio) => `
  <div style="text-align: left; font-size: 13px; line-height: 1.6;">
    <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 10px; margin-bottom: 12px;">
      <span style="font-weight: 700; color: #166534;">🗓️ Vigencia Catastral:</span>
      <p style="margin: 4px 0 0 0; color: #15803d; font-size: 12px;">
        El <b>predio general/matriz</b> continúa vigente durante el año fiscal en curso (${new Date().getFullYear()}). Los dos lotes fraccionados entrarán en vigencia oficial a partir del <b>${escapeHtml(resData.vigencia || 'próximo año fiscal')}</b>.
      </p>
    </div>
    <ul style="padding-left: 18px; margin: 0;">
      <li style="margin-bottom: 8px;">
        <b>Lote 1 (Remanente):</b> ${escapeHtml(resData.lote1_cod || payload.lote1.cod_catastral)}<br/>
        <span style="color: #2563eb; font-weight: 600;">Titular:</span> ${escapeHtml(resData.lote1_titular || splitTargetPredio?.properties?.nombre_posesionario || 'Mismo Titular')}<br/>
        <span style="color: #64748b;">Área:</span> <b>${payload.lote1.area_m2.toFixed(1)} m²</b> (${payload.lote1.area_ha.toFixed(4)} ha)
      </li>
      <li>
        <b>Lote 2 (Fracción):</b> ${escapeHtml(resData.lote2_cod || payload.lote2.cod_catastral)}<br/>
        <span style="color: #059669; font-weight: 600;">Titular:</span> ${escapeHtml(resData.lote2_titular || payload.lote2.nombre || 'Nuevo Titular')}<br/>
        <span style="color: #64748b;">Área:</span> <b>${payload.lote2.area_m2.toFixed(1)} m²</b> (${payload.lote2.area_ha.toFixed(4)} ha)
      </li>
    </ul>
  </div>
`;

/** Aplica los datos guardados al predio en memoria, sin esperar a recargar el mapa. */
const actualizarPredioEnMemoria = (prev, editId, predioData) => {
  if (!prev || !Array.isArray(prev.features)) return prev;
  const updatedFeatures = prev.features.map(feat => {
    const fid = feat.properties?.id ?? feat.id;
    if (String(fid) !== String(editId)) return feat;
    return {
      ...feat,
      properties: {
        ...feat.properties,
        ...predioData,
        sector: predioData.sector || '',
        parroquia: predioData.parroquia || feat.properties?.parroquia || '',
        cod_catastral: predioData.cod_catastral || feat.properties?.cod_catastral,
        nombre_posesionario: predioData.nombre_posesionario || feat.properties?.nombre_posesionario || '',
        cedula: predioData.cedula || predioData.cedula_temporal || feat.properties?.cedula || '',
        posesionario_id: predioData.posesionario_id ?? feat.properties?.posesionario_id
      }
    };
  });
  return { ...prev, features: updatedFeatures, _key: Date.now() };
};

/**
 * Acciones sobre predios: guardar (con respaldo offline), fraccionar y dar de baja.
 *
 * Recibe el estado y los setters del Geoportal en un objeto; se leen siempre en su
 * versión más reciente, así que se puede pasar un objeto nuevo en cada render.
 */
export default function usePredioEdicion(deps) {
  const ref = useRef(deps);
  useEffect(() => { ref.current = deps; });

  const recargarPredios = () => {
    const d = ref.current;
    if (d.showPredios) d.fetchMapData();
  };

  const cerrarFormulario = () => {
    const d = ref.current;
    d.setIsAddingPredio(false);
    d.setEditingPredio(null);
  };

  const handleStartFraccionamiento = () => {
    const d = ref.current;
    if (!d.isSplittingPredio && !d.can('fraccionar_predio')) {
      d.setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite fraccionar predios.' });
      return;
    }
    if (d.isSplittingPredio) {
      d.setIsSplittingPredio(false);
      d.setSplitTargetPredio(null);
      return;
    }

    let target = null;
    if (d.selectedPredioId && d.prediosData?.features) {
      target = d.prediosData.features.find(f => f.properties.id === d.selectedPredioId);
    }
    if (!target) {
      Swal.fire({
        icon: 'info',
        title: 'Seleccione un Predio',
        text: 'Haga clic sobre un predio en el mapa para seleccionarlo, o haga clic derecho sobre el predio y elija "Fraccionar / Desmembrar Lote".',
        confirmButtonColor: '#3b82f6'
      });
      return;
    }

    d.setIsSplittingPredio(true);
    d.setSplitTargetPredio(target);
    d.setIsMeasuring(false);
    d.setIsAddingPredio(false);
    d.setIsDrawingPredio(false);
    d.setZoomMode(null);
  };

  const handleConfirmSplit = async (payload) => {
    const d = ref.current;
    const splitTargetPredio = d.splitTargetPredio;
    try {
      Swal.fire({
        title: 'Aplicando Fraccionamiento...',
        text: 'Registrando la desmembración catastral para el siguiente período fiscal.',
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
      });

      const resData = await fraccionarPredio({
        payload,
        empresaId: payload.lote2.empresa_id || splitTargetPredio?.properties?.empresa_id || d.activeEmpresa?.id || null,
        proyectoId: payload.lote2.proyecto_id || splitTargetPredio?.properties?.proyecto_id || d.activeProyecto?.id || null,
        authToken: d.authToken
      });

      // Cerrar el modal de fraccionamiento antes del aviso para que no lo bloquee
      d.setShowSplitModal(false);
      d.setSplitDataResult(null);
      d.setSplitTargetPredio(null);

      Swal.close();
      await Swal.fire({
        icon: 'success',
        title: '¡Fraccionamiento Registrado con Éxito!',
        html: resumenFraccionamientoHtml(resData, payload, splitTargetPredio),
        confirmButtonColor: '#059669',
        confirmButtonText: 'Aceptar'
      });

      recargarPredios();
      return true;
    } catch (err) {
      Swal.close();
      console.error(err);
      Swal.fire({ icon: 'error', title: 'Error al fraccionar', text: err.message, confirmButtonColor: '#ef4444' });
      return false;
    }
  };

  const handleSavePredio = async (predioData) => {
    const d = ref.current;
    const editingPredio = d.editingPredio;
    const r = await guardarPredioConRespaldo({
      predioData,
      editingPredio,
      usuario: d.currentUser?.sub,
      empresaId: d.activeEmpresa?.id,
      authToken: d.authToken
    });
    if (r.tocoOffline) await d.refreshOfflineCount();

    if (r.resultado === 'error') {
      showError(r.mensaje);
      return;
    }
    if (r.resultado === 'offline') {
      d.setToastMsg(avisoGuardadoOffline(r));
    } else if (r.resultado === 'duplicado') {
      showSuccess('El predio ya estaba registrado en el servidor');
    } else {
      showSuccess('Predio guardado y sincronizado con éxito');
      // Actualización inmediata en memoria mientras se recarga el mapa
      const editId = editingPredio?.id || predioData.id;
      d.setPrediosData(prev => actualizarPredioEnMemoria(prev, editId, predioData));
    }
    cerrarFormulario();
    recargarPredios();
  };

  const handleDeletePredio = async (id, isOffline = false) => {
    const d = ref.current;
    if (!isOffline && !d.can('baja_predio')) {
      d.setToastMsg({ type: 'warning', title: 'Sin permiso', message: 'Tu rol no permite eliminar o dar de baja predios.' });
      return;
    }
    const isConfirmed = await confirmDelete('¿Estás seguro de eliminar el predio?');
    if (!isConfirmed) return;

    if (isOffline) {
      await removeOfflinePredio(id);
      await d.refreshOfflineCount();
      d.setToastMsg({ type: 'success', title: 'Éxito', message: 'Predio offline eliminado' });
      recargarPredios();
      return;
    }

    try {
      const r = await eliminarPredio(id, d.authToken);
      if (r.ok) {
        d.setToastMsg({ type: 'success', title: 'Éxito', message: 'Predio eliminado' });
        d.setPrediosData(null);
        recargarPredios();
      } else {
        d.setToastMsg({ type: 'error', title: 'Error', message: r.detail || 'No se pudo eliminar el predio.' });
      }
    } catch (e) {
      d.setToastMsg({ type: 'error', title: 'Error', message: e.message });
    }
  };

  return { handleStartFraccionamiento, handleConfirmSplit, handleSavePredio, handleDeletePredio };
}
