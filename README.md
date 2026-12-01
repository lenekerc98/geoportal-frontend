# 🗺️ Sistema Geoportal Catastral — Frontend GIS

![React 19](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite_8-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet_&_React--Leaflet-199900?style=for-the-badge&logo=leaflet&logoColor=white)
![Turf.js](https://img.shields.io/badge/Turf.js_&_Proj4-2C3E50?style=for-the-badge)
![PWA](https://img.shields.io/badge/PWA_/_IndexedDB-5A0FC8?style=for-the-badge&logo=pwa&logoColor=white)

Plataforma web **GIS (Sistema de Información Geográfica)** de alto rendimiento diseñada para la gestión catastral, visualización de ortofotos de alta resolución, edición topológica de predios y procesamiento de archivos geoespaciales directamente en el navegador.

> 🔗 **Repositorio Hermano (Backend API & PostGIS):** [lenekerc98/geoportal-backend](https://github.com/lenekerc98/geoportal-backend)

---

## ✨ Características Principales

- **📐 Editor Topológico de Linderos y Polígonos (Estilo QGIS Web):**
  - Herramientas avanzadas de dibujo (`DrawPolygonTool`), división geométrica de predios (`SplitPolygonTool`, `SplitPredioModal`) y edición de vértices/linderos con cálculo de coordenadas y rumbos en tiempo real (`QgisLinderosEditor`).
  - Medición precisa de áreas y perímetros geodésicos mediante `@turf/turf` y reproyección cartográfica con `proj4`.
- **📂 Procesamiento Nativo de Shapefiles (`.shp/.zip`) y Planos CAD (`.dxf`):**
  - Carga, lectura y renderizado en tiempo real de archivos **Shapefile** (`shpjs`) y exportación desde el navegador (`@mapbox/shp-write`).
  - Control y superposición de capas **CAD** (`CadLayersControl`, `CadMapLayer`, `CadUploaderModal`) y generación de **Atlas Planimétricos** (`ShapefileAtlasModal`).
- **☁️ Integración con AWS S3 & Ortofotos:**
  - Explorador integrado de buckets S3 (`S3BrowserModal`) para la carga y streaming de ortofotos, mosaicos raster y documentación catastral pesada.
- **📴 Arquitectura Offline-First (PWA + IndexedDB):**
  - Almacenamiento local persistente mediante `idb` (IndexedDB) y Service Workers (`vite-plugin-pwa`) para permitir trabajo de campo e inspección de predios sin conexión a internet y posterior sincronización.
- **📊 Tabla de Atributos & Exportación:**
  - Consulta alfanumérica de fichas catastrales (`AttributeTable`, `PredioForm`) con exportación directa a reportes Excel (`xlsx`).

---

## 🏗️ Diagrama de Arquitectura & Componentes

```mermaid
flowchart LR
    U["Usuario Técnico / Campo"] --> UI["React 19 + Vite PWA"]
    subgraph Client["Motor GIS en Navegador"]
        UI --> MAP["Leaflet + QgisCanvasLayers"]
        MAP --> EDIT["Editor Topológico (Draw / Split / Linderos)"]
        EDIT --> GEO["Turf.js + Proj4 (Geodesia / CRS)"]
        UI --> IO["Parsers Locales (Shapefile .zip / CAD .dxf / Excel)"]
        UI --> IDB[("IndexedDB Offline Cache")]
    end
    UI -->|"REST / GeoJSON"| API["geoportal-backend (FastAPI)"]
    API --> PG[("PostgreSQL / PostGIS")]
    API --> S3[("AWS S3 Ortofotos")]
```

```text
src/
├── components/
│   ├── MapViewer/
│   │   ├── QgisCanvasLayers.jsx        # Renderizado optimizado en Canvas para miles de predios
│   │   ├── QgisLinderosEditor.jsx      # Editor interactivo de linderos y topología
│   │   ├── SplitPolygonTool.jsx        # Fraccionamiento y desmembración de predios
│   │   ├── DrawPolygonTool.jsx         # Digitalización de nuevos polígonos catastrales
│   │   ├── MeasureTool.jsx             # Medición de distancias y superficies en tiempo real
│   │   ├── ShapefileUploader.jsx       # Importación/Exportación de archivos Shapefile (.zip)
│   │   ├── ShapefileAtlasModal.jsx     # Generador de láminas y atlas planimétricos
│   │   └── CadLayersControl.jsx        # Visualización y gestión de capas CAD/DXF
│   ├── AttributeTable.jsx              # Tabla de atributos sincronizada con el lienzo GIS
│   ├── S3BrowserModal.jsx              # Gestor de ortofotos y recursos en AWS S3
│   └── Layout/SidebarLayout.jsx        # Interfaz modular de capas y herramientas
```

---

## 🛠️ Stack Tecnológico

| Categoría | Tecnologías Utilizadas |
| :--- | :--- |
| **Core Frontend** | React 19, React Router DOM 7, Vite 8 |
| **Motor Geoespacial** | Leaflet 1.9, React-Leaflet 5, Turf.js (`@turf/turf`), Proj4js (`proj4`) |
| **Formatos GIS & Reportes** | `shpjs`, `@mapbox/shp-write`, SheetJS (`xlsx`) |
| **Persistencia & PWA** | IndexedDB (`idb`), `vite-plugin-pwa` |
| **UI & Iconografía** | Lucide React, SweetAlert2, React Draggable |

---

## 🚀 Instalación y Ejecución Local

### 1. Clonar el repositorio
```bash
git clone https://github.com/lenekerc98/geoportal-frontend.git
cd geoportal-frontend
```

### 2. Instalar dependencias
```bash
npm install
```

### 3. Configurar variables de entorno
Crea un archivo `.env` en la raíz del proyecto apuntando al servicio de [`geoportal-backend`](https://github.com/lenekerc98/geoportal-backend):
```env
VITE_API_URL=http://localhost:8000
```

### 4. Iniciar servidor de desarrollo
```bash
npm run dev
```

---

## 👨‍💻 Autor

**Ing. Leneker Neil Cedeño Zambrano**  
*Ingeniero de Software — Full-Stack & GIS Developer*  
[LinkedIn](https://www.linkedin.com/in/lenekerc98/) • [GitHub](https://github.com/lenekerc98)
