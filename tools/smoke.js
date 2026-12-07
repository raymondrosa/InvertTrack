/*!
 * InverTrack · tools/smoke.js
 * Smoke test de integración sin navegador: instala el shim DOM, carga
 * index.html + js/*.js con vm.runInThisContext, espera el arranque y ejecuta
 * aserciones de contrato (SPEC.md §5–§15).
 *
 * Uso:  node tools/smoke.js
 * Salida: [PASS]/[FAIL] por aserción, resumen PASS n / FAIL m.
 * Exit code: 0 si todo pasa, 1 si algo falla, 2 si el arnés se cuelga.
 *
 * Autor: test-harness-dev · 2026-12-03
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'index.html');
const TIMEOUT_TOTAL_MS = 25000;

const t0 = Date.now();

/* ============================================================
 * 0) Captura de errores globales ANTES de cargar la app
 * ============================================================ */
const uncaught = [];
const rejections = [];
const consoleErrors = [];
const notes = [];

process.on('uncaughtException', function (err) {
  uncaught.push(err);
  notes.push('[uncaughtException] ' + (err && err.message ? err.message : String(err)));
});
process.on('unhandledRejection', function (reason) {
  rejections.push(reason);
  notes.push('[unhandledRejection] ' + describe(reason));
});

const origConsoleError = console.error.bind(console);
console.error = function () {
  const text = Array.prototype.map.call(arguments, function (a) {
    if (a instanceof Error) return a.message || String(a);
    return typeof a === 'string' ? a : describe(a);
  }).join(' ');
  consoleErrors.push(text);
  notes.push('[console.error] ' + text);
};

/* ============================================================
 * 1) Instalar shim DOM
 * ============================================================ */
const { install } = require('./dom-stub');
const doc = install();
const win = globalThis.window;
const stub = globalThis.__DOM_STUB__;
const IV = function (name) {
  try { return win.IV ? win.IV[name] : undefined; } catch (_) { return undefined; }
};

/* watchdog: nunca colgarse con timers/intervalos de la app */
const watchdog = setTimeout(function () {
  console.log('[FAIL] watchdog: el smoke superó ' + TIMEOUT_TOTAL_MS + ' ms');
  process.exit(2);
}, TIMEOUT_TOTAL_MS);
if (watchdog.unref) watchdog.unref();

/* ============================================================
 * Helpers de aserción
 * ============================================================ */
let PASS = 0;
let FAIL = 0;
const failures = [];

function describe(err) {
  if (err instanceof Error) return err.message || String(err);
  if (err && typeof err === 'object') {
    try { return JSON.stringify(err); } catch (_) { return String(err); }
  }
  return String(err);
}

function ok(name, detail) {
  PASS++;
  console.log('[PASS] ' + name + (detail ? ' — ' + detail : ''));
}

function fail(name, err) {
  FAIL++;
  const msg = describe(err);
  failures.push({ name: name, msg: msg });
  console.log('[FAIL] ' + name + ' — ' + msg);
}

