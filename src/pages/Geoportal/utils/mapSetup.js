/**
 * Configuración global del mapa (efectos secundarios, se importa una vez).
 * - Parche de Leaflet: evita "Cannot read properties of null (reading '_leaflet_pos')"
 *   cuando un popup se cierra durante una animación.
 * - Definición de la proyección UTM 17S (EPSG:32717) para proj4.
 */
import L from 'leaflet';
import proj4 from 'proj4';

if (typeof window !== 'undefined' && L && L.Popup && L.Popup.prototype._adjustPan && !L.Popup.prototype._catastroPatched) {
  const origAdjustPan = L.Popup.prototype._adjustPan;
  L.Popup.prototype._adjustPan = function (...args) {
    if (!this._container || !this._map) return;
    try {
      return origAdjustPan.apply(this, args);
    } catch {
      // Evitar crash si el popup se desmonta o se cierra durante una animación de mapa
      return;
    }
  };
  L.Popup.prototype._catastroPatched = true;
}

proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
