import React from 'react';
import { GeoJSON } from 'react-leaflet';
import L from 'leaflet';
import { buildCapaAdicionalPopupHtml } from '../../utils/popupHtml';
import { getFeatId } from '../../utils/featureId';
import { getFeatureDisplayName } from '../Toolbars/FeatureContextMenu';

/**
 * Una capa adicional o límite (cantonal/parroquial) dibujada en el mapa:
 * estilo de capa y por elemento, resaltado al hacer clic, popup y menú contextual.
 */
export default function CapaAdicionalLayer({
  capa, data, layerStyle, hiddenFeatureSet, hiddenCount, featureStylesRevision,
  getFeatureCustomStyle, selectedPredioId, onSelect, onContextMenu,
  isMapActionActiveRef, mapRef, activePredioLayerRef,
}) {
  const st = layerStyle || {};
  const fColor = st.color || capa.color || (capa.tipo_capa === 'limite_cantonal' ? '#ef4444' : capa.tipo_capa === 'limite_parroquial' ? '#06b6d4' : '#a855f7');
  const bColor = st.borderColor || capa.borde_color || fColor;
  const fOp = st.opacity !== undefined ? Number(st.opacity) : (capa.opacidad !== undefined ? Number(capa.opacidad) : 0.35);
  const bWeight = st.weight || capa.borde_grosor || (capa.tipo_capa?.startsWith('limite') ? 3 : 2);

  return (
    <GeoJSON
      key={`${capa.tabla_db}-${fColor}-${fOp}-${bColor}-${bWeight}-${hiddenCount}-${featureStylesRevision}`}
      data={data}
      filter={(f) => {
        const featId = getFeatId(f);
        return !hiddenFeatureSet.has(String(featId));
      }}
      style={(feature) => {
        const featId = getFeatId(feature);
        const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
        const polyColor = featCustomStyle?.color || fColor;
        const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
        const polyOpacity = featCustomStyle?.opacidad !== undefined
          ? Number(featCustomStyle.opacidad)
          : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);
        const polyWeight = featCustomStyle?.borde_grosor || featCustomStyle?.weight || bWeight;

        const isSelected = featId && String(selectedPredioId) === String(featId);
        return {
          color: isSelected ? '#00ffff' : polyBorderColor,
          weight: isSelected ? 4.5 : polyWeight,
          fillColor: isSelected ? '#00ffff' : polyColor,
          fillOpacity: isSelected ? 0.6 : polyOpacity
        };
      }}
      pointToLayer={(feature, latlng) => {
        const featId = getFeatId(feature);
        const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
        const polyColor = featCustomStyle?.color || fColor;
        const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
        const polyOpacity = featCustomStyle?.opacidad !== undefined
          ? Number(featCustomStyle.opacidad)
          : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);

        const isSelected = featId && String(selectedPredioId) === String(featId);
        return L.circleMarker(latlng, {
          radius: isSelected ? 8 : 5,
          fillColor: isSelected ? "#00ffff" : polyColor,
          color: polyBorderColor,
          weight: 1.5,
          opacity: 1,
          fillOpacity: Math.min(1, polyOpacity + 0.3)
        });
      }}
      onEachFeature={(feature, layer) => {
        const featId = getFeatId(feature, layer);
        const featCustomStyle = getFeatureCustomStyle(capa.tabla_db, featId, feature);
        const polyColor = featCustomStyle?.color || fColor;
        const polyBorderColor = featCustomStyle?.borderColor || featCustomStyle?.color || bColor;
        const polyOpacity = featCustomStyle?.opacidad !== undefined
          ? Number(featCustomStyle.opacidad)
          : (featCustomStyle?.opacity !== undefined ? Number(featCustomStyle.opacity) : fOp);
        const polyWeight = featCustomStyle?.borde_grosor || featCustomStyle?.weight || bWeight;

        layer._originalColor = polyColor;
        layer._originalBorder = polyBorderColor;
        layer._originalOpacity = polyOpacity;
        layer._originalWeight = polyWeight;
        try {
          Object.defineProperty(feature, '_layer', { value: layer, writable: true, configurable: true });
        } catch (e) {
          feature._layer = layer;
        }

        if (feature.properties) {
          layer.bindPopup(buildCapaAdicionalPopupHtml(feature, capa, getFeatureDisplayName(feature)));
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
              const prevColor = activePredioLayerRef.current._originalColor || '#a855f7';
              const prevBorder = activePredioLayerRef.current._originalBorder || prevColor;
              const prevOp = activePredioLayerRef.current._originalOpacity !== undefined ? activePredioLayerRef.current._originalOpacity : 0.35;
              const prevWeight = activePredioLayerRef.current._originalWeight || 2;
              activePredioLayerRef.current.setStyle({ color: prevBorder, weight: prevWeight, fillColor: prevColor, fillOpacity: prevOp });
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
            const origColor = layer._originalColor || fColor;
            const origBorder = layer._originalBorder || bColor;
            const origOp = layer._originalOpacity !== undefined ? layer._originalOpacity : fOp;
            const origWeight = layer._originalWeight || bWeight;
            layer.setStyle({ color: origBorder, weight: origWeight, fillColor: origColor, fillOpacity: origOp });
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
          const allFeats = data?.features || [];
          const featIdx = allFeats.indexOf(feature);
          onContextMenu({
            mouseX: e.originalEvent.clientX,
            mouseY: e.originalEvent.clientY,
            feature: feature,
            featureIndex: featIdx >= 0 ? featIdx : 0,
            type: 'generico',
            layerName: capa.nombre_capa,
            layerType: capa.tabla_db
          });
        });
      }}
    />
  );
}
