import React, { useState } from 'react';
import proj4 from 'proj4';
import { normalizeTextAngle } from '../../utils/cadMultiGeometryUtils';

if (!proj4.defs('EPSG:32717')) {
  proj4.defs('EPSG:32717', '+proj=utm +zone=17 +south +datum=WGS84 +units=m +no_defs');
}

const textoLatLng = (tf) => {
  if (tf._latLng) return tf._latLng;
  const c = tf.geometry?.coordinates;
  if (!c || c.length < 2) return null;
  if (Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) {
    const pt = proj4('EPSG:32717', 'EPSG:4326', [c[0], c[1]]);
    return [pt[1], pt[0]];
  }
  return [c[1], c[0]];
};

/**
 * Aplica un estilo a muchos textos a la vez. Función pura: devuelve la lista nueva.
 * opts: { scale, color, opacity, hideSymbol, angle, buscar, reemplazar, usarTamano, usarColor, usarOpacidad, usarSimbolo, usarAngulo }
 * bounds: L.LatLngBounds para limitar a lo visible, o null para todos.
 * indices: Set de índices para limitar a una selección, o null para todos.
 */
export function aplicarEstiloTextos(textoFeatures, opts, bounds = null, indices = null) {
  const { buscar } = opts;
  const soloReemplazo = !opts.usarTamano && !opts.usarColor && !opts.usarOpacidad && !opts.usarSimbolo && !opts.usarAngulo;
  const angulo = opts.usarAngulo ? normalizeTextAngle(opts.angle) : null;
  let cambiados = 0;
  const updated = textoFeatures.map((tf, i) => {
    if (indices && !indices.has(i)) return tf;
    if (bounds) {
      const ll = textoLatLng(tf);
      if (!ll || !bounds.contains(ll)) return tf;
    }
    const next = { ...tf };
    if (opts.usarTamano) next._fontScale = opts.scale;
    if (opts.usarColor) next._fontColor = opts.color;
    if (opts.usarOpacidad) next._fontOpacity = opts.opacity;
    if (opts.usarSimbolo) next._hideSymbol = opts.hideSymbol;
    if (opts.usarAngulo) {
      next.properties = { ...next.properties, txtangle: angulo };
      next._parsedAngle = angulo;
    }
    if (buscar) {
      const actual = String(tf.properties?.texto ?? tf._parsedText ?? '');
      if (actual.includes(buscar)) {
        const nuevo = actual.split(buscar).join(opts.reemplazar);
        next.properties = { ...next.properties, texto: nuevo };
        next._parsedText = nuevo;
      } else if (soloReemplazo) {
        return tf;
      }
    }
    cambiados++;
    return next;
  });
  return { updated, cambiados };
}

const ESTADO_INICIAL = {
  scale: 1, color: '#0f172a', opacity: 1, hideSymbol: true, angle: 0, onlyVisible: false,
  buscar: '', reemplazar: '',
  usarTamano: true, usarColor: true, usarOpacidad: true, usarSimbolo: false, usarAngulo: false,
};

const lbl = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted, #64748b)', marginBottom: '3px' };
const valor = { color: '#0284c7', fontWeight: 700 };

/**
 * Formulario de estilo masivo de textos (tamaño, opacidad, ángulo, color, símbolo, buscar/reemplazar).
 * onApply(opts) recibe las opciones elegidas; quien lo usa decide a qué textos aplicarlas.
 */
