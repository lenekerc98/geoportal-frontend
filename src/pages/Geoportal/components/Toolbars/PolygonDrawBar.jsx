import React from 'react';
import { MousePointer2, MapPin, RotateCw } from 'lucide-react';

/**
 * Barra superior mientras se dibuja un polígono (predio, QGIS o dibujo libre):
 * próximo vértice, vértice GPS, deshacer/rehacer, ficha manual, finalizar y cancelar.
 */
export default function PolygonDrawBar({
  target, pointsCount, userAccuracy, canUndo, canRedo,
  onCaptureGps, onUndo, onRedo, onFichaManual, onFinish, onCancel,
}) {
  return (
    <div style={{
      position: 'absolute',
      top: '20px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: 1005,
      background: 'var(--bg-panel)',
      backdropFilter: 'blur(12px)',
      padding: '8px 18px',
      borderRadius: '30px',
      border: '1.5px solid var(--accent-color)',
      display: 'flex',
      alignItems: 'center',
      gap: '10px',
      boxShadow: '0 8px 30px rgba(0,0,0,0.45)',
      maxWidth: '96vw',
      overflowX: 'auto'
    }}>
      <MousePointer2 size={16} color="var(--accent-color)" />
      <span style={{
        background: target === 'qgis' ? '#ede9fe' : target === 'free' ? '#e0f2fe' : '#dcfce7',
        color: target === 'qgis' ? '#6d28d9' : target === 'free' ? '#0369a1' : '#15803d',
        padding: '2px 8px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: 800,
        whiteSpace: 'nowrap',
        border: '1px solid rgba(0,0,0,0.08)'
      }}>
        {target === 'qgis' ? 'QGIS · Polígono' : target === 'free' ? 'Dibujo · Polígono' : 'Nuevo Predio'}
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span style={{
          background: pointsCount === 0 ? '#f59e0b' : '#0284c7',
          color: '#ffffff',
          padding: '2px 8px',
          borderRadius: '6px',
          fontWeight: '800',
          fontSize: '11.5px',
          whiteSpace: 'nowrap',
          boxShadow: '0 2px 5px rgba(0,0,0,0.25)'
        }}>
          📍 Próximo Vértice: P{String(pointsCount + 1).padStart(2, '0')}
        </span>
        <span style={{ color: 'var(--text-main)', fontWeight: '600', fontSize: '12px', whiteSpace: 'nowrap' }}>
          {pointsCount === 0 ? '(Vértice de Inicio)' : `(${pointsCount} vértice${pointsCount > 1 ? 's construidos' : ' construido'})`}
        </span>
      </div>

      <button
        type="button"
        style={{
          padding: '6px 14px',
          fontSize: '12px',
          borderRadius: '20px',
          background: '#10b981',
          color: 'white',
          border: 'none',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontWeight: '700',
          whiteSpace: 'nowrap',
          boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)'
        }}
        onClick={onCaptureGps}
        title="Registrar mi ubicación física GPS actual como vértice"
      >
        <MapPin size={14} /> Vértice GPS {userAccuracy ? `(±${userAccuracy.toFixed(0)}m)` : ''}
      </button>

      <button
        type="button"
        disabled={!canUndo}
        style={{
          padding: '6px 11px',
          fontSize: '12px',
          borderRadius: '20px',
          background: 'rgba(255, 255, 255, 0.1)',
          color: 'var(--text-main)',
          border: '1px solid var(--card-border)',
          cursor: canUndo ? 'pointer' : 'not-allowed',
          opacity: canUndo ? 1 : 0.45,
          display: 'flex',
          alignItems: 'center',
          gap: '5px',
          whiteSpace: 'nowrap'
        }}
        onClick={onUndo}
        title="Deshacer último vértice o movimiento (Ctrl+Z)"
      >
        <RotateCw size={13} style={{ transform: 'scaleX(-1)' }} /> Deshacer
      </button>

      <button
        type="button"
        disabled={!canRedo}
        style={{
          padding: '6px 10px',
          fontSize: '12px',
          borderRadius: '20px',
          background: 'rgba(255, 255, 255, 0.1)',
          color: 'var(--text-main)',
          border: '1px solid var(--card-border)',
          cursor: canRedo ? 'pointer' : 'not-allowed',
          opacity: canRedo ? 1 : 0.45,
          display: 'flex',
          alignItems: 'center',
          whiteSpace: 'nowrap'
        }}
        onClick={onRedo}
        title="Rehacer vértice (Ctrl+Y)"
      >
        <RotateCw size={13} />
      </button>

      {target === 'predio' && (
        <button
          type="button"
          style={{
            padding: '6px 11px',
            fontSize: '12px',
            borderRadius: '20px',
            background: 'rgba(37, 99, 235, 0.12)',
            color: 'var(--accent-color)',
            border: '1px solid rgba(37, 99, 235, 0.3)',
            cursor: 'pointer',
            fontWeight: 700,
            whiteSpace: 'nowrap'
          }}
          onClick={onFichaManual}
          title="Ingresar coordenadas UTM manualmente en el formulario"
        >
          Ficha Manual
        </button>
      )}

      <button
        type="button"
        disabled={pointsCount < 3}
        style={{
          padding: '6px 15px',
          fontSize: '12px',
          borderRadius: '20px',
          background: pointsCount >= 3 ? 'var(--accent-color)' : 'rgba(100, 116, 139, 0.3)',
          color: 'white',
          border: 'none',
          cursor: pointsCount >= 3 ? 'pointer' : 'not-allowed',
          fontWeight: 'bold',
          whiteSpace: 'nowrap'
        }}
        onClick={onFinish}
      >
        Finalizar ({pointsCount})
      </button>
      <button
        type="button"
        className="btn-cancel"
        style={{ padding: '6px 14px', fontSize: '12px', borderRadius: '20px', whiteSpace: 'nowrap' }}
        onClick={onCancel}
      >
        Cancelar
      </button>
    </div>
  );
}
