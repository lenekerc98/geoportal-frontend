import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'

// Content-Security-Policy (solo en build: en desarrollo el preámbulo de React Fast Refresh es un script inline).
// El origen de la API se toma de VITE_API_URL en tiempo de build.
const TILE_HOSTS = [
  'https://*.tile.openstreetmap.org',
  'https://server.arcgisonline.com',
  'https://services.arcgisonline.com',
  'https://*.basemaps.cartocdn.com',
  'https://mt1.google.com'
];
const DEV_API_HOSTS = ['http://localhost:8000', 'http://127.0.0.1:8000'];

function cspPlugin() {
  let apiOrigin = '';
  let includeDevHosts = false;
  return {
    name: 'catastro-csp',
    apply: 'build',
    configResolved(config) {
      try {
        const raw = config.env?.VITE_API_URL;
        if (raw) {
          apiOrigin = new URL(raw).origin;
          includeDevHosts = /localhost|127\.0\.0\.1/i.test(apiOrigin);
        } else {
          includeDevHosts = true;
        }
      } catch {
        apiOrigin = '';
        includeDevHosts = true;
      }
    },
    transformIndexHtml(html) {
      const devHosts = includeDevHosts ? DEV_API_HOSTS : [];
      const csp = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        ['img-src', "'self'", 'data:', 'blob:', 'https:', ...devHosts].filter(Boolean).join(' '),
        ['connect-src', "'self'", apiOrigin, ...devHosts, ...TILE_HOSTS, 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'].filter(Boolean).join(' '),
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "frame-src 'self' blob:",
        "media-src 'self' blob: data:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'"
      ].join('; ');
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`
      );
    }
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(), 
    cspPlugin(),
    basicSsl(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'masked-icon.svg'],
      manifest: {
        name: 'Catastro 2026',
        short_name: 'Catastro',
        description: 'Geoportal de Catastro Offline',
        theme_color: '#0f172a',
        display: 'standalone',
        icons: [
          {
            src: 'logo_gad.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'logo_gad.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'logo_gad.png',
            sizes: 'any',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5000000,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/.*\.tile\.openstreetmap\.org\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-tiles',
              expiration: {
                maxEntries: 2000,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 Days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/server\.arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'esri-imagery-tiles',
              expiration: {
                maxEntries: 2000,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 Days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/services\.arcgisonline\.com\/ArcGIS\/rest\/services\/.*\/MapServer\/tile\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'esri-reference-tiles',
              expiration: {
                maxEntries: 1000,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 Days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/.*\.basemaps\.cartocdn\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'carto-tiles',
              expiration: {
                maxEntries: 1500,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 Days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // API: NO se cachean respuestas autenticadas en general (usuarios, auth, roles, sistema, etc.).
          // Solo GET de geometrías para visualizar el mapa sin conexión, NetworkFirst y expiración corta.
          // El nombre 'api-geometry-cache' se borra al cerrar sesión (src/utils/session.js).
          {
            urlPattern: ({ url, request }) => {
              if (request.method !== 'GET') return false;
              const path = url.pathname;
              if (/^\/api\/(users|auth|token|roles|system)(\/|$)/i.test(path) || /^\/token(\/|$)/i.test(path)) return false;
              return /^\/api\/gis\/(predios|lineas|vertices|capa-adicional|capas-adicionales)(\/|$)/i.test(path)
                && !/^\/api\/gis\/predios\/(detalle|detalle-id|fraccionar)(\/|$)/i.test(path);
            },
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-geometry-cache',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 12 // 12 horas
              },
              cacheableResponse: {
                statuses: [200]
              }
            }
          }
        ]
      },
      devOptions: {
        enabled: false,
        type: 'module',
      }
    })
  ],
  server: {
    host: true, // Permite acceso desde la red local
    fs: {
      strict: true,
      allow: ['.']
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false
      },
      '/token': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false
      },
      '/uploads': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false
      }
    }
  },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('leaflet') || id.includes('proj4')) {
              return 'vendor-leaflet';
            }
            if (id.includes('@turf') || id.includes('shpjs') || id.includes('@mapbox/shp-write')) {
              return 'vendor-spatial';
            }
            if (id.includes('react') || id.includes('react-dom') || id.includes('react-router')) {
              return 'vendor-react';
            }
            if (id.includes('sweetalert2') || id.includes('lucide-react') || id.includes('xlsx')) {
              return 'vendor-ui';
            }
            return 'vendor-misc';
          }
        }
      }
    }
  },
  define: {
    'process.env': {}
  }
})
