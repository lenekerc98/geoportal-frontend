/**
 * Generador Paralelo por Sub-lotes (Ultra-Rápido, Cero Timeouts)
 * Destino: C:\LNCZ\proyecto-catastro-2026\Reportes_faltantes_2
 *
 * Estrategia:
 * - Lee los 1,270 detalles desde _detalles_cache_1270.json (<0.1ms/predio)
 * - Divide cada Lote de 200 en sub-lotes de 35 predios para que Chrome/Skia
 *   genere cada PDF en pocos segundos sin saturarse ni sufrir timeouts
 * - Ejecuta 4 Chrome Headless en paralelo
 * - Fusiona y reescala vectorialmente cada Lote con PyMuPDF para ocupar
 *   el 100% útil de la hoja A4 apaisada
 *
 * Uso:
 *   node scripts/generar_reportes_faltantes_2.cjs --test
 *   node scripts/generar_reportes_faltantes_2.cjs
 */

const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');

// Credenciales por variables de entorno (nunca hardcodeadas en el repositorio)
const CATASTRO_USER = process.env.CATASTRO_USER;
const CATASTRO_PASSWORD = process.env.CATASTRO_PASSWORD;
if (!CATASTRO_USER || !CATASTRO_PASSWORD) {
  console.error('[ERROR] Define las variables de entorno CATASTRO_USER y CATASTRO_PASSWORD antes de ejecutar este script.');
  process.exit(1);
}

const execFileAsync = promisify(execFile);

const UNIFIED_DIR = 'C:\\LNCZ\\proyecto-catastro-2026\\Shapes_carga\\SHAPE_URDANETA_DOS\\transformar\\SALIDA_UNIFICADA';
const MANIFEST_PATH = path.join(UNIFIED_DIR, 'predios_subidos_rds.json');
const DETALLES_CACHE_PATH = path.join(UNIFIED_DIR, '_detalles_cache_1270.json');
const OUTPUT_DIR = 'C:\\LNCZ\\proyecto-catastro-2026\\Reportes_faltantes_2';
const TMP_CHUNKS_DIR = path.join(OUTPUT_DIR, '_tmp_chunks');
const FRONTEND_URL = 'https://localhost:5173';
const BACKEND_LOCAL = 'http://127.0.0.1:8000';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const RESCALE_SCRIPT = path.join(__dirname, 'reescalar_reportes_a4_full.py');

const BATCH_SIZE = 200;
const CHUNK_SIZE = 35;
const LAST_PRINTED_PREDIO = 5509;
const START_LOTE = 30;
const CONCURRENCY = 4;

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}
if (!fs.existsSync(TMP_CHUNKS_DIR)) {
  fs.mkdirSync(TMP_CHUNKS_DIR, { recursive: true });
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

const sharedGetCache = new Map();

async function fetchLocalCached(pathAndQuery, authHeader) {
  if (sharedGetCache.has(pathAndQuery)) {
    return await sharedGetCache.get(pathAndQuery);
  }
  const promise = (async () => {
    const res = await fetch(`${BACKEND_LOCAL}${pathAndQuery}`, {
      headers: authHeader ? { Authorization: authHeader } : {}
    });
    const textBody = await res.text();
    return {
      status: res.status,
      contentType: res.headers.get('content-type') || 'application/json',
      body: textBody
    };
  })();
  sharedGetCache.set(pathAndQuery, promise);
  return await promise;
}

async function getAuthToken() {
  const res = await fetch(`${BACKEND_LOCAL}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: CATASTRO_USER, password: CATASTRO_PASSWORD }).toString()
  });
  if (!res.ok) {
    throw new Error(`Error autenticando en ${BACKEND_LOCAL}: HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function launchFreshBrowser() {
  return await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    protocolTimeout: 600000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--ignore-certificate-errors',
      '--allow-insecure-localhost',
      '--js-flags=--max-old-space-size=4096'
    ],
    defaultViewport: { width: 1123, height: 794 }
  });
}

