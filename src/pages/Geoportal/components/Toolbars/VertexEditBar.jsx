import React from 'react';
import { MousePointer2, Check } from 'lucide-react';

/** Barra superior mientras se editan los vértices de un predio en el mapa. */
export default function VertexEditBar({ pointsCount, onApply, onCancel }) {
  return (
    <div style={{
      position: 'absolute',
      top: '20px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: 1000,
      background: 'var(--bg-panel, #ffffff)',
      backdropFilter: 'blur(12px)',
      padding: '10px 22px',
      borderRadius: '30px',
      border: '1.5px solid #3b82f6',
      display: 'flex',
      alignItems: 'center',
      gap: '14px',
      boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
      maxWidth: '96vw',
      overflowX: 'auto'
    }}>
      <span style={{ color: 'var(--text-main)', fontWeight: 'bold', fontSize: '13px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '6px' }}>
        <MousePointer2 size={16} color="#3b82f6" />
        Cuadro o clic izquierdo en un punto para ingresar coordenada UTM (X, Y) · arrastra para mover · clic derecho elimina ({pointsCount} puntos)
      </span>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          type="button"
          onClick={onApply}
          style={{
            background: '#10b981',
            color: '#ffffff',
            border: 'none',
            padding: '6px 16px',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: 'bold',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)'
          }}
        >
          <Check size={14} /> Aplicar
        </button>
        <button
          type="button"
          onClick={onCancel}
          style={{
            background: 'var(--bg-main)',
            color: 'var(--text-main)',
            border: '1px solid var(--card-border)',
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '12px',
            cursor: 'pointer'
          }}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
