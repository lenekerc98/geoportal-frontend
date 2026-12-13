/**
 * Descarga de un dibujo libre como Shapefile (.zip) o CAD (.dxf), en EPSG:32717.
 * notify(msg) muestra el toast de éxito.
 */
import Swal from 'sweetalert2';
import shpwrite from '@mapbox/shp-write';
import { getFeatureUTMCoords } from '../utils/dibujoGeometria';

export const exportFeatureToShapefile = (feature, notify) => {
  try {
    const utmCoords = getFeatureUTMCoords(feature);
    if (utmCoords.length === 0) {
      Swal.fire('Error', 'No hay coordenadas válidas para exportar.', 'error');
      return;
    }

    const typeName = feature.type || 'Polygon';
    let geojsonGeometry = null;

    if (typeName === 'Point') {
      geojsonGeometry = { type: 'Point', coordinates: utmCoords[0] };
    } else if (typeName === 'Line' || typeName === 'Polyline') {
      geojsonGeometry = { type: 'LineString', coordinates: utmCoords };
    } else {
      const closed = [...utmCoords];
      if (closed[0][0] !== closed[closed.length - 1][0] || closed[0][1] !== closed[closed.length - 1][1]) {
        closed.push([...closed[0]]);
      }
      geojsonGeometry = { type: 'Polygon', coordinates: [closed] };
    }

    const singleGeoJSON = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { id: feature.id, tipo: typeName },
        geometry: geojsonGeometry
      }]
    };

    const prj32717 = 'PROJCS["WGS_1984_UTM_Zone_17S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-81.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
    const cleanName = `dibujo_${typeName.toLowerCase()}_${Date.now()}`;
    const options = {
      outputType: 'blob',
      compression: 'STORE',
      prj: prj32717,
      types: {
        point: `${cleanName}_pto`,
        multipoint: `${cleanName}_pto`,
        line: `${cleanName}_lin`,
        multiline: `${cleanName}_lin`,
        linestring: `${cleanName}_lin`,
        multilinestring: `${cleanName}_lin`,
        polygon: `${cleanName}_pol`,
        multipolygon: `${cleanName}_pol`
      }
    };

    Promise.resolve(shpwrite.zip(singleGeoJSON, options)).then(content => {
      if (content && typeof content.generateAsync === 'function') return content.generateAsync({ type: 'blob', compression: 'STORE' });
      if (content && typeof content.generate === 'function') return content.generate({ type: 'blob', compression: 'STORE' });
      return content;
    }).then(blob => {
      const finalBlob = blob instanceof Blob ? blob : new Blob([blob], { type: 'application/zip' });
      const url = URL.createObjectURL(finalBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${cleanName}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      notify({ type: 'success', title: 'Exportado', message: 'Shapefile (.zip) descargado en EPSG:32717.' });
    }).catch(err => {
      console.error("SHP Export Error:", err);
      Swal.fire({ title: 'Error', text: 'Error al exportar Shapefile: ' + err.message, icon: 'error' });
    });
  } catch (err) {
    Swal.fire({ title: 'Error', text: 'Error al generar Shapefile: ' + err.message, icon: 'error' });
  }
};

export const exportFeatureToCAD = (feature, notify) => {
  try {
    const utmCoords = getFeatureUTMCoords(feature);
    if (utmCoords.length === 0) {
      Swal.fire('Error', 'No hay coordenadas válidas para exportar.', 'error');
      return;
    }

    const typeName = feature.type || 'Polygon';
    let dxf = "0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n";

    if (typeName === 'Point') {
      const [x, y] = utmCoords[0];
      dxf += `0\nPOINT\n8\nCATASTRO_DIBUJO\n10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n30\n0.0\n`;
    } else if (typeName === 'Line' && utmCoords.length === 2) {
      const [x1, y1] = utmCoords[0];
      const [x2, y2] = utmCoords[1];
      dxf += `0\nLINE\n8\nCATASTRO_DIBUJO\n10\n${x1.toFixed(4)}\n20\n${y1.toFixed(4)}\n30\n0.0\n11\n${x2.toFixed(4)}\n21\n${y2.toFixed(4)}\n31\n0.0\n`;
    } else {
      const isClosed = typeName === 'Polygon' ? 1 : 0;
      dxf += `0\nLWPOLYLINE\n8\nCATASTRO_DIBUJO\n90\n${utmCoords.length}\n70\n${isClosed}\n`;
      utmCoords.forEach(([x, y]) => {
        dxf += `10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n`;
      });
    }

    dxf += "0\nENDSEC\n0\nEOF\n";

    const blob = new Blob([dxf], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const filename = `dibujo_${typeName.toLowerCase()}_${Date.now()}.dxf`;
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    notify({ type: 'success', title: 'Exportado', message: 'Archivo CAD (.dxf) descargado en UTM 17S.' });
  } catch (err) {
    Swal.fire({ title: 'Error', text: 'Error al generar CAD: ' + err.message, icon: 'error' });
  }
};