async function renderChunkToPdf(token, detallesMap, chunkTask) {
  const { loteNum, chunkIdx, totalChunks, items, outPath } = chunkTask;
  if (!chunkTask.force && fs.existsSync(outPath) && fs.statSync(outPath).size > 20 * 1024) {
    console.log(`[SKIP CHUNK] L${loteNum}-${chunkIdx + 1}/${totalChunks}`);
    return outPath;
  }

  const t0 = Date.now();
  const browser = await launchFreshBrowser();

  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(300000);
    page.setDefaultNavigationTimeout(180000);

    await page.evaluateOnNewDocument((tok) => {
      window.print = () => {};
      try {
        localStorage.setItem('catastro_db_env', 'prod');
        localStorage.setItem('catastro_token', tok);
      } catch (_) {}
    }, token);

    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      try {
        const reqUrl = req.url();
        const isBackendApi =
          reqUrl.startsWith('https://geoportal-backend-43s0.onrender.com/api/') ||
          reqUrl.startsWith(`${FRONTEND_URL}/api/`);

        if (!isBackendApi) {
          return req.continue();
        }
        if (req.method() === 'OPTIONS') {
          return req.respond({ status: 204, headers: CORS_HEADERS });
        }

        const u = new URL(reqUrl);
        if (u.pathname === '/api/gis/codigos-catastrales/faltantes') {
          return req.respond({
            status: 200,
            contentType: 'application/json',
            headers: CORS_HEADERS,
            body: JSON.stringify(items)
          });
        }

        const detallePrefix = '/api/gis/predios/detalle/';
        if (u.pathname.startsWith(detallePrefix)) {
          const cod = decodeURIComponent(u.pathname.slice(detallePrefix.length));
          if (detallesMap[cod]) {
            return req.respond({
              status: 200,
              contentType: 'application/json',
              headers: CORS_HEADERS,
              body: JSON.stringify(detallesMap[cod])
            });
          }
          if (cod === '0') {
            return req.respond({
              status: 404,
              contentType: 'application/json',
              headers: CORS_HEADERS,
              body: JSON.stringify({ detail: 'Plantilla lote' })
            });
          }
        }

        if (
          req.method() === 'GET' &&
          (u.pathname.startsWith('/api/gis/cad-') ||
            u.pathname === '/api/gis/cartas-topograficas' ||
            u.pathname === '/api/empresas')
        ) {
          const authHdr = req.headers()['authorization'] || `Bearer ${token}`;
          const cached = await fetchLocalCached(u.pathname + u.search, authHdr);
          return req.respond({
            status: cached.status,
            contentType: cached.contentType,
            headers: CORS_HEADERS,
            body: cached.body
          });
        }

        const localUrl = reqUrl.replace('https://geoportal-backend-43s0.onrender.com', FRONTEND_URL);
        return req.continue({ url: localUrl });
      } catch (_) {
        return req.abort();
      }
    });

    const targetUrl = `${FRONTEND_URL}/reporte/planimetrico/codigo/0?batch=true&faltantes=true&from=1&to=${items.length}&lote=${loteNum}&token=${token}`;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 180000 });

    await page.waitForFunction(
      () => window.__BATCH_READY__ === true && document.querySelectorAll('.print-page').length > 0,
      { timeout: 180000 }
    );

    const pagesCount = await page.evaluate(() => document.querySelectorAll('.print-page').length);
    const waitMs = Math.max(1200, Math.min(2500, items.length * 40));
    await new Promise((r) => setTimeout(r, waitMs));

    await page.pdf({
      path: outPath,
      format: 'A4',
      landscape: true,
      printBackground: true,
      preferCSSPageSize: true,
      timeout: 300000,
      margin: { top: 0, right: 0, bottom: 0, left: 0 }
    });

    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`[CHUNK] Lote ${loteNum} (${chunkIdx + 1}/${totalChunks}): ${items.length} predios, ${pagesCount} págs -> ${sec}s`);
    return outPath;
  } catch (err) {
    console.error(`[ERROR CHUNK] L${loteNum}-${chunkIdx + 1}:`, err.message);
    if (fs.existsSync(outPath)) {
      try { fs.unlinkSync(outPath); } catch (_) {}
    }
    throw err;
  } finally {
    try { await browser.close(); } catch (_) {}
  }
}

async function runPool(tasks, workerCount, fn) {
  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) break;
      let ok = false;
      for (let intento = 1; intento <= 3; intento++) {
        try {
          await fn(tasks[idx]);
          ok = true;
          break;
        } catch (err) {
          if (intento === 3) throw err;
          console.log(`[REINTENTO] Tarea ${idx + 1}/${tasks.length} intento ${intento + 1}...`);
        }
      }
      if (!ok) throw new Error(`Falló tarea ${idx}`);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}

