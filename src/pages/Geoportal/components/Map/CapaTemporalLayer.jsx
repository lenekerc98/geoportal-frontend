import React from 'react';
import { GeoJSON } from 'react-leaflet';
import L from 'leaflet';
import { buildCapaTemporalPopupHtml } from '../../utils/popupHtml';
import { getFeatId } from '../../utils/featureId';

/** Capa temporal guardada en el navegador (IndexedDB) dibujada en el mapa. */
export default function CapaTemporalLayer({
  capa, selectedPredioId, onSelect, onContextMenu,
  isMapActionActiveRef, mapRef, activePredioLayerRef,
}) {
  const baseColor = capa.color || '#3b82f6';

  return (
    <GeoJSON
      key={capa.id}
      data={capa.geojson}
      style={(feature) => {
        const featId = getFeatId(feature);
        const isSelected = featId && String(selectedPredioId) === String(featId);
        return {
          color: isSelected ? '#00ffff' : baseColor,
          weight: isSelected ? 4.5 : 2,
          fillColor: isSelected ? '#00ffff' : baseColor,
          fillOpacity: isSelected ? 0.6 : 0.3
        };
      }}
      pointToLayer={(feature, latlng) => {
        const featId = getFeatId(feature);
        const isSelected = featId && String(selectedPredioId) === String(featId);
        return L.circleMarker(latlng, {
          radius: isSelected ? 8 : 5,
          fillColor: isSelected ? "#00ffff" : baseColor,
          color: "#ffffff",
          weight: 1.5,
          opacity: 1,
          fillOpacity: 0.85
        });
      }}
      onEachFeature={(feature, layer) => {
        layer._originalColor = baseColor;
        try {
          Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
        } catch (e) {
          feature._layer = layer;
        }

        if (feature.properties) {
          layer.bindPopup(buildCapaTemporalPopupHtml(feature, capa.name));
        }

        const handleHighlight = (e) => {
          if (isMapActionActiveRef.current) {
            if (mapRef.current) {
              try { mapRef.current.closePopup(); } catch (err) { }
              mapRef.current.fire('click', e);
            }
            return;
          }
          const featId = getFeatId(feature, layer);
          if (activePredioLayerRef.current && activePredioLayerRef.current !== layer) {
            try {
              const prevColor = activePredioLayerRef.current._originalColor || '#3b82f6';
              activePredioLayerRef.current.setStyle({ color: prevColor, weight: 2, fillColor: prevColor, fillOpacity: 0.3 });
            } catch (e) { }
          }
          layer.setStyle({ color: '#00ffff', weight: 4.5, fillColor: '#00ffff', fillOpacity: 0.6 });
          if (layer.bringToFront) layer.bringToFront();
          activePredioLayerRef.current = layer;
          onSelect(featId);
        };

        layer.on('click', handleHighlight);
        layer.on('popupopen', handleHighlight);

        layer.on('popupclose', () => {
          try {
            layer.setStyle({ color: baseColor, weight: 2, fillColor: baseColor, fillOpacity: 0.3 });
            if (activePredioLayerRef.current === layer) {
              activePredioLayerRef.current = null;
            }
          } catch (e) { }
        });

        layer.on('contextmenu', (e) => {
          if (isMapActionActiveRef.current) {
            if (mapRef.current) {
              mapRef.current.fire('contextmenu', e);
            }
            return;
          }
          L.DomEvent.stopPropagation(e);
          const allFeats = capa.geojson?.features || [];
          const featIdx = allFeats.indexOf(feature);
          onContextMenu({
            mouseX: e.originalEvent.clientX,
            mouseY: e.originalEvent.clientY,
            feature: feature,
            featureIndex: featIdx >= 0 ? featIdx : 0,
            type: 'generico',
            layerName: capa.name,
            temporalLayerId: capa.id
          });
        });
      }}
    />
  );
}
