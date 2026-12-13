import React from 'react';
import { AlertCircle } from 'lucide-react';

/** Confirma ir al reporte planimétrico de un código catastral. */
export default function ConfirmarReporteModal({ codigo, onCancel, onConfirm }) {
  return (
    <div style={{
      position: 'fixed',
      top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 10000
    }}>
      <div style={{
        background: 'var(--bg-panel)',
        padding: '24px',
        borderRadius: '8px',
        minWidth: '350px',
        maxWidth: '500px',
        boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
        border: '1px solid var(--card-border)'
      }}>
        <h3 style={{ margin: '0 0 16px 0', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <AlertCircle color="#8b5cf6" size={24} />
          Reporte Planimétrico
        </h3>
        <p style={{ color: 'var(--text-main)', fontSize: '1rem', marginBottom: '24px' }}>
          Deseas ir al reporte planimétrico para el código catastral: <br />
          <strong style={{ fontSize: '1.1rem', color: '#8b5cf6', display: 'block', marginTop: '8px' }}>{codigo}</strong>
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button
            className="btn-secondary"
            onClick={onCancel}
            style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer' }}
          >
            Cancelar
          </button>
          <button
            className="btn-primary"
            onClick={onConfirm}
            style={{ padding: '8px 16px', borderRadius: '6px', background: '#8b5cf6', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            Ir a Reporte
          </button>
        </div>
      </div>
    </div>
  );
}
