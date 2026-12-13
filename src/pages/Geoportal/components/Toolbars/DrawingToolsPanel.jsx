import React from 'react';
import { Boxes, X, MousePointer2, Plus, MapPin, Minus, Layers, Hexagon, RotateCw, Check } from 'lucide-react';

const historyBtnStyle = (enabled) => ({
  flex: 1,
  padding: '5px 8px',
  fontSize: '11.5px',
  fontWeight: 600,
  borderRadius: '8px',
  border: '1px solid var(--card-border)',
  background: 'var(--bg-main)',
  color: 'var(--text-main)',
  cursor: enabled ? 'pointer' : 'not-allowed',
  opacity: enabled ? 1 : 0.45,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '4px'
});

/**
 * Panel flotante de dibujo libre (punto, línea, polilínea, polígono),
 * deshacer/rehacer y entrada manual de coordenadas. Solo presentación.
 */
export default function DrawingToolsPanel({
  drawingMode,
  onToggleMode,
  isFreePolygonActive,
  onTogglePolygon,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClose,
  coordInput,
  setCoordInput,
  onCoordSubmit,
  currentPointsCount,
  onCancelMode,
  onFinish,
}) {
  const modeBtn = (mode, icon, label) => (
    <button
      onClick={() => onToggleMode(mode)}
      className={`tool-action-btn ${drawingMode === mode ? 'active' : ''}`}
    >
      {icon} <span>{label}</span>
    </button>
  );

  return (
    <div className="floating-tools-panel">
      <div className="tools-header">
        <h4 className="tools-header-title">
          <Boxes size={18} className="tools-header-icon" /> Herramientas
        </h4>
        <button onClick={onClose} className="tools-close-btn" title="Ocultar herramientas">
          <X size={15} />
        </button>
      </div>

      <div className="tools-divider" />

      <div className="tools-btn-list">
        {modeBtn('Select', <MousePointer2 size={16} />, 'Seleccionar')}
        {modeBtn('Point', drawingMode === 'Point' ? <Plus size={16} /> : <MapPin size={16} />, 'Punto')}
        {modeBtn('Line', <Minus size={16} />, 'Línea')}
        {modeBtn('Polyline', <Layers size={16} />, 'Polilínea')}

        {/* Polígono unificado con la barra superior de vértices P01, P02... */}
        <button
          onClick={onTogglePolygon}
          className={`tool-action-btn ${isFreePolygonActive || drawingMode === 'Polygon' ? 'active' : ''}`}
          title="Construir polígono con barra superior unificada (P01, P02..., GPS y Ctrl+Z)"
        >
          <Hexagon size={16} /> <span>Polígono</span>
        </button>
      </div>

      <div style={{ display: 'flex', gap: '6px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--card-border)' }}>
        <button type="button" disabled={!canUndo} onClick={onUndo} style={historyBtnStyle(canUndo)} title="Deshacer dibujo (Ctrl+Z)">
          <RotateCw size={12} style={{ transform: 'scaleX(-1)' }} /> Ctrl+Z
        </button>
        <button type="button" disabled={!canRedo} onClick={onRedo} style={historyBtnStyle(canRedo)} title="Rehacer dibujo (Ctrl+Y)">
          <RotateCw size={12} /> Ctrl+Y
        </button>
      </div>

      {drawingMode && drawingMode !== 'Select' && (
        <div className="tool-subcard">
          <div className="tool-subcard-header">
            <span className="tool-subcard-title">
              {drawingMode === 'Point' && 'Añadiendo punto'}
              {drawingMode === 'Line' && 'Añadiendo línea'}
              {drawingMode === 'Polyline' && 'Añadiendo polilínea'}
              {drawingMode === 'Polygon' && 'Añadiendo polígono'}
            </span>
            <button onClick={onCancelMode} className="tool-subcard-close" title="Cancelar">
              <X size={12} />
            </button>
          </div>

          <form onSubmit={onCoordSubmit} className="tool-subcard-form">
            <input
              type="text"
              value={coordInput}
              onChange={e => setCoordInput(e.target.value)}
              placeholder="Lat, Long o X, Y"
              className="tool-subcard-input"
              autoFocus
            />
            <button type="submit" className="tool-subcard-btn" title="Añadir coordenada">
              <Plus size={16} strokeWidth={2.5} />
            </button>
          </form>

          {(drawingMode === 'Polyline' || drawingMode === 'Polygon') && currentPointsCount > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '2px', paddingTop: '6px', borderTop: '1px dashed var(--card-border)' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {currentPointsCount} punto(s)
              </span>
              <button
                type="button"
                onClick={onFinish}
                style={{
                  background: 'var(--accent-color)',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '11px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <Check size={12} /> Finalizar
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
