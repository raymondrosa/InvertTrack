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
    ok(btc.sources.coinbase === 'BTC-USD', 'catálogo: BTCUSDT con sources.coinbase BTC-USD');
    const aapl = M.catalog.find(function (s) { return s.id === 'AAPL'; });
    ok(aapl && aapl.sources.twelvedata === 'AAPL' && aapl.sources.yahoo === 'AAPL', 'catálogo: sources de AAPL');
    ok(aapl.sources.finnhub === 'AAPL' && aapl.sources.alphavantage === 'AAPL', 'catálogo: AAPL con sources finnhub/alphavantage');
    ok(aapl.sources.coinbase === 'AAPL-USD', 'catálogo: AAPL con sources.coinbase');
    const spx = M.catalog.find(function (s) { return s.id === 'SPX'; });
    ok(spx && spx.sources.yahoo === '^GSPC' && spx.sources.twelvedata === 'SPX', 'catálogo: índices con yahoo ^GSPC / twelvedata SPX');
    ok(spx.sources.finnhub === '^GSPC', 'catálogo: índices con sources.finnhub');
    const eurusd = M.catalog.find(function (s) { return s.id === 'EURUSD'; });
    ok(eurusd && eurusd.sources.twelvedata === 'EUR/USD' && eurusd.sources.yahoo === 'EURUSD=X', 'catálogo: FX con fuentes correctas');
    ok(eurusd.sources.fx && eurusd.sources.fx.base === 'EUR' && eurusd.sources.fx.quote === 'USD', 'catálogo: FX con sources.fx para Frankfurter');
    const xau = M.catalog.find(function (s) { return s.id === 'XAUUSD'; });
    ok(xau && xau.sources.yahoo === 'GC=F' && xau.sources.twelvedata === 'XAU/USD', 'catálogo: oro con fuentes correctas');
    const spy = M.catalog.find(function (s) { return s.id === 'SPY'; });
    ok(spy && spy.basePrice === 580 && spy.type === 'etf', 'catálogo: ETF con basePrice correcto');
    ok(spy.sources.finnhub === 'SPY' && spy.sources.alphavantage === 'SPY', 'catálogo: ETF con sources finnhub/alphavantage');
    ok(spy.sources.coinbase === 'SPY-USD', 'catálogo: ETF con sources.coinbase');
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
    eq(M.intervalMap.finnhub['1d'], 'D', 'mapeo finnhub 1d');
    eq(M.intervalMap.finnhub['1h'], '60', 'mapeo finnhub 1h');
    eq(M.intervalMap.finnhub['1w'], 'W', 'mapeo finnhub 1w');
    eq(M.intervalMap.alphavantage['1d'], 'TIME_SERIES_DAILY', 'mapeo alphavantage 1d');
    eq(M.intervalMap.alphavantage['1w'], 'TIME_SERIES_WEEKLY', 'mapeo alphavantage 1w');
    eq(M.intervalMap.alphavantage['1h'], '60min', 'mapeo alphavantage 1h');
    eq(M.intervalMap.frankfurter['1d'], 'daily', 'mapeo frankfurter 1d');
    eq(M.intervalMap.coinbase['1m'], 60, 'mapeo coinbase 1m');
    eq(M.intervalMap.coinbase['5m'], 300, 'mapeo coinbase 5m');
    eq(M.intervalMap.coinbase['15m'], 900, 'mapeo coinbase 15m');
    eq(M.intervalMap.coinbase['30m'], 900, 'mapeo coinbase 30m (agrega 15m)');
    eq(M.intervalMap.coinbase['1h'], 3600, 'mapeo coinbase 1h');
    eq(M.intervalMap.coinbase['4h'], 3600, 'mapeo coinbase 4h (agrega 1h)');
    eq(M.intervalMap.coinbase['1d'], 86400, 'mapeo coinbase 1d');
    eq(M.intervalMap.coinbase['1w'], 86400, 'mapeo coinbase 1w (agrega 1d)');
    eq(M.intervalMap.coinbaseAdvanced['1d'], 'ONE_DAY', 'mapeo coinbase advanced 1d');
    eq(M.intervalMap.coinbaseAdvanced['1h'], 'ONE_HOUR', 'mapeo coinbase advanced 1h');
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
    ok(fetchCalls.length <= 8, 'degradación: nº de intentos acotado (' + fetchCalls.length + ')');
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
    const yahooUrl = decodeURIComponent(fetchCalls[0]);
    ok(yahooUrl.indexOf('period1=') >= 0 && yahooUrl.indexOf('period2=') >= 0, 'yahoo: usa period1/period2 para la ventana exacta');
    ok(yahooUrl.indexOf('range=') < 0, 'yahoo: ya no usa range=');
    ok(yahooUrl.indexOf('interval=1d') >= 0, 'yahoo: intervalo en la URL');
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

  // Yahoo 4h: se pide 1h y se agrega en bloques de 4 (ventana period1/period2).
  const yahoo4hBase = 1700006400; // alineado a 4 h
  await setup({ demo: true, stockProvider: 'yahoo' }, {
    fetch: function () {
      const n = 8;
      const ts = [], o = [], h = [], l = [], c = [], v = [];
      for (let i = 0; i < n; i++) {
        ts.push(yahoo4hBase + i * 3600);
        o.push(100 + i); h.push(101 + i); l.push(99 + i); c.push(100.5 + i); v.push(10);
      }
      return jsonRes({ chart: { result: [{ meta: {}, timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }] } });
    }
  });
  {
    const r = await M.candles('AAPL', '4h', { limit: 2 });
    eq(r.source, 'yahoo', 'yahoo 4h: source');
    eq(r.candles.length, 2, 'yahoo 4h: agrega 8 velas 1h en 2 de 4 h');
    eq(r.candles[0].t, yahoo4hBase, 'yahoo 4h: inicio del bloque alineado');
    eq(r.candles[1].t, yahoo4hBase + 14400, 'yahoo 4h: segundo bloque');
    near(r.candles[0].o, 100, 1e-9, 'yahoo 4h: open del primer bloque');
    near(r.candles[0].h, 104, 1e-9, 'yahoo 4h: high del primer bloque');
    near(r.candles[0].c, 103.5, 1e-9, 'yahoo 4h: close del primer bloque');
    near(r.candles[0].v, 40, 1e-9, 'yahoo 4h: volumen sumado');
    const call = decodeURIComponent(fetchCalls[0] || '');
    ok(call.indexOf('interval=60m') >= 0, 'yahoo 4h: pide interval=60m');
    ok(call.indexOf('period1=') >= 0 && call.indexOf('period2=') >= 0, 'yahoo 4h: ventana period1/period2');
  }

  /* ----------------------------------------------------------------
   * 8b. Finnhub (clave gratuita)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'finnhub', finnhubKey: 'FH_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('/stock/candle') >= 0) {
        return jsonRes({
          s: 'ok',
          t: [T0, T0 + 86400, T0 + 2 * 86400],
          o: [100, 101, 102], h: [102, 103, 104], l: [99, 100, 101], c: [101, 102, 103], v: [10, 11, 12]
        });
      }
      if (url.indexOf('finnhub.io/api/v1/quote') >= 0) {
        return jsonRes({ c: 190, d: 2, dp: 1.064, h: 191, l: 188, o: 188, pc: 188, t: 1700000000 });
      }
      if (url.indexOf('/stock/metric') >= 0) {
        return jsonRes({
          metric: {
            marketCapitalization: 3000000, peTTM: 30.5, epsTTM: 6.5, beta: 1.2,
            '52WeekHigh': 200, '52WeekLow': 120, dividendYieldIndicatedAnnual: 0.55,
            '3MonthAverageTradingVolume': 50
          }
        });
      }
      if (url.indexOf('/stock/profile2') >= 0) {
        return jsonRes({ name: 'Apple Inc.', finnhubIndustry: 'Technology', marketCapitalization: 3000000, shareOutstanding: 15000, currency: 'USD' });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 3 });
    eq(r.source, 'finnhub', 'finnhub: candles source');
    eq(r.demo, false, 'finnhub: candles demo=false');
    eq(r.candles.length, 3, 'finnhub: velas parseadas');
    eq(r.candles[0].t, T0, 'finnhub: t en segundos');
    near(r.candles[0].h, 102, 1e-9, 'finnhub: high parseado');
    const call = fetchCalls.find(function (u) { return u.indexOf('/stock/candle') >= 0; });
    ok(call && call.indexOf('resolution=D') >= 0, 'finnhub: resolución D para 1d');
    ok(call && call.indexOf('from=') >= 0 && call.indexOf('to=') >= 0, 'finnhub: ventana from/to');
    ok(call && call.indexOf('token=FH_KEY') >= 0, 'finnhub: incluye token');

    const q = await M.quote('AAPL');
    ok(q && q.source === 'finnhub', 'finnhub: quote source');
    near(q.price, 190, 1e-9, 'finnhub: quote price');
    near(q.change, 2, 1e-9, 'finnhub: quote change');
    near(q.changePct, 1.064, 1e-9, 'finnhub: quote changePct');
    eq(q.ts, 1700000000000, 'finnhub: quote ts ms');
    eq(M.getStatus().stocks.provider, 'finnhub', 'finnhub: getStatus refleja la fuente');

    const f = await M.fundamentals('AAPL');
    eq(f.ok, true, 'finnhub: fundamentales ok');
    eq(f.source, 'finnhub', 'finnhub: fundamentales source');
    near(f.data.marketCap, 3e12, 1, 'finnhub: marketCap (millones → absoluto)');
    near(f.data.high52, 200, 1e-9, 'finnhub: high52');
    near(f.data.low52, 120, 1e-9, 'finnhub: low52');
    near(f.data.pe, 30.5, 1e-9, 'finnhub: pe');
    near(f.data.eps, 6.5, 1e-9, 'finnhub: eps');
    near(f.data.dividendYield, 0.55, 1e-9, 'finnhub: dividendYield');
    near(f.data.beta, 1.2, 1e-9, 'finnhub: beta');
    near(f.data.avgVolume, 50e6, 1, 'finnhub: avgVolume');
    eq(f.data.sector, 'Technology', 'finnhub: sector/industria');
  }

  /* ----------------------------------------------------------------
   * 8c. Alpha Vantage (clave gratuita)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'alphavantage', alphaVantageKey: 'AV_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('GLOBAL_QUOTE') >= 0) {
        return jsonRes({
          'Global Quote': {
            '01. symbol': 'AAPL', '02. open': '188', '03. high': '191', '04. low': '187',
            '05. price': '190', '06. volume': '50000000', '07. latest trading day': '2024-11-14',
            '08. previous close': '188', '09. change': '2', '10. change percent': '1.0638%'
          }
        });
      }
      if (url.indexOf('TIME_SERIES_DAILY') >= 0) {
        return jsonRes({
          'Meta Data': {},
          'Time Series (Daily)': {
            '2024-11-12': { '1. open': '180', '2. high': '182', '3. low': '179', '4. close': '181', '5. volume': '100' },
            '2024-11-13': { '1. open': '181', '2. high': '183', '3. low': '180', '4. close': '182', '5. volume': '110' },
            '2024-11-14': { '1. open': '182', '2. high': '184', '3. low': '181', '4. close': '183', '5. volume': '120' }
          }
        });
      }
      if (url.indexOf('TIME_SERIES_INTRADAY') >= 0) {
        return jsonRes({
          'Meta Data': {},
          'Time Series (60min)': {
            '2024-11-14 10:00:00': { '1. open': '180', '2. high': '181', '3. low': '179', '4. close': '180.5', '5. volume': '10' },
            '2024-11-14 11:00:00': { '1. open': '180.5', '2. high': '182', '3. low': '180', '4. close': '181.5', '5. volume': '12' }
          }
        });
      }
      if (url.indexOf('OVERVIEW') >= 0) {
        return jsonRes({
          Symbol: 'AAPL', MarketCapitalization: '3400000000000', PERatio: '35.2', EPS: '6.1',
          DividendYield: '0.0055', Beta: '1.2', '52WeekHigh': '260', '52WeekLow': '160',
          Sector: 'Technology', Industry: 'Consumer Electronics', SharesOutstanding: '15000000000'
        });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 600 });
    eq(r.source, 'alphavantage', 'alphavantage: candles source');
    eq(r.demo, false, 'alphavantage: candles demo=false');
    eq(r.candles.length, 3, 'alphavantage: histórico corto devuelve lo disponible');
    eq(r.error, null, 'alphavantage: histórico corto no es error');
    eq(r.candles[0].t, Date.UTC(2024, 10, 12) / 1000, 'alphavantage: fecha UTC parseada');
    near(r.candles[0].h, 182, 1e-9, 'alphavantage: high');
    const call = fetchCalls.find(function (u) { return u.indexOf('TIME_SERIES_DAILY') >= 0; });
    ok(call && call.indexOf('outputsize=full') >= 0, 'alphavantage: outputsize=full para limit > 100');
    ok(call && call.indexOf('symbol=AAPL') >= 0 && call.indexOf('apikey=AV_KEY') >= 0, 'alphavantage: símbolo y clave en URL');

    // Intraday: TIME_SERIES_INTRADAY con interval=60min
    await M.candles('AAPL', '1h', { limit: 500, force: true });
    const intra = fetchCalls.find(function (u) { return u.indexOf('TIME_SERIES_INTRADAY') >= 0; });
    ok(intra && intra.indexOf('interval=60min') >= 0, 'alphavantage: mapeo 1h→60min');

    const q = await M.quote('AAPL');
    ok(q && q.source === 'alphavantage', 'alphavantage: quote source');
    near(q.price, 190, 1e-9, 'alphavantage: quote price');
    near(q.change, 2, 1e-9, 'alphavantage: quote change');
    near(q.changePct, 1.0638, 1e-9, 'alphavantage: changePct sin %');
    near(q.high, 191, 1e-9, 'alphavantage: quote high');
    near(q.low, 187, 1e-9, 'alphavantage: quote low');
    near(q.volume, 50000000, 1, 'alphavantage: quote volume');

    const f = await M.fundamentals('AAPL');
    eq(f.ok, true, 'alphavantage: fundamentales ok');
    eq(f.source, 'alphavantage', 'alphavantage: fundamentales source');
    near(f.data.marketCap, 3.4e12, 1, 'alphavantage: marketCap');
    near(f.data.pe, 35.2, 1e-9, 'alphavantage: pe');
    near(f.data.eps, 6.1, 1e-9, 'alphavantage: eps');
    near(f.data.beta, 1.2, 1e-9, 'alphavantage: beta');
    near(f.data.high52, 260, 1e-9, 'alphavantage: high52');
    near(f.data.low52, 160, 1e-9, 'alphavantage: low52');
    eq(f.data.sector, 'Technology', 'alphavantage: sector');
    eq(f.data.industry, 'Consumer Electronics', 'alphavantage: industry');
  }

  /* ----------------------------------------------------------------
   * 8d. Frankfurter (FX diario sin clave)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'auto', corsProxies: [], twelveKey: '', finnhubKey: '', alphaVantageKey: '' }, {
    fetch: function (url) {
      if (url.indexOf('frankfurter') >= 0) {
        return jsonRes({
          base: 'EUR',
          rates: {
            '2024-11-12': { USD: 1.08 },
            '2024-11-13': { USD: 1.085 },
            '2024-11-14': { USD: 1.09 }
          }
        });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('EURUSD', '1d', { limit: 10 });
    eq(r.source, 'frankfurter', 'frankfurter: candles source');
    eq(r.demo, false, 'frankfurter: candles demo=false');
    eq(r.candles.length, 3, 'frankfurter: velas diarias');
    near(r.candles[2].c, 1.09, 1e-12, 'frankfurter: último cierre');
    eq(r.candles[2].t, Date.UTC(2024, 10, 14) / 1000, 'frankfurter: fecha UTC');
    const call = fetchCalls.find(function (u) { return u.indexOf('frankfurter') >= 0; });
    ok(call && call.indexOf('from=EUR') >= 0 && call.indexOf('to=USD') >= 0, 'frankfurter: par base/quote en URL');
    ok(call && call.indexOf('api.frankfurter.app') >= 0, 'frankfurter: host principal');

    const q = await M.quote('EURUSD');
    ok(q && q.source === 'frankfurter', 'frankfurter: quote source');
    near(q.price, 1.09, 1e-12, 'frankfurter: quote price');
    near(q.change, 0.005, 1e-12, 'frankfurter: quote change');
    near(q.changePct, (0.005 / 1.085) * 100, 1e-9, 'frankfurter: quote changePct');

    // Solo soporta 1d: para 1h degrada a demo sin peticiones extra.
    const calls = fetchCalls.length;
    const r1h = await M.candles('EURUSD', '1h', { limit: 20, force: true });
    eq(r1h.demo, true, 'frankfurter 1h: degrada a demo');
    eq(fetchCalls.length, calls, 'frankfurter 1h: no hace peticiones de Frankfurter');
  }

  /* ----------------------------------------------------------------
   * 8e. Orden auto y claves ausentes (SPEC §23.1)
   * ---------------------------------------------------------------- */
  const autoOrder = [];
  await setup({
    demo: true,
    twelveKey: 'TD_KEY',
    finnhubKey: 'FH_KEY',
    alphaVantageKey: 'AV_KEY',
    corsProxies: ['https://proxy.test/raw?url={url}']
  }, {
    fetch: function (url) {
      autoOrder.push(url);
      if (url.indexOf('twelvedata.com/time_series') >= 0) return jsonRes({ status: 'error', message: 'límite alcanzado' });
      if (url.indexOf('finnhub.io/api/v1/stock/candle') >= 0) {
        return jsonRes({ s: 'ok', t: [T0], o: [1], h: [2], l: [0.5], c: [1.5], v: [1] });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.source, 'finnhub', 'auto: Twelve Data falla → Finnhub responde');
    eq(r.demo, false, 'auto: datos reales');
    ok(autoOrder.length >= 2, 'auto: intenta más de un proveedor');
    ok(autoOrder[0].indexOf('twelvedata') >= 0, 'auto: primero Twelve Data');
    ok(autoOrder[1].indexOf('finnhub') >= 0, 'auto: segundo Finnhub');
  }
  // Sin doce clave: se ignora Twelve Data y se usa Finnhub.
  await setup({ demo: true, finnhubKey: 'FH_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('finnhub.io/api/v1/stock/candle') >= 0) {
        return jsonRes({ s: 'ok', t: [T0], o: [1], h: [2], l: [0.5], c: [1.5], v: [1] });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.source, 'finnhub', 'auto sin claves opcionales: usa Finnhub');
    ok(!fetchCalls.some(function (u) { return u.indexOf('twelvedata') >= 0; }), 'auto: sin clave no llama a Twelve Data');
    ok(!fetchCalls.some(function (u) { return u.indexOf('alphavantage') >= 0; }), 'auto: sin clave no llama a Alpha Vantage');
  }
  // Proveedor explícito sin clave: degrada con mensaje claro, sin romper.
  await setup({ demo: true, stockProvider: 'finnhub', finnhubKey: '' }, {
    fetch: function () { return Promise.reject(new TypeError('Failed to fetch')); }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.demo, true, 'finnhub sin clave: degrada a demo');
    ok(/Finnhub/i.test(r.error || ''), 'finnhub sin clave: mensaje menciona Finnhub');
    eq(fetchCalls.length, 0, 'finnhub sin clave: no hace peticiones');
  }
  {
    const cfg = M.getConfig();
    eq(cfg.finnhubKey, '', 'getConfig: expone finnhubKey');
    eq(typeof cfg.alphaVantageKey, 'string', 'getConfig: expone alphaVantageKey');
    eq(cfg.cryptoSource, 'auto', 'getConfig: cryptoSource auto por defecto');
    M.init({ demo: true, finnhubKey: 'FH_CFG', alphaVantageKey: 'AV_CFG', cryptoSource: 'coinbase' });
    const cfg2 = M.getConfig();
    eq(cfg2.finnhubKey, 'FH_CFG', 'getConfig: devuelve finnhubKey configurada');
    eq(cfg2.alphaVantageKey, 'AV_CFG', 'getConfig: devuelve alphaVantageKey configurada');
    eq(cfg2.cryptoSource, 'coinbase', 'getConfig: devuelve cryptoSource configurada');
    M.init({ demo: true, cryptoSource: 'invalido' });
    eq(M.getConfig().cryptoSource, 'auto', 'getConfig: cryptoSource inválida → auto');
  }

  /* ----------------------------------------------------------------
   * 8f. Twelve Data recorta outputsize a 5000 (SPEC §22.1)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'twelvedata', twelveKey: 'TD_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('/time_series') >= 0) {
        return jsonRes({
          values: [
            { datetime: '2025-01-01', open: '1', high: '2', low: '0.5', close: '1.5', volume: '10' },
            { datetime: '2025-01-02', open: '1', high: '2', low: '0.5', close: '1.6', volume: '10' }
          ]
        });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('AAPL', '1d', { limit: 12000, force: true });
    eq(r.source, 'twelvedata', 'twelvedata límite: source');
    eq(r.candles.length, 2, 'twelvedata límite: devuelve lo disponible');
    eq(r.error, null, 'twelvedata límite: histórico corto no es error');
    const call = fetchCalls.find(function (u) { return u.indexOf('/time_series') >= 0; });
    ok(call && call.indexOf('outputsize=5000') >= 0, 'twelvedata límite: outputsize máximo 5000');
  }

  /* ----------------------------------------------------------------
   * 8g. Coinbase: funciones puras de _internal (sin red) — SPEC §30
   * ---------------------------------------------------------------- */
  {
    const CB = M._internal;
    ok(CB && typeof CB.coinbaseProductId === 'function', 'internal: _internal.coinbaseProductId');
    ok(typeof CB.parseCoinbaseCandles === 'function', 'internal: _internal.parseCoinbaseCandles');
    ok(typeof CB.aggregateCandles === 'function', 'internal: _internal.aggregateCandles');
    eq(CB.coinbaseProductId('BTCUSDT'), 'BTC-USD', 'coinbaseProductId: BTCUSDT → BTC-USD');
    eq(CB.coinbaseProductId('ethusdt'), 'ETH-USD', 'coinbaseProductId: tolera minúsculas');
    eq(CB.coinbaseProductId('BTC-USD'), 'BTC-USD', 'coinbaseProductId: respeta guion');
    eq(CB.coinbaseProductId('BTC/USD'), 'BTC-USD', 'coinbaseProductId: barra → guion');
    eq(CB.coinbaseProductId('SOLUSDC'), 'SOL-USDC', 'coinbaseProductId: pares USDC');
    eq(CB.coinbaseProductId('DOGE'), 'DOGE-USD', 'coinbaseProductId: base sola → -USD');
    eq(CB.coinbaseProductId(null), '', 'coinbaseProductId: null → cadena vacía');

    // parseCoinbaseCandles: DESC → ASC, [t,low,high,open,close,volume] y filtrado.
    const parsed = CB.parseCoinbaseCandles([
      [T0 + 7200, '90', '95', '91', '94', '3'],
      ['no', 1, 2, 3, 4, 5],
      [T0, '100', '110', '105', '108', '10'],
      [T0 + 3600, '95', '105', '100', '101', '7'],
      [T0, '100', '110', '105', '109', '11'] // duplicado de t: gana el último
    ]);
    eq(parsed.length, 3, 'parseCoinbaseCandles: descarta inválidas y deduplica');
    eq(parsed[0].t, T0, 'parseCoinbaseCandles: ascendente');
    eq(parsed[0].c, 109, 'parseCoinbaseCandles: dedupe conserva el último');
    eq(parsed[1].t, T0 + 3600, 'parseCoinbaseCandles: segundo ascendente');
    eq(parsed[0].o, 105, 'parseCoinbaseCandles: open desde índice 3');
    eq(parsed[0].h, 110, 'parseCoinbaseCandles: high desde índice 2');
    eq(parsed[0].l, 100, 'parseCoinbaseCandles: low desde índice 1');
    eq(parsed[0].v, 11, 'parseCoinbaseCandles: volume numérico');
    eq(CB.parseCoinbaseCandles(null).length, 0, 'parseCoinbaseCandles: null → []');

    // aggregateCandles(candles, factor): 4h desde 1h.
    const hourly = [];
    for (let i = 0; i < 8; i++) {
      hourly.push({ t: 1700006400 + i * 3600, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 + i });
    }
    const four = CB.aggregateCandles(hourly, 4);
    eq(four.length, 2, 'aggregateCandles: 4h desde 1h → 2 velas');
    eq(four[0].o, 100, 'aggregateCandles: open del primer bloque');
    eq(four[0].h, 104, 'aggregateCandles: high máximo del bloque');
    eq(four[0].l, 99, 'aggregateCandles: low mínimo del bloque');
    eq(four[0].c, 103.5, 'aggregateCandles: close del último 1h');
    eq(four[0].v, 46, 'aggregateCandles: volumen sumado');
    eq(four[1].c, 107.5, 'aggregateCandles: close del segundo bloque');
    // aggregateCandles(candles, factor): 1w desde 1d.
    const daily = [];
    for (let i = 0; i < 14; i++) {
      daily.push({ t: 1699488000 + i * 86400, o: 50 + i, h: 51 + i, l: 49 + i, c: 50.5 + i, v: 5 });
    }
    const weekly = CB.aggregateCandles(daily, 7);
    eq(weekly.length, 2, 'aggregateCandles: 1w desde 1d → 2 velas');
    eq(weekly[0].o, 50, 'aggregateCandles: open de la semana');
    eq(weekly[0].h, 57, 'aggregateCandles: high de la semana');
    eq(weekly[0].l, 49, 'aggregateCandles: low de la semana');
    eq(weekly[0].c, 56.5, 'aggregateCandles: close de la semana');
    eq(weekly[0].v, 35, 'aggregateCandles: volumen semanal');

    // parseCoinbaseProduct (Advanced) y velas advanced.
    const prod = CB.parseCoinbaseProduct({ price: '100', price_percentage_change_24h: '5', volume_24h: '1000' });
    eq(prod.price, 100, 'parseCoinbaseProduct: price');
    eq(prod.changePct, 5, 'parseCoinbaseProduct: changePct');
    near(prod.change, (100 * 5) / 105, 1e-9, 'parseCoinbaseProduct: change implícito');
    eq(prod.volume, 1000, 'parseCoinbaseProduct: volume');
    eq(CB.parseCoinbaseProduct({}), null, 'parseCoinbaseProduct: sin precio → null');
    const advParsed = CB.parseCoinbaseAdvancedCandles([
      { start: T0 + 86400, low: '90', high: '95', open: '91', close: '94', volume: '3' },
      { start: T0, low: '80', high: '85', open: '81', close: '84', volume: '2' }
    ]);
    eq(advParsed.length, 2, 'parseCoinbaseAdvancedCandles: parsea');
    eq(advParsed[0].t, T0, 'parseCoinbaseAdvancedCandles: ascendente');
    eq(advParsed[0].h, 85, 'parseCoinbaseAdvancedCandles: high');
  }

  /* ----------------------------------------------------------------
   * 8h. Coinbase Exchange: velas/quotes cripto (mapeo, paginación, agregación)
   * ---------------------------------------------------------------- */
  function coinbaseRowsForUrl(url) {
    const u = decodeURIComponent(String(url));
    const granM = /granularity=(\d+)/.exec(u);
    const startM = /[?&]start=([^&]+)/.exec(u);
    const endM = /[?&]end=([^&]+)/.exec(u);
    if (!granM || !startM || !endM) return [];
    const gran = Number(granM[1]);
    const start = Math.floor(Date.parse(decodeURIComponent(startM[1])) / 1000);
    const end = Math.floor(Date.parse(decodeURIComponent(endM[1])) / 1000);
    const rows = [];
    let i = 0;
    for (let t = end - gran; t >= start; t -= gran) {
      rows.push([t, 100 + i, 110 + i, 105 + i, 108 + i, 10 + i]); // DESC [t,low,high,open,close,vol]
      i++;
    }
    return rows;
  }
  await setup({ demo: true, cryptoSource: 'coinbase', corsProxies: [] }, {
    fetch: function (url) {
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/candles/.test(url)) return jsonRes(coinbaseRowsForUrl(url));
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/stats/.test(url)) return jsonRes({ open: 100, high: 110, low: 95, volume: 1234, last: 108 });
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/ticker/.test(url)) return jsonRes({ price: 105, volume: 2000, time: '2025-01-02T03:04:05Z' });
      if (url.indexOf('/products') >= 0) return jsonRes([{ id: 'BTC-USD' }, { id: 'ETH-USD' }]);
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    let r = await M.candles('BTCUSDT', '1h', { limit: 5, force: true });
    eq(r.source, 'coinbase', 'coinbase cripto: source');
    eq(r.demo, false, 'coinbase cripto: demo=false');
    eq(r.candles.length, 5, 'coinbase cripto: limit 5');
    eq(r.candles[4].t - r.candles[0].t, 4 * 3600, 'coinbase cripto: velas ASC');
    near(r.candles[4].o, 105, 1e-9, 'coinbase cripto: open mapeado de [t,low,high,open,close,vol]');
    near(r.candles[4].h, 110, 1e-9, 'coinbase cripto: high');
    near(r.candles[4].l, 100, 1e-9, 'coinbase cripto: low');
    near(r.candles[4].c, 108, 1e-9, 'coinbase cripto: close');
    const cUrl = decodeURIComponent(fetchCalls.find(function (u) { return u.indexOf('/candles') >= 0; }) || '');
    ok(cUrl.indexOf('/products/BTC-USD/candles') >= 0, 'coinbase cripto: producto BTC-USD');
    ok(cUrl.indexOf('granularity=3600') >= 0, 'coinbase cripto: granularity 1h=3600');
    ok(cUrl.indexOf('start=') >= 0 && cUrl.indexOf('end=') >= 0, 'coinbase cripto: ventana start/end');

    // Paginación hacia atrás: 700 velas 1h → 300+300+100.
    fetchCalls = [];
    r = await M.candles('ETHUSDT', '1h', { limit: 700, force: true });
    eq(r.candles.length, 700, 'coinbase paginación: 700 velas');
    const candleCalls = fetchCalls.filter(function (u) { return u.indexOf('/candles') >= 0; });
    eq(candleCalls.length, 3, 'coinbase paginación: 3 peticiones de ~300');
    ok(r.candles.every(function (c, i) { return i === 0 || c.t > r.candles[i - 1].t; }), 'coinbase paginación: únicas y ordenadas');

    // 4h agregando desde 1h (el mínimo de candles() es 5).
    r = await M.candles('BTCUSDT', '4h', { limit: 5, force: true });
    eq(r.candles.length, 5, 'coinbase 4h: 5 velas desde 1h');
    eq(r.candles[4].t % 14400, 0, 'coinbase 4h: alineadas a 4 h');
    // 30m agregando desde 15m.
    r = await M.candles('BTCUSDT', '30m', { limit: 5, force: true });
    eq(r.candles.length, 5, 'coinbase 30m: 5 velas desde 15m');
    // 1w agregando desde 1d.
    r = await M.candles('BTCUSDT', '1w', { limit: 5, force: true });
    eq(r.candles.length, 5, 'coinbase 1w: 5 velas desde 1d');

    // Cotización: ticker (precio) + stats (open/high/low/vol).
    const q = await M.quote('BTCUSDT');
    ok(q && q.source === 'coinbase', 'coinbase cripto: quote source');
    near(q.price, 105, 1e-9, 'coinbase cripto: quote price del ticker');
    near(q.change, 5, 1e-9, 'coinbase cripto: change = last - open');
    near(q.changePct, 5, 1e-9, 'coinbase cripto: changePct');
    near(q.high, 110, 1e-9, 'coinbase cripto: quote high');
    near(q.low, 95, 1e-9, 'coinbase cripto: quote low');
    near(q.volume, 1234, 1e-9, 'coinbase cripto: quote volume de stats');
    eq(q.demo, false, 'coinbase cripto: quote demo=false');
    eq(M.getStatus().provider, 'coinbase', 'coinbase cripto: getStatus provider');
    eq(M.getStatus().crypto.source, 'coinbase', 'coinbase cripto: getStatus crypto.source');
  }
  // cryptoSource 'auto': Binance falla y cae a Coinbase.
  await setup({ demo: true, cryptoSource: 'auto' }, {
    fetch: function (url) {
      if (url.indexOf('api.binance.com') >= 0) return jsonRes({}, 500);
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/candles/.test(url)) return jsonRes(coinbaseRowsForUrl(url));
      if (url.indexOf('/products') >= 0) return jsonRes([{ id: 'BTC-USD' }]);
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    fetchCalls = [];
    const r = await M.candles('BTCUSDT', '1h', { limit: 5, force: true });
    eq(r.source, 'coinbase', 'auto cripto: Binance falla → Coinbase');
    ok(fetchCalls[0].indexOf('api.binance.com') >= 0, 'auto cripto: intenta Binance primero');
    ok(fetchCalls.some(function (u) { return u.indexOf('exchange.coinbase.com') >= 0; }), 'auto cripto: cae a Coinbase Exchange');
    eq(M.getStatus().provider, 'coinbase', 'auto cripto: provider coinbase');
  }
  // cryptoSource 'binance': no usa Coinbase.
  await setup({ demo: true, cryptoSource: 'binance' }, { fetch: function () { return jsonRes({}, 500); } });
  {
    fetchCalls = [];
    const r = await M.candles('BTCUSDT', '1h', { limit: 5, force: true });
    eq(r.demo, true, 'cryptoSource binance: degrada a demo');
    ok(!fetchCalls.some(function (u) { return u.indexOf('coinbase') >= 0; }), 'cryptoSource binance: no llama a Coinbase');
  }
  // cryptoSource 'coinbase': no usa Binance.
  await setup({ demo: true, cryptoSource: 'coinbase' }, {
    fetch: function (url) {
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/candles/.test(url)) return jsonRes(coinbaseRowsForUrl(url));
      if (url.indexOf('/products') >= 0) return jsonRes([{ id: 'BTC-USD' }]);
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    fetchCalls = [];
    const r = await M.candles('BTCUSDT', '1h', { limit: 3, force: true });
    eq(r.source, 'coinbase', 'cryptoSource coinbase: source');
    ok(!fetchCalls.some(function (u) { return u.indexOf('binance') >= 0; }), 'cryptoSource coinbase: no llama a Binance');
  }
  // /products elige BTC-USDC cuando BTC-USD no está.
  await setup({ demo: true, cryptoSource: 'coinbase' }, {
    fetch: function (url) {
      if (/\/products\/[A-Z0-9]+-[A-Z0-9]+\/candles/.test(url)) return jsonRes(coinbaseRowsForUrl(url));
      if (url.indexOf('/products') >= 0) return jsonRes([{ id: 'BTC-USDC' }]);
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const r = await M.candles('BTCUSDT', '1h', { limit: 3, force: true });
    eq(r.source, 'coinbase', 'coinbase /products: source');
    eq(r.meta.providerMeta.product, 'BTC-USDC', 'coinbase /products: elige BTC-USDC');
  }

  /* ----------------------------------------------------------------
   * 8i. Coinbase Advanced: acciones/ETF (proxy, 404→fallback, quote)
   * ---------------------------------------------------------------- */
  function coinbaseAdvancedRowsForUrl(url) {
    const u = decodeURIComponent(String(url));
    const startM = /[?&]start=([^&]+)/.exec(u);
    const endM = /[?&]end=([^&]+)/.exec(u);
    const granM = /granularity=(ONE_[A-Z]+)/.exec(u);
    if (!startM || !endM) return [];
    const step = granM && granM[1] === 'ONE_DAY' ? 86400 : 3600;
    const start = Math.floor(Date.parse(decodeURIComponent(startM[1])) / 1000);
    const end = Math.floor(Date.parse(decodeURIComponent(endM[1])) / 1000);
    const rows = [];
    let i = 0;
    for (let t = end - step; t >= start; t -= step) {
      rows.push({ start: t, low: String(100 + i), high: String(110 + i), open: String(105 + i), close: String(108 + i), volume: String(10 + i) });
      i++;
    }
    return rows;
  }
  const advProxies = ['https://proxy.test/?u={url}'];
  await setup({ demo: true, stockProvider: 'coinbase', corsProxies: advProxies }, {
    fetch: function (url) {
      const u = decodeURIComponent(url);
      if (u.indexOf('AAPL-USDC/candles') >= 0) return jsonRes({ candles: coinbaseAdvancedRowsForUrl(url) });
      if (u.indexOf('AAPL-USDC') >= 0 && u.indexOf('/candles') < 0) {
        return jsonRes({ product_id: 'AAPL-USDC', price: '100', price_percentage_change_24h: '5', volume_24h: '50000' });
      }
      if (u.indexOf('AAPL-USD') >= 0) return jsonRes({}, 404); // equities no disponibles para -USD
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    fetchCalls = [];
    const r = await M.candles('AAPL', '1d', { limit: 10, force: true });
    eq(r.source, 'coinbase', 'coinbase acciones: source');
    eq(r.candles.length, 10, 'coinbase acciones: velas parseadas');
    eq(r.candles[9].t - r.candles[0].t, 9 * 86400, 'coinbase acciones: ascendentes');
    near(r.candles[9].c, 108, 1e-9, 'coinbase acciones: close');
    const candleCalls = fetchCalls.filter(function (u) { return decodeURIComponent(u).indexOf('/candles') >= 0; });
    ok(candleCalls.some(function (u) { return decodeURIComponent(u).indexOf('AAPL-USDC') >= 0; }), 'coinbase acciones: candidato USDC tras 404 de -USD');
    ok(decodeURIComponent(candleCalls[0]).indexOf('granularity=ONE_DAY') >= 0, 'coinbase acciones: granularity ONE_DAY');
    ok(candleCalls.some(function (u) { return decodeURIComponent(u).indexOf('limit=10') >= 0; }), 'coinbase acciones: limit en la URL');

    const q = await M.quote('AAPL');
    ok(q && q.source === 'coinbase', 'coinbase acciones: quote source');
    near(q.price, 100, 1e-9, 'coinbase acciones: quote price');
    near(q.changePct, 5, 1e-9, 'coinbase acciones: quote changePct');
    near(q.change, (100 * 5) / 105, 1e-9, 'coinbase acciones: quote change implícito');
    near(q.volume, 50000, 1, 'coinbase acciones: quote volume_24h');

    const w = await M.candles('AAPL', '1w', { limit: 5, force: true });
    eq(w.candles.length, 5, 'coinbase acciones: 1w agregando desde 1d');
  }
  // 404/403: error claro y degradación a demo.
  await setup({ demo: true, stockProvider: 'coinbase' }, { fetch: function () { return jsonRes({}, 404); } });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.demo, true, 'coinbase acciones 404: degrada a demo');
    ok(/no expone acciones|región\/cuenta|region/i.test(r.error || ''), 'coinbase acciones 404: mensaje «no expone acciones en tu región/cuenta»');
  }
  // Sin proxy CORS: ni se intenta, mensaje claro.
  await setup({ demo: true, stockProvider: 'coinbase', corsProxies: [] }, { fetch: function () { return jsonRes({}, 404); } });
  {
    const r = await M.candles('AAPL', '1d', { limit: 10 });
    eq(r.demo, true, 'coinbase acciones sin proxy: degrada a demo');
    ok(/proxy CORS/i.test(r.error || ''), 'coinbase acciones sin proxy: mensaje pide proxy CORS');
    eq(fetchCalls.length, 0, 'coinbase acciones sin proxy: no hace peticiones');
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
   * 9c. Rangos históricos en demo (SPEC §22.1)
   * ---------------------------------------------------------------- */
  await setup({ demo: true, stockProvider: 'demo' }, { ws: 'off' });
  {
    const a = await M.candles('BTCUSDT', '1d', { limit: 1200, force: true });
    eq(a.demo, true, 'rangos demo: demo=true');
    eq(a.candles.length, 1200, 'rangos demo: limit 1200 devuelve 1200 velas 1d');
    const b = await M.candles('BTCUSDT', '1d', { limit: 12000, force: true });
    eq(b.candles.length, 6000, 'rangos demo: tope 1d ≈ 6000 (SPEC §22.1)');
    ok(b.candles.length > 1200, 'rangos demo: 12000 amplía el histórico 1d');
    ok(b.candles.length <= 12000, 'rangos demo: no devuelve más de lo pedido');
    ok(b.candles.every(function (c, i) { return i === 0 || c.t > b.candles[i - 1].t; }), 'rangos demo: 6000 velas ascendentes');
    ok(b.candles.every(function (c) { return c.t % 86400 === 0; }), 'rangos demo: velas 1d alineadas al día');
    ok(b.candles.every(function (c) { return c.h >= Math.max(c.o, c.c) && c.l <= Math.min(c.o, c.c) && c.l > 0; }), 'rangos demo: OHLC coherentes en 6000 velas');
    // Determinismo: misma serie (precio) en dos generaciones forzadas.
    const b2 = await M.candles('BTCUSDT', '1d', { limit: 12000, force: true });
    eq(b2.candles.length, b.candles.length, 'rangos demo: longitud determinista');
    eq(JSON.stringify(b2.candles.slice(0, -1)), JSON.stringify(b.candles.slice(0, -1)), 'rangos demo: serie determinista (semilla id+interval)');
    eq(b2.candles[0].c, b.candles[0].c, 'rangos demo: cierre más antiguo determinista');
    // Caché incluye limit: una petición de 1200 sale de la serie de 6000 recortada.
    const short = await M.candles('BTCUSDT', '1d', { limit: 1200 });
    eq(short.candles.length, 1200, 'rangos demo: limit 1200 recortado desde la caché de 6000');
    eq(short.meta.cached, true, 'rangos demo: la petición corta sale de caché');
    const full = await M.candles('BTCUSDT', '1d', { limit: 6000 });
    eq(full.candles.length, 6000, 'rangos demo: limit 6000 sale de caché');
    eq(full.meta.cached, true, 'rangos demo: caché cubre el limit pedido');
    // El tope del proveedor (6000 < 12000) también se cachea: no refetchea.
    const capped = await M.candles('BTCUSDT', '1d', { limit: 12000 });
    eq(capped.candles.length, 6000, 'rangos demo: limit 12000 devuelve el tope disponible');
    eq(capped.meta.cached, true, 'rangos demo: el histórico limitado por el proveedor sale de caché');
    // 1w: tope 2000
    const w = await M.candles('BTCUSDT', '1w', { limit: 5000, force: true });
    eq(w.candles.length, 2000, 'rangos demo: tope 1w ≈ 2000');
    ok(w.candles.every(function (c) { return c.t % 604800 === 0; }), 'rangos demo: velas 1w alineadas');
  }

  /* ----------------------------------------------------------------
   * 9d. Binance: paginación hacia atrás con endTime (SPEC §22.1)
   * ---------------------------------------------------------------- */
  const T_END = 1800000000; // alineado a la hora
  await setup({ demo: true }, {
    fetch: function (url) {
      if (url.indexOf('/api/v3/klines') < 0) return jsonRes({});
      const limM = /limit=(\d+)/.exec(url);
      const per = limM ? Number(limM[1]) : 1000;
      const emM = /endTime=(\d+)/.exec(url);
      const endSec = emM ? Math.floor(Number(emM[1]) / 1000 / 3600) * 3600 : T_END;
      const rows = [];
      for (let i = 0; i < per; i++) {
        rows.push([(endSec - (per - 1 - i) * 3600) * 1000, '100', '101', '99', '100.5', '10']);
      }
      return jsonRes(rows);
    }
  });
  {
    fetchCalls = [];
    const r = await M.candles('BTCUSDT', '1h', { limit: 2500, force: true });
    eq(r.source, 'binance', 'paginación: source binance');
    eq(r.demo, false, 'paginación: datos reales');
    eq(r.candles.length, 2500, 'paginación: cubre las 2500 velas pedidas');
    eq(fetchCalls.length, 3, 'paginación: 3 peticiones (1000+1000+500)');
    eq(r.candles[0].t, T_END - 2499 * 3600, 'paginación: primera vela más antigua correcta');
    eq(r.candles[2499].t, T_END, 'paginación: última vela correcta');
    ok(r.candles.every(function (c, i) { return i === 0 || c.t > r.candles[i - 1].t; }), 'paginación: sin duplicados y ordenado');
    ok(fetchCalls[0].indexOf('endTime=') < 0, 'paginación: la primera petición no lleva endTime');
    ok(fetchCalls[0].indexOf('limit=1000') >= 0, 'paginación: máximo 1000 por petición');
    ok(fetchCalls[1].indexOf('endTime=') >= 0, 'paginación: segunda petición pagina con endTime');
    ok(fetchCalls[2].indexOf('limit=500') >= 0, 'paginación: última petición pide el resto');
    eq(r.meta.providerMeta.pages, 3, 'paginación: meta.pages');
    eq(r.meta.providerMeta.partial, false, 'paginación: serie completa');
  }
  // Histórico corto: devuelve lo disponible sin rechazar.
  await setup({ demo: true }, {
    fetch: function (url) {
      if (url.indexOf('/api/v3/klines') < 0) return jsonRes({});
      const emM = /endTime=(\d+)/.exec(url);
      if (emM) return jsonRes([]); // ya no hay más histórico
      const rows = [];
      for (let i = 0; i < 300; i++) {
        rows.push([(T_END - (299 - i) * 3600) * 1000, '100', '101', '99', '100.5', '10']);
      }
      return jsonRes(rows);
    }
  });
  {
    const r = await M.candles('BTCUSDT', '1h', { limit: 2500, force: true });
    eq(r.candles.length, 300, 'paginación: histórico corto devuelve lo disponible');
    eq(r.error, null, 'paginación: histórico corto no es error');
    eq(r.meta.providerMeta.partial, true, 'paginación: marca partial=true');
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
    eq(f.error, 'Configura una clave (Twelve Data, Finnhub o Alpha Vantage) para fundamentales de acciones.', 'fundamentales acción sin clave: mensaje claro');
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

  // Fusiona Twelve Data + Finnhub + Alpha Vantage (SPEC §23.1).
  await setup({ demo: true, twelveKey: 'TD_KEY', finnhubKey: 'FH_KEY', alphaVantageKey: 'AV_KEY' }, {
    fetch: function (url) {
      if (url.indexOf('twelvedata.com/profile') >= 0) {
        return jsonRes({ symbol: 'AAPL', name: 'Apple Inc.', sector: 'Technology', industry: 'Consumer Electronics' });
      }
      if (url.indexOf('twelvedata.com/statistics') >= 0) {
        return jsonRes({ statistics: { valuations_metrics: { market_capitalization: 3400000000000, trailing_pe: 35.2 } } });
      }
      if (url.indexOf('twelvedata.com/quote') >= 0) {
        return jsonRes({ close: '232', percent_change: '1.1', volume: '50000000' });
      }
      if (url.indexOf('/stock/metric') >= 0) {
        return jsonRes({ metric: { beta: 1.21, '52WeekHigh': 260, dividendYieldIndicatedAnnual: 0.55 } });
      }
      if (url.indexOf('/stock/profile2') >= 0) {
        return jsonRes({ name: 'Apple Inc.', finnhubIndustry: 'Technology', shareOutstanding: 15000 });
      }
      if (url.indexOf('OVERVIEW') >= 0) {
        return jsonRes({ Symbol: 'AAPL', '52WeekLow': '160', EPS: '6.1', Sector: 'Technology' });
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  {
    const f = await M.fundamentals('AAPL');
    eq(f.ok, true, 'fundamentales fusionados: ok');
    eq(f.source, 'twelvedata+finnhub+alphavantage', 'fundamentales fusionados: source combinado');
    eq(f.data.source, 'twelvedata+finnhub+alphavantage', 'fundamentales fusionados: data.source');
    near(f.data.marketCap, 3400000000000, 1, 'fundamentales fusionados: marketCap de Twelve Data');
    near(f.data.pe, 35.2, 1e-9, 'fundamentales fusionados: pe de Twelve Data');
    near(f.data.beta, 1.21, 1e-9, 'fundamentales fusionados: beta de Finnhub');
    near(f.data.high52, 260, 1e-9, 'fundamentales fusionados: high52 de Finnhub');
    near(f.data.dividendYield, 0.55, 1e-9, 'fundamentales fusionados: dividendo de Finnhub');
    near(f.data.low52, 160, 1e-9, 'fundamentales fusionados: low52 de Alpha Vantage');
    near(f.data.eps, 6.1, 1e-9, 'fundamentales fusionados: eps de Alpha Vantage');
    near(f.data.changes.d1, 1.1, 1e-9, 'fundamentales fusionados: cambio diario');
    eq(f.data.sector, 'Technology', 'fundamentales fusionados: sector');
    ok(f.data.asOf > 0, 'fundamentales fusionados: asOf');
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
