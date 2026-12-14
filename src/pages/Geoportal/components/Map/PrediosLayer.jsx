import React from 'react';
import { GeoJSON } from 'react-leaflet';
import L from 'leaflet';
import { ensurePredioPopup } from '../../utils/popupHtml';

/**
 * Capa de predios catastrales. El popup se crea al hacer clic (no al montar) para no
 * generar miles de nodos DOM. Clic: selecciona/deselecciona; con la herramienta QGIS
 * "Editar Vértices" activa, abre la edición; doble clic en modo edición con el puntero
 * también la abre; clic derecho: menú contextual.
 */
export default function PrediosLayer({
  data, layerKey, geoJsonRef, style, setSelectedPredioId, onContextMenu,
  qgisVertexToolActiveRef, qgisActiveToolRef, quickVertexEditRef, isMapActionActiveRef, mapRef, activePredioLayerRef,
  qgisSelectFeatureRef,
}) {
  return (
    <GeoJSON
      ref={geoJsonRef}
      key={layerKey}
      data={data}
      style={style}
      onEachFeature={(feature, layer) => {
        if (feature.properties) {
          const { isOffline } = feature.properties;
          const defaultColor = isOffline ? '#f59e0b' : '#3b82f6';
          layer._originalColor = defaultColor;
          try {
            Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
          } catch (e) {
            feature._layer = layer;
          }

          // Popup bajo demanda (lazy binding): evita 4,524 instancias DOM al montar
          layer.on('click', (e) => {
            const activeQgisTool = qgisActiveToolRef?.current;
            const isDoubleClickSecondHit = (e.originalEvent?.detail || 0) >= 2;

            // Si es el 2.º clic de un doble clic estando en Edición QGIS (Selección o Desplazar), abrir edición de vértices de inmediato
            if (isDoubleClickSecondHit && (activeQgisTool === 'select' || activeQgisTool === 'pan') && quickVertexEditRef.current && !feature.properties.isOffline) {
              L.DomEvent.stopPropagation(e);
              if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
              if (layer.closePopup) {
                try { layer.closePopup(); } catch { /* sin popup */ }
              }
              qgisSelectFeatureRef?.current?.(null);
              quickVertexEditRef.current(feature);
              return;
            }

            // Herramienta QGIS "Editar Vértices": abrir edición de vértices del predio en lugar del popup
            if (qgisVertexToolActiveRef.current && quickVertexEditRef.current && !feature.properties.isOffline) {
              L.DomEvent.stopPropagation(e);
              if (layer.closePopup) {
                try { layer.closePopup(); } catch (err) { }
              }
              quickVertexEditRef.current(feature);
              return;
            }
            // Herramienta QGIS "Selección": seleccionar el predio (o abrir menú contextual de Edición de Vértices si ya estaba seleccionado)
            if (activeQgisTool === 'select' && qgisSelectFeatureRef?.current && !isMapActionActiveRef.current) {
              L.DomEvent.stopPropagation(e);
              if (layer.closePopup) {
                try { layer.closePopup(); } catch { /* sin popup */ }
              }
              qgisSelectFeatureRef.current('predios', feature, !!e.originalEvent?.shiftKey, {
                x: e.originalEvent?.clientX ?? 320,
                y: e.originalEvent?.clientY ?? 220
              });
              return;
            }
            if (isMapActionActiveRef.current) {
              if (e.originalEvent && e.originalEvent.stopPropagation) {
                e.originalEvent.stopPropagation();
              }
              if (layer.closePopup) {
                try { layer.closePopup(); } catch (err) { }
              }
              if (mapRef.current) {
                try { mapRef.current.closePopup(); } catch (err) { }
                mapRef.current.fire('click', {
                  latlng: e.latlng,
                  layerPoint: e.layerPoint,
                  containerPoint: e.containerPoint,
                  originalEvent: e.originalEvent
                });
              }
              return;
            }
            ensurePredioPopup(layer, feature);
            if (layer.openPopup) layer.openPopup();
            setSelectedPredioId(prev => {
              if (prev === feature.properties.id) {
                layer.setStyle({ color: defaultColor, weight: isOffline ? 3 : 2, fillColor: defaultColor, fillOpacity: isOffline ? 0.3 : 0.15 });
                if (activePredioLayerRef.current === layer) activePredioLayerRef.current = null;
                return null;
              } else {
                if (activePredioLayerRef.current) {
                  const prevDef = activePredioLayerRef.current._originalColor || '#3b82f6';
                  activePredioLayerRef.current.setStyle({ color: prevDef, weight: 2, fillColor: prevDef, fillOpacity: 0.15 });
                }
                layer.setStyle({ color: '#00ffff', weight: 4, fillColor: '#00ffff', fillOpacity: 0.4 });
                activePredioLayerRef.current = layer;
                return feature.properties.id;
              }
            });
          });

          // Doble clic en modo edición QGIS (tanto en "Selección" como en "Desplazar"): editar los vértices del predio
        layer.on('dblclick', (e) => {
          const activeQgisTool = qgisActiveToolRef?.current;
          if (activeQgisTool !== 'select' && activeQgisTool !== 'pan') return;
          if (feature.properties.isOffline || !quickVertexEditRef.current) return;
          L.DomEvent.stopPropagation(e); // que el mapa no haga zoom con el doble clic
          if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);
          if (layer.closePopup) {
            try { layer.closePopup(); } catch { /* sin popup abierto */ }
          }
          qgisSelectFeatureRef?.current?.(null); // quitar el resaltado de selección
          quickVertexEditRef.current(feature);
        });

        layer.on('contextmenu', (e) => {
            if (isMapActionActiveRef.current) {
              if (mapRef.current) {
                mapRef.current.fire('contextmenu', e);
              }
              return;
            }
            if (e.originalEvent) {
              e.originalEvent._featureHandled = true;
              if (e.originalEvent.stopPropagation) e.originalEvent.stopPropagation();
            }
            e.originalEvent?.preventDefault();
            onContextMenu({
              feature,
              layer,
              mouseX: e.originalEvent?.clientX || 400,
              mouseY: e.originalEvent?.clientY || 300
            });
          });
        }
      }}
    />
  );
}
