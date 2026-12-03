/*!
 * InverTrack · tests/market.test.js
 * Pruebas de IV.Market SIN red: `fetch` y `WebSocket` simulados.
 * Ejecutar:
 *   node tests/market.test.js
 * Debe terminar con "OK n pruebas".
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');

function load(rel) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), { filename: rel });
}

load('js/util.js');
load('js/indicators.js');
load('js/market.js');

const M = globalThis.IV.Market;
const I = globalThis.IV.Indicators;
const U = globalThis.IV.util;

const REAL_FETCH = globalThis.fetch;
const REAL_WS = globalThis.WebSocket;

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg + ' (recibido: ' + JSON.stringify(actual) + ', esperado: ' + JSON.stringify(expected) + ')');
  passed++;
}
function near(actual, expected, tol, msg) {
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= tol,
    msg + ' (recibido: ' + actual + ', esperado: ' + expected + ' ±' + tol + ')'
  );
  passed++;
}
function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
function waitFor(cond, timeout, label) {
  return new Promise(function (resolve, reject) {
    const t0 = Date.now();
    (function loop() {
      let r = false;
      try { r = !!cond(); } catch (_) { r = false; }
      if (r) return resolve(true);
      if (Date.now() - t0 > timeout) return reject(new Error('timeout esperando ' + label));
      setTimeout(loop, 20);
    })();
  });
}

/* ------------------------------------------------------------------
 * fetch simulado
 * ------------------------------------------------------------------ */
let fetchCalls = [];
let currentHandler = function () { return Promise.reject(new TypeError('Failed to fetch')); };

function setFetch(handler) {
  currentHandler = handler || function () { return Promise.reject(new TypeError('Failed to fetch')); };
  fetchCalls = [];
  globalThis.fetch = function (url, opts) {
    const u = String(url);
    fetchCalls.push(u);
    return Promise.resolve().then(function () { return currentHandler(u, opts); });
  };
}
function jsonRes(data, status) {
  status = status || 200;
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status: status,
    text: function () { return Promise.resolve(JSON.stringify(data)); }
  });
}
function textRes(text, status) {
  status = status || 200;
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status: status,
    text: function () { return Promise.resolve(String(text)); }
  });
}

/* ------------------------------------------------------------------
 * WebSocket simulado
 * ------------------------------------------------------------------ */
function makeFakeWS() {
  const instances = [];
  function FakeWS(url) {
    this.url = String(url);
    this.readyState = 0;
    this.sent = [];
    instances.push(this);
    const self = this;
    setTimeout(function () {
      if (self.readyState === 0) {
        self.readyState = 1;
        if (self.onopen) self.onopen({});
      }
    }, 0);
  }
  FakeWS.instances = instances;
  FakeWS.prototype.send = function (d) { this.sent.push(d); };
  FakeWS.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose({ code: 1000, reason: 'fake' });
  };
  FakeWS.prototype.emit = function (obj) {
    if (this.onmessage) this.onmessage({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) });
  };
  return FakeWS;
}
let FakeWS = null;
function setWS(mode) {
  if (mode === 'off') globalThis.WebSocket = undefined;
  else if (mode === 'fake') { FakeWS = makeFakeWS(); globalThis.WebSocket = FakeWS; }
  else globalThis.WebSocket = REAL_WS;
}
function activeWS() {
  if (!FakeWS) return [];
  return FakeWS.instances.filter(function (w) { return w.readyState === 1; });
}
async function getActiveWS(label) {
  await waitFor(function () { return activeWS().length === 1; }, 2500, label || 'un WebSocket activo');
  return activeWS()[0];
}

/* ------------------------------------------------------------------
 * Preparación de cada escenario
 * ------------------------------------------------------------------ */
async function setup(cfg, opts) {
  opts = opts || {};
  try { M.shutdown(); } catch (_) { /* ignore */ }
  try { U.bus.off('market:status', opts.statusListener || function () {}); } catch (_) { /* ignore */ }
  setFetch(opts.fetch);
  if (opts.ws === 'off') setWS('off');
  else if (opts.ws === 'fake') setWS('fake');
  else setWS('real');
  M.init(Object.assign({ demo: true }, cfg || {}));
  await wait(15);
}

const T0 = 1700000000;

/* ==================================================================
 * Ejecución secuencial
 * ================================================================== */
