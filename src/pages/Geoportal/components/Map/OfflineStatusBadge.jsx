import React from 'react';
import { Loader2, UploadCloud } from 'lucide-react';

/** Indicador En Línea / Offline, predios guardados en el teléfono y botón para subirlos. */
export default function OfflineStatusBadge({ isOnline, offlineCount, isSyncing, onSync }) {
  return (
    <div style={{
      position: 'absolute',
      top: '20px',
      left: '20px',
      zIndex: 1000,
      pointerEvents: 'auto',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      background: 'var(--bg-panel)',
      border: '1px solid var(--card-border)',
      borderRadius: '30px',
      padding: '6px 14px',
      boxShadow: '0 4px 15px rgba(0,0,0,0.25)',
      backdropFilter: 'blur(10px)',
      fontSize: '12px',
      color: 'var(--text-main)',
      userSelect: 'none'
    }}>
      <div style={{
        width: '8px',
        height: '8px',
        borderRadius: '50%',
        backgroundColor: isOnline ? '#10b981' : '#f59e0b',
        boxShadow: `0 0 8px ${isOnline ? '#10b981' : '#f59e0b'}`
      }} />
      <span style={{ fontWeight: '600' }}>
        {isOnline ? 'En Línea' : 'Modo Campo Offline'}
      </span>

      {offlineCount > 0 && (
        <span style={{
          background: '#fef3c7',
          color: '#b45309',
          padding: '2px 8px',
          borderRadius: '12px',
          fontWeight: '700',
          fontSize: '11px',
          display: 'flex',
          alignItems: 'center',
          gap: '4px'
        }}>
          💾 {offlineCount} local{offlineCount > 1 ? 'es' : ''}
        </span>
      )}

      {offlineCount > 0 && isOnline && (
        <button
          onClick={onSync}
          disabled={isSyncing}
          style={{
            marginLeft: '4px',
            padding: '4px 10px',
            borderRadius: '15px',
            border: 'none',
            background: '#10b981',
            color: 'white',
            fontSize: '11px',
            fontWeight: 'bold',
            cursor: isSyncing ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '4px'
          }}
          title="Subir predios guardados localmente a la base de datos central"
        >
          {isSyncing ? <Loader2 size={12} className="spin" /> : <UploadCloud size={12} />}
          {isSyncing ? 'Subiendo...' : `Subir (${offlineCount})`}
        </button>
      )}
    </div>
  );
}