async function test(name, fn) {
  try {
    const detail = await fn();
    ok(name, typeof detail === 'string' ? detail : '');
  } catch (err) {
    fail(name, err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'condición falsa');
}

function assertFinite(value, name) {
  assert(typeof value === 'number' && isFinite(value), name + ' no es un número finito (valor: ' + String(value) + ')');
}

function assertArray(value, name) {
  assert(Array.isArray(value), name + ' no es un array (valor: ' + describe(value) + ')');
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise(function (_resolve, reject) {
    timer = setTimeout(function () { reject(new Error(label || ('timeout de ' + ms + ' ms'))); }, ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(function () {
    if (timer) clearTimeout(timer);
  });
}

function fmtSeconds(sec) {
  try { return new Date(sec * 1000).toISOString(); } catch (_) { return String(sec); }
}

/* ============================================================
 * 2) Cargar index.html + scripts en orden
 * ============================================================ */
let indexHTML = '';
try {
  indexHTML = fs.readFileSync(HTML_PATH, 'utf8');
} catch (err) {
  console.log('[FAIL] no se pudo leer index.html: ' + describe(err));
  process.exit(1);
}

function extractScriptSrcs(html) {
  const out = [];
  const re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

const scriptSrcs = extractScriptSrcs(indexHTML);
const loadedFiles = [];
const missingFiles = [];
const loadErrors = [];

for (const src of scriptSrcs) {
  const abs = path.resolve(ROOT, src);
  if (!fs.existsSync(abs)) {
    missingFiles.push(src);
    continue;
  }
  try {
    const code = fs.readFileSync(abs, 'utf8');
    vm.runInThisContext(code, { filename: path.join(ROOT, src) });
    loadedFiles.push(src);
  } catch (err) {
    loadErrors.push({ file: src, error: describe(err) });
  }
}

console.log('[INFO] scripts declarados en index.html: ' + scriptSrcs.length);
console.log('[INFO] cargados: ' + (loadedFiles.join(', ') || '(ninguno)'));
if (missingFiles.length) console.log('[INFO] ausentes: ' + missingFiles.join(', '));
loadErrors.forEach(function (e) { console.log('[FAIL] carga de ' + e.file + ': ' + e.error); FAIL++; failures.push({ name: 'carga ' + e.file, msg: e.error }); });

/* ============================================================
 * 3) Arrancar la app como lo haría el navegador
 * ============================================================ */
async function boot() {
  try {
    doc.readyState = 'interactive';
    doc.dispatchEvent(new globalThis.Event('DOMContentLoaded', { bubbles: true }));
    doc.readyState = 'complete';
    win.dispatchEvent(new globalThis.Event('load'));
  } catch (err) {
    console.log('[FAIL] arranque (DOMContentLoaded): ' + describe(err));
    FAIL++;
    failures.push({ name: 'arranque DOMContentLoaded', msg: describe(err) });
    return;
  }

  const bootErrorBox = doc.getElementById('bootError');
  function booted() {
    try {
      if (bootErrorBox && !bootErrorBox.classList.contains('hidden') && bootErrorBox.textContent.trim()) return true;
      if (!win.IV || !win.IV.App || typeof win.IV.App.state !== 'function') return false;
      const st = win.IV.App.state();
      if (!st) return false;
      const rows = doc.querySelectorAll('.watch-row').length;
      const chart = typeof win.IV.App.getChart === 'function' ? win.IV.App.getChart() : null;
      return rows > 0 && !!chart;
    } catch (_) {
      return false;
    }
  }

  const deadline = Date.now() + 2500;
  while (Date.now() < deadline && !booted()) {
    await delay(50);
  }
  await delay(150); // deja correr rAF/timers de arranque
}

/* ============================================================
 * 4) Datos sintéticos deterministas
 * ============================================================ */
function makeCandles(n, startT, basePrice) {
  const count = n || 400;
  const start = startT || (Math.floor(Date.now() / 1000 / 3600) * 3600 - count * 3600);
  const base = basePrice || 50000;
  let seed = 0x12345678;
  function rnd() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const candles = [];
  let prevClose = base;
  for (let i = 0; i < count; i++) {
    const cycle = 1 + 0.0006 * Math.sin(i / 9) + 0.0003 * Math.cos(i / 23);
    const shock = (rnd() - 0.5) * 0.012;
    const open = prevClose;
    const close = Math.max(0.01, open * Math.max(0.5, Math.min(1.5, cycle + shock)));
    const high = Math.max(open, close) * (1 + rnd() * 0.004);
    const low = Math.min(open, close) * (1 - rnd() * 0.004);
    const volume = Math.round(80 + rnd() * 900);
    candles.push({
      t: start + i * 3600,
      o: round(open), h: round(high), l: round(low), c: round(close), v: volume
    });
    prevClose = close;
  }
  return candles;
}

function round(v) { return Math.round(v * 100) / 100; }

function seriesValuesFinite(series, name) {
  assertArray(series, name);
  assert(series.length > 0, name + ' está vacío');
  for (let i = 0; i < series.length; i++) {
    const item = series[i];
    assert(item && typeof item === 'object', name + '[' + i + '] no es un objeto {t,v}');
    assertFinite(item.t, name + '[' + i + '].t');
    assertFinite(item.v, name + '[' + i + '].v');
  }
  return series[series.length - 1];
}

/* ============================================================
 * 5) Aserciones
 * ============================================================ */
async function runTests() {
  /* ---------- 5.1 Arranque ---------- */
  await test('arranque: IV.App disponible y estado inicial válido', function () {
    assert(win.IV, 'window.IV no existe (util.js no se cargó)');
    assert(typeof win.IV.App === 'object' && win.IV.App, 'IV.App no existe');
    assert(typeof win.IV.App.state === 'function', 'IV.App.state no es función');
    const st = win.IV.App.state();
    assert(st && typeof st === 'object', 'IV.App.state() no devuelve objeto');
    assert(typeof st.symbolId === 'string' && st.symbolId.length > 0, 'state().symbolId inválido');
    assert(win.IV.util && win.IV.util.TF, 'IV.util.TF no disponible');
    assert(win.IV.util.TF[st.interval], 'state().interval inválido: ' + String(st.interval));
    assert(st.settings && st.settings.market, 'state().settings.market ausente');
    return 'símbolo=' + st.symbolId + ' · tf=' + st.interval + ' · tab=' + st.tab;
  });

  await test('arranque: #bootError oculto (sin error de init)', function () {
    const box = doc.getElementById('bootError');
    assert(box, '#bootError no existe en el DOM');
    const visible = !box.classList.contains('hidden') && box.textContent.trim().length > 0;
    assert(!visible, 'error de arranque visible: ' + box.textContent.trim().slice(0, 240));
    return 'oculto';
  });

  await test('arranque: sin excepciones no capturadas (uncaught/window.onerror)', function () {
    const list = uncaught.map(function (e) { return 'uncaught: ' + describe(e); });
    if (stub && Array.isArray(stub.errors)) {
      stub.errors.forEach(function (e) {
        list.push('listener ' + e.type + ' en ' + e.target + ': ' + e.message);
      });
    }
    assert(list.length === 0, list.slice(0, 5).join(' | '));
    return 'ninguna';
  });

  /* ---------- 5.2 Chart ---------- */
  const chart = (function () {
    try { return typeof win.IV.App.getChart === 'function' ? win.IV.App.getChart() : null; } catch (_) { return null; }
  })();

  await test('chart: instancia montada en #chartHost con canvas', function () {
    assert(chart, 'IV.App.getChart() devolvió null');
    assert(chart.layers, 'chart.layers no existe');
    assert(chart.layers.price, 'chart.layers.price (canvas) no existe');
    const host = doc.getElementById('chartHost');
    assert(host, '#chartHost no existe');
    const canvases = host.querySelectorAll('canvas');
    assert(canvases.length >= 1, '#chartHost no contiene ningún <canvas> rendereado por el chart');
    return 'canvas en host: ' + canvases.length;
  });

  await test('chart: geometry() con números finitos y plot positivo', function () {
    assert(typeof chart.geometry === 'function', 'chart.geometry no es función');
    const g = chart.geometry();
    assert(g && typeof g === 'object', 'geometry() no devuelve objeto');
    assertFinite(g.dpr, 'geometry().dpr');
    assertFinite(g.width, 'geometry().width');
    assertFinite(g.height, 'geometry().height');
    assertFinite(g.barSpacing, 'geometry().barSpacing');
    assertFinite(g.priceMin, 'geometry().priceMin');
    assertFinite(g.priceMax, 'geometry().priceMax');
    assert(g.barSpacing >= 1, 'barSpacing < 1 (' + g.barSpacing + ')');
    assert(g.priceMax > g.priceMin, 'priceMax <= priceMin');
    assert(g.plot && typeof g.plot === 'object', 'geometry().plot ausente');
    ['x', 'y', 'w', 'h'].forEach(function (k) { assertFinite(g.plot[k], 'geometry().plot.' + k); });
    assert(g.plot.w > 0 && g.plot.h > 0, 'plot sin área (w=' + g.plot.w + ', h=' + g.plot.h + ')');
    assert(g.visible && typeof g.visible === 'object', 'geometry().visible ausente');
    assertFinite(g.visible.from, 'geometry().visible.from');
    assertFinite(g.visible.to, 'geometry().visible.to');
    assertFinite(g.candles, 'geometry().candles');
    assert(g.candles > 0, 'geometry().candles = 0: el chart no tiene velas');
    return 'plot ' + g.plot.w + '×' + g.plot.h + ' · velas=' + g.candles + ' · precio ' + g.priceMin + '…' + g.priceMax;
  });

  await test('chart: snapshot() devuelve PNG en data URL', function () {
    assert(typeof chart.snapshot === 'function', 'chart.snapshot no es función');
    const url = chart.snapshot();
    assert(typeof url === 'string' && url.length > 20, 'snapshot() devolvió ' + describe(url));
    assert(url.indexOf('data:image/png') === 0, 'snapshot() no devuelve data URL PNG: ' + url.slice(0, 60));
    return 'PNG de ' + url.length + ' caracteres';
  });

  await test('chart: coordenadas xForIndex/indexForX/yForPrice/priceForY coherentes', function () {
    ['xForIndex', 'indexForX', 'yForPrice', 'priceForY'].forEach(function (fn) {
      assert(typeof chart[fn] === 'function', 'chart.' + fn + ' no existe');
    });
    const g = chart.geometry();
    const idx = (g.visible.from + g.visible.to) / 2;
    const x = chart.xForIndex(idx);
    assertFinite(x, 'xForIndex(' + idx + ')');
    const back = chart.indexForX(x);
    assertFinite(back, 'indexForX(' + x + ')');
    assert(Math.abs(back - idx) < 0.01, 'roundtrip índice/x inexacto: ' + idx + ' → ' + back);
    const price = (g.priceMin + g.priceMax) / 2;
    const y = chart.yForPrice(price);
    assertFinite(y, 'yForPrice(' + price + ')');
    const backPrice = chart.priceForY(y);
    assertFinite(backPrice, 'priceForY(' + y + ')');
    assert(Math.abs(backPrice - price) < Math.max(0.01, Math.abs(price) * 1e-6),
      'roundtrip precio/y inexacto: ' + price + ' → ' + backPrice);
    return 'roundtrips correctos';
  });

  await test('chart: setData/updateLast/setIndicators/setPane/setPriceLines no lanzan', async function () {
    const synthetic = makeCandles(400);
    chart.setTimeframe('1h');
    chart.setData(synthetic, { resetView: true });
    const last = synthetic[synthetic.length - 1];
    chart.updateLast({ t: last.t, o: last.o, h: last.h, l: last.l, c: round(last.c * 1.002), v: last.v + 10 });
    chart.updateLast({ t: last.t + 3600, o: last.c, h: last.c * 1.003, l: last.c * 0.997, c: last.c * 1.001, v: 100 });
    chart.setIndicators([
      { type: 'ema', period: 20, color: '#f5a623' },
      { type: 'ema', period: 50, color: '#4caf50' },
      { type: 'sma', period: 20, color: '#42a5f5' },
      { type: 'bb', period: 20, mult: 2, color: '#7e57c2' },
      { type: 'vwap', color: '#00acc1' }
    ]);
    chart.setPane({ type: 'rsi', period: 14 });
    chart.setPane({ type: 'macd', fast: 12, slow: 26, signal: 9 });
    chart.setPane({ type: 'stoch', k: 14, d: 3 });
    chart.setPane(null);
    if (typeof chart.setPriceLines === 'function') {
      chart.setPriceLines([{ price: last.c, color: '#ef5350', label: 'smoke', style: 'dashed' }]);
    }
    if (typeof chart.fitContent === 'function') chart.fitContent();
    if (typeof chart.resize === 'function') chart.resize();
    if (typeof chart.requestDraw === 'function') chart.requestDraw();
    const vis = typeof chart.getVisible === 'function' ? chart.getVisible() : null;
    if (vis) {
      assertFinite(vis.from, 'getVisible().from');
      assertFinite(vis.to, 'getVisible().to');
      assert(vis.to > vis.from, 'getVisible(): to <= from');
    }
    const g = typeof chart.geometry === 'function' ? chart.geometry() : null;
    if (g) {
      assertFinite(g.barSpacing, 'geometry().barSpacing tras setData');
      assert(g.priceMax > g.priceMin, 'rango de precios inválido tras setData');
    }
    return 'métodos del contrato ejecutados';
  });

  // Restaura los datos reales de la app tras las pruebas del chart.
  try {
    if (win.IV.App && typeof win.IV.App.reload === 'function') {
      await withTimeout(win.IV.App.reload(), 5000, 'IV.App.reload timeout');
      await delay(100);
    }
  } catch (err) {
    notes.push('[info] IV.App.reload() tras pruebas de chart falló: ' + describe(err));
  }

  /* ---------- 5.3 Watchlist / pestañas ---------- */
  await test('watchlist: al menos 1 .watch-row renderizada', function () {
    const rows = doc.querySelectorAll('.watch-row');
    assert(rows.length >= 1, 'watchlist vacía: ' + rows.length + ' filas');
    const first = rows[0];
    assert(first.querySelector('.watch-sym') || first.querySelector('.watch-id'), 'fila sin estructura de símbolo');
    return rows.length + ' filas; primera: ' + (first.textContent || '').trim().slice(0, 40);
  });

  await test('pestañas: #tab-ai/#tab-portfolio/#tab-alerts/#tab-settings montadas', function () {
    const ids = ['#tab-ai', '#tab-portfolio', '#tab-alerts', '#tab-settings'];
    const problems = [];
    ids.forEach(function (sel) {
      const pane = doc.querySelector(sel);
      if (!pane) { problems.push(sel + ' no existe'); return; }
      if (pane.children.length < 1) problems.push(sel + ' sin contenido montado');
      const text = (pane.textContent || '');
      if (text.indexOf('Módulo no disponible') >= 0) problems.push(sel + ' muestra "Módulo no disponible"');
      if (text.indexOf('Error al cargar la pestaña') >= 0) problems.push(sel + ' muestra "Error al cargar la pestaña"');
    });
    assert(problems.length === 0, problems.join(' | '));
    return ids.join(' ') + ' con contenido';
  });

  await test('app: cambio de símbolo por API recarga el chart', async function () {
    const App = win.IV.App;
    assert(typeof App.setSymbol === 'function', 'IV.App.setSymbol no es función');
    await withTimeout(Promise.resolve(App.setSymbol('ETHUSDT')), 8000, 'App.setSymbol(ETHUSDT) timeout');
    await delay(80);
    const st = App.state();
    assert(st.symbolId === 'ETHUSDT', 'state().symbolId no cambió a ETHUSDT (es ' + st.symbolId + ')');
    const chart2 = App.getChart();
    assert(chart2, 'getChart() null tras cambiar de símbolo');
    const g2 = chart2.geometry();
    assertFinite(g2.candles, 'geometry().candles tras cambiar de símbolo');
    assert(g2.candles > 100, 'pocas velas tras cambiar a ETHUSDT: ' + g2.candles);
    const header = doc.getElementById('topSymLabel');
    assert(header && header.textContent.length > 0, '#topSymLabel vacío tras cambiar de símbolo');
    await withTimeout(Promise.resolve(App.setSymbol('BTCUSDT')), 8000, 'App.setSymbol(BTCUSDT) timeout');
    await delay(80);
    assert(App.state().symbolId === 'BTCUSDT', 'no se pudo restaurar BTCUSDT (es ' + App.state().symbolId + ')');
    return 'ETHUSDT → BTCUSDT';
  });

  await test('app: openTab() activa una sola pestaña y panel', function () {
    const App = win.IV.App;
    assert(typeof App.openTab === 'function', 'IV.App.openTab no es función');
    ['portfolio', 'alerts', 'settings', 'ai'].forEach(function (tab) {
      App.openTab(tab);
      assert(App.state().tab === tab, 'openTab("' + tab + '") no actualizó state().tab');
      assert(doc.querySelectorAll('#tabBody .tab-pane.active').length === 1,
        'openTab("' + tab + '"): debe haber 1 tab-pane activo');
      assert(doc.querySelectorAll('#rightTabs .tab.active').length === 1,
        'openTab("' + tab + '"): debe haber 1 pestaña activa');
    });
    return '4 pestañas con un único panel activo';
  });

  await test('app: el botón de tema cambia y restaura data-theme', function () {
    const btn = doc.getElementById('btnTheme');
    assert(btn, '#btnTheme no existe');
    const before = doc.documentElement.getAttribute('data-theme');
    btn.click();
    const after = doc.documentElement.getAttribute('data-theme');
    assert(after && after !== before, 'data-theme no cambió al pulsar #btnTheme (' + before + ' → ' + after + ')');
    btn.click();
    assert(doc.documentElement.getAttribute('data-theme') === before, 'data-theme no volvió a su valor original');
    return before + ' → ' + after + ' → ' + before;
  });

  /* ---------- 5.4 Market (offline/demo) ---------- */
  await test('market: candles(offline) devuelve > 100 velas demo coherentes', async function () {
    const Market = IV('Market');
    assert(Market && typeof Market.candles === 'function', 'IV.Market.candles no existe');
    const res = await withTimeout(Market.candles('BTCUSDT', '1h'), 8000, 'Market.candles timeout');
    assert(res && typeof res === 'object', 'Market.candles() no devuelve objeto');
    assertArray(res.candles, 'res.candles');
    assert(res.candles.length > 100, 'solo ' + res.candles.length + ' velas (se esperaban > 100)');
    let prevT = null;
    for (let i = 0; i < res.candles.length; i++) {
      const c = res.candles[i];
      assert(c && typeof c === 'object', 'vela ' + i + ' no es objeto');
      ['t', 'o', 'h', 'l', 'c', 'v'].forEach(function (k) {
        assertFinite(c[k], 'vela[' + i + '].' + k);
      });
      assert(c.t > 1e8 && c.t < 1e10, 'vela[' + i + '].t no está en segundos Unix: ' + c.t);
      assert(c.h >= Math.max(c.o, c.c) - 1e-6, 'vela[' + i + '] high < max(o,c)');
      assert(c.l <= Math.min(c.o, c.c) + 1e-6, 'vela[' + i + '] low > min(o,c)');
      assert(c.v >= 0, 'vela[' + i + '] volumen negativo');
      if (prevT !== null) assert(c.t > prevT, 'velas no ascendentes en índice ' + i);
      prevT = c.t;
    }
    assert(res.demo === true, 'se esperaba demo:true sin red (demo=' + String(res.demo) + ')');
    return res.candles.length + ' velas · source=' + String(res.source) + ' · demo=' + res.demo + ' · ' +
      fmtSeconds(res.candles[0].t) + ' → ' + fmtSeconds(res.candles[res.candles.length - 1].t);
  });

  await test('market: quote(BTCUSDT) devuelve cotización numérica', async function () {
    const Market = IV('Market');
    const q = await withTimeout(Market.quote('BTCUSDT'), 8000, 'Market.quote timeout');
    assert(q && typeof q === 'object', 'Market.quote() devolvió ' + describe(q));
    ['price'].forEach(function (k) { assertFinite(q[k], 'quote.' + k); });
    ['change', 'changePct'].forEach(function (k) {
      if (q[k] !== undefined && q[k] !== null) assertFinite(q[k], 'quote.' + k);
    });
    return 'precio=' + q.price + ' · cambio=' + q.changePct + '% · demo=' + String(q.demo);
  });

  await test('market: getStatus() responde sin lanzar', function () {
    const Market = IV('Market');
    assert(typeof Market.getStatus === 'function', 'IV.Market.getStatus no existe');
    const st = Market.getStatus();
    assert(st && typeof st === 'object', 'getStatus() no devuelve objeto');
    return 'claves=' + Object.keys(st).join(',');
  });

  await test('market: catálogo amplio, byId() y search() válidos', function () {
    const Market = IV('Market');
    assertArray(Market.catalog, 'IV.Market.catalog');
    assert(Market.catalog.length >= 150, 'catálogo demasiado pequeño: ' + Market.catalog.length + ' símbolos');
    const spec = Market.byId('BTCUSDT');
    assert(spec && spec.id === 'BTCUSDT', 'byId("BTCUSDT") no devuelve el spec del catálogo');
    assert(typeof spec.label === 'string' && spec.label.length > 0, 'spec.label vacío');
    assertFinite(spec.basePrice, 'spec.basePrice');
    assert(spec.basePrice > 0, 'spec.basePrice <= 0');
    const unknownId = 'ZZZSMOKEUNKNOWN';
    const synthetic = Market.byId(unknownId);
    assert(synthetic && synthetic.id === unknownId, 'byId(desconocido) no devuelve un spec sintético con ese id');
    assertFinite(synthetic.basePrice, 'byId(desconocido).basePrice');
    assert(synthetic.basePrice > 0, 'byId(desconocido).basePrice <= 0');
    const found = Market.search('BTC', 10);
    assertArray(found, 'Market.search("BTC")');
    assert(found.length > 0, 'Market.search("BTC") no devuelve resultados');
    return 'catálogo=' + Market.catalog.length + ' · search("BTC")=' + found.length;
  });

  /* ---------- 5.5 Indicators ---------- */
  const synthCandles = makeCandles(400);

  await test('indicators: analyze() coherente con 400 velas deterministas', function () {
    const I = IV('Indicators');
    assert(I && typeof I.analyze === 'function', 'IV.Indicators.analyze no existe');
    const snap = I.analyze(synthCandles);
    assert(snap && typeof snap === 'object', 'analyze() no devuelve objeto');
    assert(snap.ok === true, 'analyze().ok distinto de true (' + describe(snap.ok) + ') reason=' + describe(snap.reason));
    assertFinite(snap.score, 'analyze().score');
    assert(snap.score >= -100 && snap.score <= 100, 'score fuera de [-100,100]: ' + snap.score);
    assert(typeof snap.verdict === 'string' && snap.verdict.length > 0, 'verdict vacío');
    assert(snap.trend && typeof snap.trend === 'object', 'trend ausente');
    assert(['up', 'down', 'side'].indexOf(snap.trend.direction) >= 0,
      'trend.direction inválido: ' + describe(snap.trend.direction));
    if (snap.trend.strength !== undefined) {
      assertFinite(snap.trend.strength, 'trend.strength');
      assert(snap.trend.strength >= 0 && snap.trend.strength <= 100, 'trend.strength fuera de 0..100');
    }
    ['ema20', 'ema50', 'ema200', 'sma20', 'sma50', 'sma200', 'vwap', 'last', 'prevClose'].forEach(function (k) {
      assertFinite(snap[k], 'analyze().' + k);
    });
    assert(snap.momentum && typeof snap.momentum === 'object', 'momentum ausente');
    assertFinite(snap.momentum.rsi, 'momentum.rsi');
    assert(snap.momentum.rsi >= 0 && snap.momentum.rsi <= 100, 'RSI fuera de 0..100: ' + snap.momentum.rsi);
    ['macdValue', 'macdSignal', 'macdHist'].forEach(function (k) {
      if (snap.momentum[k] !== undefined) assertFinite(snap.momentum[k], 'momentum.' + k);
    });
    assert(snap.volatility && typeof snap.volatility === 'object', 'volatility ausente');
    assertFinite(snap.volatility.atr, 'volatility.atr');
    if (snap.volatility.atrPct !== undefined) assertFinite(snap.volatility.atrPct, 'volatility.atrPct');
    assert(snap.volume && typeof snap.volume === 'object', 'volume ausente');
    assert(snap.levels && typeof snap.levels === 'object', 'levels ausente');
    assert(snap.stats && snap.stats.candles === 400, 'stats.candles != 400 (' + describe(snap.stats && snap.stats.candles) + ')');
    if (snap.risk) {
      ['suggestedStop', 'target1', 'target2'].forEach(function (k) {
        if (snap.risk[k] !== undefined) assertFinite(snap.risk[k], 'risk.' + k);
      });
    }
    return 'score=' + snap.score + ' · verdict=' + snap.verdict + ' · trend=' + snap.trend.direction + ' · RSI=' +
      round(snap.momentum.rsi);
  });

  await test('indicators: rsi()/macd() sin NaN y en rangos', function () {
    const I = IV('Indicators');
    assert(typeof I.rsi === 'function', 'IV.Indicators.rsi no existe');
    assert(typeof I.macd === 'function', 'IV.Indicators.macd no existe');
    const rsiLast = seriesValuesFinite(I.rsi(synthCandles, 14), 'rsi(candles,14)');
    assert(rsiLast.v >= 0 && rsiLast.v <= 100, 'RSI final fuera de 0..100: ' + rsiLast.v);
    const macd = I.macd(synthCandles, { fast: 12, slow: 26, signal: 9 });
    assert(macd && typeof macd === 'object', 'macd() no devuelve objeto');
    ['macd', 'signal', 'hist'].forEach(function (k) {
      const last = seriesValuesFinite(macd[k], 'macd.' + k);
      assertFinite(last.v, 'macd.' + k + ' último valor');
    });
    return 'RSI=' + round(rsiLast.v) + ' · macd=' + round(macd.macd[macd.macd.length - 1].v);
  });

  await test('indicators: analyze() con pocas velas no lanza y marca ok:false', function () {
    const I = IV('Indicators');
    const few = makeCandles(30);
    const snap = I.analyze(few);
    assert(snap && typeof snap === 'object', 'analyze(pocas) no devuelve objeto');
    assert(snap.ok === false, 'analyze(30 velas).ok debería ser false, es ' + describe(snap.ok));
    assert(typeof snap.reason === 'string' && snap.reason.length > 0, 'analyze(30 velas).reason vacío');
    return 'ok:false · ' + snap.reason;
  });

  /* ---------- 5.6 Drawings ---------- */
  await test('drawings: tools.length >= 10 y cada herramienta tiene id/name/icon', function () {
    const D = IV('Drawings');
    assert(D, 'IV.Drawings no existe');
    assertArray(D.tools, 'IV.Drawings.tools');
    assert(D.tools.length >= 10, 'tools.length = ' + D.tools.length + ' (< 10)');
    const ids = [];
    D.tools.forEach(function (t, i) {
      assert(t && typeof t.id === 'string' && t.id.length > 0, 'tools[' + i + '] sin id');
      assert(typeof t.name === 'string' && t.name.length > 0, 'tools[' + i + '] sin name');
      assert(typeof t.icon === 'string' && t.icon.length > 0, 'tools[' + i + '] sin icon SVG');
      ids.push(t.id);
    });
    ['cursor', 'trendline', 'hline', 'vline', 'rect', 'fib', 'text', 'arrow', 'measure', 'position'].forEach(function (need) {
      assert(ids.indexOf(need) >= 0, 'falta la herramienta obligatoria "' + need + '"');
    });
    return ids.length + ' herramientas: ' + ids.join(',');
  });

  await test('drawings: setTool("trendline")/setSymbol("BTCUSDT") no lanzan', function () {
    const D = IV('Drawings');
    assert(typeof D.setTool === 'function', 'IV.Drawings.setTool no existe');
    assert(typeof D.setSymbol === 'function', 'IV.Drawings.setSymbol no existe');
    D.setTool('trendline');
    if (typeof D.getTool === 'function') {
      const tool = D.getTool();
      const id = tool && typeof tool === 'object' ? tool.id : tool;
      assert(id === 'trendline', 'getTool() no refleja trendline: ' + describe(id));
    }
    D.setSymbol('BTCUSDT');
    return 'herramienta y símbolo aplicados';
  });

  await test('drawings: setStyle()/getStyle() y refresh() no lanzan', function () {
    const D = IV('Drawings');
    assert(typeof D.setStyle === 'function', 'IV.Drawings.setStyle no existe');
    assert(typeof D.getStyle === 'function', 'IV.Drawings.getStyle no existe');
    D.setStyle({ color: '#ef5350', width: 3, style: 'dashed' });
    const style = D.getStyle();
    assert(style && typeof style === 'object', 'getStyle() no devuelve objeto');
    assert(style.color === '#ef5350', 'getStyle().color no refleja setStyle (' + describe(style.color) + ')');
    assert(style.width === 3, 'getStyle().width no refleja setStyle (' + describe(style.width) + ')');
    assert(style.style === 'dashed', 'getStyle().style no refleja setStyle (' + describe(style.style) + ')');
    if (typeof D.refresh === 'function') D.refresh();
    D.setStyle({ color: '#2962ff', width: 2, style: 'solid' });
    return 'estilo aplicado y refresco sin errores';
  });

  await test('drawings: crear un dibujo con eventos pointer (si es viable)', async function () {
    const D = IV('Drawings');
    if (typeof D.getDrawings !== 'function' && typeof D.exportData !== 'function') {
      return 'sin getDrawings()/exportData(): creación con pointer no verificable (se omite)';
    }
    const layer = chart && chart.layers ? chart.layers.draw : null;
    if (!layer || typeof layer.dispatchEvent !== 'function') return 'sin chart.layers.draw: no verificable (se omite)';

    function flattenDrawings(data) {
      if (data === null || data === undefined) return null;
      if (Array.isArray(data)) return data;
      if (typeof data !== 'object') return null;
      const keysPriority = ['drawings', 'items', 'list', 'data'];
      for (const k of keysPriority) {
        if (Object.prototype.hasOwnProperty.call(data, k)) {
          const inner = flattenDrawings(data[k]);
          if (inner !== null) return inner;
        }
      }
      const values = Object.keys(data).map(function (k) { return data[k]; });
      if (values.length && values.every(function (v) { return Array.isArray(v); })) {
        return values.reduce(function (acc, v) { return acc.concat(v); }, []);
      }
      return null;
    }

    function readDrawings() {
      if (typeof D.getDrawings === 'function') {
        const arr = D.getDrawings();
        if (Array.isArray(arr)) return arr;
      }
      if (typeof D.exportData === 'function') return flattenDrawings(D.exportData());
      return null;
    }

    const listBefore = readDrawings();
    if (listBefore === null) return 'no se pudo leer la lista de dibujos: creación con pointer no verificable (se omite)';
    const before = listBefore.length;

    const g = chart.geometry();
    const x1 = g.plot.x + g.plot.w * 0.30;
    const x2 = g.plot.x + g.plot.w * 0.62;
    const y1 = g.plot.y + g.plot.h * 0.35;
    const y2 = g.plot.y + g.plot.h * 0.60;
    const dir = typeof D.getTool === 'function' ? D.getTool() : null;
    if (dir && (dir.id || dir) !== 'trendline') D.setTool('trendline');

    const P = globalThis.PointerEvent;
    const down = new P('pointerdown', {
      bubbles: true, cancelable: true, clientX: x1, clientY: y1, offsetX: x1, offsetY: y1,
      button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true
    });
    layer.dispatchEvent(down);
    const move = new P('pointermove', {
      bubbles: true, cancelable: true, clientX: x2, clientY: y2, offsetX: x2, offsetY: y2,
      button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true
    });
    layer.dispatchEvent(move);
    const up = new P('pointerup', {
      bubbles: true, cancelable: true, clientX: x2, clientY: y2, offsetX: x2, offsetY: y2,
      button: 0, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true
    });
    layer.dispatchEvent(up);

    await delay(50);
    const listAfter = readDrawings();
    assert(listAfter !== null, 'no se pudo leer la lista de dibujos tras crear');
    const after = listAfter.length;
    assert(after === before + 1,
      'el dibujo no se creó con pointer events (antes=' + before + ', después=' + after + ')');
    const createdDump = listAfter[listAfter.length - 1];
    assert(createdDump && typeof createdDump === 'object', 'el dibujo creado no es un objeto');
    assert(createdDump.type === 'trendline', 'el dibujo creado no es de tipo trendline (' + describe(createdDump.type) + ')');

    // Limpieza: intenta borrar el dibujo recién creado por API (sin modal).
    try {
      if (createdDump.id) {
        if (typeof D.deleteById === 'function') D.deleteById(createdDump.id);
        else if (typeof D.select === 'function' && typeof D.deleteSelected === 'function') {
          D.select(createdDump.id);
          D.deleteSelected();
        }
      }
    } catch (_) { /* la limpieza es best-effort */ }
    return 'dibujo trendline creado con pointerdown/move/up (' + before + ' -> ' + after + ')';
  });

  /* ---------- 5.7 AI ---------- */
  await test('ai: buildReport/mount presentes y provider local (sin red)', function () {
    const AI = IV('AI');
    assert(AI, 'IV.AI no existe');
    assert(typeof AI.buildReport === 'function', 'IV.AI.buildReport no es función');
    assert(typeof AI.mount === 'function', 'IV.AI.mount no es función');
    const st = win.IV.App.state();
    const provider = st && st.settings && st.settings.ai ? st.settings.ai.provider : undefined;
    assert(provider === 'none', 'el proveedor IA por defecto debería ser "none", es ' + describe(provider));
    return 'provider=none';
  });

  await test('ai: informe local produce texto con secciones y números', async function () {
    const AI = IV('AI');
    const Market = IV('Market');
    const spec = Market && typeof Market.byId === 'function' ? Market.byId('BTCUSDT') : { id: 'BTCUSDT', label: 'BTC/USDT', type: 'crypto' };
    const rep = await withTimeout(
      AI.buildReport({ mode: 'technical', symbol: spec, candles: synthCandles }),
      10000,
      'AI.buildReport timeout'
    );
    assert(rep !== null && rep !== undefined, 'buildReport() devolvió ' + describe(rep));

    function reportText(r) {
      if (typeof r === 'string') return r;
      if (!r || typeof r !== 'object') return '';
      const direct = ['text', 'markdown', 'report', 'content', 'body'];
      for (const k of direct) {
        if (typeof r[k] === 'string' && r[k].length) return r[k];
      }
      if (Array.isArray(r.sections)) {
        return r.sections.map(function (s) {
          return typeof s === 'string' ? s : (s.title || s.name || '') + '\n' + (s.body || s.text || s.content || s.markdown || '');
        }).join('\n\n');
      }
      if (Array.isArray(r.blocks)) {
        return r.blocks.map(function (s) {
          return typeof s === 'string' ? s : (s.title || '') + '\n' + (s.text || s.body || '');
        }).join('\n\n');
      }
      return JSON.stringify(r);
    }

    const text = reportText(rep);
    if (rep && rep.ok === false && (!text || text === '{}')) {
      throw new Error('buildReport().ok:false sin texto: ' + describe(rep.error || rep.reason));
    }
    assert(text.length > 150, 'informe demasiado corto (' + text.length + ' caracteres)');
    assert(/resumen|tendencia|momentum|volatilidad|niveles|plan/i.test(text),
      'el informe no contiene secciones esperadas (Resumen/Tendencia/Momentum/…): ' + text.slice(0, 160));
    assert(/\d/.test(text), 'el informe no cita ningún número');
    return text.length + ' caracteres · secciones detectadas';
  });

  /* ---------- 5.8 Portfolio / Alerts ---------- */
  await test('portfolio: positions() es array y alta/baja por API no lanzan', async function () {
    const P = IV('Portfolio');
    assert(P, 'IV.Portfolio no existe');
    assert(typeof P.positions === 'function', 'IV.Portfolio.positions no es función');
    const initial = P.positions();
    assertArray(initial, 'Portfolio.positions()');
    if (typeof P.refresh === 'function') {
      await withTimeout(Promise.resolve(P.refresh()), 5000, 'Portfolio.refresh timeout');
      assertArray(P.positions(), 'Portfolio.positions() tras refresh()');
    }

    const addNames = ['addPosition', 'add', 'create', 'savePosition', 'upsertPosition', 'openPosition'];
    const addFn = addNames.map(function (n) { return P[n]; }).filter(function (f) { return typeof f === 'function'; })[0];
    if (!addFn) return 'sin API pública de alta (positions() devuelve array de ' + initial.length + ' elementos)';

    const before = P.positions().length;
    await withTimeout(Promise.resolve(addFn({ symbolId: 'BTCUSDT', qty: 0.5, avgPrice: 50000, note: 'smoke' })), 4000, 'Portfolio alta timeout');
    const after = P.positions();
    assertArray(after, 'Portfolio.positions() tras alta');
    const added = after.length === before + 1;
    if (added) {
      const created = after[after.length - 1];
      const removeNames = ['removePosition', 'remove', 'deletePosition', 'deleteById', 'closePosition', 'removeById'];
      const removeFn = removeNames.map(function (n) { return P[n]; }).filter(function (f) { return typeof f === 'function'; })[0];
      if (removeFn) {
        await withTimeout(Promise.resolve(removeFn(created && created.id !== undefined ? created.id : created)), 4000, 'Portfolio baja timeout');
        assert(P.positions().length === before, 'la baja no eliminó la posición añadida');
      }
    }
    return 'positions() array (' + before + '→' + after.length + ')' + (added ? ' · alta/baja OK' : ' · alta vía API no alteró el array (firma distinta)');
  });

  await test('alerts: items()/linesFor() y alta/baja por API no lanzan', async function () {
    const A = IV('Alerts');
    assert(A, 'IV.Alerts no existe');
    assert(typeof A.items === 'function', 'IV.Alerts.items no es función');
    assert(typeof A.openCreate === 'function', 'IV.Alerts.openCreate no es función');
    const initial = A.items();
    assertArray(initial, 'Alerts.items()');
    if (typeof A.refresh === 'function') {
      await withTimeout(Promise.resolve(A.refresh()), 5000, 'Alerts.refresh timeout');
      assertArray(A.items(), 'Alerts.items() tras refresh()');
    }
    if (typeof A.linesFor === 'function') {
      const lines = A.linesFor('BTCUSDT');
      assertArray(lines, 'Alerts.linesFor()');
      if (chart && typeof chart.setPriceLines === 'function') chart.setPriceLines(lines);
    }

    const addNames = ['addAlert', 'add', 'create', 'createAlert', 'addItem', 'save'];
    const addFn = addNames.map(function (n) { return A[n]; }).filter(function (f) { return typeof f === 'function'; })[0];
    if (!addFn) return 'sin API pública de alta (items() devuelve array de ' + initial.length + ' elementos)';

    const before = A.items().length;
    await withTimeout(Promise.resolve(addFn({
      symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 999999, note: 'smoke', enabled: true
    })), 4000, 'Alerts alta timeout');
    const after = A.items();
    assertArray(after, 'Alerts.items() tras alta');
    const added = after.length === before + 1;
    if (added) {
      const created = after[after.length - 1];
      const removeNames = ['removeAlert', 'remove', 'deleteAlert', 'deleteById', 'removeById', 'delete'];
      const removeFn = removeNames.map(function (n) { return A[n]; }).filter(function (f) { return typeof f === 'function'; })[0];
      if (removeFn) {
        await withTimeout(Promise.resolve(removeFn(created && created.id !== undefined ? created.id : created)), 4000, 'Alerts baja timeout');
        assert(A.items().length === before, 'la baja no eliminó la alerta añadida');
      }
    }
    return 'items() array (' + before + '→' + after.length + ')' + (added ? ' · alta/baja OK' : ' · alta vía API no alteró el array (firma distinta)');
  });

  /* ============================================================
   * 5.9 Comentarios con autor (SPEC §18)
   * ============================================================ */
  const commentsState = { persistId: null, persistText: 'Nota persistente de smoke', updatedId: null };
  const profilesState = {};

  await test('drawings: API de comentarios y herramienta "comment" presentes', function () {
    const D = IV('Drawings');
    ['createComment', 'getComments', 'updateComment', 'deleteComment'].forEach(function (fn) {
      assert(typeof D[fn] === 'function', 'IV.Drawings.' + fn + ' no existe (SPEC §18.1)');
    });
    assertArray(D.tools, 'IV.Drawings.tools');
    const tool = D.tools.filter(function (t) { return t && t.id === 'comment'; })[0];
    assert(tool, 'falta la herramienta tools id "comment" (SPEC §18.1)');
    if (tool.points !== undefined) assert(tool.points === 1, 'comment.points debería ser 1 (' + describe(tool.points) + ')');
    return 'createComment/getComments/updateComment/deleteComment + herramienta comment';
  });

  await test('drawings: createComment crea tipo comment y getComments lo devuelve', function () {
    const D = IV('Drawings');
    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    assert(candles.length > 0, 'ctx.getCandles() vacío: no se puede crear comentario');
    const c = candles[candles.length - 1];
    const created = D.createComment({ t: c.t, price: c.c, text: 'Comentario smoke A', author: 'Smoke Tester' });
    assert(created && typeof created === 'object', 'createComment() devolvió ' + describe(created));
    assert(created.type === 'comment', 'type=' + describe(created.type));
    assert(created.text === 'Comentario smoke A', 'text no conservado');
    assert(created.author === 'Smoke Tester', 'author no conservado');
    assertArray(created.points, 'created.points');
    assert(created.points.length >= 1, 'points vacío');
    assertFinite(created.points[0].t, 'points[0].t');
    assertFinite(created.points[0].price, 'points[0].price');
    const symbolId = win.IV.App.state().symbolId;
    const list = D.getComments(symbolId);
    assertArray(list, 'getComments("' + symbolId + '")');
    const found = list.filter(function (x) { return x && x.id === created.id; })[0];
    assert(found, 'getComments() no contiene el comentario recién creado');
    assert(found.text === 'Comentario smoke A', 'getComments().text no coincide');
    assert(found.author === 'Smoke Tester', 'getComments().author no coincide');
    ['t', 'price', 'created', 'updated'].forEach(function (k) {
      assertFinite(found[k], 'getComments()[0].' + k);
    });
    const all = D.getComments();
    assertArray(all, 'getComments() sin argumento');
    assert(all.some(function (x) { return x && x.id === created.id; }), 'getComments() sin argumento no lo contiene');
    const empty = D.createComment({ t: c.t, price: c.c, text: '   ', author: 'X' });
    assert(empty === null, 'createComment con texto vacío debería devolver null (' + describe(empty) + ')');
    commentsState.updatedId = created.id;
    return 'comentario creado en ' + fmtSeconds(c.t) + ' (' + list.length + ' comentarios)';
  });

  await test('drawings: updateComment/deleteComment y evento drawings:changed', function () {
    const D = IV('Drawings');
    const bus = win.IV.util.bus;
    let events = 0;
    let lastPayload = null;
    const off = bus.on('drawings:changed', function (p) { events++; lastPayload = p; });
    try {
      assert(D.updateComment(commentsState.updatedId, { text: 'Comentario editado', author: 'Editor' }) === true,
        'updateComment() no devolvió true');
      const edited = D.getComments().filter(function (x) { return x && x.id === commentsState.updatedId; })[0];
      assert(edited, 'el comentario desapareció tras updateComment');
      assert(edited.text === 'Comentario editado', 'text no actualizado (' + describe(edited.text) + ')');
      assert(edited.author === 'Editor', 'author no actualizado (' + describe(edited.author) + ')');
      assert(events >= 1, 'drawings:changed no se emitió tras updateComment');
      assert(D.updateComment('no-existe-smoke', { text: 'x' }) === false, 'updateComment(id inexistente) debería ser false');
      assert(D.deleteComment(commentsState.updatedId) === true, 'deleteComment() no devolvió true');
      assert(!D.getComments().some(function (x) { return x && x.id === commentsState.updatedId; }),
        'el comentario sigue presente tras deleteComment');
      assert(events >= 2, 'drawings:changed no se emitió tras deleteComment (eventos=' + events + ')');
      assert(lastPayload && typeof lastPayload === 'object', 'payload de drawings:changed vacío');
      assert(typeof lastPayload.symbolId === 'string' && lastPayload.symbolId.length > 0,
        'drawings:changed sin symbolId (' + describe(lastPayload) + ')');
      assert(D.deleteComment('no-existe-smoke') === false, 'deleteComment(id inexistente) debería ser false');
    } finally {
      off();
    }
    // Deja un comentario persistente para las comprobaciones de Notas/export.
    const candles = win.IV.App.getContext().getCandles();
    const c = candles[candles.length - 1];
    const keep = D.createComment({ t: c.t, price: c.c, text: commentsState.persistText, author: 'Smoke Tester' });
    assert(keep && keep.id, 'no se pudo crear el comentario persistente');
    commentsState.persistId = keep.id;
    return 'update/delete + ' + events + ' eventos drawings:changed · comentario persistente ' + keep.id;
  });

  await test('drawings: el comentario se persiste en storage del perfil', async function () {
    const D = IV('Drawings');
    if (typeof D.save === 'function') D.save();
    await delay(320);
    const U = win.IV.util;
    const symbolId = win.IV.App.state().symbolId;
    const stored = U.storage.get('drawings.' + symbolId, null);
    assertArray(stored, 'storage drawings.' + symbolId);
    const found = stored.filter(function (d) { return d && d.id === commentsState.persistId; })[0];
    assert(found, 'el comentario no está en drawings.' + symbolId + ' del perfil activo');
    assert(found.type === 'comment', 'el dibujo persistido no es tipo comment');
    return stored.length + ' dibujos persistidos en ' + symbolId;
  });

  /* ============================================================
   * 5.10 chart.centerOn (SPEC §18.2)
   * ============================================================ */
  await test('chart: centerOn(t) existe, devuelve true y deja visible el índice', function () {
    assert(typeof chart.centerOn === 'function', 'chart.centerOn no existe (SPEC §18.2)');
    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    assert(candles.length > 100, 'pocas velas para centerOn: ' + candles.length);
    const idx = Math.floor(candles.length * 0.7);
    const t = candles[idx].t;
    const moved = chart.centerOn(t);
    assert(moved === true, 'centerOn(t) devolvió ' + describe(moved));
    const g = chart.geometry();
    assertFinite(g.visible.from, 'geometry().visible.from tras centerOn');
    assertFinite(g.visible.to, 'geometry().visible.to tras centerOn');
    assert(g.visible.from <= idx + 1 && idx < g.visible.to,
      'el índice ' + idx + ' no queda visible tras centerOn (' + g.visible.from + ' … ' + g.visible.to + ')');
    assert(typeof chart.centerOn(candles[0].t) === 'boolean', 'centerOn(borde inferior) no devuelve boolean');
    assert(typeof chart.centerOn(candles[candles.length - 1].t) === 'boolean', 'centerOn(borde superior) no devuelve boolean');
    return 'centro en índice ' + idx + ' · visible ' + round(g.visible.from) + '…' + round(g.visible.to);
  });

  /* ============================================================
   * 5.11 UI de perfil y pestaña Notas (SPEC §17.1 / §18.3)
   * ============================================================ */
  await test('ui: #btnProfile muestra el nombre del perfil activo', function () {
    const U = win.IV.util;
    const chip = doc.getElementById('btnProfile');
    assert(chip, '#btnProfile no existe en index.html');
    const name = U.profiles.currentName();
    const text = (chip.textContent || '').replace(/\s+/g, ' ').trim();
    assert(text.length > 0, '#btnProfile sin texto');
    assert(text.indexOf(name) >= 0, '#btnProfile no muestra el perfil activo (texto "' + text + '", esperado "' + name + '")');
    const nameEl = doc.getElementById('profileName');
    if (nameEl) assert((nameEl.textContent || '').trim().length > 0, '#profileName vacío');
    return 'chip: ' + text;
  });

  await test('ui: pestaña Notas (#tab-notes) montada con IV.Notes', function () {
    const Notes = IV('Notes');
    assert(Notes, 'IV.Notes no existe (js/notes.js)');
    assert(typeof Notes.mount === 'function', 'IV.Notes.mount no es función');
    assert(typeof Notes.refresh === 'function', 'IV.Notes.refresh no es función');
    const pane = doc.querySelector('#tab-notes');
    assert(pane, '#tab-notes no existe');
    assert(pane.children.length >= 1, '#tab-notes sin contenido montado');
    const text = pane.textContent || '';
    assert(text.indexOf('Módulo no disponible') < 0, '#tab-notes muestra "Módulo no disponible"');
    assert(text.indexOf('Error al cargar la pestaña') < 0, '#tab-notes muestra "Error al cargar la pestaña"');
    assert(/comentario/i.test(text), 'la pestaña Notas no menciona "Comentario(s)"');
    const badge = doc.getElementById('notesBadge');
    assert(badge, '#notesBadge no existe');
    win.IV.App.openTab('notes');
    assert(win.IV.App.state().tab === 'notes', 'openTab("notes") no actualizó state().tab');
    assert(doc.querySelectorAll('#tabBody .tab-pane.active').length === 1, 'openTab("notes") dejó varios paneles activos');
    win.IV.App.openTab('ai');
    return 'pestaña Notas con ' + pane.children.length + ' hijos';
  });

  await test('ui: Notas.refresh() muestra el comentario y actualiza #notesBadge', async function () {
    if (!commentsState.persistId) return 'sin comentario persistente que verificar (omitido)';
    const Notes = IV('Notes');
    Notes.refresh();
    await delay(80);
    const pane = doc.querySelector('#tab-notes');
    const text = pane.textContent || '';
    assert(text.indexOf(commentsState.persistText) >= 0, 'la pestaña Notas no muestra el texto del comentario creado');
    const badge = doc.getElementById('notesBadge');
    assert(badge, '#notesBadge no existe');
    const badgeText = (badge.textContent || '').trim();
    const count = parseInt(badgeText, 10);
    assert(!isNaN(count) ? count >= 1 : !badge.classList.contains('hidden'),
      '#notesBadge no refleja el comentario (texto "' + badgeText + '", hidden=' + badge.classList.contains('hidden') + ')');
    win.IV.App.openTab('ai');
    return 'comentario visible en Notas · badge="' + badgeText + '"';
  });

  /* ============================================================
   * 5.12 Perfiles: aislamiento de storage (SPEC §17)
   * ============================================================ */
  await test('perfiles: list()/active()/initials() válidos', function () {
    const U = win.IV.util;
    const P = U.profiles;
    assert(P && typeof P === 'object', 'IV.util.profiles no existe');
    assert(typeof P.list === 'function', 'profiles.list no es función');
    assert(typeof P.active === 'function', 'profiles.active no es función');
    const list = P.list();
    assertArray(list, 'profiles.list()');
    assert(list.length >= 1, 'profiles.list() vacío');
    list.forEach(function (p, i) {
      assert(p && typeof p.id === 'string' && p.id.length > 0, 'list()[' + i + '] sin id');
      assert(typeof p.name === 'string' && p.name.length > 0, 'list()[' + i + '] sin name');
      assertFinite(p.createdAt, 'list()[' + i + '].createdAt');
    });
    const active = P.active();
    assert(active && typeof active.id === 'string', 'profiles.active() inválido');
    assert(typeof active.name === 'string' && active.name.length > 0, 'active().name inválido');
    assert(P.activeId() === active.id, 'activeId() no coincide con active().id');
    assert(P.currentName() === active.name, 'currentName() no coincide con active().name');
    const ini = P.initials(active.name);
    assert(typeof ini === 'string' && ini.length >= 1 && ini.length <= 2, 'initials() devolvió ' + describe(ini));
    assertArray(P.palette, 'profiles.palette');
    return list.length + ' perfiles · activo "' + active.name + '"';
  });

  await test('perfiles: create/switchTo aíslan el storage (A escribe, B no lo ve, vuelta a A)', async function () {
    await delay(320); // deja flush de cualquier saveState pendiente de la app
    const U = win.IV.util;
    const P = U.profiles;
    const storage = U.storage;
    const original = P.active();
    const originalState = storage.get('state.v1', null);
    assert(originalState && typeof originalState === 'object', 'state.v1 del perfil original ausente');
    profilesState.originalId = original.id;

    const created = P.create('Perfil Smoke A');
    assert(created && typeof created.id === 'string' && created.id.length > 0, 'create() no devolvió perfil con id');
    assert(created.id !== original.id, 'create() devolvió el mismo id que el activo');
    profilesState.createdId = created.id;
    assert(P.activeId() === original.id, 'create() no debe cambiar el perfil activo');
    assert(P.list().some(function (p) { return p.id === created.id; }), 'el perfil creado no aparece en list()');

    assert(P.switchTo(created.id) === true, 'switchTo(perfil nuevo) devolvió false');
    assert(P.activeId() === created.id, 'activeId no cambió tras switchTo');
    assert(storage.set('state.v1', { marca: 'B', only: 'perfil-nuevo' }) === true, 'storage.set en el perfil B falló');
    const bState = storage.get('state.v1', null);
    assert(bState && bState.marca === 'B', 'el perfil B no lee sus propios datos');

    assert(P.switchTo(original.id) === true, 'volver al perfil original devolvió false');
    assert(P.activeId() === original.id, 'activeId no volvió al perfil original');
    const back = storage.get('state.v1', null);
    assert(back && back.marca !== 'B', 'aislamiento roto: el perfil original ve la marca de B');
    assert(JSON.stringify(back) === JSON.stringify(originalState),
      'aislamiento roto: el state.v1 original cambió (' + JSON.stringify(back).slice(0, 120) + ')');
    assert(win.localStorage.getItem('iv.p.' + created.id + '.state.v1') !== null,
      'falta la clave cruda iv.p.<id>.state.v1 del perfil B');
    assert(win.localStorage.getItem('iv.p.' + original.id + '.state.v1') !== null,
      'falta la clave cruda iv.p.<id>.state.v1 del perfil original');
    return 'aislamiento OK: B escribe su state, A conserva el suyo';
  });

  await test('perfiles: claves crudas iv.p.<id>.* y registro iv.__profiles.v1', function () {
    const U = win.IV.util;
    const P = U.profiles;
    const storage = U.storage;
    assert(storage.set('smoke.profile.key', { ok: true }) === true, 'no se pudo escribir una clave de prueba');
    const activeId = P.activeId();
    const rawKey = 'iv.p.' + activeId + '.smoke.profile.key';
    assert(win.localStorage.getItem(rawKey) !== null, 'no existe la clave cruda ' + rawKey);
    const logical = storage.rawKeys();
    assertArray(logical, 'storage.rawKeys()');
    assert(logical.indexOf('smoke.profile.key') >= 0, 'rawKeys() no devuelve la clave lógica');
    logical.forEach(function (k) {
      assert(String(k).indexOf('iv.p.') !== 0, 'rawKeys() devuelve claves con prefijo: ' + k);
    });
    const regRaw = win.localStorage.getItem('iv.__profiles.v1');
    assert(regRaw, 'no existe el registro global iv.__profiles.v1');
    let reg = null;
    try { reg = JSON.parse(regRaw); } catch (_) { reg = null; }
    assert(reg && Array.isArray(reg.list) && reg.list.length >= 1, 'iv.__profiles.v1 sin list válida');
    assert(typeof reg.activeId === 'string' && reg.activeId.length > 0, 'iv.__profiles.v1 sin activeId');
    assert(reg.activeId === activeId, 'activeId del registro no coincide con profiles.activeId()');
    const unscoped = [];
    for (let i = 0; i < win.localStorage.length; i++) {
      const k = win.localStorage.key(i);
      if (!k || k.indexOf('iv.') !== 0) continue;
      if (k === 'iv.__profiles.v1') continue;
      if (k.indexOf('iv.p.') === 0) continue;
      unscoped.push(k);
    }
    assert(unscoped.length === 0, 'hay claves iv.* sin scope de perfil: ' + unscoped.join(', '));
    storage.remove('smoke.profile.key');
    return 'prefijo ' + rawKey + ' · registro con ' + reg.list.length + ' perfil(es)';
  });

  await test('perfiles: rename y remove (no permite quedarse sin perfiles)', function () {
    const U = win.IV.util;
    const P = U.profiles;
    const id = profilesState.createdId;
    assert(P.rename(id, 'Perfil Renombrado') === true, 'rename() devolvió false');
    const renamed = P.list().filter(function (p) { return p.id === id; })[0];
    assert(renamed && renamed.name === 'Perfil Renombrado', 'el nombre no se actualizó (' + describe(renamed && renamed.name) + ')');
    assert(P.rename('no-existe-smoke', 'X') === false, 'rename(id inexistente) debería ser false');

    assert(P.switchTo(id) === true, 'no se pudo activar el perfil a eliminar');
    assert(P.remove(id) === true, 'remove(perfil) devolvió false');
    assert(!P.list().some(function (p) { return p.id === id; }), 'el perfil eliminado sigue en list()');
    assert(win.localStorage.getItem('iv.p.' + id + '.state.v1') === null, 'quedaron claves crudas del perfil eliminado');
    assert(P.switchTo(id) === false, 'switchTo a un perfil eliminado debería ser false');
    assert(P.activeId() !== id, 'el perfil eliminado sigue siendo el activo');
    assert(P.list().length >= 1, 'la eliminación dejó 0 perfiles');
    const onlyId = P.activeId();
    assert(P.remove(onlyId) === false, 'remove() debe impedir quedarse sin perfiles');
    assert(P.list().length >= 1, 'remove() dejó la lista vacía');
    assert(P.currentName().length > 0, 'currentName() vacío tras la limpieza');
    return 'rename/remove OK · quedan ' + P.list().length + ' perfil(es)';
  });

  /* ============================================================
   * 5.13 Export/Import JSON (SPEC §17.2 / §19)
   * ============================================================ */
  await test('perfiles: exportData() con format, drawings y apiKey excluida por defecto', async function () {
    const U = win.IV.util;
    const P = U.profiles;
    const ctx = win.IV.App.getContext();
    ctx.updateSettings({ ai: { apiKey: 'sk-smoke-secret-123' } });
    await delay(320);
    const plain = P.exportData();
    assert(plain && typeof plain === 'object', 'exportData() no devuelve objeto');
    assert(plain.format === 'invertrack.profile', 'format=' + describe(plain.format));
    assert(plain.version === 1 || typeof plain.version === 'number', 'version inválida: ' + describe(plain.version));
    assert(plain.profile && plain.profile.name === P.currentName(), 'profile.name no coincide con el activo');
    assert(plain.data && typeof plain.data === 'object', 'exportData().data ausente');
    const st = plain.data['state.v1'];
    assert(st && typeof st === 'object', 'exportData().data["state.v1"] ausente');
    assert(!(st.settings && st.settings.ai && st.settings.ai.apiKey), 'exportData() incluyó la apiKey por defecto');
    const drawingKeys = Object.keys(plain.data).filter(function (k) { return k.indexOf('drawings.') === 0; });
    assert(drawingKeys.length >= 1, 'exportData().data no contiene claves drawings.*');
    if (commentsState.persistId) {
      const list = plain.data[drawingKeys[0]];
      assert(Array.isArray(list) && list.some(function (d) { return d && d.type === 'comment'; }),
        'los drawings exportados no incluyen el comentario');
    }
    const withSecret = P.exportData({ includeSecrets: true });
    const st2 = withSecret.data && withSecret.data['state.v1'];
    assert(st2 && st2.settings && st2.settings.ai && st2.settings.ai.apiKey === 'sk-smoke-secret-123',
      'includeSecrets:true no incluye la apiKey (' + describe(st2 && st2.settings && st2.settings.ai && st2.settings.ai.apiKey) + ')');
    ctx.updateSettings({ ai: { apiKey: '' } });
    await delay(320);
    profilesState.exportPayload = plain;
    return 'format invertrack.profile · ' + drawingKeys.length + ' símbolo(s) con dibujos · apiKey oculta por defecto';
  });

  await test('perfiles: summarize() e importData(mode:"new") crean perfil activo con datos', async function () {
    const U = win.IV.util;
    const P = U.profiles;
    const payload = profilesState.exportPayload;
    assert(payload, 'no hay payload exportado previo');
    const info = P.summarize(payload);
    assert(info && typeof info === 'object', 'summarize() devolvió ' + describe(info));
    assert(info.summary && typeof info.summary === 'object', 'summarize().summary ausente');
    ['symbols', 'comments', 'positions', 'alerts'].forEach(function (k) {
      assertFinite(info.summary[k], 'summarize().summary.' + k);
      assert(info.summary[k] >= 0, 'summarize().summary.' + k + ' negativo');
    });
    assertFinite(info.keys, 'summarize().keys');
    assert(info.keys >= 1, 'summarize().keys < 1');
    assert(info.summary.symbols >= 1, 'summarize().symbols < 1');
    if (commentsState.persistId) assert(info.summary.comments >= 1, 'summarize().comments no cuenta el comentario');

    const imported = P.importData(payload, { mode: 'new', name: 'Importado Smoke' });
    assert(imported && typeof imported === 'object', 'importData() no devuelve objeto');
    assert(imported.ok === true, 'importData() falló: ' + describe(imported.error));
    assert(typeof imported.profileId === 'string' && imported.profileId.length > 0, 'importData() sin profileId');
    assertFinite(imported.count, 'importData().count');
    assert(imported.count === info.keys, 'importData().count (' + imported.count + ') != summarize().keys (' + info.keys + ')');
    assert(P.activeId() === imported.profileId, 'importData(mode:"new") no dejó el perfil importado activo');
    assert(P.active().name === 'Importado Smoke', 'el perfil importado no tiene el nombre indicado (' + P.active().name + ')');
    const importedState = U.storage.get('state.v1', null);
    assert(importedState && typeof importedState === 'object', 'state.v1 no se importó');
    assert(JSON.stringify(importedState) === JSON.stringify(payload.data['state.v1']),
      'state.v1 importado no coincide con el payload');
    const dKey = Object.keys(payload.data).filter(function (k) { return k.indexOf('drawings.') === 0; })[0];
    if (dKey) {
      const importedDrawings = U.storage.get(dKey, null);
      assert(Array.isArray(importedDrawings), 'los drawings importados no son un array');
      assert(JSON.stringify(importedDrawings) === JSON.stringify(payload.data[dKey]),
        'los drawings importados no coinciden con el payload');
    }
    const invalid = P.importData(null, { mode: 'new' });
    assert(invalid && invalid.ok === false && typeof invalid.error === 'string',
      'importData(payload inválido) no devuelve {ok:false, error}');
    profilesState.importedId = imported.profileId;
    return 'summarize symbols=' + info.summary.symbols + ' comments=' + info.summary.comments +
      ' positions=' + info.summary.positions + ' alerts=' + info.summary.alerts + ' · import count=' + imported.count;
  });

  await test('perfiles: restaurar el perfil original tras importar y limpiar', function () {
    const U = win.IV.util;
    const P = U.profiles;
    const originalId = profilesState.originalId;
    assert(typeof originalId === 'string' && originalId.length > 0, 'sin id del perfil original');
    assert(P.switchTo(originalId) === true, 'no se pudo volver al perfil original');
    assert(P.activeId() === originalId, 'activeId no se restauró');
    if (profilesState.importedId) {
      assert(P.remove(profilesState.importedId) === true, 'no se pudo eliminar el perfil importado');
      assert(win.localStorage.getItem('iv.p.' + profilesState.importedId + '.state.v1') === null,
        'quedaron claves crudas del perfil importado');
    }
    assert(P.list().length === 1, 'debería quedar solo el perfil original (' + P.list().length + ')');
    const D = IV('Drawings');
    if (commentsState.persistId && D && typeof D.deleteComment === 'function') {
      try { D.deleteComment(commentsState.persistId); } catch (_) { /* limpieza best-effort */ }
    }
    return 'perfil original "' + P.currentName() + '" restaurado · ' + P.list().length + ' perfil';
  });

  /* ============================================================
   * 5.15 Coordenadas editables y notas asociadas (SPEC §21)
   * ============================================================ */
  const editsState = {};

  function plotPoint(fx, fy) {
    const g = chart.geometry();
    return { x: g.plot.x + g.plot.w * fx, y: g.plot.y + g.plot.h * fy };
  }

  function firePointerOn(layer, type, p, buttons) {
    const Ctor = globalThis.PointerEvent;
    layer.dispatchEvent(new Ctor(type, {
      bubbles: true, cancelable: true,
      clientX: p.x, clientY: p.y, offsetX: p.x, offsetY: p.y,
      button: 0, buttons: buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true
    }));
  }

  function createDrawingByPointer(toolId, fractions) {
    const D = IV('Drawings');
    const layer = chart && chart.layers ? chart.layers.draw : null;
    assert(layer && typeof layer.dispatchEvent === 'function', 'chart.layers.draw no disponible');
    const idsBefore = D.getDrawings().map(function (d) { return d && d.id; });
    D.setTool(toolId);
    const pts = fractions.map(function (f) { return plotPoint(f[0], f[1]); });
    firePointerOn(layer, 'pointerdown', pts[0], 1);
    if (pts.length > 1) firePointerOn(layer, 'pointermove', pts[1], 1);
    else firePointerOn(layer, 'pointermove', pts[0], 1);
    firePointerOn(layer, 'pointerup', pts[pts.length - 1], 0);
    const created = D.getDrawings().filter(function (d) {
      return d && d.type === toolId && idsBefore.indexOf(d.id) < 0;
    });
    assert(created.length === 1, 'no se pudo crear un dibujo "' + toolId + '" con eventos pointer (creados=' + created.length + ')');
    return created[0];
  }

  await test('drawings: crear rayo y updatePoints(id, puntos) actualiza las coordenadas', function () {
    const D = IV('Drawings');
    assert(typeof D.updatePoints === 'function', 'IV.Drawings.updatePoints no existe (SPEC §21.1)');
    const ray = createDrawingByPointer('ray', [[0.30, 0.35], [0.62, 0.55]]);
    assert(ray && ray.type === 'ray', 'el dibujo creado no es un rayo (' + describe(ray && ray.type) + ')');
    assertArray(ray.points, 'ray.points');
    assert(ray.points.length === 2, 'ray.points debería tener 2 puntos (' + ray.points.length + ')');
    editsState.rayId = ray.id;

    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    assert(candles.length > 400, 'pocas velas para elegir coordenadas: ' + candles.length);
    const t1 = candles[100].t;
    const t2 = candles[300].t;
    const p1 = round(candles[100].c);
    const p2 = round(candles[300].c);
    editsState.expected = { t1: t1, t2: t2, p1: p1, p2: p2 };

    const ok = D.updatePoints(ray.id, [{ t: t1, price: p1 }, { t: t2, price: p2 }]);
    assert(ok === true, 'updatePoints(rayo) devolvió ' + describe(ok));
    const updated = D.getDrawings().filter(function (d) { return d && d.id === ray.id; })[0];
    assert(updated, 'el rayo desapareció tras updatePoints');
    assertArray(updated.points, 'ray.points tras updatePoints');
    assert(updated.points.length === 2, 'el rayo perdió puntos');
    assert(Math.abs(updated.points[0].t - t1) <= 1,
      'punto[0].t no actualizado (' + describe(updated.points[0].t) + ' != ' + t1 + ')');
    assert(Math.abs(updated.points[1].t - t2) <= 1,
      'punto[1].t no actualizado (' + describe(updated.points[1].t) + ' != ' + t2 + ')');
    assert(Math.abs(updated.points[0].price - p1) <= Math.max(0.01, Math.abs(p1) * 1e-4),
      'punto[0].price no actualizado (' + describe(updated.points[0].price) + ' != ' + p1 + ')');
    assert(Math.abs(updated.points[1].price - p2) <= Math.max(0.01, Math.abs(p2) * 1e-4),
      'punto[1].price no actualizado (' + describe(updated.points[1].price) + ' != ' + p2 + ')');
    const dump = JSON.stringify(D.exportData());
    assert(dump.indexOf('"t":' + t1) >= 0, 'exportData() no refleja la nueva t del punto 1');
    assert(dump.indexOf('"t":' + t2) >= 0, 'exportData() no refleja la nueva t del punto 2');
    return 'rayo ' + ray.id + ' → t1=' + t1 + ' t2=' + t2;
  });

  await test('drawings: updatePoints en hline (solo price) y validaciones → false', function () {
    const D = IV('Drawings');
    const hline = createDrawingByPointer('hline', [[0.50, 0.50]]);
    assert(hline && hline.type === 'hline', 'el dibujo creado no es una hline');
    editsState.hlineId = hline.id;
    const candles = win.IV.App.getContext().getCandles();
    const price = round(candles[Math.floor(candles.length * 0.5)].c);
    assert(D.updatePoints(hline.id, [{ price: price }]) === true, 'updatePoints(hline) no devolvió true');
    const updated = D.getDrawings().filter(function (d) { return d && d.id === hline.id; })[0];
    assert(updated && updated.points && updated.points.length === 1, 'la hline perdió su punto');
    assert(Math.abs(updated.points[0].price - price) <= 0.01,
      'hline price no actualizado (' + describe(updated.points[0].price) + ' != ' + price + ')');

    const invalid = [
      ['tamaño incorrecto (2 puntos)', function () { return D.updatePoints(hline.id, [{ price: price }, { price: price + 1 }]); }],
      ['precio NaN', function () { return D.updatePoints(hline.id, [{ price: NaN }]); }],
      ['precio Infinity', function () { return D.updatePoints(hline.id, [{ price: Infinity }]); }],
      ['id inexistente', function () { return D.updatePoints('no-existe-smoke', [{ price: price }]); }],
      ['points null', function () { return D.updatePoints(hline.id, null); }],
      ['points []', function () { return D.updatePoints(hline.id, []); }]
    ];
    invalid.forEach(function (pair) {
      let res;
      try { res = pair[1](); } catch (e) { throw new Error('updatePoints lanzó con ' + pair[0] + ': ' + e.message); }
      assert(res === false, 'updatePoints(' + pair[0] + ') debería devolver false, devolvió ' + describe(res));
    });
    return 'hline precio=' + price + ' · 6 validaciones inválidas → false';
  });

  await test('ui: #drawStylebar muestra «Coordenadas» y «Comentar» al seleccionar el rayo', function () {
    const D = IV('Drawings');
    assert(typeof D.select === 'function', 'IV.Drawings.select no existe');
    assert(editsState.rayId, 'sin id de rayo para seleccionar');
    D.select(editsState.rayId);
    const bar = doc.getElementById('drawStylebar');
    assert(bar, '#drawStylebar no existe');
    assert(!bar.classList.contains('hidden'), '#drawStylebar está oculto tras seleccionar el rayo');
    const text = (bar.textContent || '').replace(/\s+/g, ' ');
    assert(/coordenadas/i.test(text), '#drawStylebar no contiene «Coordenadas» (texto: ' + text.slice(0, 240) + ')');
    assert(/comentar/i.test(text), '#drawStylebar no contiene «Comentar» (texto: ' + text.slice(0, 240) + ')');
    D.select(null);
    return 'barra: ' + text.trim().slice(0, 120);
  });

  await test('drawings: setNote/getNotes con autor del perfil y evento drawings:changed', function () {
    const D = IV('Drawings');
    assert(typeof D.setNote === 'function', 'IV.Drawings.setNote no existe (SPEC §21.2)');
    assert(typeof D.getNotes === 'function', 'IV.Drawings.getNotes no existe (SPEC §21.2)');
    const profileName = win.IV.util.profiles.currentName();
    const bus = win.IV.util.bus;
    let events = 0;
    const off = bus.on('drawings:changed', function () { events++; });
    try {
      const noteText = 'Nota asociada de prueba';
      assert(D.setNote(editsState.rayId, noteText) === true, 'setNote(rayo, texto) no devolvió true');
      assert(events >= 1, 'drawings:changed no se emitió tras setNote');
      const notes = D.getNotes();
      assertArray(notes, 'getNotes()');
      const note = notes.filter(function (n) { return n && n.drawingId === editsState.rayId; })[0];
      assert(note, 'getNotes() no incluye la nota asociada al rayo');
      assert(note.drawingType === 'ray', 'drawingType=' + describe(note.drawingType) + ' (esperado "ray")');
      assert(note.text === noteText, 'text de la nota no coincide (' + describe(note.text) + ')');
      assert(note.author === profileName,
        'author de la nota (' + describe(note.author) + ') != perfil activo (' + profileName + ')');
      assertFinite(note.t, 'nota.t');
      assertFinite(note.price, 'nota.price');
      assertFinite(note.createdAt, 'nota.createdAt');
      assertFinite(note.updatedAt, 'nota.updatedAt');
      const symbolId = win.IV.App.state().symbolId;
      const notesBySymbol = D.getNotes(symbolId);
      assertArray(notesBySymbol, 'getNotes(' + symbolId + ')');
      assert(notesBySymbol.some(function (n) { return n && n.drawingId === editsState.rayId; }),
        'getNotes(símbolo) no incluye la nota');
      assert(D.setNote(editsState.rayId, 'Nota editada') === true, 'setNote(edición) no devolvió true');
      const edited = D.getNotes().filter(function (n) { return n && n.drawingId === editsState.rayId; })[0];
      assert(edited && edited.text === 'Nota editada', 'la nota no se editó');
      assert(events >= 2, 'drawings:changed no se emitió tras editar la nota');
      assert(D.setNote('no-existe-smoke', 'x') === false, 'setNote(id inexistente) debería devolver false');
      assert(D.setNote(editsState.rayId, '') === true, 'setNote(id, "") debería devolver true');
      assert(D.getNotes().filter(function (n) { return n && n.drawingId === editsState.rayId; }).length === 0,
        'la nota no se eliminó con texto vacío');
      assert(events >= 3, 'drawings:changed insuficientes tras alta/edición/baja (' + events + ')');
    } finally {
      off();
    }
    // Nota asociada que debe aparecer en la pestaña Notas.
    assert(D.setNote(editsState.rayId, 'Nota visible en la pestaña Notas') === true,
      'no se pudo sembrar la nota para la pestaña Notas');
    return 'setNote/getNotes OK · autor="' + profileName + '"';
  });

  await test('ui: #tab-notes muestra la nota asociada con su tipo y #notesBadge cuenta', async function () {
    const Notes = IV('Notes');
    assert(Notes && typeof Notes.refresh === 'function', 'IV.Notes.refresh no disponible');
    Notes.refresh();
    await delay(80);
    const pane = doc.querySelector('#tab-notes');
    assert(pane, '#tab-notes no existe');
    const text = pane.textContent || '';
    assert(text.indexOf('Nota visible en la pestaña Notas') >= 0,
      'la pestaña Notas no muestra el texto de la nota asociada');
    assert(/rayo/i.test(text), 'la etiqueta de la nota no incluye el tipo (rayo): ' + text.slice(0, 300));
    const badge = doc.getElementById('notesBadge');
    assert(badge, '#notesBadge no existe');
    const badgeText = (badge.textContent || '').trim();
    const count = parseInt(badgeText, 10);
    assert(!isNaN(count) ? count >= 1 : !badge.classList.contains('hidden'),
      '#notesBadge no cuenta la nota asociada (texto "' + badgeText + '", hidden=' + badge.classList.contains('hidden') + ')');
    win.IV.App.openTab('ai');
    return 'nota visible en Notas · badge="' + badgeText + '"';
  });

  await test('drawings: limpieza de rayo e hline de prueba', function () {
    const D = IV('Drawings');
    if (typeof D.select === 'function') D.select(null);
    [editsState.rayId, editsState.hlineId].forEach(function (id) {
      if (id && typeof D.deleteById === 'function') {
        try { D.deleteById(id); } catch (_) { /* limpieza best-effort */ }
      }
    });
    const leftovers = D.getDrawings().filter(function (d) {
      return d && (d.id === editsState.rayId || d.id === editsState.hlineId);
    });
    assert(leftovers.length === 0, 'quedaron dibujos de prueba en el lienzo');
    return 'rayo e hline de prueba eliminados';
  });

  /* ============================================================
   * 5.16 Rangos, fitAll, pane ratio, rayos de posición y proveedores
   *      (SPEC §22–§25)
   * ============================================================ */
  await test('market: candles 1d con limit 1200 (demo) devuelve > 400 velas coherentes', async function () {
    const Market = IV('Market');
    assert(Market && typeof Market.candles === 'function', 'IV.Market.candles no existe');
    const res = await withTimeout(
      Market.candles('BTCUSDT', '1d', { limit: 1200, force: true }),
      12000, 'Market.candles(1d, limit 1200) timeout'
    );
    assert(res && typeof res === 'object', 'candles(1d) no devuelve objeto');
    assertArray(res.candles, 'res.candles');
    assert(res.candles.length > 400, 'solo ' + res.candles.length + ' velas diarias (se esperaban > 400)');
    assert(res.demo === true, 'se esperaba demo:true offline (demo=' + String(res.demo) + ')');
    let prevT = null;
    for (let i = 0; i < res.candles.length; i++) {
      const c = res.candles[i];
      ['t', 'o', 'h', 'l', 'c', 'v'].forEach(function (k) { assertFinite(c[k], 'vela[' + i + '].' + k); });
      assert(c.h >= Math.max(c.o, c.c) - 1e-6, 'vela[' + i + '] high < max(o,c)');
      assert(c.l <= Math.min(c.o, c.c) + 1e-6, 'vela[' + i + '] low > min(o,c)');
      if (prevT !== null) assert(c.t > prevT, 'velas diarias no ascendentes en índice ' + i);
      prevT = c.t;
    }
    const big = await withTimeout(
      Market.candles('BTCUSDT', '1d', { limit: 12000, force: true }),
      15000, 'Market.candles(1d, limit 12000) timeout'
    );
    assertArray(big.candles, 'candles(limit 12000)');
    assert(big.candles.length >= res.candles.length,
      'limit 12000 devolvió menos velas que limit 1200 (' + big.candles.length + ' < ' + res.candles.length + ')');
    assert(big.candles.length <= 12000, 'limit 12000 devolvió más de 12000 velas (' + big.candles.length + ')');
    assert(big.candles.length > 1200,
      'limit 12000 no amplió el histórico demo de 1d (' + big.candles.length + ' velas; SPEC §22.1: 1d ≈ 6000)');
    return res.candles.length + ' velas 1d (limit 1200) · ' + big.candles.length + ' velas (limit 12000)';
  });

  await test('chart: fitAll() muestra todas las velas cargadas (from=0, to≈n)', function () {
    assert(typeof chart.fitAll === 'function', 'chart.fitAll no existe (SPEC §22.2)');
    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    const n = candles.length;
    assert(n > 100, 'pocas velas para fitAll: ' + n);
    let threw = null;
    try { chart.fitAll(); } catch (e) { threw = e; }
    assert(!threw, 'fitAll() lanzó: ' + (threw && threw.message));
    const vis = chart.getVisible();
    assert(vis && typeof vis === 'object', 'getVisible() inválido tras fitAll');
    assertFinite(vis.from, 'getVisible().from tras fitAll');
    assertFinite(vis.to, 'getVisible().to tras fitAll');
    assert(Math.abs(vis.from) < 0.001, 'getVisible().from != 0 tras fitAll (' + describe(vis.from) + ')');
    assert(vis.to >= n - 2, 'getVisible().to (' + describe(vis.to) + ') < n-2 (' + (n - 2) + ')');
    assert(vis.to <= n + 0.5, 'getVisible().to (' + vis.to + ') > n (' + n + ')');
    const g = chart.geometry();
    assertFinite(g.barSpacing, 'geometry().barSpacing tras fitAll');
    if (typeof chart.fitContent === 'function') chart.fitContent();
    return 'n=' + n + ' · visible ' + round(vis.from) + '…' + round(vis.to);
  });

  await test('chart: setPaneRatio(0.35) no lanza y geometry().pane existe', function () {
    assert(typeof chart.setPaneRatio === 'function', 'chart.setPaneRatio no existe (SPEC §22.2)');
    chart.setPane({ type: 'rsi', period: 14 });
    let threw = null;
    try { chart.setPaneRatio(0.35); } catch (e) { threw = e; }
    assert(!threw, 'setPaneRatio(0.35) lanzó: ' + (threw && threw.message));
    const g = chart.geometry();
    assert(g && g.pane && typeof g.pane === 'object', 'geometry().pane ausente tras setPaneRatio');
    ['x', 'y', 'w', 'h'].forEach(function (k) { assertFinite(g.pane[k], 'geometry().pane.' + k); });
    assert(g.pane.w > 0 && g.pane.h > 0, 'pane sin área (' + g.pane.w + '×' + g.pane.h + ')');
    const ratio = g.pane.h / (g.plot.h + g.pane.h);
    assert(ratio > 0.10 && ratio < 0.52, 'proporción efectiva del pane fuera de rango: ' + round(ratio));
    chart.setPaneRatio(0.26);
    return 'pane ' + g.pane.w + '×' + g.pane.h + ' · ratio≈' + round(ratio);
  });

  await test('drawings: syncPositionRays crea/actualiza/elimina rayos source position', function () {
    const D = IV('Drawings');
    assert(typeof D.syncPositionRays === 'function', 'IV.Drawings.syncPositionRays no existe (SPEC §25)');
    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    assert(candles.length > 0, 'sin velas para anclar el rayo de posición');
    const t0 = candles[0].t;
    const entry = { positionId: 'p_smoke', symbolId: 'BTCUSDT', t: t0, price: 50000, label: 'Compra 0,5 @ 50.000' };
    const bus = win.IV.util.bus;
    let events = 0;
    const off = bus.on('drawings:changed', function () { events++; });
    try {
      const created = D.syncPositionRays([entry]);
      assert(created && typeof created === 'object', 'syncPositionRays() no devuelve objeto');
      assertFinite(created.created, 'result.created');
      assert(created.created >= 1, 'result.created=' + created.created);
      let rays = D.getDrawings().filter(function (d) {
        return d && d.type === 'ray' && d.source === 'position' && d.positionId === 'p_smoke';
      });
      assert(rays.length === 1, 'debería existir 1 rayo de posición "p_smoke", hay ' + rays.length);
      const ray = rays[0];
      assertArray(ray.points, 'ray.points');
      assert(ray.points.length === 2, 'el rayo de posición debe tener 2 puntos (' + ray.points.length + ')');
      assert(Math.abs(ray.points[0].t - t0) <= 1,
        'punto[0].t del rayo no coincide con la primera vela (' + describe(ray.points[0].t) + ' != ' + t0 + ')');
      assert(Math.abs(ray.points[0].price - 50000) <= 0.01,
        'precio del rayo != 50000 (' + describe(ray.points[0].price) + ')');
      assert(Math.abs(ray.points[1].price - ray.points[0].price) <= 1e-6, 'el rayo de posición debería ser horizontal');
      assert(ray.style === 'dashed', 'style del rayo de posición != "dashed" (' + describe(ray.style) + ')');
      assert(ray.width === 1, 'width del rayo de posición != 1 (' + describe(ray.width) + ')');
      assert(ray.label === entry.label, 'label del rayo no coincide (' + describe(ray.label) + ')');
      assert(events >= 1, 'drawings:changed no se emitió al crear el rayo de posición');
      const dumpCreated = JSON.stringify(D.exportData());
      assert(dumpCreated.indexOf('p_smoke') >= 0, 'exportData() no refleja el rayo de posición');
      assert(D.setNote(ray.id, 'nota del rayo de posición') === true, 'setNote sobre el rayo de posición falló');

      const updated = D.syncPositionRays([{
        positionId: 'p_smoke', symbolId: 'BTCUSDT', t: t0, price: 51500, label: 'Compra 0,5 @ 51.500'
      }]);
      assertFinite(updated.updated, 'result.updated');
      assert(updated.updated >= 1, 'result.updated=' + updated.updated);
      rays = D.getDrawings().filter(function (d) { return d && d.type === 'ray' && d.positionId === 'p_smoke'; });
      assert(rays.length === 1, 'la actualización duplicó el rayo (' + rays.length + ')');
      assert(Math.abs(rays[0].points[0].price - 51500) <= 0.01,
        'precio del rayo no se actualizó (' + describe(rays[0].points[0].price) + ')');
      assert(rays[0].label === 'Compra 0,5 @ 51.500', 'label del rayo no se actualizó (' + describe(rays[0].label) + ')');
      const noteKept = D.getNotes().filter(function (n) { return n && n.drawingId === rays[0].id; })[0];
      assert(noteKept, 'syncPositionRays perdió la nota asociada al rayo');
      assert(events >= 2, 'drawings:changed no se emitió al actualizar el rayo');

      const removed = D.syncPositionRays([]);
      assertFinite(removed.removed, 'result.removed');
      assert(removed.removed >= 1, 'result.removed=' + removed.removed);
      assert(D.getDrawings().filter(function (d) { return d && d.positionId === 'p_smoke'; }).length === 0,
        'el rayo de posición no se eliminó con syncPositionRays([])');
      assert(events >= 3, 'drawings:changed insuficientes (' + events + ')');
    } finally {
      off();
    }
    return 'rayo creado/actualizado/eliminado · ' + events + ' eventos drawings:changed';
  });

  await test('portfolio: entryLines() array y línea con t/price/label para showEntryRay', async function () {
    const P = IV('Portfolio');
    assert(P && typeof P.entryLines === 'function', 'IV.Portfolio.entryLines no existe (SPEC §25)');
    const U = win.IV.util;
    const initial = P.entryLines();
    assertArray(initial, 'Portfolio.entryLines()');
    const openedAt = Date.now() - 86400000;
    U.storage.set('portfolio.v1', {
      cash: 0,
      currency: 'USD',
      positions: [{
        id: 'pos_smoke', symbolId: 'BTCUSDT', qty: 0.5, avgPrice: 50000,
        openedAt: openedAt, note: 'smoke', showEntryRay: true
      }]
    });
    try {
      if (typeof P.refresh === 'function') {
        await withTimeout(Promise.resolve(P.refresh()), 5000, 'Portfolio.refresh timeout');
      }
      const all = P.entryLines();
      assertArray(all, 'entryLines() tras sembrar posición');
      const line = all.filter(function (l) { return l && l.positionId === 'pos_smoke'; })[0];
      assert(line, 'entryLines() no incluye la posición con showEntryRay');
      assert(Math.abs(line.t - openedAt / 1000) <= 1,
        'entryLine.t != openedAt/1000 (' + describe(line.t) + ' != ' + (openedAt / 1000) + ')');
      assert(Math.abs(line.price - 50000) <= 0.01, 'entryLine.price != avgPrice (' + describe(line.price) + ')');
      assert(typeof line.label === 'string' && line.label.length > 0, 'entryLine.label vacío');
      assert(/50/.test(line.label), 'entryLine.label no incluye el precio: ' + line.label);
      assert(line.symbolId === 'BTCUSDT', 'entryLine.symbolId != BTCUSDT (' + describe(line.symbolId) + ')');
      const filtered = P.entryLines('BTCUSDT');
      assertArray(filtered, 'entryLines("BTCUSDT")');
      assert(filtered.some(function (l) { return l && l.positionId === 'pos_smoke'; }),
        'entryLines("BTCUSDT") no incluye la posición');
      const other = P.entryLines('ETHUSDT');
      assertArray(other, 'entryLines("ETHUSDT")');
      assert(!other.some(function (l) { return l && l.positionId === 'pos_smoke'; }),
        'entryLines("ETHUSDT") no debe incluir la posición de BTC');
      return 'entryLines() array (' + initial.length + '→' + all.length + ') · t=' + line.t + ' price=' + line.price;
    } finally {
      U.storage.set('portfolio.v1', { cash: 0, currency: 'USD', positions: [] });
      try {
        if (typeof P.refresh === 'function') {
          await withTimeout(Promise.resolve(P.refresh()), 5000, 'Portfolio.refresh cleanup timeout');
        }
        const D = IV('Drawings');
        if (D && typeof D.syncPositionRays === 'function') D.syncPositionRays([]);
      } catch (_) { /* limpieza best-effort */ }
    }
  });

  await test('ui: #rangeBar con 1A/3A/5A/Todo y divisores #resizerLeft/#resizerRight', function () {
    const bar = doc.getElementById('rangeBar');
    assert(bar, '#rangeBar no existe (SPEC §22.3/§24)');
    const text = (bar.textContent || '').replace(/\s+/g, ' ');
    ['1A', '3A', '5A', 'Todo'].forEach(function (label) {
      assert(text.toLowerCase().indexOf(label.toLowerCase()) >= 0,
        '#rangeBar no contiene "' + label + '" (texto: ' + text.slice(0, 200) + ')');
    });
    const left = doc.getElementById('resizerLeft');
    const right = doc.getElementById('resizerRight');
    assert(left, '#resizerLeft no existe (SPEC §24)');
    assert(right, '#resizerRight no existe (SPEC §24)');
    return 'rangeBar="' + text.trim().slice(0, 80) + '" · resizers presentes';
  });

  await test('ui: Ajustes muestra campos Finnhub y Alpha Vantage', function () {
    const App = win.IV.App;
    if (typeof App.openTab === 'function') App.openTab('settings');
    const host = doc.getElementById('tab-settings');
    assert(host, '#tab-settings no existe');
    const text = host.textContent || '';
    assert(/finnhub/i.test(text), 'Ajustes no menciona Finnhub (texto: ' + text.slice(0, 300) + ')');
    assert(/alpha\s*vantage/i.test(text), 'Ajustes no menciona Alpha Vantage (texto: ' + text.slice(0, 300) + ')');
    if (typeof App.openTab === 'function') App.openTab('ai');
    return 'Ajustes incluye Finnhub y Alpha Vantage';
  });

  /* ============================================================
   * 5.17 Escalas de ejes y auditoría de cartera (SPEC §26–§27)
   * ============================================================ */
  await test('chart: resetScales/setPriceScaleMode existen y el rango manual es coherente', function () {
    assert(typeof chart.resetScales === 'function', 'chart.resetScales no existe (SPEC §26)');
    assert(typeof chart.setPriceScaleMode === 'function', 'chart.setPriceScaleMode no existe (SPEC §26)');
    let threw = null;
    try { chart.setPriceScaleMode('manual', { min: 90000, max: 100000 }); } catch (e) { threw = e; }
    assert(!threw, 'setPriceScaleMode("manual", {min,max}) lanzó: ' + (threw && threw.message));
    const g = chart.geometry();
    assertFinite(g.priceMin, 'geometry().priceMin manual');
    assertFinite(g.priceMax, 'geometry().priceMax manual');
    assert(g.priceMax > g.priceMin, 'rango de precio manual inválido (' + g.priceMin + '…' + g.priceMax + ')');
    assert(g.priceMin <= 90000 + 1, 'priceMin manual no llega al mínimo pedido (' + g.priceMin + ')');
    assert(g.priceMax >= 100000 - 1, 'priceMax manual no llega al máximo pedido (' + g.priceMax + ')');
    assert(g.priceMin >= 90000 - 5000 && g.priceMax <= 100000 + 5000,
      'rango manual fuera de lo pedido (' + g.priceMin + '…' + g.priceMax + ')');
    threw = null;
    try { chart.resetScales(); } catch (e) { threw = e; }
    assert(!threw, 'resetScales() lanzó: ' + (threw && threw.message));
    const g2 = chart.geometry();
    assertFinite(g2.priceMin, 'geometry().priceMin tras resetScales');
    assertFinite(g2.priceMax, 'geometry().priceMax tras resetScales');
    assert(g2.priceMax > g2.priceMin, 'rango auto inválido tras resetScales');
    assert(g2.priceMin !== g.priceMin || g2.priceMax !== g.priceMax,
      'resetScales() no volvió a autoescala (mismo rango ' + g2.priceMin + '…' + g2.priceMax + ')');
    return 'manual ' + g.priceMin + '…' + g.priceMax + ' → auto ' + g2.priceMin + '…' + g2.priceMax;
  });

  await test('chart: arrastre y doble clic en los ejes no rompen símbolo ni zoom', function () {
    const host = doc.getElementById('chartHost');
    assert(host, '#chartHost no existe');
    const App = win.IV.App;
    const symbolBefore = App.state().symbolId;
    const before = chart.geometry();
    assert(before.priceAxis && typeof before.priceAxis === 'object', 'geometry().priceAxis ausente (SPEC §7)');
    assert(before.timeAxis && typeof before.timeAxis === 'object', 'geometry().timeAxis ausente (SPEC §7)');
    const P = globalThis.PointerEvent;
    const M = globalThis.MouseEvent;
    function firePointer(type, x, y, buttons) {
      host.dispatchEvent(new P(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, offsetX: x, offsetY: y,
        button: 0, buttons: buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true
      }));
    }
    function fireMouse(type, x, y) {
      host.dispatchEvent(new M(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, offsetX: x, offsetY: y, button: 0
      }));
    }
    // Arrastre vertical sobre la barra del eje de precio (derecha).
    const px = before.priceAxis.x + before.priceAxis.w / 2;
    const py = before.priceAxis.y + before.priceAxis.h / 2;
    firePointer('pointerdown', px, py, 1);
    firePointer('pointermove', px, py - 80, 1);
    firePointer('pointerup', px, py - 80, 0);
    assert(App.state().symbolId === symbolBefore, 'arrastrar el eje de precio cambió el símbolo');
    let g = chart.geometry();
    assertFinite(g.priceMin, 'priceMin tras arrastre vertical');
    assertFinite(g.priceMax, 'priceMax tras arrastre vertical');
    assert(g.priceMax > g.priceMin, 'rango de precio roto tras arrastre vertical');
    const vis1 = chart.getVisible();
    assertFinite(vis1.from, 'visible.from tras arrastre vertical');
    assertFinite(vis1.to, 'visible.to tras arrastre vertical');
    const priceChanged = Math.abs(g.priceMin - before.priceMin) > 1e-9 || Math.abs(g.priceMax - before.priceMax) > 1e-9;
    // Arrastre horizontal sobre la barra del eje de tiempo (abajo).
    const tx = before.timeAxis.x + before.timeAxis.w / 2;
    const ty = before.timeAxis.y + before.timeAxis.h / 2;
    firePointer('pointerdown', tx, ty, 1);
    firePointer('pointermove', tx + 120, ty, 1);
    firePointer('pointerup', tx + 120, ty, 0);
    assert(App.state().symbolId === symbolBefore, 'arrastrar el eje de tiempo cambió el símbolo');
    g = chart.geometry();
    assertFinite(g.barSpacing, 'barSpacing tras arrastre de tiempo');
    assert(g.barSpacing >= 1, 'barSpacing < 1 tras arrastre de tiempo (' + g.barSpacing + ')');
    const vis2 = chart.getVisible();
    assertFinite(vis2.from, 'visible.from tras arrastre de tiempo');
    assertFinite(vis2.to, 'visible.to tras arrastre de tiempo');
    assert(vis2.to > vis2.from, 'rango horizontal roto tras arrastre de tiempo');
    const zoomChanged = Math.abs(g.barSpacing - before.barSpacing) > 1e-9;
    // Doble clic en ambos ejes: no debe lanzar ni cambiar de símbolo.
    const mid = chart.geometry();
    fireMouse('dblclick', mid.priceAxis.x + mid.priceAxis.w / 2, mid.priceAxis.y + mid.priceAxis.h / 2);
    fireMouse('dblclick', mid.timeAxis.x + mid.timeAxis.w / 2, mid.timeAxis.y + mid.timeAxis.h / 2);
    assert(App.state().symbolId === symbolBefore, 'el doble clic en los ejes cambió el símbolo');
    const gAfter = chart.geometry();
    assertFinite(gAfter.priceMin, 'priceMin tras doble clic');
    assertFinite(gAfter.priceMax, 'priceMax tras doble clic');
    assert(gAfter.priceMax > gAfter.priceMin, 'rango de precio roto tras doble clic');
    if (typeof chart.resetScales === 'function') chart.resetScales();
    if (typeof chart.fitContent === 'function') chart.fitContent();
    return 'arrastre vertical (rango cambió=' + priceChanged + ') + horizontal (zoom cambió=' + zoomChanged +
      ') + doble clic OK · símbolo=' + symbolBefore;
  });

  await test('ui: #btnResetScales presente en la barra del gráfico', function () {
    const btn = doc.getElementById('btnResetScales');
    assert(btn, '#btnResetScales no existe (SPEC §26)');
    assert(btn.closest && btn.closest('.chart-toolbar'), '#btnResetScales no está dentro de la barra del gráfico');
    const label = (btn.getAttribute('title') || btn.textContent || '').trim();
    return 'botón presente' + (label ? ' (' + label.slice(0, 60) + ')' : '');
  });

  await test('portfolio calc: totales y filas cumplen invariantes (pnl, pnlPct, dayPct)', function () {
    const P = IV('Portfolio');
    assert(P && P.calc, 'IV.Portfolio.calc no existe');
    const calc = P.calc;
    ['totals', 'positionMetrics', 'allocation', 'concentration', 'sanitizePosition', 'sanitizeData'].forEach(function (fn) {
      assert(typeof calc[fn] === 'function', 'Portfolio.calc.' + fn + ' no es función');
    });
    const positions = [
      { id: 'p1', symbolId: 'AAA', qty: 2, avgPrice: 100 },
      { id: 'p2', symbolId: 'BBB', qty: 3, avgPrice: 50 }
    ];
    const quotes = {
      AAA: { price: 120, change: 4, changePct: 3.4482758620689653 },
      BBB: { price: 40, change: -2, changePct: -4.761904761904762 }
    };
    const tot = calc.totals(positions, quotes);
    assert(tot && typeof tot === 'object', 'totals() no devuelve objeto');
    assertFinite(tot.marketValue, 'totals.marketValue');
    assertFinite(tot.invested, 'totals.invested');
    assertFinite(tot.pnl, 'totals.pnl');
    assert(Math.abs(tot.marketValue - 360) < 1e-6, 'marketValue != 360 (' + tot.marketValue + ')');
    assert(Math.abs(tot.invested - 350) < 1e-6, 'invested != 350 (' + tot.invested + ')');
    assert(Math.abs(tot.pnl - (tot.marketValue - tot.invested)) < 1e-9,
      'invariante total.pnl != marketValue-invested (' + tot.pnl + ' vs ' + (tot.marketValue - tot.invested) + ')');
    assert(Math.abs(tot.pnl - 10) < 1e-6, 'totals.pnl != 10 (' + tot.pnl + ')');
    assert(Math.abs(tot.pnlPct - (tot.pnl / tot.invested) * 100) < 1e-9, 'totals.pnlPct incoherente');
    assertFinite(tot.dayPnl, 'totals.dayPnl');
    assert(Math.abs(tot.dayPnl - 2) < 1e-6, 'dayPnl != 2 (' + tot.dayPnl + ')');
    assertFinite(tot.dayPct, 'totals.dayPct');
    assert(Math.abs(tot.dayPct - (tot.dayPnl / (tot.marketValue - tot.dayPnl)) * 100) < 1e-9,
      'totals.dayPct incoherente (' + tot.dayPct + ')');
    assertArray(tot.rows, 'totals.rows');
    assert(tot.rows.length === 2, 'totals.rows.length != 2 (' + tot.rows.length + ')');
    tot.rows.forEach(function (r) {
      assert(Math.abs(r.pnl - (r.value - r.invested)) < 1e-9,
        'fila ' + r.id + ': pnl != value-invested (' + r.pnl + ' vs ' + (r.value - r.invested) + ')');
      if (r.invested > 0) {
        assert(Math.abs(r.pnlPct - (r.pnl / r.invested) * 100) < 1e-9, 'fila ' + r.id + ': pnlPct incoherente');
      }
      ['value', 'invested', 'pnl', 'pnlPct'].forEach(function (k) { assertFinite(r[k], 'fila.' + k); });
    });
    return 'marketValue=' + tot.marketValue + ' invested=' + tot.invested + ' pnl=' + tot.pnl +
      ' dayPct=' + round(tot.dayPct);
  });

  await test('portfolio calc: allocation agrega duplicados, pesos suman 100 y concentración no subestima', function () {
    const calc = IV('Portfolio').calc;
    const positions = [
      { id: 'a1', symbolId: 'AAA', qty: 1, avgPrice: 100 },
      { id: 'a2', symbolId: 'AAA', qty: 1, avgPrice: 100 },
      { id: 'b1', symbolId: 'BBB', qty: 2, avgPrice: 50 }
    ];
    const quotes = { AAA: { price: 200 }, BBB: { price: 100 } };
    const tot = calc.totals(positions, quotes);
    const alloc = calc.allocation(tot);
    assertArray(alloc, 'allocation()');
    const symbols = alloc.map(function (a) { return a.symbolId; });
    assert(alloc.length === 2,
      'allocation() debería agregar por símbolo (filas=' + alloc.length + ', símbolos=' + symbols.join(',') + ')');
    const aaa = alloc.filter(function (a) { return a.symbolId === 'AAA'; })[0];
    const bbb = alloc.filter(function (a) { return a.symbolId === 'BBB'; })[0];
    assert(aaa && bbb, 'allocation() no contiene AAA y BBB');
    assert(Math.abs(aaa.value - 400) < 1e-9, 'valor agregado de AAA != 400 (' + aaa.value + ')');
    assert(Math.abs(aaa.weight - (400 / 600) * 100) < 1e-9, 'peso de AAA != 66.67 (' + aaa.weight + ')');
    assert(Math.abs(bbb.weight - (200 / 600) * 100) < 1e-9, 'peso de BBB != 33.33 (' + bbb.weight + ')');
    const sum = alloc.reduce(function (acc, a) { return acc + a.weight; }, 0);
    assert(Math.abs(sum - 100) < 1e-6, 'los pesos no suman 100 (' + sum + ')');
    const conc = calc.concentration(tot);
    assert(conc && typeof conc === 'object', 'concentration() no devuelve objeto');
    assert(conc.symbolId === 'AAA', 'concentration() debería señalar AAA (' + describe(conc.symbolId) + ')');
    assert(conc.weight >= (400 / 600) * 100 - 1e-6, 'concentration().weight subestima el riesgo (' + conc.weight + ')');
    assert(conc.over === true, 'concentration().over debería ser true (>' + conc.limit + '%)');
    return 'AAA=' + round(aaa.weight) + '% BBB=' + round(bbb.weight) + '% · suma=' + round(sum) +
      '% · conc=' + round(conc.weight) + '%';
  });

  await test('portfolio calc: price 0/no finito => estimada y dayPnl/dayPct derivados', function () {
    const calc = IV('Portfolio').calc;
    const pos = { id: 'x', symbolId: 'CCC', qty: 2, avgPrice: 100 };
    const zero = calc.positionMetrics(pos, { price: 0, change: 5, changePct: 2 });
    assert(zero && zero.estimated === true, 'price 0 debe tratarse como estimada');
    assert(zero.price === null || zero.price === undefined, 'estimada no debe tener precio de cotización (' + describe(zero.price) + ')');
    assert(Math.abs(zero.value - 200) < 1e-9, 'estimada: value != invested (' + zero.value + ')');
    assert(Math.abs(zero.invested - 200) < 1e-9, 'estimada: invested != 200');
    assert(zero.pnl === 0, 'estimada: pnl debe ser 0 (' + zero.pnl + ')');
    assert(zero.pnlPct === 0, 'estimada: pnlPct debe ser 0 (' + zero.pnlPct + ')');
    assert(zero.dayPnl === 0, 'estimada: dayPnl debe ser 0 (' + zero.dayPnl + ')');
    assert(zero.dayPct === null, 'estimada: dayPct debe ser null (' + describe(zero.dayPct) + ')');
    const nanQuote = calc.positionMetrics(pos, { price: NaN });
    assert(nanQuote.estimated === true, 'price NaN debe tratarse como estimada');

    // changePct sin change → día derivado.
    const byPct = calc.positionMetrics({ qty: 1, avgPrice: 90 }, { price: 110, changePct: 10 });
    assert(Math.abs(byPct.dayPnl - 10) < 1e-9, 'dayPnl no derivado de changePct (' + byPct.dayPnl + ')');
    assert(Math.abs(byPct.dayPct - 10) < 1e-9, 'dayPct != 10 (' + byPct.dayPct + ')');
    // change sin changePct → día derivado.
    const byChange = calc.positionMetrics({ qty: 1, avgPrice: 90 }, { price: 110, change: 10 });
    assert(Math.abs(byChange.dayPnl - 10) < 1e-9, 'dayPnl != 10 con change (' + byChange.dayPnl + ')');
    assert(Math.abs(byChange.dayPct - 10) < 1e-9, 'dayPct no derivado de change (' + byChange.dayPct + ')');
    // Sin ninguno de los dos → neutro.
    const none = calc.positionMetrics({ qty: 1, avgPrice: 90 }, { price: 110 });
    assert(none.dayPnl === 0, 'sin change/changePct: dayPnl debe ser 0 (' + none.dayPnl + ')');
    assert(none.dayPct === null, 'sin change/changePct: dayPct debe ser null (' + describe(none.dayPct) + ')');
    // Totales con changePct sin change.
    const tot = calc.totals([{ id: 't', symbolId: 'DDD', qty: 1, avgPrice: 90 }], { DDD: { price: 110, changePct: 10 } });
    assert(Math.abs(tot.dayPnl - 10) < 1e-9, 'totales: dayPnl no derivado (' + tot.dayPnl + ')');
    assertFinite(tot.dayPct, 'totales.dayPct con changePct');
    assert(Math.abs(tot.dayPct - 10) < 1e-9, 'totales.dayPct != 10 (' + tot.dayPct + ')');
    return 'estimada OK · dayPnl changePct=' + byPct.dayPnl + ' change=' + byChange.dayPnl + ' · totals dayPct=' + round(tot.dayPct);
  });

  await test('portfolio calc: sanitize normaliza openedAt en segundos y sanea cash negativo', function () {
    const calc = IV('Portfolio').calc;
    const sec = calc.sanitizePosition({ id: 's1', symbolId: 'AAA', qty: 1, avgPrice: 100, openedAt: 1700000000 });
    assert(sec, 'sanitizePosition(openedAt en segundos) devolvió null');
    assert(Math.abs(sec.openedAt - 1700000000000) <= 1,
      'openedAt en segundos no se normalizó a ms (' + sec.openedAt + ')');
    const ms = calc.sanitizePosition({ id: 's2', symbolId: 'AAA', qty: 1, avgPrice: 100, openedAt: 1700000000123 });
    assert(ms && ms.openedAt === 1700000000123, 'openedAt en ms se alteró (' + (ms && ms.openedAt) + ')');
    const data = calc.sanitizeData({
      cash: -500,
      currency: 'usd',
      positions: [
        { id: 'ok', symbolId: 'AAA', qty: 1, avgPrice: 100 },
        { id: 'bad', symbolId: '', qty: 1, avgPrice: 100 }
      ]
    });
    assert(data && typeof data === 'object', 'sanitizeData() no devuelve objeto');
    assert(data.cash >= 0, 'cash negativo no saneado (' + data.cash + ')');
    assert(data.cash === 0, 'cash negativo debería quedar 0 (' + data.cash + ')');
    assert(data.currency === 'USD', 'currency no normalizada (' + data.currency + ')');
    assert(data.positions.length === 1, 'posiciones inválidas no filtradas (' + data.positions.length + ')');
    const empty = calc.totals([], {});
    assertFinite(empty.marketValue, 'totals([]).marketValue');
    assert(empty.marketValue === 0 && empty.pnl === 0, 'totales vacíos no son neutros');
    const weird = calc.totals([{ id: 'w', symbolId: 'ZZZ', qty: '1.234,5', avgPrice: '2,5', openedAt: 1700000000 }], { ZZZ: { price: 0 } });
    assert(weird.rows && weird.rows.length === 1, 'totals() no devuelve la fila con entradas raras');
    assertFinite(weird.rows[0].invested, 'fila rara: invested');
    assertFinite(weird.rows[0].value, 'fila rara: value');
    assertFinite(weird.rows[0].pnl, 'fila rara: pnl');
    assert(isFinite(weird.marketValue) && isFinite(weird.invested) && isFinite(weird.pnl),
      'totales con entradas raras producen NaN/Infinity');
    return 'openedAt s→ms y cash negativo saneado · sin NaN en entradas raras';
  });

  /* ============================================================
   * 5.18 Marca del último toque del precio de compra (SPEC §28)
   * ============================================================ */
  const touchCandles = (function () {
    const baseT = 1796000000; // fijo: determinista
    return {
      baseT: baseT,
      list: [
        { t: baseT, o: 100, h: 110, l: 95, c: 105, v: 10 },
        { t: baseT + 3600, o: 105, h: 115, l: 100, c: 110, v: 12 },
        { t: baseT + 7200, o: 110, h: 120, l: 104, c: 112, v: 8 },
        { t: baseT + 10800, o: 112, h: 118, l: 106, c: 109, v: 9 },
        { t: baseT + 14400, o: 109, h: 111, l: 100, c: 101, v: 7 }
      ]
    };
  })();

  function findTouchRow(out, id) {
    if (!Array.isArray(out)) return null;
    return out.filter(function (x) { return x && (x.positionId === id || x.id === id); })[0] || null;
  }

  await test('app: computeLastTouches elige la vela más reciente que toca el precio', function () {
    const App = win.IV.App;
    assert(App && typeof App.computeLastTouches === 'function', 'IV.App.computeLastTouches no existe (SPEC §28)');
    const baseT = touchCandles.baseT;
    const lines = [
      { positionId: 'l1', symbolId: 'BTCUSDT', t: baseT + 5000, price: 106, label: 'Compra 1 @ 106' },
      { positionId: 'l2', symbolId: 'BTCUSDT', t: baseT + 10000, price: 118, label: 'Compra 2 @ 118' },
      { positionId: 'l3', symbolId: 'BTCUSDT', t: baseT + 6000, price: 120, label: 'Compra 3 @ 120' },
      { positionId: 'l4', symbolId: 'BTCUSDT', t: baseT, price: 95, label: 'Compra 4 @ 95' }
    ];
    const snapshot = JSON.stringify(lines);
    const out = App.computeLastTouches(lines, touchCandles.list);
    assertArray(out, 'computeLastTouches() debe devolver un array de líneas');
    assert(out.length === 4, 'computeLastTouches() debería devolver 4 líneas (' + out.length + ')');
    const r1 = findTouchRow(out, 'l1');
    assert(r1, 'computeLastTouches() no devuelve la línea l1');
    // precio 106: la vela más reciente con t>=baseT+5000 y [l,h]∋106 es baseT+14400 ([100,111]).
    assert(r1.lastTouchT === baseT + 14400, 'lastTouchT de l1 != ' + (baseT + 14400) + ' (' + describe(r1.lastTouchT) + ')');
    assert(typeof r1.lastTouchLabel === 'string' && r1.lastTouchLabel.length > 0,
      'lastTouchLabel de l1 vacío (' + describe(r1.lastTouchLabel) + ')');
    assert(/\d/.test(r1.lastTouchLabel), 'lastTouchLabel de l1 no contiene día/mes: ' + r1.lastTouchLabel);
    const r2 = findTouchRow(out, 'l2');
    assert(r2, 'computeLastTouches() no devuelve la línea l2');
    // precio 118 = high exacto de la vela baseT+10800; la siguiente (high 111) ya no lo toca.
    assert(r2.lastTouchT === baseT + 10800, 'lastTouchT de l2 != ' + (baseT + 10800) + ' (' + describe(r2.lastTouchT) + ')');
    assert(r2.lastTouchLabel && r2.lastTouchLabel.length > 0, 'lastTouchLabel de l2 vacío');
    const r3 = findTouchRow(out, 'l3');
    assert(r3, 'computeLastTouches() no devuelve la línea l3');
    // precio 120 = high exacto de la vela baseT+7200.
    assert(r3.lastTouchT === baseT + 7200, 'lastTouchT de l3 != ' + (baseT + 7200) + ' (' + describe(r3.lastTouchT) + ')');
    const r4 = findTouchRow(out, 'l4');
    assert(r4, 'computeLastTouches() no devuelve la línea l4');
    // precio 95 = low exacto de la primera vela (t = línea).
    assert(r4.lastTouchT === baseT, 'lastTouchT de l4 != ' + baseT + ' (' + describe(r4.lastTouchT) + ')');
    assert(JSON.stringify(lines) === snapshot, 'computeLastTouches() no es puro: mutó las líneas de entrada');
    return 'l1→' + fmtSeconds(baseT + 14400) + ' · l2→' + fmtSeconds(baseT + 10800) +
      ' · l3→' + fmtSeconds(baseT + 7200) + ' · l4→' + fmtSeconds(baseT);
  });

  await test('app: computeLastTouches sin coincidencia y con velas malformadas', function () {
    const App = win.IV.App;
    assert(typeof App.computeLastTouches === 'function', 'IV.App.computeLastTouches no existe (SPEC §28)');
    const baseT = touchCandles.baseT;
    const lines = [
      { positionId: 'none', symbolId: 'BTCUSDT', t: baseT, price: 1000, label: 'sin toque' },
      { positionId: 'future', symbolId: 'BTCUSDT', t: baseT + 9999999, price: 106, label: 'futuro' },
      { positionId: 'ok', symbolId: 'BTCUSDT', t: baseT + 5000, price: 106, label: 'ok' }
    ];
    const out = App.computeLastTouches(lines, touchCandles.list);
    assertArray(out, 'computeLastTouches()');
    const rNone = findTouchRow(out, 'none');
    assert(rNone, 'falta la línea "none" en el resultado');
    assert(rNone.lastTouchT === null || rNone.lastTouchT === undefined,
      'sin coincidencia no debe añadir lastTouchT (' + describe(rNone.lastTouchT) + ')');
    assert(!rNone.lastTouchLabel, 'sin coincidencia no debe añadir lastTouchLabel (' + describe(rNone.lastTouchLabel) + ')');
    const rFuture = findTouchRow(out, 'future');
    assert(rFuture, 'falta la línea "future"');
    assert(rFuture.lastTouchT === null || rFuture.lastTouchT === undefined,
      'línea posterior a todas las velas no debe tener lastTouchT (' + describe(rFuture.lastTouchT) + ')');
    const rOk = findTouchRow(out, 'ok');
    assert(rOk && rOk.lastTouchT === baseT + 14400, 'la línea válida no se resolvió bien');
    const dirty = [null, undefined, {}, { t: 'x', o: 1, h: 2, l: 0, c: 1, v: 0 },
      { t: baseT + 20000, h: 5, l: 1 }, { t: baseT + 21000, o: 1, h: 2, l: 9, c: 1, v: 0 }]
      .concat(touchCandles.list);
    let threw = null;
    let outDirty = null;
    try { outDirty = App.computeLastTouches([{ positionId: 'dirty', symbolId: 'BTCUSDT', t: baseT + 5000, price: 106 }], dirty); } catch (e) { threw = e; }
    assert(!threw, 'computeLastTouches() lanzó con velas malformadas: ' + (threw && threw.message));
    assertArray(outDirty, 'computeLastTouches() con velas malformadas');
    const rDirty = findTouchRow(outDirty, 'dirty');
    assert(rDirty && rDirty.lastTouchT === baseT + 14400,
      'las velas malformadas alteraron el resultado (' + describe(rDirty && rDirty.lastTouchT) + ')');
    return 'sin coincidencia → sin lastTouchT · malformadas ignoradas';
  });

  await test('drawings: syncPositionRays conserva lastTouchT/lastTouchLabel y los elimina si no vienen', function () {
    const D = IV('Drawings');
    assert(typeof D.syncPositionRays === 'function', 'IV.Drawings.syncPositionRays no existe');
    const candles = win.IV.App.getContext().getCandles();
    assertArray(candles, 'ctx.getCandles()');
    const vis = chart.getVisible();
    const mid = Math.max(0, Math.min(candles.length - 1, Math.floor((vis.from + vis.to) / 2)));
    const touchT = candles[mid].t;
    const lastTouchLabel = '03 dic';
    const price = round(candles[mid].c);
    const t0 = candles[Math.max(0, mid - 50)].t;
    const baseEntry = { positionId: 'p_touch', symbolId: 'BTCUSDT', t: t0, price: price, label: 'Compra 0,5 @ ' + price };
    const withTouch = Object.assign({}, baseEntry, { lastTouchT: touchT, lastTouchLabel: lastTouchLabel });
    const bus = win.IV.util.bus;
    let events = 0;
    const off = bus.on('drawings:changed', function () { events++; });
    try {
      const created = D.syncPositionRays([withTouch]);
      assert(created && created.created >= 1, 'syncPositionRays no creó el rayo (created=' + describe(created && created.created) + ')');
      let ray = D.getDrawings().filter(function (d) { return d && d.source === 'position' && d.positionId === 'p_touch'; })[0];
      assert(ray, 'no se encontró el rayo de posición p_touch');
      assert(ray.lastTouchT === touchT, 'el rayo no conserva lastTouchT (' + describe(ray.lastTouchT) + ' != ' + touchT + ')');
      assert(ray.lastTouchLabel === lastTouchLabel, 'el rayo no conserva lastTouchLabel (' + describe(ray.lastTouchLabel) + ')');
      const dump = JSON.stringify(D.exportData());
      assert(dump.indexOf('"lastTouchT":' + touchT) >= 0, 'exportData() no conserva lastTouchT');
      assert(dump.indexOf(lastTouchLabel) >= 0, 'exportData() no conserva lastTouchLabel');
      assert(events >= 1, 'drawings:changed no se emitió al crear el rayo');
      assert(D.setNote(ray.id, 'nota del último toque') === true, 'setNote sobre el rayo falló');
      // Segunda llamada sin lastTouchT/label: deben eliminarse del rayo y conservar la nota.
      const without = D.syncPositionRays([baseEntry]);
      assert(without && without.updated >= 1, 'syncPositionRays sin lastTouch no actualizó (updated=' + describe(without && without.updated) + ')');
      ray = D.getDrawings().filter(function (d) { return d && d.source === 'position' && d.positionId === 'p_touch'; })[0];
      assert(ray, 'el rayo desapareció al actualizar sin lastTouch');
      assert(ray.lastTouchT === null || ray.lastTouchT === undefined,
        'lastTouchT no se eliminó al no venir (' + describe(ray.lastTouchT) + ')');
      assert(!ray.lastTouchLabel, 'lastTouchLabel no se eliminó al no venir (' + describe(ray.lastTouchLabel) + ')');
      const note = D.getNotes().filter(function (n) { return n && n.drawingId === ray.id; })[0];
      assert(note, 'la actualización sin lastTouch borró la nota asociada');
      // Tercera llamada con otro lastTouchT: se vuelve a guardar.
      const newTouchT = candles[Math.max(0, mid - 5)].t;
      const updated = D.syncPositionRays([Object.assign({}, baseEntry, { lastTouchT: newTouchT, lastTouchLabel: '02 dic' })]);
      assert(updated && updated.updated >= 1, 'syncPositionRays no actualizó con nuevo lastTouchT');
      ray = D.getDrawings().filter(function (d) { return d && d.source === 'position' && d.positionId === 'p_touch'; })[0];
      assert(ray.lastTouchT === newTouchT, 'lastTouchT no se re-guardó (' + describe(ray.lastTouchT) + ')');
      assert(ray.lastTouchLabel === '02 dic', 'lastTouchLabel no se re-guardó (' + describe(ray.lastTouchLabel) + ')');
      assert(events >= 4, 'drawings:changed insuficientes (' + events + ')');
      // SPEC §28/§7: xForTime(lastTouchT) finito y dentro del plot para la vela elegida.
      const x = chart.xForTime(newTouchT);
      assertFinite(x, 'chart.xForTime(lastTouchT)');
      const g = chart.geometry();
      assert(x >= g.plot.x - 1 && x <= g.plot.x + g.plot.w + 1,
        'xForTime(lastTouchT) fuera del plot (' + x + ' vs ' + g.plot.x + '…' + (g.plot.x + g.plot.w) + ')');
    } finally {
      off();
      try { D.syncPositionRays([]); } catch (_) { /* limpieza best-effort */ }
    }
    return 'lastTouchT/label creados, eliminados al no venir y re-guardados · ' + events + ' eventos';
  });

  /* ============================================================
   * 5.19 Coinbase (SPEC §30) e IA gratuita / buscador de modelos (§29)
   * ============================================================ */
  await test('market: config Coinbase aceptada, catálogo y degradación offline', async function () {
    const Market = IV('Market');
    assert(Market && typeof Market.init === 'function', 'IV.Market.init no existe');
    const prev = Market.getConfig();
    try {
      let threw = null;
      try {
        Market.init({
          cryptoSource: 'coinbase',
          stockProvider: 'coinbase',
          corsProxies: ['https://proxy.example/raw?url={url}']
        });
      } catch (e) { threw = e; }
      assert(!threw, 'Market.init({coinbase}) lanzó: ' + (threw && threw.message));
      const cfg = Market.getConfig();
      assert(cfg.cryptoSource === 'coinbase', 'getConfig().cryptoSource != "coinbase" (' + describe(cfg.cryptoSource) + ')');
      assert(cfg.stockProvider === 'coinbase', 'getConfig().stockProvider != "coinbase" (' + describe(cfg.stockProvider) + ')');
      assertArray(cfg.corsProxies, 'getConfig().corsProxies');
      assert(cfg.corsProxies.length >= 1, 'corsProxies no se aplicó');
      Market.init({ cryptoSource: 'bogus', stockProvider: 'bogus' });
      const cfg2 = Market.getConfig();
      assert(['auto', 'binance', 'coinbase'].indexOf(cfg2.cryptoSource) >= 0,
        'cryptoSource inválido no saneado: ' + describe(cfg2.cryptoSource));
      assert(cfg2.stockProvider !== 'bogus', 'stockProvider inválido no saneado: ' + describe(cfg2.stockProvider));
      const btc = Market.byId('BTCUSDT');
      assert(btc && btc.sources && typeof btc.sources.coinbase === 'string' && btc.sources.coinbase.length > 0,
        'el spec BTCUSDT no tiene sources.coinbase');
      assert(/^BTC-(USD|USDC)$/.test(btc.sources.coinbase),
        'mapeo BTCUSDT→Coinbase inesperado: ' + btc.sources.coinbase);
      const aapl = Market.byId('AAPL');
      assert(aapl && aapl.sources && typeof aapl.sources.coinbase === 'string' && aapl.sources.coinbase.length > 0,
        'el spec AAPL no tiene sources.coinbase');
      assert(/^AAPL-(USD|USDC)$/i.test(aapl.sources.coinbase),
        'mapeo AAPL→Coinbase inesperado: ' + aapl.sources.coinbase);
      const status = Market.getStatus();
      assert(status && typeof status === 'object', 'getStatus() no devuelve objeto');
      assert(status.crypto && typeof status.crypto === 'object', 'getStatus().crypto ausente');
      assert(status.stocks && typeof status.stocks === 'object', 'getStatus().stocks ausente');
      Market.init({ cryptoSource: 'coinbase' });
      const res = await withTimeout(Market.candles('BTCUSDT', '1h', { force: true }), 8000, 'candles Coinbase offline timeout');
      assert(res && Array.isArray(res.candles), 'candles con Coinbase offline no devuelve velas');
      assert(res.candles.length > 100, 'pocas velas con cryptoSource coinbase (' + res.candles.length + ')');
      assert(res.demo === true, 'offline con Coinbase debería degradar a demo (demo=' + String(res.demo) + ')');
      return 'config OK · BTC→' + btc.sources.coinbase + ' · AAPL→' + aapl.sources.coinbase +
        ' · offline demo=' + res.candles.length + ' velas';
    } finally {
      try { Market.init(prev); } catch (_) { /* restauración best-effort */ }
    }
  });

  await test('market: helpers puros Coinbase (parseo DESC→ASC, mapeo y agregación)', function () {
    const Market = IV('Market');
    const internal = Market._internal;
    assert(internal && typeof internal === 'object', 'IV.Market._internal no existe');
    ['parseCoinbaseCandles', 'coinbaseProductId', 'parseCoinbaseAdvancedCandles', 'parseCoinbaseProduct'].forEach(function (fn) {
      assert(typeof internal[fn] === 'function', 'Market._internal.' + fn + ' no es función');
    });
    // 1) Velas Exchange: [t, low, high, open, close, volume] en orden DESC → ASC.
    const rows = [
      [1796000000, 100, 110, 105, 108, 12],
      [1795996400, 95, 108, 100, 105, 10],
      [1795992800, 90, 102, 96, 100, 8],
      [null],
      [1, 2],
      ['x', 1, 2, 3, 4, 5]
    ];
    const candles = internal.parseCoinbaseCandles(rows);
    assertArray(candles, 'parseCoinbaseCandles()');
    assert(candles.length === 3, 'parseCoinbaseCandles() debería ignorar filas malformadas y devolver 3 (' + candles.length + ')');
    assert(candles[0].t === 1795992800 && candles[2].t === 1796000000,
      'velas Coinbase no ordenadas ASC (' + candles[0].t + '…' + candles[2].t + ')');
    const last = candles[2];
    assert(last.o === 105 && last.h === 110 && last.l === 100 && last.c === 108 && last.v === 12,
      'mapeo OHLCV Coinbase incorrecto: ' + JSON.stringify(last));
    // 2) Mapeo de productos.
    assert(internal.coinbaseProductId('BTCUSDT') === 'BTC-USD', 'BTCUSDT → ' + internal.coinbaseProductId('BTCUSDT'));
    assert(internal.coinbaseProductId('ETHUSDC') === 'ETH-USDC', 'ETHUSDC → ' + internal.coinbaseProductId('ETHUSDC'));
    assert(internal.coinbaseProductId('BTC-USD') === 'BTC-USD', 'BTC-USD no se respeta');
    assert(internal.coinbaseProductId('AAPL') === 'AAPL-USD', 'AAPL → ' + internal.coinbaseProductId('AAPL'));
    // 3) Velas Advanced: [{start, low, high, open, close, volume}] DESC → ASC.
    const adv = internal.parseCoinbaseAdvancedCandles([
      { start: 1796000000, low: 100, high: 110, open: 105, close: 108, volume: 12 },
      { start: 1795996400, low: 95, high: 108, open: 100, close: 105, volume: 10 }
    ]);
    assertArray(adv, 'parseCoinbaseAdvancedCandles()');
    assert(adv.length === 2 && adv[0].t === 1795996400 && adv[1].t === 1796000000, 'Advanced DESC→ASC incorrecto');
    assert(adv[1].o === 105 && adv[1].c === 108, 'mapeo OHLC Advanced incorrecto');
    // 4) Producto Advanced → cotización normalizada.
    const prod = internal.parseCoinbaseProduct({
      price: '110', price_percentage_change_24h: '10',
      high_24h: '120', low_24h: '100', volume_24h: '5000'
    });
    assert(prod && typeof prod === 'object', 'parseCoinbaseProduct() devolvió ' + describe(prod));
    assert(prod.price === 110 && prod.changePct === 10, 'parseCoinbaseProduct price/pct incorrectos');
    assert(Math.abs(prod.change - 10) < 1e-9, 'parseCoinbaseProduct change != 10 (' + prod.change + ')');
    assert(prod.high === 120 && prod.low === 100 && prod.volume === 5000, 'parseCoinbaseProduct high/low/volume incorrectos');
    // 5) Agregación 4h desde 1h (bucket y factor) y 1w desde 1d.
    const aggFn = internal.aggregateCandlesByBucket;
    const aggFactor = internal.aggregateCandles;
    assert(typeof aggFn === 'function' && typeof aggFactor === 'function', 'helpers de agregación no expuestos');
    const start = 1795996800; // alineado a 4h
    const hourly = [];
    for (let i = 0; i < 8; i++) {
      hourly.push({ t: start + i * 3600, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 10 + i });
    }
    const h4 = aggFn(hourly, 4 * 3600, 10);
    assertArray(h4, 'aggregateCandlesByBucket(4h)');
    assert(h4.length === 2, 'agregación 4h: ' + h4.length + ' velas (esperadas 2)');
    assert(h4[0].t === start, 'agregación 4h: t del primer bucket incorrecto');
    assert(h4[0].h === 105 && h4[0].l === 99 && h4[0].o === 100 && h4[0].c === 104, 'agregación 4h: OHLC incorrectos');
    assert(h4[0].v === 10 + 11 + 12 + 13, 'agregación 4h: volumen incorrecto (' + h4[0].v + ')');
    const h4f = aggFactor(hourly, 4);
    assertArray(h4f, 'aggregateCandles(horas, factor 4)');
    assert(h4f.length === 2 && h4f[0].h === 105, 'agregación por factor 4 incorrecta (' + h4f.length + ')');
    const dayStart = 1795651200; // lunes alineado a semana
    const daily = [];
    for (let i = 0; i < 14; i++) {
      daily.push({ t: dayStart + i * 86400, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 1 });
    }
    const w1 = aggFn(daily, 7 * 86400, 10);
    assertArray(w1, 'aggregateCandlesByBucket(1w)');
    assert(w1.length === 2, 'agregación 1w: ' + w1.length + ' velas (esperadas 2)');
    assert(w1[0].h === 107 && w1[0].l === 99 && Math.abs(w1[0].v - 7) < 1e-9, 'agregación 1w: OHLCV incorrectos');
    const limited = aggFn(hourly, 3600, 2);
    assert(limited.length === 2 && limited[1].t === start + 7 * 3600, 'límite de agregación no devuelve las últimas velas');
    assert(internal.medianStepSec(hourly) === 3600, 'medianStepSec no detecta el paso de 1h');
    return 'DESC→ASC + mapeo + agregación 4h (2) y 1w (2) OK';
  });

  await test('ai: PROVIDERS incluye Pollinations gratis, sin clave y con modelo "openai"', function () {
    const AI = IV('AI');
    assert(AI && Array.isArray(AI.PROVIDERS), 'IV.AI.PROVIDERS no es un array');
    const pol = AI.PROVIDERS.filter(function (p) { return p && p.id === 'pollinations'; })[0];
    assert(pol, 'IV.AI.PROVIDERS no incluye el proveedor pollinations');
    assert(pol.noKey === true, 'pollinations.noKey != true (' + describe(pol.noKey) + ')');
    assert(pol.tier === 'free', 'pollinations.tier != "free" (' + describe(pol.tier) + ')');
    assert(pol.model === 'openai', 'pollinations.model != "openai" (' + describe(pol.model) + ')');
    assert(typeof AI.listModels === 'function', 'IV.AI.listModels no es función');
    const internal = AI._internal || {};
    assert(typeof internal.normalizeOpenRouterModels === 'function', 'AI._internal.normalizeOpenRouterModels no existe');
    assert(typeof internal.normalizePollinationsModels === 'function', 'AI._internal.normalizePollinationsModels no existe');
    assert(typeof internal.clearModelCache === 'function', 'AI._internal.clearModelCache no existe');
    return 'pollinations free/noKey/model=openai + listModels + normalizadores';
  });

  await test('ai: normalizeOpenRouterModels filtra texto, detecta gratis y ordena gratis→barato', function () {
    const AI = IV('AI');
    const norm = AI._internal.normalizeOpenRouterModels;
    const payload = { data: [
      { id: 'deepseek/deepseek-chat-v3-0324:free', name: 'DeepSeek V3 free', context_length: 64000, pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', context_length: 128000, pricing: { prompt: '0.00000015', completion: '0.0000006' } },
      { id: 'anthropic/claude-3.5-haiku', name: 'Claude 3.5 Haiku', context_length: 200000, pricing: { prompt: '0.0000008', completion: '0.000004' } },
      { id: 'openai/text-embedding-3-small', name: 'Embedding', pricing: { prompt: '0.00000002', completion: '0' } },
      { id: 'some/flux-image', name: 'Flux', architecture: { output_modalities: ['image'] }, pricing: { prompt: '0.000001', completion: '0.000002' } }
    ] };
    const models = norm(payload);
    assertArray(models, 'normalizeOpenRouterModels()');
    const ids = models.map(function (m) { return m.id; });
    assert(models.length === 3, 'debería devolver 3 modelos de texto (' + models.length + '): ' + ids.join(', '));
    assert(models[0].free === true, 'el primer modelo no es gratis (' + ids[0] + ')');
    assert(models[0].pricePer1M === 0, 'gratis con pricePer1M != 0 (' + models[0].pricePer1M + ')');
    assert(ids.indexOf('deepseek/deepseek-chat-v3-0324:free') >= 0, 'falta el modelo :free del payload');
    assert(ids.indexOf('openai/text-embedding-3-small') < 0, 'no debe incluir embeddings');
    assert(ids.indexOf('some/flux-image') < 0, 'no debe incluir modelos sin salida de texto');
    const paid = models.filter(function (m) { return !m.free; });
    assert(paid.length === 2, 'debería haber 2 modelos de pago (' + paid.length + ')');
    paid.forEach(function (m) {
      assertFinite(m.pricePer1M, 'pricePer1M de ' + m.id);
      assert(typeof m.provider === 'string' && m.provider.length > 0, 'provider vacío en ' + m.id);
    });
    assert(paid[0].id === 'openai/gpt-4o-mini', 'orden de pago incorrecto: ' + paid[0].id);
    assert(paid[0].pricePer1M < paid[1].pricePer1M,
      'orden por precio incorrecto (' + paid[0].pricePer1M + ' !< ' + paid[1].pricePer1M + ')');
    assert(Math.abs(paid[0].pricePer1M - 0.75) < 1e-6, 'pricePer1M de gpt-4o-mini != 0.75 (' + paid[0].pricePer1M + ')');
    return 'free primero · gpt-4o-mini 0.75 $/1M · embeddings/imagen excluidos';
  });

  await test('ai: normalizePollinationsModels devuelve modelos gratuitos y alias', function () {
    const norm = IV('AI')._internal.normalizePollinationsModels;
    const payload = [
      { name: 'openai', description: 'OpenAI GPT', context_length: 128000, aliases: ['gpt-4o-mini', 'openai-fast'] },
      { name: 'mistral', description: 'Mistral' },
      { name: 'flux', description: 'Image generator', output_modalities: ['image'] }
    ];
    const models = norm(payload);
    assertArray(models, 'normalizePollinationsModels()');
    const ids = models.map(function (m) { return m.id; });
    assert(ids.indexOf('openai') >= 0, 'falta "openai"');
    assert(ids.indexOf('gpt-4o-mini') >= 0, 'falta el alias gpt-4o-mini');
    assert(ids.indexOf('mistral') >= 0, 'falta "mistral"');
    assert(ids.indexOf('flux') < 0, 'no debe incluir modelos sin salida de texto (flux)');
    models.forEach(function (m) {
      assert(m.free === true, m.id + ': free != true');
      assert(m.pricePer1M === 0, m.id + ': pricePer1M != 0');
      assert(m.provider === 'pollinations', m.id + ': provider != pollinations');
      assert(typeof m.name === 'string' && m.name.length > 0, m.id + ': name vacío');
    });
    return models.length + ' modelos Pollinations gratis (incluye alias)';
  });

  await test('ai: listModels("openrouter") con fetch simulado y caché', async function () {
    const AI = IV('AI');
    const internal = AI._internal;
    assert(typeof internal.listModels === 'function', 'listModels interno no disponible');
    internal.clearModelCache();
    const payload = { data: [
      { id: 'deepseek/deepseek-chat-v3-0324:free', name: 'DeepSeek free', pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', pricing: { prompt: '0.00000015', completion: '0.0000006' } },
      { id: 'anthropic/claude-3.5-haiku', name: 'Claude', pricing: { prompt: '0.0000008', completion: '0.000004' } }
    ] };
    let calls = 0;
    const fakeFetch = function (url) {
      calls++;
      assert(String(url).indexOf('openrouter.ai/api/v1/models') >= 0, 'URL de modelos inesperada: ' + url);
      return Promise.resolve({
        ok: true, status: 200,
        text: function () { return Promise.resolve(JSON.stringify(payload)); }
      });
    };
    const cfg = { provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', model: '' };
    const r1 = await withTimeout(internal.listModels('openrouter', cfg, { force: true, fetchImpl: fakeFetch, timeoutMs: 3000 }), 8000, 'listModels openrouter timeout');
    assert(r1 && r1.ok === true, 'listModels falló: ' + describe(r1 && r1.error));
    assertArray(r1.models, 'listModels.models');
    assert(r1.models.length === 3, 'listModels devolvió ' + r1.models.length + ' modelos');
    assert(r1.cached === false, 'la primera llamada no debe ser cached');
    assert(r1.source === 'openrouter', 'source != "openrouter" (' + describe(r1.source) + ')');
    assert(calls === 1, 'fetch no se llamó exactamente una vez (' + calls + ')');
    const r2 = await withTimeout(internal.listModels('openrouter', cfg, { fetchImpl: fakeFetch, timeoutMs: 3000 }), 8000, 'listModels cache timeout');
    assert(r2.ok === true && r2.cached === true, 'la segunda llamada no usó caché (cached=' + describe(r2.cached) + ')');
    assert(calls === 1, 'la caché volvió a llamar a fetch (' + calls + ')');
    const r3 = await withTimeout(internal.listModels('openrouter', cfg, { force: true, fetchImpl: fakeFetch, timeoutMs: 3000 }), 8000, 'listModels force timeout');
    assert(r3.ok === true && r3.cached === false, 'force no refrescó (cached=' + describe(r3.cached) + ')');
    assert(calls === 2, 'force no volvió a llamar a fetch (' + calls + ')');
    internal.clearModelCache();
    return '3 modelos · cached=true en 2ª llamada · force recarga (fetch=' + calls + ')';
  });

  await test('ai: auto-fallback OpenRouter 404 → catálogo → reintento con texto', async function () {
    const AI = IV('AI');
    const internal = AI._internal;
    assert(typeof internal.requestLLM === 'function', 'requestLLM interno no disponible');
    internal.clearModelCache();
    const freeModel = 'deepseek/deepseek-chat-v3-0324:free';
    const modelsPayload = { data: [
      { id: freeModel, name: 'DeepSeek free', pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', pricing: { prompt: '0.00000015', completion: '0.0000006' } }
    ] };
    const calls = [];
    const fakeFetch = function (url, options) {
      const u = String(url);
      calls.push({ url: u, method: options && options.method });
      if (u.indexOf('/models') >= 0) {
        return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(JSON.stringify(modelsPayload)); } });
      }
      const chatCalls = calls.filter(function (c) { return c.url.indexOf('/chat/completions') >= 0; }).length;
      if (chatCalls === 1) {
        return Promise.resolve({ ok: false, status: 404, text: function () { return Promise.resolve('{"error":{"message":"model not found"}}'); } });
      }
      const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'Hola desde el modelo gratuito.' } }] }) + '\n\ndata: [DONE]\n';
      return Promise.resolve({ ok: true, status: 200, text: function () { return Promise.resolve(sse); } });
    };
    const cfg = {
      provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-smoke-test',
      model: 'modelo/inexistente-xyz', temperature: 0.4, maxTokens: 100
    };
    let deltas = '';
    const res = await withTimeout(internal.requestLLM({
      config: cfg,
      messages: [{ role: 'user', content: 'Hola' }],
      onDelta: function (piece) { deltas += piece; },
      fetchImpl: fakeFetch,
      timeoutMs: 5000
    }), 10000, 'requestLLM fallback timeout');
    assert(res && typeof res.text === 'string' && res.text.length > 0, 'el fallback no produjo texto: ' + describe(res && res.text));
    assert(res.text.indexOf('Hola desde el modelo gratuito') >= 0, 'texto inesperado del reintento: ' + res.text);
    assert(res.model === freeModel, 'model usado != fallback gratis (' + describe(res.model) + ')');
    assert(res.provider === 'openrouter', 'provider != "openrouter"');
    assert(deltas.indexOf('Hola desde el modelo gratuito') >= 0, 'onDelta no emitió el texto');
    const chatCalls = calls.filter(function (c) { return c.url.indexOf('/chat/completions') >= 0; });
    const modelCalls = calls.filter(function (c) { return c.url.indexOf('/models') >= 0; });
    assert(chatCalls.length === 2, 'se esperaban 2 peticiones de chat (404 + retry), hubo ' + chatCalls.length);
    assert(modelCalls.length === 1, 'se esperaba 1 consulta al catálogo, hubo ' + modelCalls.length);
    internal.clearModelCache();
    return '404 → catálogo (' + freeModel + ') → 200 · ' + res.text.length + ' chars';
  });

  await test('ui: Ajustes IA con Pollinations «sin clave» y #btnModelBrowser', function () {
    const App = win.IV.App;
    if (typeof App.openTab === 'function') App.openTab('settings');
    const host = doc.getElementById('tab-settings');
    assert(host, '#tab-settings no existe');
    const text = host.textContent || '';
    assert(/pollinations/i.test(text), 'Ajustes no menciona Pollinations');
    assert(/sin\s+clave|gratis\s+sin/i.test(text), 'Ajustes no indica que Pollinations es gratis sin clave');
    const browserBtn = doc.getElementById('btnModelBrowser');
    assert(browserBtn, '#btnModelBrowser no existe (SPEC §29.3)');
    assert(host.contains(browserBtn), '#btnModelBrowser no está dentro de Ajustes');
    const freeBtn = doc.getElementById('btnFreeAi');
    assert(freeBtn, '#btnFreeAi (tarjeta Pollinations) no existe');
    if (typeof App.openTab === 'function') App.openTab('ai');
    return 'Pollinations sin clave + #btnFreeAi + #btnModelBrowser en Ajustes';
  });

  await test('ui: Ajustes de mercado con #cryptoSel y opción Coinbase', function () {
    const App = win.IV.App;
    if (typeof App.openTab === 'function') App.openTab('settings');
    const sel = doc.getElementById('cryptoSel');
    assert(sel, '#cryptoSel no existe (SPEC §30.2)');
    const options = sel.querySelectorAll('option');
    assert(options.length >= 3, '#cryptoSel tiene ' + options.length + ' opciones (esperadas ≥3)');
    const values = [];
    options.forEach(function (o) {
      const attr = typeof o.getAttribute === 'function' ? o.getAttribute('value') : null;
      values.push(String(attr !== null && attr !== undefined ? attr : (o.value || '')));
    });
    assert(values.indexOf('coinbase') >= 0, '#cryptoSel no tiene la opción "coinbase" (' + values.join(',') + ')');
    assert(values.indexOf('binance') >= 0, '#cryptoSel no tiene la opción "binance" (' + values.join(',') + ')');
    const host = doc.getElementById('tab-settings');
    const text = host.textContent || '';
    assert(/coinbase/i.test(text), 'Ajustes no menciona Coinbase');
    assert(/coinbase[^]*acciones/i.test(text), 'Ajustes no describe Coinbase para acciones');
    if (typeof App.openTab === 'function') App.openTab('ai');
    return 'cryptoSel opciones: ' + values.join(',');
  });

  /* ============================================================
   * 5.20 Parseo fraccionario de cartera y chat IA (SPEC §31–§32)
   * ============================================================ */
  await test('portfolio calc: toNum acepta formatos es/en y fracciones', function () {
    const calc = IV('Portfolio').calc;
    assert(typeof calc.toNum === 'function', 'Portfolio.calc.toNum no existe');
    const cases = [
      ['49.000', 49000], ['49,000', 49000],
      ['1.234,56', 1234.56], ['1,234.56', 1234.56],
      ['.00005', 0.00005], ['0,00005', 0.00005],
      ['0.001', 0.001], ['0,001', 0.001],
      ['49000.5', 49000.5], ['0', 0], ['0,5', 0.5], ['-49.000', -49000]
    ];
    cases.forEach(function (pair) {
      const got = calc.toNum(pair[0]);
      assertFinite(got, 'toNum("' + pair[0] + '")');
      const expected = pair[1];
      assert(Math.abs(got - expected) <= Math.max(Math.abs(expected) * 1e-12, 1e-12),
        'toNum("' + pair[0] + '") = ' + got + ' (esperado ' + expected + ')');
    });
    ['', '   ', 'abc', '1,2,3', '1.2.3', '--1'].forEach(function (bad) {
      assert(isNaN(calc.toNum(bad)), 'toNum("' + bad + '") debería ser NaN (' + calc.toNum(bad) + ')');
    });
    assert(isNaN(calc.toNum(NaN)), 'toNum(NaN) debería ser NaN');
    assert(isNaN(calc.toNum(Infinity)), 'toNum(Infinity) debería ser NaN');
    assert(isNaN(calc.toNum(null)), 'toNum(null) debería ser NaN');
    assert(calc.toNum(12.5) === 12.5, 'toNum(numérico) debe devolver el número tal cual');
    return '12 formatos válidos y 9 inválidos verificados';
  });

  await test('portfolio calc: fracción qty 0.00005 @ 49000 y precio 42000', function () {
    const calc = IV('Portfolio').calc;
    const pos = { id: 'frac', symbolId: 'BTCUSDT', qty: 0.00005, avgPrice: 49000 };
    const row = calc.positionMetrics(pos, { price: 42000 });
    assertFinite(row.value, 'value');
    assert(Math.abs(row.value - 2.1) < 1e-9, 'value != 2.1 (' + row.value + ')');
    assert(Math.abs(row.invested - 2.45) < 1e-9, 'invested != 2.45 (' + row.invested + ')');
    assert(Math.abs(row.pnl - (-0.35)) < 1e-9, 'pnl != -0.35 (' + row.pnl + ')');
    assert(row.pnl < 0, 'pnl debería ser negativo con precio 42000 < 49000 (' + row.pnl + ')');
    const expectedPct = ((42000 - 49000) / 49000) * 100;
    assert(Math.abs(row.pnlPct - expectedPct) < 1e-9, 'pnlPct != ' + expectedPct + ' (' + row.pnlPct + ')');
    assert(row.pnlPct < 0, 'pnlPct debería ser negativo (' + row.pnlPct + ')');
    const tot = calc.totals([pos], { BTCUSDT: { price: 42000 } });
    assert(Math.abs(tot.marketValue - 2.1) < 1e-9 && Math.abs(tot.invested - 2.45) < 1e-9,
      'totales fraccionarios incorrectos (' + tot.marketValue + '/' + tot.invested + ')');
    assert(Math.abs(tot.pnl - (-0.35)) < 1e-9, 'total pnl != -0.35 (' + tot.pnl + ')');
    const sanitized = calc.sanitizePosition({
      id: 'frac2', symbolId: 'BTCUSDT', qty: '0,00005', avgPrice: '49.000', showEntryRay: true
    });
    assert(sanitized, 'sanitizePosition con fracción/localizado devolvió null');
    assert(Math.abs(sanitized.qty - 0.00005) < 1e-12, 'qty sanitizada != 0.00005 (' + sanitized.qty + ')');
    assert(Math.abs(sanitized.avgPrice - 49000) < 1e-9, 'avgPrice sanitizado != 49000 (' + sanitized.avgPrice + ')');
    const lines = calc.buildEntryLines([sanitized], { BTCUSDT: { price: 42000 } }, 'BTCUSDT');
    assertArray(lines, 'buildEntryLines()');
    assert(lines.length === 1, 'buildEntryLines() devolvió ' + lines.length + ' líneas');
    assert(lines[0].price === 49000, 'entryLine.price != 49000 (' + describe(lines[0].price) + ')');
    assert(Math.abs(lines[0].qty - 0.00005) < 1e-12, 'entryLine.qty != 0.00005 (' + lines[0].qty + ')');
    assert(typeof lines[0].label === 'string' && /0[.,]00005/.test(lines[0].label),
      'la etiqueta no contiene la cantidad fraccionaria: ' + lines[0].label);
    const label = calc.entryLabel(sanitized);
    assert(/0[.,]00005/.test(label), 'entryLabel no incluye la cantidad: ' + label);
    return 'pnl=' + row.pnl + ' · pnlPct=' + round(row.pnlPct) + ' % · entryLine.price=' + lines[0].price +
      ' · label="' + label + '"';
  });

  await test('ui: formulario de posición con pista de formato y aviso no bloqueante', async function () {
    const App = win.IV.App;
    const P = IV('Portfolio');
    if (typeof App.openTab === 'function') App.openTab('portfolio');
    if (typeof P.refresh === 'function') {
      await withTimeout(Promise.resolve(P.refresh()), 5000, 'Portfolio.refresh timeout');
    }
    await delay(250); // deja llegar una cotización demo para el aviso de precio
    const pane = doc.getElementById('tab-portfolio');
    assert(pane, '#tab-portfolio no existe');
    let addBtn = null;
    pane.querySelectorAll('button').forEach(function (b) {
      const t = (b.textContent || '').replace(/\s+/g, ' ');
      if (!addBtn && /a(ñ|n)adir|posici[oó]n/i.test(t)) addBtn = b;
    });
    assert(addBtn, 'no se encontró el botón de añadir posición en la cartera');
    addBtn.click();
    await delay(30);
    const modal = doc.querySelector('#modalRoot .modal');
    assert(modal, 'el formulario de posición no se abrió');
    const body = modal.querySelector('.pf-form') || modal;
    const hintText = body.textContent || '';
    assert(/formato/i.test(hintText), 'falta la pista de formato («Formato: …»)');
    assert(/49\.000 o 49000/i.test(hintText), 'la pista no incluye «49.000 o 49000»');
    assert(/0,00005 o \.00005/i.test(hintText), 'la pista no incluye «0,00005 o .00005»');
    const gridFields = body.querySelectorAll('.pf-form-grid .field');
    assert(gridFields.length >= 2, 'no se encontraron los campos cantidad/precio medio');
    const qtyInput = gridFields[0].querySelector('input');
    const avgInput = gridFields[1].querySelector('input');
    assert(qtyInput && avgInput, 'faltan los inputs de cantidad o precio medio');
    qtyInput.value = '0.00005';
    avgInput.value = '49';
    avgInput.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
    await delay(30);
    const warn = modal.querySelector('.pf-avg-warn');
    assert(warn, 'no existe el aviso de precio sospechoso (.pf-avg-warn)');
    assert(!warn.classList.contains('hidden'), 'el aviso de precio sospechoso no se mostró');
    assert(/demasiado bajo|49\.000|formato/i.test(warn.textContent || ''),
      'texto del aviso inesperado: ' + warn.textContent);
    assert(!avgInput.classList.contains('pf-invalid'),
      'el aviso de precio marcó el campo como inválido (sería bloqueante)');
    let saveBtn = null;
    modal.querySelectorAll('.modal-foot button').forEach(function (b) {
      if (!saveBtn && /a(ñ|n)adir|guardar/i.test(b.textContent || '')) saveBtn = b;
    });
    assert(saveBtn, 'no se encontró el botón de guardar del formulario');
    assert(!saveBtn.disabled && !saveBtn.hasAttribute('disabled'),
      'el aviso de precio bloqueó el botón de guardar');
    const before = P.positions().length;
    saveBtn.click();
    await delay(60);
    assert(P.positions().length === before + 1, 'el aviso bloqueó el guardado de la posición');
    try {
      win.IV.util.storage.set('portfolio.v1', { cash: 0, currency: 'USD', positions: [] });
      await withTimeout(Promise.resolve(P.refresh()), 5000, 'Portfolio.refresh cleanup timeout');
    } catch (_) { /* limpieza best-effort */ }
    if (typeof App.openTab === 'function') App.openTab('ai');
    return 'pista «49.000 o 49000 · 0,00005 o .00005» + aviso no bloqueante';
  });

  await test('ui: chat IA ampliable, prompt natural/anti-JSON y 4 sugerencias', async function () {
    // Cierra cualquier modal pendiente del test anterior y espera a que el
    // overlay desaparezca (ai.js ignora Esc mientras hay un modal abierto).
    const pendingOverlay = doc.querySelector('.modal-overlay');
    if (pendingOverlay) {
      const closeX = pendingOverlay.querySelector('.modal-x');
      if (closeX) closeX.click();
    }
    await delay(250);
    const AI = IV('AI');
    const App = win.IV.App;
    if (typeof App.openTab === 'function') App.openTab('ai');
    const btn = doc.getElementById('aiChatExpand');
    assert(btn, '#aiChatExpand no existe (SPEC §32)');
    const root = (btn.closest && btn.closest('.ai-root')) || doc.querySelector('.ai-root');
    assert(root, 'no se encontró el contenedor .ai-root');
    assert(root.classList.contains('ai-root'), 'el contenedor no tiene la clase ai-root');
    assert(!root.classList.contains('ai-chat-focus'), 'ai-chat-focus está activo por defecto');
    btn.click();
    assert(root.classList.contains('ai-chat-focus'), 'el clic en #aiChatExpand no activó ai-chat-focus');
    assert(btn.getAttribute('aria-pressed') === 'true',
      'aria-pressed != "true" tras ampliar (' + describe(btn.getAttribute('aria-pressed')) + ')');
    btn.click();
    assert(!root.classList.contains('ai-chat-focus'), 'el segundo clic no salió del modo ampliado');
    assert(btn.getAttribute('aria-pressed') !== 'true', 'aria-pressed sigue "true" tras salir');
    btn.click();
    doc.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert(!root.classList.contains('ai-chat-focus'), 'Escape no salió del modo ampliado');
    const internal = AI._internal || {};
    assert(typeof internal.CHAT_SYSTEM_PROMPT === 'string', 'AI._internal.CHAT_SYSTEM_PROMPT no existe');
    const prompt = internal.CHAT_SYSTEM_PROMPT;
    assert(prompt.length > 100, 'CHAT_SYSTEM_PROMPT demasiado corto (' + prompt.length + ')');
    assert(/espa(ñ|n)ol/i.test(prompt), 'CHAT_SYSTEM_PROMPT no indica español');
    assert(/natural|conversaci[oó]n|cercan|clara/i.test(prompt),
      'CHAT_SYSTEM_PROMPT sin instrucciones de naturalidad');
    assert(/json/i.test(prompt), 'CHAT_SYSTEM_PROMPT no menciona JSON (anti-JSON)');
    assert(/(no|evita|sin|nunca)/i.test(prompt), 'CHAT_SYSTEM_PROMPT no incluye una prohibición (anti-JSON)');
    const chips = doc.querySelectorAll('.ai-suggest .ai-chip');
    assert(chips.length >= 4, 'se esperaban ≥4 sugerencias, hay ' + chips.length);
    const texts = [];
    chips.forEach(function (c, i) {
      const t = (c.textContent || '').trim();
      assert(t.length > 0, 'chip de sugerencia vacío en posición ' + i);
      texts.push(t);
    });
    let threw = null;
    try { chips[0].click(); } catch (e) { threw = e; }
    assert(!threw, 'pulsar una sugerencia lanzó: ' + (threw && threw.message));
    return 'ai-chat-focus + aria-pressed + Esc · prompt natural/anti-JSON · ' + chips.length +
      ' chips ("' + texts.slice(0, 2).join('" | "') + '"…)';
  });

  /* ============================================================
   * 5.21 Sub-pestañas del panel IA (SPEC §33)
   * ============================================================ */
  function aiTabBtn(id) {
    return doc.querySelector('#tab-ai [data-ai-tab="' + id + '"]');
  }
  function aiPanel(id) {
    return doc.querySelector('#tab-ai [data-ai-panel="' + id + '"]');
  }
  function aiPanelActive(el) {
    const p = el && typeof el.closest === 'function' ? el.closest('.ai-panel') : null;
    return !!p && p.classList.contains('active');
  }

  await test('ui IA: 5 sub-pestañas con roles/aria y Chat activo por defecto', function () {
    const AI = IV('AI');
    assert(AI && AI._internal && typeof AI._internal.setAiTab === 'function', 'AI._internal.setAiTab no existe');
    const tabs = doc.querySelectorAll('#tab-ai [data-ai-tab]');
    assert(tabs.length === 5, 'se esperaban 5 botones [data-ai-tab], hay ' + tabs.length);
    const ids = [];
    tabs.forEach(function (b) { ids.push(b.getAttribute('data-ai-tab')); });
    const expected = ['chat', 'resumen', 'technical', 'fundamental', 'portfolio'];
    assert(ids.join(',') === expected.join(','),
      'ids de sub-pestañas inesperados: ' + ids.join(',') + ' (esperado ' + expected.join(',') + ')');
    tabs.forEach(function (b) {
      assert(b.getAttribute('role') === 'tab', 'el botón ' + b.getAttribute('data-ai-tab') + ' no tiene role=tab');
      assert(b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-selected') === 'false',
        'el botón ' + b.getAttribute('data-ai-tab') + ' no tiene aria-selected válido');
    });
    assert(aiTabBtn('chat').getAttribute('aria-selected') === 'true', 'Chat no está seleccionado por defecto');
    assert(AI._internal.state && AI._internal.state.aiTab === 'chat',
      'state.aiTab != "chat" por defecto (' + describe(AI._internal.state && AI._internal.state.aiTab) + ')');
    const chatEl = doc.querySelector('#tab-ai .ai-chat');
    assert(chatEl, '.ai-chat no existe');
    assert(aiPanelActive(chatEl), '.ai-chat no está visible por defecto (panel Chat inactivo)');
    const cards = doc.querySelector('#tab-ai .ai-cards');
    assert(cards, '.ai-cards no existe');
    assert(!aiPanelActive(cards), '.ai-cards visible por defecto (debería estar oculto en Resumen)');
    const chatPanel = aiPanel('chat');
    assert(chatPanel && chatPanel.classList.contains('active'), 'el panel Chat no está activo por defecto');
    return ids.length + ' sub-pestañas · activa=Chat · tarjetas ocultas';
  });

  await test('ui IA: Resumen muestra tarjetas y oculta el chat', function () {
    const AI = IV('AI');
    assert(aiTabBtn('resumen'), 'no existe la sub-pestaña Resumen (data-ai-tab="resumen")');
    aiTabBtn('resumen').click();
    assert(AI._internal.state.aiTab === 'resumen',
      'state.aiTab != "resumen" tras el clic (' + describe(AI._internal.state.aiTab) + ')');
    assert(aiTabBtn('resumen').getAttribute('aria-selected') === 'true', 'aria-selected de Resumen no es true');
    assert(aiTabBtn('chat').getAttribute('aria-selected') === 'false', 'aria-selected de Chat no pasó a false');
    const cards = doc.querySelector('#tab-ai .ai-cards');
    assert(aiPanelActive(cards), 'las tarjetas no están visibles en Resumen');
    const chatEl = doc.querySelector('#tab-ai .ai-chat');
    assert(!aiPanelActive(chatEl), 'el chat sigue visible en Resumen');
    const summaryPanel = aiPanel('resumen');
    assert(summaryPanel && summaryPanel.classList.contains('active'), 'el panel Resumen no está activo');
    assert(!aiPanel('chat').classList.contains('active'), 'el panel Chat sigue activo tras pasar a Resumen');
    return 'Resumen activo: tarjetas visibles, chat oculto';
  });

  await test('ui IA: Técnico/Fundamental/Cartera muestran su botón y salida, ocultando chat/tarjetas', function () {
    const AI = IV('AI');
    const cases = [
      { id: 'technical', label: /generar informe t[eé]cnico/i, title: /informe t[eé]cnico/i },
      { id: 'fundamental', label: /generar informe fundamental/i, title: /informe fundamental/i },
      { id: 'portfolio', label: /analizar cartera/i, title: /an[aá]lisis de cartera/i }
    ];
    const chatEl = doc.querySelector('#tab-ai .ai-chat');
    const cards = doc.querySelector('#tab-ai .ai-cards');
    const seen = [];
    cases.forEach(function (c) {
      const tab = aiTabBtn(c.id);
      assert(tab, 'no existe la sub-pestaña ' + c.id);
      tab.click();
      assert(AI._internal.state.aiTab === c.id,
        'state.aiTab != ' + c.id + ' (' + describe(AI._internal.state.aiTab) + ')');
      const panel = aiPanel(c.id);
      assert(panel && panel.classList.contains('active'), 'el panel ' + c.id + ' no está activo');
      assert(!chatEl || !aiPanelActive(chatEl), 'el chat sigue visible en ' + c.id);
      assert(!cards || !aiPanelActive(cards), 'las tarjetas siguen visibles en ' + c.id);
      let actionBtn = null;
      panel.querySelectorAll('button').forEach(function (b) {
        if (!actionBtn && c.label.test((b.textContent || '').trim())) actionBtn = b;
      });
      assert(actionBtn, 'falta el botón de generar en la pestaña ' + c.id);
      const out = panel.querySelector('.ai-output');
      assert(out, 'la pestaña ' + c.id + ' no tiene su tarjeta de salida (.ai-output)');
      const title = out.querySelector('.card-title');
      assert(title && c.title.test(title.textContent || ''),
        'título de salida inesperado en ' + c.id + ': ' + (title && title.textContent));
      seen.push(c.id);
    });
    return 'pestañas verificadas: ' + seen.join(', ');
  });

  await test('ui IA: _internal.setAiTab y «Ampliar»/Esc siguen funcionando', function () {
    const AI = IV('AI');
    const internal = AI._internal;
    assert(typeof internal.setAiTab === 'function', '_internal.setAiTab no existe');
    assert(internal.state && typeof internal.state === 'object', '_internal.state no expuesto');
    assert(internal.setAiTab('fundamental') === 'fundamental', 'setAiTab("fundamental") no devolvió fundamental');
    assert(internal.state.aiTab === 'fundamental', 'state.aiTab != "fundamental"');
    assert(aiTabBtn('fundamental').getAttribute('aria-selected') === 'true', 'aria-selected fundamental no actualizado');
    assert(aiPanel('fundamental').classList.contains('active'), 'panel fundamental no activo');
    assert(internal.setAiTab('resumen') === 'resumen',
      'setAiTab("resumen") no acepta la pestaña Resumen (¿el id implementado es "summary"?)');
    const btn = doc.getElementById('aiChatExpand');
    assert(btn, '#aiChatExpand no existe');
    const root = btn.closest('.ai-root');
    assert(root, '.ai-root no encontrado');
    internal.setAiTab('technical');
    btn.click();
    assert(root.classList.contains('ai-chat-focus'), '«Ampliar» no activó ai-chat-focus desde otra pestaña');
    assert(btn.getAttribute('aria-pressed') === 'true', 'aria-pressed != "true" tras ampliar');
    doc.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert(!root.classList.contains('ai-chat-focus'), 'Esc no restauró el panel');
    assert(btn.getAttribute('aria-pressed') !== 'true', 'aria-pressed no se restauró con Esc');
    return 'setAiTab OK · Ampliar/Esc OK';
  });

  await test('ui IA: salidas separadas por pestaña y placeholders propios', function () {
    const AI = IV('AI');
    const internal = AI._internal;
    assert(typeof internal.setOutput === 'function', '_internal.setOutput no existe (SPEC §33)');
    assert(internal.state.outputs && typeof internal.state.outputs === 'object', 'state.outputs no existe');
    const techText = 'TÉCNICO-SMOKE tendencia y momentum';
    const fundText = 'FUNDAMENTAL-SMOKE valoración y riesgos';
    internal.setOutput('technical', techText);
    internal.setOutput('fundamental', fundText);
    assert((internal.state.outputs.technical || '').indexOf('TÉCNICO-SMOKE') >= 0, 'output technical no guardado');
    assert((internal.state.outputs.fundamental || '').indexOf('FUNDAMENTAL-SMOKE') >= 0, 'output fundamental no guardado');
    internal.setAiTab('technical');
    let out = aiPanel('technical').querySelector('.ai-md');
    assert(out, 'falta el nodo de salida (.ai-md) en technical');
    assert((out.textContent || '').indexOf('TÉCNICO-SMOKE') >= 0, 'technical no muestra su salida');
    assert((out.textContent || '').indexOf('FUNDAMENTAL-SMOKE') < 0, 'technical muestra la salida de fundamental');
    internal.setAiTab('fundamental');
    out = aiPanel('fundamental').querySelector('.ai-md');
    assert(out, 'falta el nodo de salida (.ai-md) en fundamental');
    assert((out.textContent || '').indexOf('FUNDAMENTAL-SMOKE') >= 0, 'fundamental no muestra su salida');
    assert((out.textContent || '').indexOf('TÉCNICO-SMOKE') < 0, 'fundamental muestra la salida de technical');
    internal.setOutput('technical', '');
    internal.setAiTab('technical');
    const placeholder = aiPanel('technical').querySelector('.ai-placeholder');
    assert(placeholder, 'falta el placeholder de la pestaña technical');
    assert(!placeholder.classList.contains('hidden'), 'el placeholder de technical está oculto con salida vacía');
    assert(/generar informe t[eé]cnico/i.test(placeholder.textContent || ''),
      'placeholder de technical inesperado: ' + placeholder.textContent);
    internal.setOutput('full', 'COMPLETO-SMOKE resumen ejecutivo');
    internal.setAiTab('resumen');
    const sumOut = aiPanel('resumen').querySelector('.ai-md');
    assert(sumOut, 'falta el nodo de salida en Resumen');
    assert((sumOut.textContent || '').indexOf('COMPLETO-SMOKE') >= 0, 'Resumen no muestra su salida completa');
    assert((sumOut.textContent || '').indexOf('TÉCNICO-SMOKE') < 0, 'Resumen muestra la salida de technical');
    if (typeof internal.clearAllOutputs === 'function') internal.clearAllOutputs();
    internal.setAiTab('chat');
    return 'technical/fundamental/full separados · placeholder propio por pestaña';
  });

  /* ============================================================
   * 5.22 Pre/post mercado y ampliar informes IA (SPEC §34–§35)
   * ============================================================ */
  await test('market: parseExtendedQuote detecta pre/regular/post/closed y precios', function () {
    const Market = IV('Market');
    const internal = Market._internal;
    assert(internal && typeof internal.parseExtendedQuote === 'function',
      'Market._internal.parseExtendedQuote no existe (SPEC §34)');
    const preStart = 1796000000;
    const preEnd = preStart + 4 * 3600;
    const regStart = preEnd;
    const regEnd = regStart + 6 * 3600;
    const postStart = regEnd;
    const postEnd = postStart + 4 * 3600;
    const meta = {
      chartPreviousClose: 100,
      currentTradingPeriod: {
        pre: { start: preStart, end: preEnd },
        regular: { start: regStart, end: regEnd },
        post: { start: postStart, end: postEnd }
      },
      hasPrePostMarketData: true
    };
    const ts = [preStart + 60, preStart + 120, regStart + 60, regStart + 120, postStart + 60, postStart + 120];
    const closes = [101, 102, 105, 106, 107, 108];
    const pre = internal.parseExtendedQuote(meta, ts, closes, preStart + 180);
    assert(pre && pre.ok === true, 'parseExtendedQuote(pre) no devuelve ok:true: ' + describe(pre && pre.error));
    assert(pre.marketState === 'pre', 'marketState en ventana pre = ' + describe(pre.marketState));
    assert(pre.pre && pre.pre.price === 102, 'pre.price != 102 (' + describe(pre.pre && pre.pre.price) + ')');
    assert(Math.abs(pre.pre.changePct - 2) < 1e-9, 'pre.changePct != 2 (' + describe(pre.pre.changePct) + ')');
    const reg = internal.parseExtendedQuote(meta, ts, closes, regStart + 180);
    assert(reg.marketState === 'regular', 'marketState en ventana regular = ' + describe(reg.marketState));
    assert(reg.pre && reg.pre.price === 102, 'regular: pre.price != 102');
    const post = internal.parseExtendedQuote(meta, ts, closes, postStart + 180);
    assert(post.marketState === 'post', 'marketState en ventana post = ' + describe(post.marketState));
    assert(post.post && post.post.price === 108, 'post.price != 108 (' + describe(post.post && post.post.price) + ')');
    assert(Math.abs(post.post.changePct - 8) < 1e-9, 'post.changePct != 8 (' + describe(post.post.changePct) + ')');
    const closed = internal.parseExtendedQuote(meta, ts, closes, postEnd + 3600);
    assert(closed.marketState === 'closed', 'marketState fuera de ventanas = ' + describe(closed.marketState));
    const edge = internal.parseExtendedQuote(meta, ts, closes, regEnd);
    assert(edge.marketState === 'post', 'marketState en el borde regEnd/postStart = ' + describe(edge.marketState));
    return 'pre(102,+2%) · regular · post(108,+8%) · closed · borde→post';
  });

  await test('market: parseExtendedQuote tolera entradas raras y extendedQuote (cripto/caché)', async function () {
    const Market = IV('Market');
    const internal = Market._internal;
    assert(typeof internal.parseExtendedQuote === 'function', 'parseExtendedQuote no existe');
    const failures = [
      function () { return internal.parseExtendedQuote(null, null, null, 1796000000); },
      function () { return internal.parseExtendedQuote({}, [], [], 1796000000); },
      function () { return internal.parseExtendedQuote({ currentTradingPeriod: null }, [], [], 1796000000); },
      function () { return internal.parseExtendedQuote({ currentTradingPeriod: {} }, [], [], NaN); }
    ];
    failures.forEach(function (fn, i) {
      let res = null; let threw = null;
      try { res = fn(); } catch (e) { threw = e; }
      assert(!threw, 'parseExtendedQuote lanzó con entrada inválida #' + i + ': ' + (threw && threw.message));
      assert(res && typeof res === 'object', 'parseExtendedQuote inválida #' + i + ' no devuelve objeto');
      assert(res.ok === false, 'entrada inválida #' + i + ' debería ok:false');
      assert(res.marketState === 'closed', 'entrada inválida #' + i + ' marketState debería closed (' + describe(res.marketState) + ')');
    });
    // Arrays malformados con meta válida: no lanza y devuelve datos vacíos.
    const partial = internal.parseExtendedQuote(
      { currentTradingPeriod: { pre: { start: 10, end: 20 } } }, ['x', null], [null, 'y'], 15
    );
    assert(partial && typeof partial === 'object', 'parseExtendedQuote con arrays malformados no devuelve objeto');
    assert(partial.pre === null || partial.pre === undefined, 'arrays malformados no deben inventar precios');
    // Cripto: no aplica y no toca red.
    assert(typeof Market.extendedQuote === 'function', 'IV.Market.extendedQuote no existe (SPEC §34)');
    const crypto = await withTimeout(Market.extendedQuote('BTCUSDT'), 5000, 'extendedQuote cripto timeout');
    assert(crypto && crypto.ok === false, 'extendedQuote(cripto) debería ok:false');
    assert(typeof crypto.error === 'string' && crypto.error.length > 0, 'extendedQuote(cripto) sin error claro');
    // Equity con proxy: fetch offline falla, se cachea el error y force ignora la caché.
    const prev = Market.getConfig();
    try {
      Market.init({ corsProxies: ['https://proxy.example/raw?url={url}'] });
      const first = await withTimeout(Market.extendedQuote('AAPL', { force: true }), 8000, 'extendedQuote AAPL timeout');
      assert(first && typeof first === 'object', 'extendedQuote(AAPL) no devuelve objeto');
      assert(first.ok === false, 'offline extendedQuote(AAPL) debería ok:false');
      const cached = await withTimeout(Market.extendedQuote('AAPL'), 8000, 'extendedQuote AAPL cached timeout');
      assert(cached && cached.cached === true, 'la segunda extendedQuote no marcó cached:true');
      const forced = await withTimeout(Market.extendedQuote('AAPL', { force: true }), 8000, 'extendedQuote AAPL force timeout');
      assert(forced && forced.cached !== true, 'force debería ignorar la caché');
    } finally {
      try { Market.init(prev); } catch (_) { /* restauración best-effort */ }
    }
    return 'entradas inválidas seguras · cripto ok:false · caché/force de equity';
  });

  await test('ui: #topExtended y .watch-ext muestran Pre/Post y no rompen cripto', async function () {
    const App = win.IV.App;
    assert(typeof App.applyExtendedQuote === 'function', 'IV.App.applyExtendedQuote no expuesto (simulación)');
    const top = doc.getElementById('topExtended');
    assert(top, '#topExtended no existe en el topbar (SPEC §34)');
    await withTimeout(Promise.resolve(App.setSymbol('AAPL')), 8000, 'App.setSymbol(AAPL) timeout');
    await delay(120);
    const row = doc.getElementById('wrow-AAPL');
    assert(row, 'no se creó la fila de AAPL en la watchlist');
    const line = row.querySelector('.watch-ext');
    assert(line, '.watch-ext no existe en la fila de acciones (SPEC §34)');
    // Datos pre simulados.
    App.applyExtendedQuote('AAPL', {
      ok: true, source: 'yahoo', marketState: 'pre', hasPrePost: true,
      pre: { price: 350.12, changePct: 0.62 }, post: null
    });
    await delay(20);
    assert(!top.classList.contains('hidden'), '#topExtended no se mostró con datos pre');
    assert(/pre/i.test(top.textContent || ''), '#topExtended no muestra «Pre»: ' + top.textContent);
    assert(top.classList.contains('pre'), '#topExtended no tiene la clase pre');
    assert(!line.classList.contains('hidden'), '.watch-ext no se mostró con datos pre');
    assert(/pre/i.test(line.textContent || ''), '.watch-ext no muestra «Pre»: ' + line.textContent);
    // Datos post simulados.
    App.applyExtendedQuote('AAPL', {
      ok: true, source: 'yahoo', marketState: 'post', hasPrePost: true,
      pre: null, post: { price: 348.9, changePct: -0.12 }
    });
    await delay(20);
    assert(/post/i.test(top.textContent || ''), '#topExtended no muestra «Post»: ' + top.textContent);
    assert(top.classList.contains('post'), '#topExtended no tiene la clase post');
    assert(/post/i.test(line.textContent || ''), '.watch-ext no muestra «Post»: ' + line.textContent);
    // Cripto: sin extendido, oculto y sin errores.
    await withTimeout(Promise.resolve(App.setSymbol('BTCUSDT')), 8000, 'App.setSymbol(BTCUSDT) timeout');
    await delay(120);
    App.applyExtendedQuote('BTCUSDT', { ok: false, error: 'no aplica' });
    await delay(20);
    assert(top.classList.contains('hidden'), '#topExtended debería estar oculto en cripto');
    assert((top.textContent || '').trim() === '', '#topExtended no debería tener texto en cripto');
    return 'Pre/Post pintados en topbar y watchlist · cripto oculto sin romper';
  });

  await test('ui IA: #aiOutputExpand alterna ai-output-focus y Esc restaura', function () {
    const AI = IV('AI');
    const internal = AI._internal;
    assert(typeof internal.setOutputFocus === 'function', '_internal.setOutputFocus no existe (SPEC §35)');
    const btn = doc.getElementById('aiOutputExpand');
    assert(btn, '#aiOutputExpand no existe');
    const root = btn.closest('.ai-root');
    assert(root, '.ai-root no encontrado');
    internal.setAiTab('chat');
    internal.setOutputFocus(false);
    assert(!aiPanelActive(btn), '#aiOutputExpand debería estar fuera de la pestaña activa en Chat');
    internal.setAiTab('resumen');
    assert(aiPanelActive(btn), '#aiOutputExpand no está en la pestaña activa en Resumen');
    btn.click();
    assert(root.classList.contains('ai-output-focus'), 'el clic no activó ai-output-focus');
    assert(btn.getAttribute('aria-pressed') === 'true', 'aria-pressed != "true" tras ampliar informe');
    doc.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert(!root.classList.contains('ai-output-focus'), 'Esc no restauró el informe');
    assert(btn.getAttribute('aria-pressed') !== 'true', 'aria-pressed no se restauró con Esc');
    // Desde Chat, ampliar informe debe cambiar a Resumen.
    internal.setAiTab('chat');
    btn.click();
    assert(root.classList.contains('ai-output-focus'), 'no activó output-focus desde Chat');
    assert(internal.state.aiTab === 'resumen',
      'ampliar informe desde Chat no cambió a Resumen (' + describe(internal.state.aiTab) + ')');
    internal.setOutputFocus(false);
    internal.setAiTab('chat');
    return 'botón en pestañas de informe (no en Chat) · alterna clase/aria · Esc restaura';
  });

  await test('ui IA: foco exclusivo chat/informe y auto-foco al generar el completo', async function () {
    const AI = IV('AI');
    const internal = AI._internal;
    const btn = doc.getElementById('aiOutputExpand');
    const root = btn.closest('.ai-root');
    internal.setAiTab('resumen');
    internal.setOutputFocus(true);
    assert(root.classList.contains('ai-output-focus'), 'no se activó output-focus');
    internal.setChatFocus(true);
    assert(!root.classList.contains('ai-output-focus'), 'chat-focus no desactivó output-focus');
    assert(root.classList.contains('ai-chat-focus'), 'no se activó chat-focus');
    internal.setOutputFocus(true);
    assert(!root.classList.contains('ai-chat-focus'), 'output-focus no desactivó chat-focus');
    assert(root.classList.contains('ai-output-focus'), 'no se activó output-focus (2)');
    internal.setOutputFocus(false);
    internal.setChatFocus(false);
    internal.setAiTab('resumen');
    const api = internal.state && internal.state.api;
    assert(api && typeof api.run === 'function', 'api.run no disponible para simular la generación');
    const pending = api.run('full');
    assert(root.classList.contains('ai-output-focus'), 'generar "full" no activó el auto-foco');
    assert(btn.getAttribute('aria-pressed') === 'true', 'aria-pressed del informe no es "true" tras generar full');
    await withTimeout(Promise.resolve(pending), 15000, 'runReport(full) timeout');
    assert(root.classList.contains('ai-output-focus'), 'el auto-foco se perdió al terminar la generación');
    const out = doc.querySelector('#tab-ai .ai-md');
    assert(out && (out.textContent || '').trim().length > 0, 'la salida del informe completo quedó vacía');
    const outLen = (out.textContent || '').trim().length;
    doc.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert(!root.classList.contains('ai-output-focus'), 'Esc no restauró tras generar el informe');
    internal.setOutputFocus(false);
    internal.setAiTab('chat');
    if (typeof internal.clearAllOutputs === 'function') internal.clearAllOutputs();
    return 'exclusivo con chat-focus · auto-foco en full · salida ' + outLen + ' chars';
  });

  /* ============================================================
   * 5.23 Pestañas Símbolos/Dibujos del panel izquierdo (SPEC §36)
   * ============================================================ */
  await test('ui: #leftTabs con Símbolos/Dibujos, roles y pane por defecto', function () {
    const App = win.IV.App;
    const tabs = doc.querySelectorAll('#leftTabs [data-left-tab]');
    assert(tabs.length === 2, 'se esperaban 2 botones [data-left-tab], hay ' + tabs.length);
    const ids = [];
    tabs.forEach(function (b) { ids.push(b.getAttribute('data-left-tab')); });
    assert(ids.indexOf('watch') >= 0 && ids.indexOf('draw') >= 0,
      'ids de pestañas izquierdas inesperados: ' + ids.join(','));
    tabs.forEach(function (b) {
      assert(b.getAttribute('role') === 'tab', 'pestaña ' + b.getAttribute('data-left-tab') + ' sin role=tab');
      assert(b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-selected') === 'false',
        'pestaña ' + b.getAttribute('data-left-tab') + ' sin aria-selected válido');
    });
    const watch = doc.getElementById('leftPaneWatch');
    const draw = doc.getElementById('leftPaneDraw');
    assert(watch && draw, 'faltan #leftPaneWatch/#leftPaneDraw');
    assert(watch.classList.contains('active'), '#leftPaneWatch no está activo por defecto');
    assert(!draw.classList.contains('active'), '#leftPaneDraw no debería estar activo por defecto');
    assert(doc.querySelector('#leftTabs [data-left-tab="watch"]').getAttribute('aria-selected') === 'true',
      'Símbolos no está marcado como activo por defecto');
    assert(App.state() && App.state().leftTab === 'watch',
      'state.leftTab por defecto != "watch" (' + describe(App.state() && App.state().leftTab) + ')');
    const bar = doc.getElementById('drawToolbar');
    assert(bar, '#drawToolbar no existe');
    assert(draw.contains(bar), '#drawToolbar no está dentro de #leftPaneDraw');
    assert(!bar.closest('#chartWrap'), '#drawToolbar sigue dentro de #chartWrap');
    assert(!doc.querySelector('#chartWrap #drawToolbar, #chartWrap .draw-toolbar'),
      'todavía hay un toolbar de dibujo dentro de #chartWrap');
    return '2 pestañas · Símbolos activo · drawToolbar dentro de leftPaneDraw';
  });

  await test('ui: #drawToolbar con etiquetas, teclas y separadores', function () {
    const bar = doc.getElementById('drawToolbar');
    assert(bar, '#drawToolbar no existe');
    const btns = bar.querySelectorAll('.draw-btn');
    assert(btns.length >= 12, '.draw-btn = ' + btns.length + ' (se esperaban ≥12)');
    let withLabel = 0;
    let withKey = 0;
    btns.forEach(function (b) {
      assert(b.dataset.tool, 'botón sin data-tool');
      const label = b.querySelector('.draw-btn-label');
      assert(label, 'botón ' + b.dataset.tool + ' sin .draw-btn-label');
      assert((label.textContent || '').trim().length > 0, 'etiqueta vacía en ' + b.dataset.tool);
      withLabel++;
      const key = b.querySelector('.draw-key');
      if (key) {
        withKey++;
        assert((key.textContent || '').trim().length > 0, 'tecla vacía en ' + b.dataset.tool);
      }
    });
    assert(withLabel >= 12, 'solo ' + withLabel + ' botones con etiqueta');
    assert(withKey >= 12, 'solo ' + withKey + ' botones con tecla (se esperaban ≥12)');
    const seps = bar.querySelectorAll('.draw-sep');
    assert(seps.length >= 1, 'no hay separadores (.draw-sep) en la toolbar de dibujos');
    return btns.length + ' botones · ' + withLabel + ' etiquetas · ' + withKey + ' teclas · ' +
      seps.length + ' separadores';
  });

  await test('ui: clic Dibujos/Símbolos alterna paneles y persiste leftTab', async function () {
    const App = win.IV.App;
    const U = win.IV.util;
    const drawTab = doc.querySelector('#leftTabs [data-left-tab="draw"]');
    const watchTab = doc.querySelector('#leftTabs [data-left-tab="watch"]');
    assert(drawTab && watchTab, 'faltan las pestañas Dibujos/Símbolos');
    drawTab.click();
    assert(App.state().leftTab === 'draw', 'state.leftTab != "draw" tras clic en Dibujos (' + describe(App.state().leftTab) + ')');
    assert(doc.getElementById('leftPaneDraw').classList.contains('active'), '#leftPaneDraw no se activó');
    assert(!doc.getElementById('leftPaneWatch').classList.contains('active'), '#leftPaneWatch sigue activo');
    assert(drawTab.getAttribute('aria-selected') === 'true', 'aria-selected de Dibujos no es true');
    assert(watchTab.getAttribute('aria-selected') === 'false', 'aria-selected de Símbolos no pasó a false');
    await delay(350); // saveState (debounce 250 ms)
    const storedDraw = U.storage.get('state.v1', null);
    assert(storedDraw && storedDraw.leftTab === 'draw',
      'leftTab "draw" no persistido en state.v1 (' + describe(storedDraw && storedDraw.leftTab) + ')');
    watchTab.click();
    assert(App.state().leftTab === 'watch', 'state.leftTab no volvió a "watch"');
    assert(doc.getElementById('leftPaneWatch').classList.contains('active'), '#leftPaneWatch no se reactivó');
    assert(!doc.getElementById('leftPaneDraw').classList.contains('active'), '#leftPaneDraw sigue activo');
    await delay(350);
    const storedWatch = U.storage.get('state.v1', null);
    assert(storedWatch && storedWatch.leftTab === 'watch',
      'leftTab "watch" no persistido en state.v1 (' + describe(storedWatch && storedWatch.leftTab) + ')');
    return 'alternancia de paneles y persistencia de leftTab en state.v1';
  });

  await test('ui: ＋ vuelve a Símbolos, abre el buscador y el chart sigue cargando', async function () {
    const App = win.IV.App;
    doc.querySelector('#leftTabs [data-left-tab="draw"]').click();
    assert(App.state().leftTab === 'draw', 'no se pudo activar Dibujos antes de probar ＋');
    const add = doc.getElementById('btnAddSymbol');
    assert(add, '#btnAddSymbol no existe');
    assert(!add.classList.contains('hidden'), '＋ oculto en la pestaña Dibujos');
    add.click();
    assert(App.state().leftTab === 'watch', '＋ no volvió a Símbolos (leftTab=' + describe(App.state().leftTab) + ')');
    assert(doc.getElementById('leftPaneWatch').classList.contains('active'), '＋ no activó #leftPaneWatch');
    await delay(60);
    const modal = doc.querySelector('#modalRoot .modal');
    assert(modal, 'el buscador de símbolos no se abrió tras pulsar ＋');
    const modalText = modal.textContent || '';
    assert(/buscar s[ií]mbolo|busca por s[ií]mbolo/i.test(modalText),
      'el modal abierto no parece el buscador: ' + modalText.slice(0, 160));
    const closeX = modal.querySelector('.modal-x');
    if (closeX) closeX.click();
    await delay(250);
    const chart = App.getChart();
    assert(chart, 'el chart es null tras la fase');
    const g = chart.geometry();
    assertFinite(g.candles, 'geometry().candles');
    assert(g.candles > 0, 'el chart no tiene velas cargadas (' + g.candles + ')');
    const host = doc.getElementById('chartHost');
    assert(host, '#chartHost no existe');
    assert(!host.classList.contains('hidden'), '#chartHost está oculto');
    assert(host.parentNode && host.parentNode.id === 'chartWrap', '#chartHost no está dentro de #chartWrap');
    assert(doc.querySelectorAll('#chartHost canvas').length >= 1, '#chartHost no tiene canvas del chart');
    assert(!doc.querySelector('#chartWrap .draw-toolbar, #chartWrap #drawToolbar'),
      'sigue habiendo toolbar de dibujos dentro de #chartWrap');
    return '＋ → Símbolos + buscador · chart ' + g.candles + ' velas · chartHost OK';
  });

  /* ---------- 5.14 Estado final ---------- */
  await delay(100);
  await test('final: sin excepciones/rechazos no capturados durante el smoke', function () {
    const list = [];
    uncaught.forEach(function (e) { list.push('uncaught: ' + describe(e)); });
    rejections.forEach(function (e) { list.push('unhandledRejection: ' + describe(e)); });
    if (stub && Array.isArray(stub.errors)) {
      stub.errors.forEach(function (e) {
        list.push('listener ' + e.type + ' en ' + e.target + ': ' + e.message);
      });
    }
    assert(list.length === 0, list.slice(0, 6).join(' | '));
    return 'ninguna';
  });
}