export default function TextStyleBulkForm({ textCount, onApply, soloSeleccion = false }) {
  const [s, setS] = useState(ESTADO_INICIAL);
  const set = (patch) => setS(prev => ({ ...prev, ...patch }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '9px', fontSize: '11px' }}>
      {!soloSeleccion && (
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
          <input type="checkbox" checked={s.onlyVisible} onChange={e => set({ onlyVisible: e.target.checked })} />
          Solo los textos visibles en pantalla
        </label>
      )}

      <div>
        <label style={lbl}>
          <span><input type="checkbox" checked={s.usarTamano} onChange={e => set({ usarTamano: e.target.checked })} /> Tamaño</span>
          <span style={valor}>×{s.scale.toFixed(2)}</span>
        </label>
        <input type="range" min="0.5" max="3" step="0.05" disabled={!s.usarTamano} value={s.scale} onChange={e => set({ scale: parseFloat(e.target.value) })} style={{ width: '100%', accentColor: '#0284c7' }} />
      </div>

      <div>
        <label style={lbl}>
          <span><input type="checkbox" checked={s.usarOpacidad} onChange={e => set({ usarOpacidad: e.target.checked })} /> Opacidad</span>
          <span style={valor}>{Math.round(s.opacity * 100)}%</span>
        </label>
        <input type="range" min="0.1" max="1" step="0.05" disabled={!s.usarOpacidad} value={s.opacity} onChange={e => set({ opacity: parseFloat(e.target.value) })} style={{ width: '100%', accentColor: '#0284c7' }} />
      </div>

      <div>
        <label style={lbl}>
          <span><input type="checkbox" checked={s.usarAngulo} onChange={e => set({ usarAngulo: e.target.checked })} /> Ángulo de rotación</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
            <input
              type="number" min="-180" max="180" step="1" disabled={!s.usarAngulo} value={s.angle}
              onChange={e => { const v = parseFloat(e.target.value); set({ angle: Number.isFinite(v) ? Math.max(-180, Math.min(180, v)) : 0 }); }}
              style={{ width: '52px', padding: '1px 4px', fontSize: '11px', fontWeight: 700, color: '#0284c7', border: '1px solid var(--card-border, #cbd5e1)', borderRadius: '4px', background: 'transparent', textAlign: 'right' }}
            />
            <span style={valor}>°</span>
          </span>
        </label>
        <input type="range" min="-180" max="180" step="1" disabled={!s.usarAngulo} value={s.angle} onChange={e => set({ angle: parseFloat(e.target.value) })} style={{ width: '100%', accentColor: '#0284c7' }} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-muted, #64748b)' }}>
          <input type="checkbox" checked={s.usarColor} onChange={e => set({ usarColor: e.target.checked })} />
          Color:
          <input type="color" disabled={!s.usarColor} value={s.color} onChange={e => set({ color: e.target.value })} style={{ width: '32px', height: '22px', border: 'none', background: 'transparent', cursor: 'pointer' }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted, #64748b)', cursor: 'pointer' }}>
          <input type="checkbox" checked={s.usarSimbolo} onChange={e => set({ usarSimbolo: e.target.checked })} />
          Sin símbolo:
          <input type="checkbox" disabled={!s.usarSimbolo} checked={s.hideSymbol} onChange={e => set({ hideSymbol: e.target.checked })} />
        </label>
      </div>

      <div style={{ borderTop: '1px dashed var(--card-border, rgba(0,0,0,0.12))', paddingTop: '8px' }}>
        <div style={{ color: 'var(--text-muted, #64748b)', marginBottom: '4px' }}>Reemplazar en el texto (opcional):</div>
        <div style={{ display: 'flex', gap: '5px' }}>
          <input type="text" placeholder="Buscar" value={s.buscar} onChange={e => set({ buscar: e.target.value })} className="input-dynamic" style={{ flex: 1, minWidth: 0, padding: '4px 6px', fontSize: '11px' }} />
          <input type="text" placeholder="Reemplazar por" value={s.reemplazar} onChange={e => set({ reemplazar: e.target.value })} className="input-dynamic" style={{ flex: 1, minWidth: 0, padding: '4px 6px', fontSize: '11px' }} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => onApply(soloSeleccion ? { ...s, onlyVisible: false } : s)}
        style={{ background: '#0284c7', color: '#fff', border: 'none', padding: '7px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700, fontSize: '11.5px' }}
      >
        Aplicar a {soloSeleccion ? `${textCount} texto(s) seleccionado(s)` : s.onlyVisible ? 'los visibles' : `${textCount} textos`}
      </button>
    </div>
  );
}
