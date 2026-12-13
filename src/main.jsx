import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App.jsx'
import { registerSW } from 'virtual:pwa-register'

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
