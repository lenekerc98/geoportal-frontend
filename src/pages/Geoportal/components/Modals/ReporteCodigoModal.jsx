import React, { useState } from 'react';
import { X } from 'lucide-react';
import { API_URL } from '../../../../services/api';
import { showError } from '../../../../utils/swal';

/** Pide un código catastral, verifica que exista y abre su reporte planimétrico. */
export default function ReporteCodigoModal({ authToken, onClose, onIrAReporte }) {
  const [codigo, setCodigo] = useState('');

  const generar = async () => {
    const cod = codigo.trim();
    if (!cod) {
      showError('Por favor ingrese un código catastral válido.');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/gis/codigos/buscar/${encodeURIComponent(cod)}`, {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      if (res.ok) {
        onClose();
        onIrAReporte(cod);
      } else {
        showError('El predio con el código especificado no existe en la base de datos.');
      }
    } catch {
      showError('Error al conectar con el servidor.');
    }
  };

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="glass-panel" style={{ padding: '24px', width: '400px', maxWidth: '90%', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--primary)' }}>Reporte Planimétrico</h3>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={20} /></button>
        </div>
        <div>
          <label style={{ fontSize: '0.9rem', marginBottom: '8px', display: 'block' }}>Ingrese el Código Catastral del predio:</label>
          <input
            type="text"
            className="sidebar-input"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder="Ej. 010101001"
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') generar(); }}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
          <button
            className="btn-secondary"
            onClick={onClose}
            style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer' }}
          >
            Cancelar
          </button>
          <button className="btn-primary" onClick={generar} style={{ padding: '8px 16px', borderRadius: '6px' }}>
            Generar Reporte
          </button>
        </div>
      </div>
    </div>
  );
}