/* ============================================================
 * 6) Main
 * ============================================================ */
(async function main() {
  console.log('InverTrack · smoke de integración (sin navegador)');
  console.log('Node ' + process.version + ' · ' + ROOT);
  console.log('');

  try {
    await boot();
  } catch (err) {
    console.log('[FAIL] arranque: ' + describe(err));
    FAIL++;
    failures.push({ name: 'arranque', msg: describe(err) });
  }

  try {
    await runTests();
  } catch (err) {
    console.log('[FAIL] el smoke abortó: ' + describe(err));
    FAIL++;
    failures.push({ name: 'smoke abortado', msg: describe(err) });
  }

  console.log('');
  if (consoleErrors.length) {
    console.log('[INFO] console.error emitidos durante el smoke (' + consoleErrors.length + '):');
    const seen = Object.create(null);
    consoleErrors.slice(0, 10).forEach(function (msg) {
      if (seen[msg]) return;
      seen[msg] = 1;
      console.log('  · ' + msg.slice(0, 300));
    });
  }
  const extraNotes = notes.filter(function (n) { return n.indexOf('[console.error]') !== 0; });
  if (extraNotes.length) {
    console.log('[INFO] notas:');
    extraNotes.slice(0, 12).forEach(function (n) { console.log('  · ' + n.slice(0, 300)); });
  }

  console.log('');
  console.log('RESULTADO: PASS ' + PASS + ' / FAIL ' + FAIL);
  if (failures.length) {
    failures.forEach(function (f) { console.log('  ✗ ' + f.name + ' — ' + f.msg.slice(0, 400)); });
  }
  console.log('Tiempo: ' + (Date.now() - t0) + ' ms');
  console.log('');

  clearTimeout(watchdog);
  process.exit(FAIL === 0 ? 0 : 1);
})().catch(function (err) {
  console.log('[FAIL] error fatal del arnés: ' + describe(err));
  if (err && err.stack) console.log(err.stack);
  process.exit(2);
});