(async function main() {
  /* ----------------------------------------------------------------
   * 1. Catálogo curado
   * ---------------------------------------------------------------- */
  (function testCatalog() {
    const counts = { crypto: 0, stock: 0, index: 0, fx: 0, commodity: 0, etf: 0 };
    const ids = Object.create(null);
    for (let i = 0; i < M.catalog.length; i++) {
      const s = M.catalog[i];
      counts[s.type] = (counts[s.type] || 0) + 1;
      ok(!ids[s.id], 'catálogo: id único ' + s.id);
      ids[s.id] = true;
      ok(typeof s.label === 'string' && s.label.length > 0, 'catálogo: label de ' + s.id);
      ok(typeof s.name === 'string' && s.name.length > 0, 'catálogo: name de ' + s.id);
      ok(typeof s.basePrice === 'number' && isFinite(s.basePrice) && s.basePrice > 0, 'catálogo: basePrice de ' + s.id);
      ok(s.sources && typeof s.sources === 'object', 'catálogo: sources de ' + s.id);
    }
    eq(counts.crypto, 80, 'catálogo: 80 cripto');
    eq(counts.stock, 90, 'catálogo: 90 acciones US');
    eq(counts.index, 15, 'catálogo: 15 índices');
    eq(counts.fx, 15, 'catálogo: 15 pares FX');
    eq(counts.commodity, 8, 'catálogo: 8 materias primas');
    eq(counts.etf, 6, 'catálogo: 6 ETF');
    ok(M.catalog.length >= 200 && M.catalog.length <= 260, 'catálogo: tamaño ~200 (' + M.catalog.length + ')');
    // sources correctas por familia
    const btc = M.catalog.find(function (s) { return s.id === 'BTCUSDT'; });
    ok(btc && btc.sources.binance === 'BTCUSDT' && btc.sources.coingecko === 'bitcoin', 'catálogo: sources de BTCUSDT');
    const aapl = M.catalog.find(function (s) { return s.id === 'AAPL'; });
    ok(aapl && aapl.sources.twelvedata === 'AAPL' && aapl.sources.yahoo === 'AAPL', 'catálogo: sources de AAPL');
    const spx = M.catalog.find(function (s) { return s.id === 'SPX'; });
    ok(spx && spx.sources.yahoo === '^GSPC' && spx.sources.twelvedata === 'SPX', 'catálogo: índices con yahoo ^GSPC / twelvedata SPX');
    const eurusd = M.catalog.find(function (s) { return s.id === 'EURUSD'; });
    ok(eurusd && eurusd.sources.twelvedata === 'EUR/USD' && eurusd.sources.yahoo === 'EURUSD=X', 'catálogo: FX con fuentes correctas');
    const xau = M.catalog.find(function (s) { return s.id === 'XAUUSD'; });
    ok(xau && xau.sources.yahoo === 'GC=F' && xau.sources.twelvedata === 'XAU/USD', 'catálogo: oro con fuentes correctas');
    const spy = M.catalog.find(function (s) { return s.id === 'SPY'; });
    ok(spy && spy.basePrice === 580 && spy.type === 'etf', 'catálogo: ETF con basePrice correcto');
  })();

  /* ----------------------------------------------------------------
   * 2. byId() / search()
   * ---------------------------------------------------------------- */
  (function testByAndSearch() {
    eq(M.byId('BTCUSDT').label, 'BTC/USDT', 'byId: BTCUSDT');
    eq(M.byId('btcusdt').id, 'BTCUSDT', 'byId: tolera minúsculas');
    eq(M.byId('SPX').sources.yahoo, '^GSPC', 'byId: SPX → ^GSPC');
    const unknown = M.byId('MIINVENTO');
    eq(unknown.id, 'MIINVENTO', 'byId: id sintético conserva el id');
    ok(unknown.type === 'stock' && unknown.basePrice > 0 && unknown.sources.yahoo, 'byId: spec sintético válido');
    ok(M.byId(null).id === 'CUSTOM', 'byId: null devuelve spec sintético');
    ok(M.byId('').id === 'CUSTOM', 'byId: cadena vacía devuelve spec sintético');

    eq(M.search('btc')[0].id, 'BTCUSDT', 'search: "btc" primero BTCUSDT');
    ok(M.search('bitcoin').some(function (s) { return s.id === 'BTCUSDT'; }), 'search: por nombre "bitcoin"');
    eq(M.search('AAPL')[0].id, 'AAPL', 'search: "AAPL"');
    ok(M.search('apple').some(function (s) { return s.id === 'AAPL'; }), 'search: por nombre "apple"');
    ok(M.search('oro').some(function (s) { return s.id === 'XAUUSD'; }), 'search: "oro" encuentra el oro');
    ok(M.search('indice').length > 0, 'search: insensible a acentos ("indice")');
    ok(M.search('nasdaq').length > 0, 'search: busca también en exchange');
    eq(M.search('', 5).length, 5, 'search: query vacía respeta el límite');
    eq(M.search('zzzzzz').length, 0, 'search: sin resultados');
    eq(M.search('btc', 2).length <= 2, true, 'search: respeta limit');
  })();

  /* ----------------------------------------------------------------
   * 3. Mapeo de intervalos
   * ---------------------------------------------------------------- */
  (function testIntervalMaps() {
    const expectedTD = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day', '1w': '1week' };
    const expectedBinance = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w' };
    Object.keys(expectedTD).forEach(function (tf) {
      eq(M.intervalMap.twelvedata[tf], expectedTD[tf], 'mapeo twelvedata ' + tf);
      eq(M.intervalMap.binance[tf], expectedBinance[tf], 'mapeo binance ' + tf);
    });
    eq(M.intervalMap.yahoo['1h'], '60m', 'mapeo yahoo 1h');
    eq(M.intervalMap.yahoo['4h'], '60m', 'mapeo yahoo 4h (se agrega desde 1h)');
    eq(M.intervalMap.yahoo['1d'], '1d', 'mapeo yahoo 1d');
    eq(M.intervalMap.yahoo['1w'], '1wk', 'mapeo yahoo 1w');
  })();

  /* ----------------------------------------------------------------
   * 4. Demo determinista sin red
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'demo' });
  {
    const r1 = await M.candles('AAPL', '1h', { limit: 600 });
    eq(r1.demo, true, 'demo: demo=true');
    eq(r1.source, 'demo', 'demo: source=demo');
    eq(r1.error, null, 'demo explícito: sin error');
    eq(r1.candles.length, 600, 'demo: 600 velas');
    ok(r1.candles.every(function (c) {
      return isFinite(c.t) && isFinite(c.o) && isFinite(c.h) && isFinite(c.l) && isFinite(c.c) &&
        c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c) && c.l > 0 && c.v >= 0;
    }), 'demo: OHLC coherentes');
    ok(r1.candles.every(function (c, i) { return i === 0 || c.t > r1.candles[i - 1].t; }), 'demo: tiempos ascendentes');
    ok(r1.candles.every(function (c) { return c.t % 3600 === 0; }), 'demo: velas 1h alineadas a la hora');
    near(r1.candles[r1.candles.length - 1].c, M.byId('AAPL').basePrice, M.byId('AAPL').basePrice * 0.001, 'demo: último cierre anclado a basePrice');

    const r2 = await M.candles('AAPL', '1h', { limit: 600, force: true });
    const strip = function (r) { return JSON.stringify(r.candles.slice(0, -1)); };
    eq(strip(r2), strip(r1), 'demo: determinista en la misma vela (semilla id+interval)');
    eq(JSON.stringify(r2.candles[r2.candles.length - 1].c), JSON.stringify(r1.candles[r1.candles.length - 1].c), 'demo: cierre de vela en curso determinista');

    const d1 = await M.candles('BTCUSDT', '1d', { limit: 100 });
    ok(d1.candles.every(function (c) { return c.t % 86400 === 0; }), 'demo: velas 1d alineadas al día');
    const h4 = await M.candles('XAUUSD', '4h', { limit: 50 });
    ok(h4.candles.every(function (c) { return c.t % 14400 === 0; }), 'demo: velas 4h alineadas a 4 h');
    const w1 = await M.candles('EURUSD', '1w', { limit: 50 });
    ok(w1.candles.every(function (c) { return c.t % 604800 === 0; }), 'demo: velas 1w alineadas a la semana');

    // Integración con IV.Indicators (modelo de datos compartido)
    const snap = I.analyze(r1.candles);
    eq(snap.ok, true, 'demo: analyze() funciona con las velas demo');
    eq(snap.stats.candles, 600, 'demo: analyze recibe 600 velas');
    eq(snap.stats.intervalSec, 3600, 'demo: analyze deduce intervalo 3600 s');
    ok(snap.patterns !== undefined && snap.verdict, 'demo: snapshot completo');
  }

  /* ----------------------------------------------------------------
   * 4b. Coherencia demo: la cotización se deriva de las velas demo
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'demo' }, { ws: 'off' });
  {
    // Camino demoQuote() (AAPL sin proveedor): cotización ^ velas del propio símbolo.
    const q = await M.quote('AAPL');
    eq(q.demo, true, 'coherencia demo: cotización marcada demo');
    eq(q.source, 'demo', 'coherencia demo: source demo');
    const chart = await M.candles('AAPL', '1h', { limit: 600, force: true });
    const cs = chart.candles;
    const last = cs[cs.length - 1];
    eq(q.price, last.c, 'coherencia demo: quote.price === último cierre de candles(AAPL,1h)');
    const ref = cs[cs.length - 25].c; // cierre de 24 velas 1h antes = 24 h exactas
    const expectedChange = last.c - ref;
    const expectedPct = (expectedChange / ref) * 100;
    near(q.change, expectedChange, 1e-9, 'coherencia demo: change = cierre actual − cierre de 24 h antes');
    near(q.changePct, expectedPct, 1e-9, 'coherencia demo: changePct calculado de la serie 1h');
    ok(q.high >= q.price && q.low <= q.price, 'coherencia demo: high/low envuelven el precio');
    const win = cs.slice(-24);
    near(q.high, Math.max.apply(null, win.map(function (c) { return c.h; })), 1e-9, 'coherencia demo: high = máximo de las últimas 24 velas 1h');
    near(q.low, Math.min.apply(null, win.map(function (c) { return c.l; })), 1e-9, 'coherencia demo: low = mínimo de las últimas 24 velas 1h');
    const expectedVol = win.reduce(function (s, c) { return s + c.v; }, 0);
    near(q.volume, expectedVol, Math.max(1, expectedVol * 0.05), 'coherencia demo: volume ≈ suma de las últimas 24 velas');
    // Signo coherente con el movimiento de 24 h de las propias velas del gráfico.
    eq(Math.sign(q.changePct), Math.sign(expectedChange), 'coherencia demo: signo de changePct == signo del movimiento 24 h');
    if (expectedChange > 0) ok(q.changePct > 0, 'coherencia demo: movimiento 24 h alcista ⇒ changePct > 0');
    else if (expectedChange < 0) ok(q.changePct < 0, 'coherencia demo: movimiento 24 h bajista ⇒ changePct < 0');
    else eq(q.changePct, 0, 'coherencia demo: movimiento 24 h nulo ⇒ changePct 0');
    // Determinismo dentro de la vela: el mismo precio exacto tras reiniciar.
    await setup({ demo: true, stockProvider: 'demo' }, { ws: 'off' });
    const q2 = await M.quote('AAPL');
    eq(q2.price, q.price, 'coherencia demo: precio determinista (anclado a la serie demo)');
    eq(Math.sign(q2.changePct), Math.sign(q.changePct), 'coherencia demo: signo determinista (misma vela)');
    // La vela en curso que empuja watchCandles cierra en el mismo precio.
    const wEvents = [];
    const offW = M.watchCandles('AAPL', '1h', function (candle) { wEvents.push(candle); });
    await waitFor(function () { return wEvents.length > 0; }, 2500, 'vela demo de watchCandles');
    offW();
    eq(wEvents[wEvents.length - 1].c, q2.price, 'coherencia demo: watchCandles y cotización comparten el último precio');
  }
  {
    // Camino de respaldo offline de cripto: cotización derivada de velas, coherente.
    await setup({ demo: true }, { ws: 'off', fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); } });
    const qb = await M.quote('BTCUSDT');
    ok(qb && qb.demo === true, 'coherencia demo cripto: cotización demo con proveedor caído');
    const chartB = await M.candles('BTCUSDT', '1h', { limit: 600, force: true });
    const csB = chartB.candles;
    const lastB = csB[csB.length - 1];
    eq(qb.price, lastB.c, 'coherencia demo cripto: quote.price === último cierre del gráfico');
    const refB = csB[csB.length - 25].c;
    near(qb.changePct, ((lastB.c - refB) / refB) * 100, 1e-9, 'coherencia demo cripto: changePct de 24 h');
    eq(Math.sign(qb.changePct), Math.sign(lastB.c - refB), 'coherencia demo cripto: signo de changePct coherente');
  }

  /* ----------------------------------------------------------------
   * 5. Degradación: demo con error si falla el proveedor, vacío si no demo
   * ---------------------------------------------------------------- */
  await setup({ demo: true });
  {
    const r = await M.candles('BTCUSDT', '1h', { limit: 100 });
    eq(r.demo, true, 'degradación: cripto cae a demo');
    ok(r.candles.length > 0, 'degradación: demo trae velas');
    ok(typeof r.error === 'string' && r.error.length > 0, 'degradación: incluye el motivo del fallo');
    ok(fetchCalls.length <= 4, 'degradación: nº de intentos acotado (' + fetchCalls.length + ')');
    await wait(250);
    const after = fetchCalls.length;
    await wait(150);
    eq(fetchCalls.length, after, 'degradación: sin bucles de reintento');

    // Con demo:false no se inventan datos.
    await setup({ demo: false }, { fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); } });
    const r2 = await M.candles('BTCUSDT', '1h', { limit: 100 });
    eq(r2.demo, false, 'demo desactivado: demo=false');
    eq(r2.candles.length, 0, 'demo desactivado: sin velas');
    ok(typeof r2.error === 'string' && r2.error.length > 0, 'demo desactivado: error informado');

    // Nunca rechaza la promesa (incluso con un proveedor que lanza).
    await setup({ demo: true }, {
      fetch: function () { throw new Error('boom de red'); }
    });
    const r3 = await M.candles('AAPL', '1d', { limit: 50 });
    ok(Array.isArray(r3.candles), 'candles(): la promesa siempre resuelve');
  }

  /* ----------------------------------------------------------------
   * 6. Parseo de Binance + fallback de hosts
   * ---------------------------------------------------------------- */
  function binanceRows(n) {
    const rows = [];
    for (let i = 0; i < n; i++) {
      rows.push([(T0 - (n - 1 - i) * 3600) * 1000, '100', '101', '99', '100.5', '10']);
    }
    return rows;
  }
  await setup({ demo: true }, {
    fetch: function (url) {
      if (url.indexOf('/api/v3/klines') >= 0) return jsonRes(binanceRows(120));
      return jsonRes({});
    }
  });
  {
    fetchCalls = [];
    const r = await M.candles('BTCUSDT', '1h', { limit: 100 });
    eq(r.source, 'binance', 'binance: source=binance');
    eq(r.demo, false, 'binance: demo=false');
    eq(r.candles.length, 100, 'binance: respeta limit');
    eq(r.candles[0].t, T0 - 99 * 3600, 'binance: t en segundos desde ms');
    near(r.candles[0].o, 100, 1e-12, 'binance: open parseado');
    near(r.candles[0].h, 101, 1e-12, 'binance: high parseado');
    near(r.candles[0].l, 99, 1e-12, 'binance: low parseado');
    near(r.candles[0].c, 100.5, 1e-12, 'binance: close parseado');
    near(r.candles[0].v, 10, 1e-12, 'binance: volume parseado');
    ok(fetchCalls[0].indexOf('api.binance.com') >= 0, 'binance: primer host configurado');
    ok(fetchCalls[0].indexOf('interval=1h') >= 0, 'binance: intervalo mapeado en la URL');
    ok(fetchCalls[0].indexOf('limit=100') >= 0, 'binance: limit en la URL');

    // Fallback: el primer host falla, el segundo responde.
    await setup({ demo: true }, {
      fetch: function (url) {
        if (url.indexOf('api.binance.com') >= 0) return Promise.reject(new TypeError('Failed to fetch'));
        if (url.indexOf('/api/v3/klines') >= 0) return jsonRes(binanceRows(60));
        return jsonRes({});
      }
    });
    fetchCalls = [];
    const r2 = await M.candles('BTCUSDT', '1h', { limit: 55 });
    eq(r2.source, 'binance', 'binance fallback: obtiene datos del host alternativo');
    eq(r2.demo, false, 'binance fallback: no cae a demo');
    eq(fetchCalls.length, 2, 'binance fallback: 2 intentos');
    ok(fetchCalls[1].indexOf('data-api.binance.vision') >= 0, 'binance fallback: usa data-api.binance.vision');
    eq(r2.candles.length, 55, 'binance fallback: velas');
  }

  /* ----------------------------------------------------------------
   * 7. Twelve Data (clave + mapeo de intervalos en la URL)
   * ---------------------------------------------------------------- */
  const tdValues = [
    { datetime: '2025-01-02 10:00:00', open: '100', high: '102', low: '99', close: '101', volume: '10' },
    { datetime: '2025-01-02 11:00:00', open: '101', high: '103', low: '100', close: '102', volume: '11' },
    { datetime: '2025-01-02 12:00:00', open: '102', high: '104', low: '101', close: '103', volume: '12' }
  ];
  await setup({ demo: true, twelveKey: 'CLAVE_FALSA', stockProvider: 'twelvedata' }, {
    fetch: function (url) {
      if (url.indexOf('/time_series') >= 0) return jsonRes({ meta: {}, values: tdValues });
      if (url.indexOf('/quote') >= 0) return jsonRes({ close: '103', percent_change: '1.5', volume: '1000', high: '104', low: '99', change: '1.5', datetime: '2025-01-02 12:00:00' });
      return jsonRes({});
    }
  });
  {
    const r = await M.candles('AAPL', '4h', { limit: 20 });
    eq(r.source, 'twelvedata', 'twelvedata: source');
    eq(r.demo, false, 'twelvedata: demo=false');
    eq(r.candles.length, 3, 'twelvedata: velas parseadas');
    eq(r.candles[0].t, Date.UTC(2025, 0, 2, 10, 0, 0) / 1000, 'twelvedata: datetime UTC parseado');
    near(r.candles[0].h, 102, 1e-12, 'twelvedata: high');
    const tsCall = fetchCalls.find(function (u) { return u.indexOf('/time_series') >= 0; });
    ok(tsCall.indexOf('interval=4h') >= 0, 'twelvedata: intervalo 4h en URL');
    ok(tsCall.indexOf('apikey=CLAVE_FALSA') >= 0, 'twelvedata: incluye apikey');
    ok(tsCall.indexOf('symbol=AAPL') >= 0, 'twelvedata: incluye symbol');
    // Mapeo de 1day / 1week en la URL
    await M.candles('AAPL', '1d', { limit: 20, force: true });
    await M.candles('AAPL', '1w', { limit: 20, force: true });
    const tsCalls = fetchCalls.filter(function (u) { return u.indexOf('/time_series') >= 0; });
    ok(tsCalls.some(function (u) { return u.indexOf('interval=1day') >= 0; }), 'twelvedata: mapeo 1d→1day');
    ok(tsCalls.some(function (u) { return u.indexOf('interval=1week') >= 0; }), 'twelvedata: mapeo 1w→1week');
  }

  /* ----------------------------------------------------------------
   * 8. Yahoo vía proxy CORS
   * ---------------------------------------------------------------- */
  const yahooPayload = {
    chart: {
      result: [{
        meta: {
          regularMarketPrice: 232.5, chartPreviousClose: 230, regularMarketDayHigh: 234,
          regularMarketDayLow: 229, regularMarketVolume: 50000000, regularMarketTime: 1700000000
        },
        timestamp: [T0, T0 + 86400],
        indicators: { quote: [{ open: [100, 101], high: [102, 103], low: [99, 100], close: [101, 102], volume: [10, 11] }] }
      }]
    }
  };
  await setup({ demo: true, stockProvider: 'yahoo' }, {
    fetch: function (url) {
      if (url.indexOf('allorigins') >= 0) return jsonRes(yahooPayload);
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.source, 'yahoo', 'yahoo: source vía proxy');
    eq(r.demo, false, 'yahoo: demo=false');
    eq(r.candles.length, 2, 'yahoo: velas parseadas');
    ok(fetchCalls[0].indexOf('allorigins') >= 0, 'yahoo: usa el proxy configurado');
    ok(fetchCalls[0].indexOf(encodeURIComponent('yahoo.com')) >= 0, 'yahoo: URL codificada dentro del proxy');
    // Cotización Yahoo con meta
    await M.candles('AAPL', '1d', { limit: 10, force: true }); // limpia caché de velas
    const q = await M.quote('AAPL');
    ok(q && q.source === 'yahoo', 'yahoo: cotización con source');
    near(q.price, 232.5, 1e-9, 'yahoo: precio regularMarketPrice');
    near(q.change, 2.5, 1e-9, 'yahoo: variación vs previousClose');
  }
  // Sin proxies: Yahoo no se intenta y degrada con mensaje claro.
  await setup({ demo: true, stockProvider: 'yahoo', corsProxies: [] }, {
    fetch: function () { return Promise.resolve(jsonRes({})); }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.demo, true, 'yahoo sin proxy: degrada a demo');
    ok(/proxy CORS/i.test(r.error || ''), 'yahoo sin proxy: mensaje explica el proxy CORS');
    eq(fetchCalls.length, 0, 'yahoo sin proxy: no hace peticiones inútiles');
  }

  /* ----------------------------------------------------------------
   * 9. Caché con TTL y deduplicación
   * ---------------------------------------------------------------- */
  await setup({ demo: true }, {
    fetch: function (url) {
      if (url.indexOf('/api/v3/klines') >= 0) return jsonRes(binanceRows(30));
      return jsonRes({});
    }
  });
  {
    fetchCalls = [];
    const a = await M.candles('ETHUSDT', '1h', { limit: 30 });
    eq(fetchCalls.length, 1, 'caché: primera llamada hace 1 petición');
    const b = await M.candles('ETHUSDT', '1h', { limit: 30 });
    eq(fetchCalls.length, 1, 'caché: segunda llamada sale de caché');
    eq(b.meta.cached, true, 'caché: meta.cached=true');
    eq(a.candles.length, b.candles.length, 'caché: mismo contenido');
    await M.candles('ETHUSDT', '1h', { limit: 30, force: true });
    eq(fetchCalls.length, 2, 'caché: force ignora la caché');

    // Deduplicación de peticiones concurrentes
    await setup({ demo: true }, {
      fetch: function (url) {
        if (url.indexOf('/api/v3/klines') >= 0) return jsonRes(binanceRows(20));
        return jsonRes({});
      }
    });
    fetchCalls = [];
    const [c1, c2] = await Promise.all([
      M.candles('SOLUSDT', '1h', { limit: 20 }),
      M.candles('SOLUSDT', '1h', { limit: 20 })
    ]);
    eq(fetchCalls.length, 1, 'dedupe: 2 llamadas concurrentes → 1 petición');
    eq(c1.candles.length, c2.candles.length, 'dedupe: ambas reciben datos');
  }

  /* ----------------------------------------------------------------
   * 9b. La caché no se degrada con series cortas (regresión del arnés)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, pollSec: 1 }, {
    ws: 'off',
    fetch: function (url) {
      if (url.indexOf('/api/v3/klines') >= 0) {
        const m = /limit=(\d+)/.exec(url);
        const n = m ? Number(m[1]) : 100;
        return jsonRes(binanceRows(n));
      }
      return jsonRes({});
    }
  });
  {
    fetchCalls = [];
    // 1) Serie grande cacheada (como al cargar el gráfico).
    const big = await M.candles('BTCUSDT', '1h', { limit: 900 });
    eq(big.candles.length, 900, 'caché larga: 900 velas');
    eq(fetchCalls.length, 1, 'caché larga: 1 petición');

    // 1b) Una respuesta corta forzada tampoco debe sustituir a la serie larga.
    await M.candles('BTCUSDT', '1h', { limit: 12, force: true });
    const afterShort = await M.candles('BTCUSDT', '1h', { limit: 900 });
    eq(afterShort.candles.length, 900, 'caché larga: una respuesta corta forzada no la sustituye');
    eq(afterShort.meta.cached, true, 'caché larga: sigue cacheada tras respuesta corta');

    // 2) Un sondeo interno con limit pequeño NO debe acortar la caché.
    const offWatch = M.watchCandles('BTCUSDT', '1h', function () {});
    await waitFor(function () {
      return fetchCalls.some(function (u) { return u.indexOf('limit=12') >= 0; });
    }, 2500, 'sondeo interno de watchCandles (limit=12)');
    offWatch();
    const afterPoll = await M.candles('BTCUSDT', '1h', { limit: 900 });
    eq(afterPoll.candles.length, 900, 'caché larga: el sondeo de 12 velas no la encoge');
    eq(afterPoll.meta.cached, true, 'caché larga: sigue saliendo de caché');

    // 3) Pedir una serie más larga que la cacheada fuerza refetch.
    const bigger = await M.candles('BTCUSDT', '1h', { limit: 1000 });
    eq(bigger.candles.length, 1000, 'caché: limit mayor que la cacheada → refetch y serie larga');
    eq(bigger.meta.cached, false, 'caché: refetch no marca cached');
    const callsAfter = fetchCalls.length;

    // 4) Pedir una serie más corta devuelve como máximo `limit` desde la caché
    //    y NO invalida la serie larga.
    const small = await M.candles('BTCUSDT', '1h', { limit: 10 });
    eq(small.candles.length, 10, 'caché: serie corta recortada al limit pedido');
    eq(small.meta.cached, true, 'caché: serie corta sale de caché');
    eq(fetchCalls.length, callsAfter, 'caché: la petición corta no refetchea');
    const stillBig = await M.candles('BTCUSDT', '1h', { limit: 1000 });
    eq(stillBig.candles.length, 1000, 'caché: la serie larga sigue intacta');
    ok(stillBig.candles[999].t > stillBig.candles[0].t, 'caché: serie ordenada tras recortes');
  }

  /* ----------------------------------------------------------------
   * 10. quote(): Binance, demo y null
   * ---------------------------------------------------------------- */
  await setup({ demo: true }, {
    fetch: function (url) {
      if (url.indexOf('/api/v3/ticker/24hr') >= 0) {
        return jsonRes({
          symbol: 'BTCUSDT', lastPrice: '97000', priceChange: '1000', priceChangePercent: '1.04',
          highPrice: '98000', lowPrice: '95000', volume: '1234.5', closeTime: 1700000005000
        });
      }
      if (url.indexOf('/api/v3/klines') >= 0) return jsonRes(binanceRows(30));
      return jsonRes({});
    }
  });
  {
    const q = await M.quote('BTCUSDT');
    ok(q && isFinite(q.price), 'quote: devuelve cotización');
    eq(q.id, 'BTCUSDT', 'quote: id');
    near(q.price, 97000, 1e-9, 'quote: price');
    near(q.change, 1000, 1e-9, 'quote: change');
    near(q.changePct, 1.04, 1e-9, 'quote: changePct');
    eq(q.source, 'binance', 'quote: source binance');
    eq(q.demo, false, 'quote: demo=false');
    eq(q.ts, 1700000005000, 'quote: ts del proveedor');
    const calls = fetchCalls.length;
    await M.quote('BTCUSDT');
    eq(fetchCalls.length, calls, 'quote: cachea 45 s');

    // Cuenta única con priceChangePercent ausente: changePct calculado
    await setup({ demo: true }, {
      fetch: function (url) {
        if (url.indexOf('/api/v3/ticker/24hr') >= 0) {
          return jsonRes({ symbol: 'ETHUSDT', lastPrice: '105', priceChange: '5', highPrice: '110', lowPrice: '100', volume: '5', closeTime: 1700000000000 });
        }
        return Promise.reject(new TypeError('Failed to fetch'));
      }
    });
    const q2 = await M.quote('ETHUSDT');
    near(q2.changePct, (5 / 100) * 100, 1e-9, 'quote: calcula changePct si falta');
  }

  await setup({ demo: true, stockProvider: 'demo' });
  {
    const q = await M.quote('AAPL');
    ok(q && q.demo === true, 'quote demo: marca demo');
    eq(q.source, 'demo', 'quote demo: source demo');
    near(q.price, M.byId('AAPL').basePrice, M.byId('AAPL').basePrice * 0.01, 'quote demo: precio junto a basePrice');
    ok(isFinite(q.high) && isFinite(q.low) && q.high >= q.price && q.low <= q.price, 'quote demo: high/low coherentes');
  }

  await setup({ demo: false }, { fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); } });
  {
    const q = await M.quote('AAPL');
    eq(q, null, 'quote sin demo y sin proveedor: null');
  }

  /* ----------------------------------------------------------------
   * 11. subscribeQuotes(): una sola conexión WS compartida
   * ---------------------------------------------------------------- */
  await setup({ demo: true, pollSec: 300 }, {
    ws: 'fake',
    fetch: function (url) {
      if (url.indexOf('/api/v3/ticker/24hr') >= 0) {
        return jsonRes({ symbol: 'BTCUSDT', lastPrice: '95000', priceChange: '500', priceChangePercent: '0.5', highPrice: '96000', lowPrice: '94000', volume: '10', closeTime: 1700000000000 });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const received1 = [], received2 = [];
    const off1 = M.subscribeQuotes([M.byId('BTCUSDT')], function (quotes, meta) { received1.push({ quotes: quotes, meta: meta }); });
    const ws = await getActiveWS('WS de cotizaciones');
    ok(ws.url.indexOf('wss://stream.binance.com:9443/stream?streams=') === 0, 'WS: URL combinada de Binance');
    ok(ws.url.indexOf('btcusdt@miniticker') >= 0 || ws.url.indexOf('btcusdt@miniTicker') >= 0, 'WS: stream miniTicker suscrito');

    ws.emit({
      stream: 'btcusdt@miniTicker',
      data: { e: '24hrMiniTicker', E: 1700000001000, s: 'BTCUSDT', c: '96000', o: '95000', h: '97000', l: '94000', v: '2222' }
    });
    await waitFor(function () { return received1.length > 0; }, 1500, 'cotización WS');
    const q1 = received1[received1.length - 1].quotes.BTCUSDT;
    near(q1.price, 96000, 1e-9, 'WS: precio miniTicker');
    eq(q1.source, 'binance-ws', 'WS: source binance-ws');
    eq(q1.demo, false, 'WS: demo=false');
    eq(received1[received1.length - 1].meta.source, 'binance-ws', 'WS: meta.source');

    const off2 = M.subscribeQuotes(['BTCUSDT'], function (quotes) { received2.push(quotes); });
    await wait(250);
    eq(activeWS().length, 1, 'WS: sigue habiendo una sola conexión activa con 2 suscriptores');
    activeWS()[0].emit({
      stream: 'btcusdt@miniTicker',
      data: { e: '24hrMiniTicker', E: 1700000002000, s: 'BTCUSDT', c: '96500', o: '95000', h: '97000', l: '94000', v: '2300' }
    });
    await waitFor(function () { return received2.length > 0; }, 1500, 'segundo suscriptor WS');
    near(received2[received2.length - 1].BTCUSDT.price, 96500, 1e-9, 'WS: segundo suscriptor recibe la actualización');

    off1();
    const count1 = received1.length;
    activeWS()[0].emit({
      stream: 'btcusdt@miniTicker',
      data: { e: '24hrMiniTicker', E: 1700000003000, s: 'BTCUSDT', c: '96700', o: '95000', h: '97000', l: '94000', v: '2400' }
    });
    await wait(150);
    eq(received1.length, count1, 'WS: el que se dio de baja ya no recibe');
    ok(received2.length >= 2, 'WS: el que sigue activo recibe');

    off2();
    await waitFor(function () { return activeWS().length === 0; }, 2500, 'cierre del WS al no quedar suscriptores');
    eq(activeWS().length, 0, 'WS: se cierra la conexión cuando no quedan suscriptores');
  }

  /* ----------------------------------------------------------------
   * 12. watchCandles() con stream @kline
   * ---------------------------------------------------------------- */
  await setup({ demo: true, pollSec: 300 }, {
    ws: 'fake',
    fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); }
  });
  {
    const events = [];
    const off = M.watchCandles('ETHUSDT', '1h', function (candle, meta) { events.push({ candle: candle, meta: meta }); });
    const ws = await getActiveWS('WS de velas');
    ok(ws.url.indexOf('@kline_1h') >= 0, 'watchCandles: suscribe stream @kline_1h');

    const t = 1733000000;
    ws.emit({
      stream: 'ethusdt@kline_1h',
      data: { e: 'kline', E: Date.now(), s: 'ETHUSDT', k: { t: t * 1000, o: '10', h: '12', l: '9', c: '11', v: '100', i: '1h', x: false } }
    });
    await waitFor(function () { return events.length >= 1; }, 1500, 'vela en curso');
    eq(events[0].candle.t, t, 'watchCandles: t en segundos');
    near(events[0].candle.c, 11, 1e-9, 'watchCandles: cierre');
    eq(events[0].meta.closed, false, 'watchCandles: closed=false en curso');
    eq(events[0].meta.source, 'binance-ws', 'watchCandles: source');
    eq(events[0].meta.demo, false, 'watchCandles: demo=false');

    ws.emit({
      stream: 'ethusdt@kline_1h',
      data: { e: 'kline', E: Date.now(), s: 'ETHUSDT', k: { t: t * 1000, o: '10', h: '12', l: '9', c: '11.5', v: '120', i: '1h', x: true } }
    });
    await waitFor(function () { return events.some(function (e) { return e.meta.closed && e.candle.t === t; }); }, 1500, 'vela cerrada');
    const closedEv = events.filter(function (e) { return e.candle.t === t && e.meta.closed; })[0];
    near(closedEv.candle.c, 11.5, 1e-9, 'watchCandles: cierre final de la vela');

    // Nueva vela: primero debe cerrar la anterior, luego emitir la nueva.
    events.length = 0;
    ws.emit({
      stream: 'ethusdt@kline_1h',
      data: { e: 'kline', E: Date.now(), s: 'ETHUSDT', k: { t: (t + 3600) * 1000, o: '11.5', h: '13', l: '11', c: '12', v: '10', i: '1h', x: false } }
    });
    await waitFor(function () { return events.some(function (e) { return e.candle.t === t + 3600; }); }, 1500, 'nueva vela');
    const idxNew = events.findIndex(function (e) { return e.candle.t === t + 3600; });
    ok(idxNew > 0, 'watchCandles: emite la vela anterior antes de la nueva');
    eq(events[idxNew - 1].meta.closed, true, 'watchCandles: cierra la vela anterior al avanzar');
    eq(events[idxNew].meta.closed, false, 'watchCandles: nueva vela abierta');

    off();
    await waitFor(function () { return activeWS().length === 0; }, 2500, 'cierre tras unsubscribe de velas');
    eq(activeWS().length, 0, 'watchCandles: unsubscribe cierra el WS');
  }

  /* ----------------------------------------------------------------
   * 13. watchCandles() en modo demo
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'demo' }, { ws: 'off' });
  {
    const events = [];
    const off = M.watchCandles('AAPL', '1h', function (candle, meta) { events.push({ candle: candle, meta: meta }); });
    await waitFor(function () { return events.length >= 1; }, 2500, 'vela demo');
    eq(events[0].meta.demo, true, 'watchCandles demo: demo=true');
    eq(events[0].meta.source, 'demo', 'watchCandles demo: source demo');
    ok(isFinite(events[0].candle.c) && events[0].candle.t % 3600 === 0, 'watchCandles demo: vela válida');
    off();
  }

  /* ----------------------------------------------------------------
   * 14. subscribeQuotes() con polling REST (sin WebSocket)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, pollSec: 1 }, {
    ws: 'off',
    fetch: function (url) {
      if (url.indexOf('/api/v3/ticker/24hr') >= 0) {
        return jsonRes({ symbol: 'SOLUSDT', lastPrice: '188', priceChange: '3', priceChangePercent: '1.62', highPrice: '190', lowPrice: '180', volume: '500', closeTime: 1700000000000 });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const got = [];
    const off = M.subscribeQuotes([M.byId('SOLUSDT')], function (quotes, meta) {
      if (quotes.SOLUSDT) got.push({ quote: quotes.SOLUSDT, meta: meta });
    });
    await waitFor(function () { return got.length > 0; }, 3500, 'cotización por polling REST');
    near(got[got.length - 1].quote.price, 188, 1e-9, 'polling: precio REST');
    eq(got[got.length - 1].quote.source, 'binance', 'polling: source binance (sin WS)');
    off();
  }

  /* ----------------------------------------------------------------
   * 15. subscribeQuotes() demo (1,5 s) y baja
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'demo' }, { ws: 'off' });
  {
    const got = [];
    const off = M.subscribeQuotes(['AAPL', 'MSFT'], function (quotes) { got.push(quotes); });
    await waitFor(function () { return got.length > 0; }, 3000, 'cotización demo suscrita');
    const q = got[got.length - 1].AAPL;
    ok(q && q.demo === true && isFinite(q.price), 'suscripción demo: cotización sintética');
    off();
    const n = got.length;
    await wait(1800);
    eq(got.length, n, 'suscripción demo: al cancelar deja de emitir');
  }

  /* ----------------------------------------------------------------
   * 16. fundamentals()
   * ---------------------------------------------------------------- */
  const cgPayload = [{
    id: 'bitcoin', symbol: 'btc', market_cap: 1900000000000, total_volume: 30000000000,
    circulating_supply: 19800000, total_supply: 21000000, max_supply: 21000000,
    ath: 108000, ath_change_percentage: -10.5, price_change_percentage_24h: 1.2,
    price_change_percentage_7d_in_currency: 3.4, price_change_percentage_30d_in_currency: 12.5,
    price_change_percentage_1y_in_currency: 80
  }];
  await setup({ demo: true, coingeckoKey: '' }, {
    fetch: function (url) {
      if (url.indexOf('coingecko.com/api/v3/coins/markets') >= 0) return jsonRes(cgPayload);
      return jsonRes({});
    }
  });
  {
    fetchCalls = [];
    const f = await M.fundamentals('BTCUSDT');
    eq(f.ok, true, 'fundamentales cripto: ok');
    eq(f.source, 'coingecko', 'fundamentales cripto: source coingecko');
    near(f.data.marketCap, 1900000000000, 1, 'fundamentales cripto: marketCap');
    near(f.data.volume24h, 30000000000, 1, 'fundamentales cripto: volume24h');
    near(f.data.circulating, 19800000, 1, 'fundamentales cripto: circulating');
    near(f.data.maxSupply, 21000000, 1, 'fundamentales cripto: maxSupply');
    near(f.data.athChangePct, -10.5, 1e-9, 'fundamentales cripto: athChangePct');
    near(f.data.changes.d7, 3.4, 1e-9, 'fundamentales cripto: cambio 7d');
    near(f.data.changes.y1, 80, 1e-9, 'fundamentales cripto: cambio 1y');
    eq(f.data.sector, 'Criptomonedas', 'fundamentales cripto: sector');
    ok(f.data.asOf > 0, 'fundamentales cripto: asOf');
    const calls = fetchCalls.length;
    const f2 = await M.fundamentals('BTCUSDT');
    eq(fetchCalls.length, calls, 'fundamentales cripto: cachea 5 min');
    eq(f2.ok, true, 'fundamentales cripto: cache ok');

    // CoinGecko con clave usa la cabecera x-cg-demo-api-key
    await setup({ demo: true, coingeckoKey: 'CG_KEY' }, {
      fetch: function (url, opts) {
        if (url.indexOf('coingecko.com') >= 0) {
          ok(opts && opts.headers && opts.headers['x-cg-demo-api-key'] === 'CG_KEY', 'fundamentales cripto: usa cabecera x-cg-demo-api-key');
          return jsonRes(cgPayload);
        }
        return jsonRes({});
      }
    });
    const f3 = await M.fundamentals('ETHUSDT');
    eq(f3.ok, true, 'fundamentales cripto con clave: ok');
  }

  // Acciones sin clave: mensaje exacto del SPEC.
  await setup({ demo: true });
  {
    const f = await M.fundamentals('AAPL');
    eq(f.ok, false, 'fundamentales acción sin clave: ok=false');
    eq(f.source, null, 'fundamentales acción sin clave: source null');
    eq(f.data, null, 'fundamentales acción sin clave: data null');
    eq(f.error, 'Configura una clave de Twelve Data para fundamentales de acciones.', 'fundamentales acción sin clave: mensaje del SPEC');
  }

  // Acciones con clave: profile + statistics + quote normalizados.
  await setup({ demo: true, twelveKey: 'TD_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('/profile') >= 0) return jsonRes({ symbol: 'AAPL', name: 'Apple Inc.', sector: 'Technology', industry: 'Consumer Electronics' });
      if (url.indexOf('/statistics') >= 0) {
        return jsonRes({
          statistics: {
            valuations_metrics: { market_capitalization: 3400000000000, trailing_pe: 35.2 },
            financials: { dividend_yield: 0.55 },
            stock_price_summary: { fifty_two_week_high: 260, fifty_two_week_low: 160 },
            stock_statistics: { beta: 1.2, average_volume: 55000000 }
          }
        });
      }
      if (url.indexOf('/quote') >= 0) return jsonRes({ close: 232, percent_change: 1.1, volume: 50000000 });
      return jsonRes({});
    }
  });
  {
    const f = await M.fundamentals('AAPL');
    eq(f.ok, true, 'fundamentales acción: ok');
    eq(f.source, 'twelvedata', 'fundamentales acción: source twelve data');
    near(f.data.marketCap, 3400000000000, 1, 'fundamentales acción: marketCap');
    near(f.data.pe, 35.2, 1e-9, 'fundamentales acción: pe');
    near(f.data.high52, 260, 1e-9, 'fundamentales acción: high52');
    near(f.data.low52, 160, 1e-9, 'fundamentales acción: low52');
    near(f.data.beta, 1.2, 1e-9, 'fundamentales acción: beta');
    near(f.data.avgVolume, 55000000, 1, 'fundamentales acción: avgVolume');
    eq(f.data.sector, 'Technology', 'fundamentales acción: sector');
    eq(f.data.industry, 'Consumer Electronics', 'fundamentales acción: industry');
    near(f.data.changes.d1, 1.1, 1e-9, 'fundamentales acción: cambio diario');
    eq(f.data.source, 'twelvedata', 'fundamentales acción: data.source');
  }

  /* ----------------------------------------------------------------
   * 17. getStatus() y evento market:status
   * ---------------------------------------------------------------- */
  await setup({ demo: true }, { fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); } });
  {
    const events = [];
    const onStatus = function (s) { events.push(s); };
    U.bus.on('market:status', onStatus);
    await M.candles('BTCUSDT', '1h', { limit: 50 });
    const st = M.getStatus();
    ok(typeof st === 'object', 'status: objeto');
    ok(['online', 'provider', 'demo', 'lastError', 'crypto', 'stocks', 'ts'].every(function (k) { return k in st; }), 'status: todas las claves del contrato');
    ok(typeof st.online === 'boolean', 'status: online booleano');
    eq(typeof st.crypto.connected, 'boolean', 'status: crypto.connected booleano');
    eq(typeof st.crypto.host, 'string', 'status: crypto.host string');
    ok(st.stocks && 'provider' in st.stocks && 'ok' in st.stocks, 'status: stocks.provider/ok');
    ok(st.ts > 0, 'status: ts');
    ok(events.length > 0, 'status: emite market:status al degradar');
    const last = events[events.length - 1];
    ok('lastError' in last && typeof last.demo === 'boolean', 'status: evento con forma del contrato');
    U.bus.off('market:status', onStatus);
  }

  /* ----------------------------------------------------------------
   * 18. shutdown() limpia timers y permite reiniciar
   * ---------------------------------------------------------------- */
  {
    await setup({ demo: true, pollSec: 1 }, { ws: 'off', fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); } });
    const off = M.subscribeQuotes(['AAPL'], function () {});
    await wait(120);
    M.shutdown();
    off();
    await wait(120);
    eq(!!M.getStatus(), true, 'shutdown: getStatus sigue disponible');
    M.init({ demo: true, stockProvider: 'demo' });
    const r = await M.candles('AAPL', '1h', { limit: 10 });
    eq(r.demo, true, 'shutdown: reinicio con init funciona');
    M.shutdown();
  }

  /* ----------------------------------------------------------------
   * Cierre
   * ---------------------------------------------------------------- */
  M.shutdown();
  globalThis.fetch = REAL_FETCH;
  globalThis.WebSocket = REAL_WS;

  console.log('OK ' + passed + ' pruebas');
})().catch(function (err) {
  try { M.shutdown(); } catch (_) { /* ignore */ }
  try { globalThis.fetch = REAL_FETCH; globalThis.WebSocket = REAL_WS; } catch (_) { /* ignore */ }
  console.error('FALLO EN PRUEBAS DE MARKET');
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
