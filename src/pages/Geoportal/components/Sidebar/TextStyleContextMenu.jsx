import React, { useEffect, useRef, useState } from 'react';
import { Palette, X, Undo2, Save } from 'lucide-react';
import TextStyleBulkForm, { aplicarEstiloTextos } from '../../../../components/MapViewer/TextStyleBulkForm';

const ANCHO = 290;
const ALTO_ESTIMADO = 420;

/**
 * Menú contextual de la capa "Nombres / Texto": cambia el estilo de todos los textos
 * sin entrar en modo edición. Permite deshacer el último cambio y guardar.
 */
export default function TextStyleContextMenu({ x, y, map, textoFeatures, onChangeTexts, onSave, onClose }) {
  const ref = useRef(null);
  const [previo, setPrevio] = useState(null);
  const [aviso, setAviso] = useState('');

  // Cerrar con Esc o con clic fuera
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);

  const left = Math.max(10, Math.min(x, window.innerWidth - ANCHO - 10));
  const top = Math.max(10, Math.min(y, window.innerHeight - ALTO_ESTIMADO - 10));

  const aplicar = (opts) => {
    const bounds = opts.onlyVisible && map ? map.getBounds() : null;
    const { updated, cambiados } = aplicarEstiloTextos(textoFeatures, opts, bounds);
    if (cambiados === 0) {
      setAviso('No hay textos para cambiar.');
      return;
    }
    setPrevio(textoFeatures);
    onChangeTexts(updated);
    setAviso(`Estilo aplicado a ${cambiados} texto(s).`);
  };

  const deshacer = () => {
    if (!previo) return;
    onChangeTexts(previo);
    setPrevio(null);
    setAviso('Cambio deshecho.');
  };

  const btn = { display: 'flex', alignItems: 'center', gap: '5px', padding: '5px 9px', borderRadius: '6px', border: '1px solid var(--card-border, rgba(0,0,0,0.15))', background: 'transparent', color: 'var(--text-main, #0f172a)', cursor: 'pointer', fontSize: '11px', fontWeight: 600 };

  return (
    <div
      ref={ref}
      className="glass-panel"
      onContextMenu={e => e.preventDefault()}
      style={{ position: 'fixed', left, top, width: ANCHO, zIndex: 3000, padding: '12px', borderRadius: '10px', boxShadow: '0 12px 32px rgba(0,0,0,0.3)', fontFamily: "'Inter', sans-serif" }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', paddingBottom: '6px', borderBottom: '1px solid var(--card-border, rgba(0,0,0,0.1))' }}>
        <span style={{ fontWeight: 700, fontSize: '12.5px', display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-main, #0f172a)' }}>
          <Palette size={15} color="#d97706" /> Estilo de textos
        </span>
        <button onClick={onClose} title="Cerrar (Esc)" style={{ background: 'transparent', border: 'none', color: 'var(--text-muted, #64748b)', cursor: 'pointer', display: 'flex' }}>
          <X size={15} />
        </button>
      </div>

      {textoFeatures.length === 0 ? (
        <div style={{ fontSize: '12px', color: 'var(--text-muted, #64748b)' }}>No hay textos cargados.</div>
      ) : (
        <TextStyleBulkForm textCount={textoFeatures.length} onApply={aplicar} />
      )}

      {(aviso || previo || onSave) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--card-border, rgba(0,0,0,0.1))' }}>
          <span style={{ fontSize: '10.5px', color: 'var(--text-muted, #64748b)', flex: 1 }}>{aviso}</span>
          {previo && (
            <button type="button" onClick={deshacer} style={btn} title="Deshacer el último cambio">
              <Undo2 size={12} /> Deshacer
            </button>
          )}
          {onSave && (
            <button type="button" onClick={onSave} style={{ ...btn, background: '#16a34a', color: '#fff', borderColor: '#15803d' }} title="Guardar los textos">
              <Save size={12} /> Guardar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