async function main() {
  const isTest = process.argv.includes('--test');
  const rawManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
  const nuevos = rawManifest.nuevos || [];
  const detallesMap = JSON.parse(fs.readFileSync(DETALLES_CACHE_PATH, 'utf-8'));
  console.log(`[INIT] Detalles cacheados en RAM: ${Object.keys(detallesMap).length}`);

  const token = await getAuthToken();

  if (isTest) {
    const rich = nuevos.filter((x) => x.nombre_predio && x.sector && x.nombre_posesionario);
    const sample = [nuevos[0], rich[0], rich[1], nuevos[10]].filter(Boolean);
    const rawOut = path.join(TMP_CHUNKS_DIR, '_test_raw.pdf');
    const finalOut = path.join(OUTPUT_DIR, '_test_clean.pdf');
    await renderChunkToPdf(token, detallesMap, {
      loteNum: 99,
      chunkIdx: 0,
      totalChunks: 1,
      items: sample,
      outPath: rawOut,
      force: true
    });
    const { stdout } = await execFileAsync('python', [RESCALE_SCRIPT, '--merge', finalOut, rawOut]);
    console.log(stdout.trim());
    try { fs.unlinkSync(rawOut); } catch (_) {}
    process.exit(0);
  }

  const lotes = [];
  const allChunkTasks = [];
  const numLotes = Math.ceil(nuevos.length / BATCH_SIZE);
  let runningGlobal = LAST_PRINTED_PREDIO;

  for (let i = 0; i < numLotes; i++) {
    const slice = nuevos.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
    const loteNum = START_LOTE + i;
    const globalFrom = runningGlobal + 1;
    const globalTo = runningGlobal + slice.length;
    runningGlobal = globalTo;
    const fileName = `Lote_${String(loteNum).padStart(2, '0')}_Predios_${String(globalFrom).padStart(4, '0')}_al_${String(globalTo).padStart(4, '0')}.pdf`;
    const finalPdfPath = path.join(OUTPUT_DIR, fileName);

    if (fs.existsSync(finalPdfPath) && fs.statSync(finalPdfPath).size > 200 * 1024) {
      console.log(`[SKIP LOTE] ${fileName} ya existe.`);
      continue;
    }

    const totalChunks = Math.ceil(slice.length / CHUNK_SIZE);
    const chunkPaths = [];
    for (let c = 0; c < totalChunks; c++) {
      const cItems = slice.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
      const cPath = path.join(TMP_CHUNKS_DIR, `L${loteNum}_c${String(c).padStart(2, '0')}.pdf`);
      chunkPaths.push(cPath);
      allChunkTasks.push({
        loteNum,
        chunkIdx: c,
        totalChunks,
        items: cItems,
        outPath: cPath,
        force: false
      });
    }
    lotes.push({ loteNum, fileName, finalPdfPath, chunkPaths });
  }

  console.log('='.repeat(72));
  console.log(`GENERANDO ${nuevos.length} REPORTES EN ${lotes.length} LOTES (${allChunkTasks.length} sub-lotes de <=${CHUNK_SIZE}, Concurrencia: ${CONCURRENCY})`);
  console.log(`Destino: ${OUTPUT_DIR}`);
  console.log('='.repeat(72));

  const tAll = Date.now();
  await runPool(allChunkTasks, CONCURRENCY, (task) => renderChunkToPdf(token, detallesMap, task));

  console.log('\n[*] Uniendo sub-lotes y reescalando vectorialmente a A4 completo...');
  for (const lote of lotes) {
    const { stdout, stderr } = await execFileAsync(
      'python',
      [RESCALE_SCRIPT, '--merge', lote.finalPdfPath, ...lote.chunkPaths],
      { maxBuffer: 1024 * 1024 * 20 }
    );
    if (stdout && stdout.trim()) console.log(stdout.trim());
    if (stderr && stderr.trim()) console.error(stderr.trim());
    for (const cp of lote.chunkPaths) {
      try { fs.unlinkSync(cp); } catch (_) {}
    }
  }
  try { fs.rmSync(TMP_CHUNKS_DIR, { recursive: true, force: true }); } catch (_) {}

  console.log('='.repeat(72));
  console.log(`[COMPLETADO] ${lotes.length} lotes listos en ${((Date.now() - tAll) / 1000).toFixed(1)}s`);
  console.log('='.repeat(72));
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
