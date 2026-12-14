import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App.jsx'
import { registerSW } from 'virtual:pwa-register'

// Tras un despliegue nuevo, una pestaña abierta puede pedir chunks con hash viejo que ya no existen
// ("Unable to preload CSS/JS"). Recargar una vez para traer el index nuevo (con guarda anti-bucle).
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'vite_preload_reload_at'
  const last = Number(sessionStorage.getItem(KEY) || 0)
  if (Date.now() - last < 30000) return // ya se recargó hace poco: dejar que el error se muestre
  event.preventDefault()
  sessionStorage.setItem(KEY, String(Date.now()))
  window.location.reload()
})

// Registrar Service Worker para PWA Offline
registerSW({ immediate: true })

// Limpieza de la caché antigua de la API (guardaba respuestas autenticadas de cualquier usuario por 7 días)
try {
  if (typeof caches !== 'undefined') caches.delete('api-cache').catch(() => {})
} catch { /* noop */ }

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
