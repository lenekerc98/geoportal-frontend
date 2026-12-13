import React from 'react';
import {
  MousePointer2, ZoomIn, ZoomOut, Plus, MapPin, Scissors, Edit3, Ruler, Navigation, X, Boxes,
  ChevronsLeft, ChevronsRight,
} from 'lucide-react';

/**
 * Barra única de herramientas del mapa, vertical a la izquierda.
 * Con la edición QGIS activa, el editor inserta sus herramientas en `qgisSlotRef`
 * (debajo del botón Edición), así no hay dos barras ni botones repetidos.
 * Solo presentación: el estado y las acciones vienen de Geoportal por props.
 * Los botones se ocultan según los permisos del rol (can).
 */
export default function MapDock({
  can,
  zoomMode,
  isNavegando,
  isAgregandoPredio,
  isSplittingPredio,
  isQgisEditing,
  isMeasuring,
  isLocating,
  hasActiveAction,
  isDrawingToolsOpen,
  collapsed,
  onToggleCollapsed,
  qgisSlotRef,
  onNavegar,
  onZoomIn,
  onZoomOut,
  onAgregarPredio,
  onPredioGps,
  onFraccionar,
  onToggleDrawingTools,
  onToggleQgis,
  onMedir,
  onUbicacion,
  onCancelar,
}) {
  return (
    <div className={`floating-dock vertical ${collapsed ? 'collapsed' : ''}`}>
      <button
        onClick={onToggleCollapsed}
        className="dock-button dock-collapse"
        title={collapsed ? 'Mostrar los nombres de las herramientas' : 'Mostrar solo los iconos'}
      >
        {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        <span className="dock-button-text">Herramientas</span>
      </button>

      {/* Con la edición activa, "Desplazar" del editor reemplaza a "Navegar" */}
      {!isQgisEditing && (
        <button
          onClick={onNavegar}
          className={`dock-button navegar ${isNavegando ? 'active' : ''}`}
          title="Navegar por el mapa (Modo estándar)"
        >
          <MousePointer2 size={17} /> <span className="dock-button-text">Navegar</span>
        </button>
      )}

      <div className="dock-row">
        <button
          onClick={onZoomIn}
          className={`dock-button ${zoomMode === 'in' ? 'active' : ''}`}
          title="Acercar (Zoom In - Haga clic o dibuje un recuadro)"
        >
          <ZoomIn size={17} />
        </button>
        <button
          onClick={onZoomOut}
          className={`dock-button ${zoomMode === 'out' ? 'active' : ''}`}
          title="Alejar (Zoom Out - Haga clic)"
        >
          <ZoomOut size={17} />
        </button>
      </div>

      <button
        onClick={onMedir}
        className={`dock-button medir ${isMeasuring ? 'active' : ''}`}
        title="Medir distancias en el mapa"
      >
        <Ruler size={17} /> <span className="dock-button-text">Medir</span>
      </button>

      <button
        onClick={onUbicacion}
        className={`dock-button ubicacion ${isLocating ? 'active' : ''}`}
        title="Mi Ubicación GPS (Rastreo en tiempo real)"
      >
        <Navigation size={17} /> <span className="dock-button-text">Mi Ubicación</span>
      </button>

      <div className="dock-divider"></div>

      {can('crear_predio') && (<>
        <button
          onClick={onAgregarPredio}
          className={`dock-button agregar ${isAgregandoPredio ? 'active' : ''}`}
          title="Dibujar predio en el mapa (Doble clic o Enter para finalizar y abrir formulario)"
        >
          <Plus size={17} /> <span className="dock-button-text">Agregar Predio</span>
        </button>

        <button
          onClick={onPredioGps}
          className="dock-button"
          title="Crear un predio base (20x20m) en mi posición satelital GPS actual"
          style={{ color: '#10b981' }}
        >
          <MapPin size={17} /> <span className="dock-button-text">Predio GPS</span>
        </button>
      </>)}

      {can('fraccionar_predio') && (
        <button
          onClick={onFraccionar}
          className={`dock-button fraccionar ${isSplittingPredio ? 'active' : ''}`}
          title="Fraccionar / Desmembrar Lote (Seleccione un lote en el mapa)"
        >
          <Scissors size={17} /> <span className="dock-button-text">Fraccionar</span>
        </button>
      )}

      <button
        onClick={onToggleDrawingTools}
        className={`dock-button dibujo ${isDrawingToolsOpen ? 'active' : ''}`}
        title="Herramientas de dibujo libre (punto, línea, polígono y coordenadas)"
      >
        <Boxes size={17} /> <span className="dock-button-text">Dibujo libre</span>
      </button>

      {/* Lápiz amarillo: conmutar edición tipo QGIS */}
      {can('edicion_qgis') && (<>
        <div className="dock-divider"></div>
        <button
          onClick={onToggleQgis}
          className={`dock-button edicion ${isQgisEditing ? 'active' : ''}`}
          title={isQgisEditing ? 'Terminar la edición QGIS' : 'Edición tipo QGIS (Linderos, Textos y Vértices)'}
        >
          <Edit3 size={17} /> <span className="dock-button-text">{isQgisEditing ? 'Edición (activa)' : 'Edición'}</span>
        </button>
        {isQgisEditing && <div ref={qgisSlotRef} className="dock-qgis-slot" />}
      </>)}

      <div className="dock-divider"></div>

      <button
        onClick={onCancelar}
        className={`dock-button cancelar-esc ${hasActiveAction ? 'active-warning' : ''}`}
        title="Cancelar cualquier acción o herramienta activa (Tecla Esc)"
        style={{
          border: hasActiveAction ? '1px solid #ef4444' : '1px solid rgba(239, 68, 68, 0.3)',
          color: hasActiveAction ? '#ffffff' : '#f87171',
          background: hasActiveAction ? '#ef4444' : 'rgba(239, 68, 68, 0.1)',
          fontWeight: '700'
        }}
      >
        <X size={17} /> <span className="dock-button-text">Esc</span>
      </button>
    </div>
  );
}
