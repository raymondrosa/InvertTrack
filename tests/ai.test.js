/*!
 * InverTrack · tests/ai.test.js
 * Pruebas del motor local de IV.AI y del cliente LLM (sin DOM, sin red).
 * Ejecutar: node tests/ai.test.js
 *
 * Carga las utilidades reales (js/util.js) para probar el formato y el
 * markdown seguros, y luego js/ai.js con un `global.IV` preparado.
 * Cualquier intento de red real se considera un fallo de la prueba.
 */
'use strict';

const assert = require('assert');
const path = require('path');

/* Red de seguridad: si algo intenta usar fetch de verdad, falla. */
let fetchCalls = 0;
global.fetch = function () {
  fetchCalls++;
  throw new Error('fetch no permitido en las pruebas');
};

/* 1) Utilidades reales (solo lógica; no tocan el DOM al cargar). */
require(path.join(__dirname, '..', 'js', 'util.js'));

/* 2) Módulo bajo prueba. */
require(path.join(__dirname, '..', 'js', 'ai.js'));

const IV = global.IV;
const AI = IV.AI;
const I = AI._internal;
const U = IV.util;

/* ============================================================
 * Datos sintéticos (deterministas)
 * ============================================================ */
function round(v, d) {
  const f = Math.pow(10, d == null ? 2 : d);
  return Math.round(v * f) / f;
}

function makeCandles(n, start, base) {
  const out = [];
  let price = base;
  for (let i = 0; i < n; i++) {
    const drift = Math.sin(i / 6) * 0.0035 + 0.0006;
    const o = price;
    price = round(price * (1 + drift), 4);
    const c = price;
    const h = round(Math.max(o, c) * 1.002, 4);
    const l = round(Math.min(o, c) * 0.998, 4);
    out.push({ t: start + i * 3600, o, h, l, c, v: 100 + (i % 13) });
  }
  return out;
}

function makeSnapshot() {
  return {
    ok: true,
    last: 97011.2,
    prevClose: 95820.5,
    change: 1190.7,
    changePct: 1.24,
    ema20: 96500.4,
    ema50: 95100.8,
    ema200: 91200.5,
    sma20: 96400,
    sma50: 95000,
    sma200: 91000,
    vwap: 96330,
    trend: { direction: 'up', strength: 62, label: 'Alcista', emaAligned: true, priceVsEma200: 6.4, slopePct: 0.42 },
    momentum: { rsi: 58.3, rsiState: 'neutro', macdValue: 120.4, macdSignal: 108.0, macdHist: 12.4, macdState: 'alcista', stochK: 72.1, stochD: 68.9 },
    volatility: { atr: 412.3, atrPct: 0.42, bbWidth: 2.4, bbPctB: 0.68, regime: 'media' },
    volume: { last: 412, avg20: 380, ratio: 1.08, state: 'normal' },
    levels: {
      support: 95200,
      resistance: 99100,
      supports: [{ price: 95200, strength: 3, touches: 4, kind: 'support' }],
      resistances: [{ price: 99100, strength: 2, touches: 2, kind: 'resistance' }],
      pivots: [96300]
    },
    structure: { higherHighs: true, higherLows: true, lowerHighs: false, lowerLows: false, description: 'máximos y mínimos crecientes' },
    range: { high: 98100, low: 80000, high52w: 108000, low52w: 80000, drawdownPct: 10.2, distToHighPct: -10.2, distToLowPct: 21.3 },
    patterns: [{ index: 120, kind: 'engulfing', direction: 'bull', name: 'Envolvente alcista', note: 'posible continuación' }],
    score: 42,
    verdict: 'Alcista',
    risk: { atrPct: 0.42, label: 'medio', suggestedStop: 94500, target1: 99100, target2: 100800, rr: 0.8 },
    stats: { candles: 300, from: 1700000000, to: 1701076400, intervalSec: 3600 }
  };
}

const SNAPSHOT = makeSnapshot();
const SNAPSHOT_JSON = JSON.stringify(SNAPSHOT);
const CANDLES = makeCandles(300, 1700000000, 90000);
const CANDLES_JSON = JSON.stringify(CANDLES);
const BTC_SPEC = { id: 'BTCUSDT', label: 'BTC/USDT', name: 'Bitcoin', type: 'crypto', currency: 'USD', exchange: 'Binance' };
const FUNDAMENTALS = {
  ok: true,
  source: 'CoinGecko',
  asOf: '2025-12-03',
  data: {
    marketCap: 1920000000000,
    volume24h: 45000000000,
    circulating: 19800000,
    maxSupply: 21000000,
    ath: 108000,
    athChangePct: -10.2,
    high52: 108000,
    low52: 80000,
    pe: 24.5,
    eps: 3.2,
    dividendYield: 0.55,
    beta: 1.1,
    sector: 'Tecnología',
    industry: 'Software',
    changes: { d1: 0.5, d7: 2.1, d30: 8.4, d90: 20, y1: 45 }
  }
};

/* El análisis "real" lo aporta el módulo de indicadores; aquí usamos un
 * snapshot sintético para probar el motor de redacción del informe. */
IV.Indicators = {
  analyze: function () { return SNAPSHOT; }
};

/* ============================================================
 * Runner mínimo de pruebas
 * ============================================================ */
let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.error('  ✗ ' + name);
    console.error('    ' + String(err && err.stack ? err.stack : err).split('\n').slice(0, 4).join('\n    '));
  }
}

function reportOpts(extra) {
  return Object.assign({
    mode: 'technical',
    symbol: BTC_SPEC,
    interval: '1h',
    candles: CANDLES,
    fetchDaily: false,
    fetchFundamentals: false
  }, extra || {});
}

/* ============================================================
 * DOM mínimo para probar mount() sin navegador
 * ============================================================ */
function makeDom() {
  function classListOf(node) {
    return {
      _set: function () {
        const set = Object.create(null);
        String(node.className || '').split(/\s+/).forEach(function (c) { if (c) set[c] = true; });
        return set;
      },
      _write: function (set) { node.className = Object.keys(set).join(' '); },
      add: function () {
        const set = this._set();
        for (let i = 0; i < arguments.length; i++) set[arguments[i]] = true;
        this._write(set);
      },
      remove: function () {
        const set = this._set();
        for (let i = 0; i < arguments.length; i++) delete set[arguments[i]];
        this._write(set);
      },
      contains: function (c) { return !!this._set()[c]; },
      toggle: function (c, force) {
        const on = force === undefined ? !this.contains(c) : !!force;
        if (on) this.add(c); else this.remove(c);
        return on;
      }
    };
  }

  function El(tag) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.listeners = {};
    this.className = '';
    this.id = '';
    this._text = '';
    this._html = '';
    this._classList = null;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
  }
  El.prototype.appendChild = function (child) {
    if (!child) return child;
    if (child.parentNode && typeof child.parentNode.removeChild === 'function') child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  };
  El.prototype.removeChild = function (child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    if (child) child.parentNode = null;
    return child;
  };
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
  El.prototype.removeAttribute = function (k) { delete this.attrs[k]; };
  El.prototype.addEventListener = function (evt, fn) {
    (this.listeners[evt] = this.listeners[evt] || []).push(fn);
  };
  El.prototype.removeEventListener = function (evt, fn) {
    const arr = this.listeners[evt] || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  };
  El.prototype.click = function () {
    (this.listeners.click || []).forEach(function (fn) { fn({ target: this }); });
  };
  Object.defineProperty(El.prototype, 'firstChild', {
    get: function () { return this.children[0] || null; }
  });
  Object.defineProperty(El.prototype, 'textContent', {
    get: function () { return this._text; },
    set: function (v) { this._text = String(v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {
    get: function () { return this._html; },
    set: function (v) { this._html = String(v); }
  });
  Object.defineProperty(El.prototype, 'classList', {
    get: function () {
      if (!this._classList) this._classList = classListOf(this);
      return this._classList;
    }
  });

  const head = new El('head');
  const body = new El('body');
  const html = new El('html');
  html.appendChild(head);
  html.appendChild(body);

  function walk(node, fn) {
    if (!node) return;
    fn(node);
    (node.children || []).forEach(function (c) { walk(c, fn); });
  }

  const document = {
    head,
    body,
    documentElement: html,
    readyState: 'complete',
    createElement: function (tag) { return new El(tag); },
    createTextNode: function (v) { return { nodeType: 3, textContent: String(v), parentNode: null }; },
    getElementById: function (id) {
      let found = null;
      walk(html, function (n) { if (!found && n.id === id) found = n; });
      return found;
    },
    querySelector: function () { return null; },
    listeners: Object.create(null),
    addEventListener: function (type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    removeEventListener: function (type, fn) {
      const arr = this.listeners[type] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatch: function (type, event) {
      (this.listeners[type] || []).slice().forEach(function (fn) { fn(event); });
    }
  };
  return { document, El };
}

function textOf(node) {
  const out = [];
  (function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) { out.push(node.textContent); return; }
    if (node._text) out.push(node._text);
    if (node._html) out.push(String(node._html).replace(/<[^>]*>/g, ' '));
    (node.children || []).forEach(walk);
  })(node);
  return out.join(' ');
}

function findButton(node, label) {
  let found = null;
  (function walk(n) {
    if (!n || found) return;
    if (n.nodeType === 1 && n.tagName === 'BUTTON' && (n._text === label || textOf(n).trim() === label)) {
      found = n;
      return;
    }
    (n.children || []).forEach(walk);
  })(node);
  return found;
}

/* ============================================================
 * Pruebas
 * ============================================================ */
(async function main() {
  console.log('IV.AI · motor local y LLM (sin DOM ni red)');
  console.log('');

  await test('carga de módulos y API pública', function () {
    assert.ok(IV, 'IV no existe');
    assert.ok(U && typeof U.fmt.price === 'function', 'IV.util no cargó');
    assert.strictEqual(typeof AI.mount, 'function');
    assert.strictEqual(typeof AI.buildReport, 'function');
    assert.strictEqual(typeof AI.localAnswer, 'function');
    assert.strictEqual(typeof AI.refresh, 'function');
    assert.strictEqual(typeof AI.destroy, 'function');
    assert.ok(Array.isArray(AI.PROVIDERS) && AI.PROVIDERS.length >= 13, 'catálogo IV.AI.PROVIDERS');
    assert.strictEqual(typeof AI.probeProvider, 'function');
    assert.strictEqual(typeof AI.providerMeta, 'function');
    assert.ok(I && typeof I.requestLLM === 'function', 'faltan ganchos internos');
    assert.strictEqual(fetchCalls, 0, 'nadie debe llamar a fetch');
  });

  await test('buildReport technical: secciones y cifras reales del snapshot', async function () {
    const rep = await AI.buildReport(reportOpts());
    assert.strictEqual(rep.ok, true);
    assert.strictEqual(rep.mode, 'technical');
    assert.strictEqual(rep.analysisOk, true);
    assert.strictEqual(rep.source, 'local');
    assert.strictEqual(rep.symbolId, 'BTCUSDT');
    assert.strictEqual(rep.disclaimer.indexOf('Análisis educativo'), 0);
    assert.ok(rep.markdown.indexOf('# Informe técnico · BTC/USDT') === 0, 'título incorrecto');
    assert.strictEqual(rep.markdown.indexOf('## Informe técnico'), -1);

    ['## Resumen ejecutivo', '## Tendencia y estructura', '## Momentum',
      '## Volatilidad y riesgo', '## Niveles clave', '## Plan sugerido', '## Advertencias'
    ].forEach(function (h) {
      assert.ok(rep.markdown.includes(h), 'falta la sección ' + h);
    });
    assert.ok(!rep.markdown.includes('## Fundamental'), 'el informe técnico no debe incluir fundamentales');

    /* Números reales del snapshot, con el formato de IV.util */
    assert.ok(rep.markdown.includes(U.fmt.price(SNAPSHOT.last)), 'falta el último precio');
    assert.ok(rep.markdown.includes(U.fmt.price(SNAPSHOT.levels.support)), 'falta el soporte');
    assert.ok(rep.markdown.includes(U.fmt.price(SNAPSHOT.levels.resistance)), 'falta la resistencia');
    assert.ok(rep.markdown.includes(U.fmt.num(SNAPSHOT.momentum.rsi, 1)), 'falta el RSI');
    assert.ok(rep.markdown.includes(U.fmt.price(SNAPSHOT.volatility.atr)), 'falta el ATR');
    assert.ok(rep.markdown.includes('score +42/100'), 'falta el score');
    assert.ok(rep.markdown.includes('Alcista'), 'falta el veredicto');
    assert.ok(rep.markdown.includes('Análisis educativo; no es asesoría financiera'));
    assert.ok(rep.markdown.includes('R:R'), 'el plan debe mostrar R:R');
    assert.strictEqual(rep.cards.length, 7);
    assert.strictEqual(rep.analysis, SNAPSHOT);
    assert.strictEqual(fetchCalls, 0, 'el motor local no debe usar red');
  });

  await test('buildReport es determinista y no muta sus entradas', async function () {
    const a = await AI.buildReport(reportOpts());
    const b = await AI.buildReport(reportOpts());
    assert.strictEqual(a.markdown, b.markdown);
    assert.strictEqual(JSON.stringify(CANDLES), CANDLES_JSON, 'las velas cambiaron');
    assert.strictEqual(JSON.stringify(SNAPSHOT), SNAPSHOT_JSON, 'el snapshot cambió');
    assert.ok(a.markdown.indexOf(String(a.generatedAt)) === -1, 'la marca de tiempo no debe filtrarse al markdown');
  });

  await test('buildReport full y fundamental con datos fundamentales', async function () {
    const full = await AI.buildReport(reportOpts({ mode: 'full', fundamentals: FUNDAMENTALS }));
    assert.ok(full.markdown.startsWith('# Informe completo · BTC/USDT'));
    assert.ok(full.markdown.includes('## Fundamental'));
    assert.ok(full.markdown.includes('## Momentum'));
    assert.ok(full.markdown.includes('CoinGecko'));
    assert.ok(full.markdown.includes('Capitalización de mercado'));
    assert.ok(full.markdown.includes(U.fmt.pct(2.1)), 'debe citar el rendimiento a 7 días');
    assert.ok(full.markdown.includes(U.fmt.price(108000)), 'debe citar el ATH');

    const fund = await AI.buildReport(reportOpts({ mode: 'fundamental', fundamentals: FUNDAMENTALS }));
    assert.ok(fund.markdown.startsWith('# Informe fundamental · BTC/USDT'));
    assert.ok(fund.markdown.includes('## Fundamental'));
    assert.ok(!fund.markdown.includes('## Momentum'), 'el informe fundamental no lleva momentum técnico');
    assert.ok(fund.markdown.includes('CoinGecko'));
    assert.strictEqual(fetchCalls, 0);
  });

  await test('buildReport cartera: P&L, tabla y concentración', async function () {
    const portfolio = {
      currency: 'USD',
      positions: [
        { symbolId: 'BTCUSDT', qty: 0.5, avgPrice: 90000 },
        { symbolId: 'ETHUSDT', qty: 2, avgPrice: 3000 }
      ]
    };
    const quotes = { ETHUSDT: { price: 3200 } };
    const rep = await AI.buildReport(reportOpts({ mode: 'portfolio', portfolio, quotes }));
    const last = CANDLES[CANDLES.length - 1].c;
    const value = 0.5 * last + 2 * 3200;
    const invested = 0.5 * 90000 + 2 * 3000;
    const pnl = value - invested;

    assert.ok(rep.markdown.startsWith('# Análisis de cartera'));
    assert.ok(rep.markdown.includes('BTCUSDT'));
    assert.ok(rep.markdown.includes('ETHUSDT'));
    assert.ok(rep.markdown.includes('| Símbolo | Cantidad |'));
    assert.ok(rep.portfolio && rep.portfolio.positions.length === 2);
    assert.ok(Math.abs(rep.portfolio.value - value) < 1e-6, 'valor de mercado incorrecto');
    assert.ok(Math.abs(rep.portfolio.pnl - pnl) < 1e-6, 'P&L incorrecto');
    assert.ok(rep.markdown.includes(U.fmt.money(rep.portfolio.pnl, 'USD')), 'el markdown debe citar el P&L');
    assert.ok(rep.markdown.includes('Exposición por activo'));
    assert.strictEqual(fetchCalls, 0);
  });

  await test('buildReport tolera velas vacías y argumentos ausentes', async function () {
    const empty = await AI.buildReport(reportOpts({ candles: [] }));
    assert.strictEqual(empty.ok, true);
    assert.strictEqual(empty.analysisOk, false);
    assert.strictEqual(empty.analysis, null);
    assert.strictEqual(empty.cards.length, 0);
    assert.ok(empty.markdown.includes('insuficientes'), 'debe avisar de datos insuficientes');
    assert.ok(empty.markdown.includes('## Advertencias'));

    const none = await AI.buildReport();
    assert.strictEqual(none.ok, true);
    assert.strictEqual(typeof none.markdown, 'string');
    assert.ok(none.markdown.length > 60);
    assert.strictEqual(none.mode, 'technical');
    assert.strictEqual(fetchCalls, 0);
  });

  await test('buildReport tolera fallos de IV.Market (sin romper la promesa)', async function () {
    IV.Market = {
      candles: function () { throw new Error('fallo de red simulado'); },
      fundamentals: function () { throw new Error('fallo de red simulado'); }
    };
    try {
      const rep = await AI.buildReport(reportOpts({ mode: 'full', fetchDaily: true, fetchFundamentals: true }));
      assert.strictEqual(rep.ok, true);
      assert.strictEqual(rep.dailyAnalysis, null);
      assert.strictEqual(rep.fundamentals, null);
      assert.ok(rep.markdown.includes('## Fundamental'));
      assert.ok(rep.markdown.includes('No hay datos fundamentales disponibles'));
      assert.strictEqual(fetchCalls, 0);
    } finally {
      delete IV.Market;
    }
  });

  await test('IV.Market solo se consulta para el marco/modo necesarios', async function () {
    const calls = [];
    IV.Market = {
      candles: async function () { calls.push('candles'); return { candles: makeCandles(120, 1700000000, 90000) }; },
      fundamentals: async function () { calls.push('fundamentals'); return { ok: false, error: 'sin clave' }; }
    };
    try {
      await AI.buildReport(reportOpts({ mode: 'technical', fetchDaily: true, fetchFundamentals: true }));
      assert.deepStrictEqual(calls, ['candles'], 'technical solo debe pedir velas diarias');
      calls.length = 0;
      await AI.buildReport(reportOpts({ mode: 'fundamental', fetchDaily: true, fetchFundamentals: true }));
      assert.deepStrictEqual(calls, ['fundamentals'], 'fundamental solo debe pedir fundamentales');
    } finally {
      delete IV.Market;
    }
  });

  await test('tarjetas de resumen con datos reales', function () {
    const cards = I.buildCards(SNAPSHOT);
    assert.strictEqual(cards.length, 7);
    const byKey = {};
    cards.forEach(function (c) { byKey[c.key] = c; });
    assert.strictEqual(byKey.veredicto.value, 'Alcista');
    assert.strictEqual(byKey.veredicto.hint, 'score +42/100');
    assert.strictEqual(byKey.tendencia.value, 'Alcista');
    assert.strictEqual(byKey.tendencia.hint, 'fuerza 62/100');
    assert.strictEqual(byKey.rsi.value, U.fmt.num(58.3, 1));
    assert.strictEqual(byKey.macd.value, U.fmt.num(120.4, 2));
    assert.ok(byKey.atr.value.includes(U.fmt.price(412.3)));
    assert.ok(byKey.niveles.value.includes(U.fmt.price(95200)));
    assert.ok(byKey.niveles.value.includes(U.fmt.price(99100)));
    assert.strictEqual(byKey.patron.value, 'Envolvente alcista');
    assert.deepStrictEqual(I.buildCards(null), []);
    assert.deepStrictEqual(I.buildCards({}), []);
  });

  await test('plan educativo con ATR y niveles (stop bajo soporte, R:R)', function () {
    const plan = I.buildPlan(SNAPSHOT);
    assert.ok(plan, 'debe calcularse el plan');
    assert.strictEqual(plan.entry, 97011.2);
    assert.ok(plan.stop < plan.entry, 'el stop debe estar bajo la entrada');
    /* Prefiere el stop bajo el soporte (95.200) antes que el del analizador (94.500) */
    assert.ok(plan.stop > 94500, 'debe elegir el stop basado en el soporte');
    assert.ok(Math.abs(plan.stop - 95096.925) < 0.02, 'stop inesperado: ' + plan.stop);
    assert.ok(plan.target1 > plan.entry);
    assert.ok(plan.rr1 > 0, 'debe calcular R:R');
    assert.strictEqual(plan.rr1, 0.8, 'usa el R:R del analizador cuando es válido');

    /* Fallback sin `risk`: stop más cercano entre 1,5×ATR y bajo el soporte */
    const withSupport = I.buildPlan({ last: 100, volatility: { atr: 5 }, levels: { support: 97, resistance: 106 } });
    assert.ok(Math.abs(withSupport.stop - 95.75) < 1e-9, 'stop basado en soporte: ' + withSupport.stop);
    assert.strictEqual(withSupport.target1, 106);
    assert.ok(Math.abs(withSupport.rr1 - (106 - 100) / (100 - 95.75)) < 1e-9);

    const atrOnly = I.buildPlan({ last: 100, volatility: { atr: 2 } });
    assert.ok(Math.abs(atrOnly.stop - 97) < 1e-9, 'stop por ATR: ' + atrOnly.stop);
    assert.ok(Math.abs(atrOnly.target1 - 103) < 1e-9);
    assert.ok(Math.abs(atrOnly.rr1 - 1) < 1e-9);

    assert.strictEqual(I.buildPlan({ last: null }), null);
  });

  await test('chat local: responde por palabras clave con números reales', function () {
    const data = {
      symbol: BTC_SPEC,
      interval: '1h',
      candles: CANDLES,
      analysis: SNAPSHOT,
      daily: SNAPSHOT,
      fundamentals: FUNDAMENTALS,
      portfolio: {
        currency: 'USD',
        positions: [{ symbolId: 'BTCUSDT', qty: 1, avgPrice: 90000 }]
      }
    };
    const trend = AI.localAnswer('¿Cómo está la tendencia?', data);
    assert.ok(/alcista/i.test(trend), 'la respuesta de tendencia debe citar la dirección');
    assert.ok(trend.includes(U.fmt.price(SNAPSHOT.ema20)), 'debe citar las EMAs');

    const rsi = AI.localAnswer('rsi', data);
    assert.ok(rsi.includes(U.fmt.num(58.3, 1)), 'debe citar el RSI real');
    assert.ok(/neutro/i.test(rsi));

    const stop = AI.localAnswer('¿Dónde pongo el stop?', data);
    const plan = I.buildPlan(SNAPSHOT);
    assert.ok(stop.includes(U.fmt.price(plan.stop)), 'debe citar el stop calculado');
    assert.ok(stop.includes('Análisis educativo'));

    const risk = AI.localAnswer('¿riesgos del activo?', data);
    assert.ok(risk.includes(U.fmt.price(SNAPSHOT.volatility.atr)), 'debe citar el ATR');

    const levels = AI.localAnswer('soportes y resistencias', data);
    assert.ok(levels.includes(U.fmt.price(95200)) && levels.includes(U.fmt.price(99100)));

    const fund = AI.localAnswer('fundamentales', data);
    assert.ok(fund.includes('CoinGecko'));
    assert.ok(fund.includes(U.fmt.compact(1920000000000)));

    const portfolio = AI.localAnswer('¿Cómo va la cartera?', data);
    assert.ok(portfolio.includes('Cartera actual'));
    assert.ok(portfolio.includes('P&L'));

    const summary = AI.localAnswer('resumen', data);
    assert.ok(/Resumen de BTC\/USDT/.test(summary));

    const hello = AI.localAnswer('hola', data);
    assert.ok(/motor local/i.test(hello));

    const unknown = AI.localAnswer('¿Qué me recomiendas sobre la vida?', data);
    assert.ok(/Resumen rápido/.test(unknown), 'pregunta desconocida -> resumen');
    assert.ok(!/recomiendo comprar/i.test(unknown));

    const noData = AI.localAnswer('tendencia', {});
    assert.ok(/No hay datos suficientes/i.test(noData));
  });

  await test('contexto JSON para el LLM: símbolo, indicadores, niveles y cierres', function () {
    const ctx = I.buildContextJSON({
      symbol: BTC_SPEC,
      interval: '1h',
      candles: CANDLES,
      analysis: SNAPSHOT,
      daily: SNAPSHOT,
      fundamentals: FUNDAMENTALS
    });
    const obj = JSON.parse(ctx);
    assert.strictEqual(obj.simbolo.id, 'BTCUSDT');
    assert.strictEqual(obj.simbolo.etiqueta, 'BTC/USDT');
    assert.strictEqual(obj.simbolo.moneda, 'USD');
    assert.strictEqual(obj.marco, '1h');
    assert.strictEqual(obj.precio.ultimo, 97011.2);
    assert.strictEqual(obj.tendencia.direccion, 'up');
    assert.strictEqual(obj.momentum.rsi, 58.3);
    assert.strictEqual(obj.volatilidad.atr, 412.3);
    assert.strictEqual(obj.niveles.soporte, 95200);
    assert.strictEqual(obj.niveles.resistencia, 99100);
    assert.deepStrictEqual(obj.ultimos_cierres, CANDLES.slice(-20).map(function (c) { return c.c; }));
    assert.strictEqual(obj.diario.veredicto, 'Alcista');
    assert.strictEqual(obj.fundamentales.capitalizacion, 1920000000000);
    assert.strictEqual(obj.fundamentales.sector, 'Tecnología');
    assert.ok(obj.plan_calculado && obj.plan_calculado.stop != null);
    assert.ok(obj.veredicto === 'Alcista' && obj.score === 42);
  });

  await test('aviso: el markdown del informe es seguro frente a HTML del símbolo', async function () {
    const evil = await AI.buildReport(reportOpts({
      symbol: { id: 'X<script>', label: '<img src=x onerror=alert(1)>', name: '<b>x</b>', type: 'crypto' }
    }));
    const html = U.md(evil.markdown);
    assert.ok(!html.includes('<img'), 'no debe aparecer HTML crudo');
    assert.ok(!html.includes('<script'), 'no debe aparecer <script>');
  });

  await test('requestLLM OpenAI-compatible: URL, auth y streaming SSE', async function () {
    const encoder = new TextEncoder();
    const sse = [
      'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n',
      ': comentario keep-alive\n\n',
      'data: [DONE]\n\n'
    ].join('');
    let captured = null;
    const fakeFetch = async function (url, init) {
      captured = { url, init };
      const stream = new ReadableStream({
        start: function (c) { c.enqueue(encoder.encode(sse)); c.close(); }
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
    const deltas = [];
    const out = await I.requestLLM({
      config: { provider: 'openai', baseUrl: 'https://api.test/v1', apiKey: 'test-key', model: 'gpt-test', temperature: 0.3, maxTokens: 120 },
      messages: [{ role: 'user', content: 'Analiza BTC' }],
      fetchImpl: fakeFetch,
      onDelta: function (p) { deltas.push(p); }
    });
    assert.strictEqual(out.text, 'Hola mundo');
    assert.deepStrictEqual(deltas, ['Hola ', 'mundo']);
    assert.strictEqual(captured.url, 'https://api.test/v1/chat/completions');
    assert.strictEqual(captured.init.method, 'POST');
    assert.strictEqual(captured.init.headers.Authorization, 'Bearer test-key');
    const sent = JSON.parse(captured.init.body);
    assert.strictEqual(sent.model, 'gpt-test');
    assert.strictEqual(sent.stream, true);
    assert.strictEqual(sent.temperature, 0.3);
    assert.strictEqual(sent.max_tokens, 120);
    assert.strictEqual(sent.messages[0].role, 'system');
    assert.ok(sent.messages[0].content.includes('español'), 'system prompt en español');
    assert.strictEqual(sent.messages[1].content, 'Analiza BTC');
  });

  await test('requestLLM Gemini: URL, cuerpo y streaming SSE', async function () {
    const encoder = new TextEncoder();
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"Hola "}]}}]}\n\n' +
      'data: {"candidates":[{"content":{"parts":[{"text":"Gemini"}]}}]}\n\n';
    let captured = null;
    const fakeFetch = async function (url, init) {
      captured = { url, init };
      const stream = new ReadableStream({
        start: function (c) { c.enqueue(encoder.encode(sse)); c.close(); }
      });
      return new Response(stream, { status: 200 });
    };
    const out = await I.requestLLM({
      config: { provider: 'gemini', apiKey: 'gk', model: 'gemini-2.0-flash' },
      messages: [{ role: 'user', content: 'Analiza BTC' }],
      fetchImpl: fakeFetch
    });
    assert.strictEqual(out.text, 'Hola Gemini');
    assert.ok(captured.url.indexOf('/models/gemini-2.0-flash:streamGenerateContent') > -1, captured.url);
    assert.ok(captured.url.indexOf('alt=sse') > -1);
    assert.ok(captured.url.indexOf('key=gk') > -1);
    const body = JSON.parse(captured.init.body);
    assert.ok(body.systemInstruction.parts[0].text.includes('español'));
    assert.strictEqual(body.contents[0].role, 'user');
    assert.strictEqual(body.contents[0].parts[0].text, 'Analiza BTC');
    assert.strictEqual(body.generationConfig.temperature, 0.4);
  });

  await test('requestLLM normaliza baseUrl y respeta /chat/completions', async function () {
    assert.strictEqual(I.completionsUrl('https://x.test/v1/'), 'https://x.test/v1/chat/completions');
    assert.strictEqual(I.completionsUrl('https://x.test/v1/chat/completions'), 'https://x.test/v1/chat/completions');
    assert.strictEqual(I.completionsUrl(''), '');
    assert.ok(I.geminiUrl({ baseUrl: 'https://g.test/v1beta', model: 'gemini-2.0-flash', apiKey: 'k' })
      .indexOf('/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse&key=k') > -1);
    const cfg = I.normalizeProviderConfig({ provider: 'openai', temperature: 9, maxTokens: 999999 });
    assert.strictEqual(cfg.provider, 'openai');
    assert.strictEqual(cfg.temperature, 2);
    assert.strictEqual(cfg.maxTokens, 8192);
    assert.strictEqual(cfg.baseUrl, 'https://api.openai.com/v1');
    assert.strictEqual(I.normalizeProviderConfig({}).provider, 'none');
    assert.strictEqual(I.normalizeProviderConfig({ provider: 'openai', temperature: -5 }).temperature, 0);
  });

  await test('requestLLM: errores accionables (401, red, timeout, none)', async function () {
    /* 401 / clave inválida */
    let err = null;
    try {
      await I.requestLLM({
        config: { provider: 'deepseek', baseUrl: 'https://api.test/v1', apiKey: 'bad', model: 'deepseek-chat' },
        messages: [],
        fetchImpl: async function () { return new Response('unauthorized', { status: 401 }); }
      });
    } catch (e) { err = e; }
    assert.ok(err, 'debe rechazar con 401');
    assert.strictEqual(err.ivKind, 'http');
    assert.strictEqual(err.status, 401);
    assert.ok(/Clave de API inválida/.test(err.message), err.message);
    const friendly = I.llmErrorMarkdown(err);
    assert.ok(/401/.test(friendly) || /clave/i.test(friendly));
    assert.ok(/motor local/i.test(friendly));

    /* error de red / CORS */
    let netErr = null;
    try {
      await I.requestLLM({
        config: { provider: 'openai', baseUrl: 'https://api.test/v1', apiKey: 'x', model: 'm' },
        messages: [],
        fetchImpl: async function () { throw new TypeError('Failed to fetch'); }
      });
    } catch (e) { netErr = e; }
    assert.strictEqual(netErr.ivKind, 'network');
    assert.ok(/CORS/.test(I.llmErrorMarkdown(netErr)));

    /* timeout (60 s reales; en prueba usamos un límite corto) */
    let timeoutErr = null;
    try {
      await I.requestLLM({
        config: { provider: 'openai', baseUrl: 'https://api.test/v1', apiKey: 'x', model: 'm' },
        messages: [],
        timeoutMs: 25,
        fetchImpl: function (url, init) {
          return new Promise(function (resolve, reject) {
            init.signal.addEventListener('abort', function () {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          });
        }
      });
    } catch (e) { timeoutErr = e; }
    assert.ok(timeoutErr, 'debe rechazar por timeout');
    assert.strictEqual(timeoutErr.ivKind, 'timeout');
    assert.ok(/60|segundos/.test(I.llmErrorMarkdown(timeoutErr)));

    /* proveedor none */
    let noneErr = null;
    try {
      await I.requestLLM({ config: { provider: 'none' }, messages: [] });
    } catch (e) { noneErr = e; }
    assert.ok(noneErr);
    assert.strictEqual(noneErr.ivKind, 'config');
  });

  await test('mount es defensivo sin DOM/ctx (no lanza)', function () {
    assert.strictEqual(typeof document, 'undefined', 'estas pruebas son sin DOM');
    assert.strictEqual(AI.mount(null, null), null);
    assert.strictEqual(AI.mount({}, {}), null);
    assert.strictEqual(AI.mount({ appendChild: 1 }, {}), null);
    assert.doesNotThrow(function () { AI.destroy(); });
    assert.strictEqual(fetchCalls, 0, 'nadie debe llamar a fetch');
  });

  await test('mount construye la pestaña, genera informe y responde el chat (DOM mínimo)', async function () {
    const dom = makeDom();
    global.document = dom.document;
    try {
      const host = dom.document.createElement('div');
      const candles = makeCandles(300, 1700000000, 90000);
      const ctx = {
        getSymbol: function () { return BTC_SPEC; },
        getSymbolId: function () { return 'BTCUSDT'; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return candles; },
        getSettings: function () { return { ai: { provider: 'none' } }; },
        toast: function () {},
        openTab: function () {},
        bus: { on: function () { return function () {}; }, emit: function () {} },
        util: U
      };
      const api = AI.mount(host, ctx);
      assert.ok(api, 'mount debe devolver la API');
      assert.ok(dom.document.getElementById('ai-css'), 'debe inyectar <style id="ai-css">');

      const root = host.children[0];
      assert.ok(root, 'debe crear el DOM de la pestaña');
      assert.ok(String(root.className).includes('ai-root'));

      const shell = textOf(root);
      assert.ok(shell.includes('Motor local (sin clave)'), 'cabecera de estado local (label del catálogo)');
      assert.ok(!I.state.refs.reco.classList.contains('hidden'), 'recomendación de gratuitos visible');
      assert.ok(shell.includes('Generar informe técnico'));
      assert.ok(shell.includes('Generar informe fundamental'));
      assert.ok(shell.includes('Informe completo'));
      assert.ok(shell.includes('Analizar cartera'));
      assert.ok(shell.includes('Análisis educativo'), 'aviso siempre visible');
      assert.ok(shell.includes(U.fmt.price(SNAPSHOT.levels.support)), 'tarjetas con el soporte real');
      assert.ok(shell.includes(U.fmt.price(SNAPSHOT.volatility.atr)), 'tarjetas con el ATR real');
      assert.ok(shell.includes('RSI (14)'));
      assert.ok(shell.includes('Enter envía · Shift+Enter salto de línea'), 'ayuda bajo el compositor');
      assert.strictEqual(I.state.refs.input.placeholder, 'Pregunta sobre el símbolo…');
      assert.strictEqual(I.state.refs.cards.children[0].dataset.key, 'veredicto');

      /* CSS inyectado: layout de altura completa, salida flexible y tarjetas compactas */
      const styleNode = dom.document.getElementById('ai-css');
      assert.ok(styleNode && styleNode.textContent, 'debe existir <style id="ai-css">');
      const css = styleNode.textContent;
      assert.ok(css.indexOf('.ai-root{display:flex') === 0 || css.indexOf('.ai-root{display:flex') > -1, 'raíz flex');
      assert.ok(css.includes('height:100%'), 'la pestaña ocupa toda la altura disponible');
      assert.ok(css.includes('.ai-output{flex:1 1 auto'), 'la salida se adapta al alto restante');
      assert.ok(css.includes('.ai-output.ai-out-empty'), 'estado vacío de la salida');
      assert.ok(css.includes('.ai-chat-body'), 'cuerpo del chat');
      assert.ok(css.includes('.ai-help'), 'línea de ayuda del compositor');
      assert.strictEqual((css.match(/{/g) || []).length, (css.match(/}/g) || []).length, 'llaves CSS balanceadas');
      assert.ok(!css.includes('\\n'), 'sin secuencias \\n literales en el CSS');

      /* Informe local sin red (provider none). Simula que el usuario estaba al fondo. */
      I.state.refs.out.scrollTop = 500;
      await api.run('technical');
      const rendered = textOf(root);
      assert.ok(rendered.includes('Informe técnico'), 'título de la salida');
      assert.ok(rendered.includes('Resumen ejecutivo'));
      assert.ok(rendered.includes('Niveles clave'));
      assert.ok(rendered.includes(U.fmt.price(SNAPSHOT.levels.support)), 'precio real en la salida');
      assert.strictEqual(I.state.refs.out.scrollTop, 0, 'el informe generado debe quedar al principio');

      /* Chat local por palabras clave */
      await api.send('¿Cómo está la tendencia?');
      const afterChat = textOf(root);
      assert.ok(afterChat.includes('Tendencia de BTC/USDT'), 'respuesta local en el chat');

      /* Detener no debe lanzar cuando no hay generación */
      assert.doesNotThrow(function () { I.state.refs.btnStop.click(); });

      /* refresh() de la pestaña montada (lo llama app.js al abrir la pestaña) */
      assert.doesNotThrow(function () { AI.refresh(); });

      assert.strictEqual(fetchCalls, 0, 'sin proveedor configurado no debe haber red');
      AI.destroy();
      assert.strictEqual(host.children.length, 0, 'destroy limpia el contenedor');
    } finally {
      delete global.document;
    }
  });

  await test('IV.AI.PROVIDERS: catálogo ordenado de gratis/local a pago', function () {
    const P = AI.PROVIDERS;
    assert.ok(Array.isArray(P));
    assert.ok(P.length >= 14, 'entradas: ' + P.length);
    const ids = P.map(function (x) { return x.id; });
    assert.strictEqual(new Set(ids).size, ids.length, 'ids duplicados');
    ['none', 'pollinations', 'ollama', 'openrouter', 'groq', 'gemini', 'github', 'mistral', 'cerebras', 'deepseek', 'openai', 'xai', 'anthropic', 'custom'].forEach(function (id) {
      assert.ok(ids.indexOf(id) >= 0, 'falta ' + id);
    });
    const tiers = { local: 0, free: 1, cheap: 2, paid: 3, custom: 4 };
    let prevTier = -1;
    let prevRank = -1;
    P.forEach(function (item) {
      assert.strictEqual(typeof item.id, 'string');
      assert.ok(item.label && typeof item.label === 'string', 'label en ' + item.id);
      assert.ok(['openai', 'gemini', 'anthropic', 'pollinations', 'local'].indexOf(item.kind) >= 0, 'kind en ' + item.id);
      assert.ok(Object.prototype.hasOwnProperty.call(tiers, item.tier), 'tier en ' + item.id);
      assert.strictEqual(typeof item.rank, 'number');
      assert.strictEqual(typeof item.baseUrl, 'string');
      assert.strictEqual(typeof item.model, 'string');
      assert.ok(Array.isArray(item.models), 'models en ' + item.id);
      assert.strictEqual(typeof item.keyUrl, 'string');
      assert.strictEqual(typeof item.priceLabel, 'string');
      assert.ok(item.priceLabel.length > 0, 'priceLabel en ' + item.id);
      assert.strictEqual(typeof item.note, 'string');
      assert.strictEqual(typeof item.corsHint, 'string');
      const tier = tiers[item.tier];
      assert.ok(tier > prevTier || (tier === prevTier && item.rank >= prevRank), 'orden roto en ' + item.id);
      prevTier = tier;
      prevRank = item.rank;
    });
    const byId = {};
    P.forEach(function (item) { byId[item.id] = item; });
    assert.strictEqual(byId.none.tier, 'local');
    assert.strictEqual(P[1].id, 'pollinations', 'Pollinations es la primera opción gratuita');
    assert.strictEqual(byId.pollinations.kind, 'pollinations');
    assert.strictEqual(byId.pollinations.tier, 'free');
    assert.strictEqual(byId.pollinations.noKey, true);
    assert.ok(byId.pollinations.baseUrl.indexOf('text.pollinations.ai/openai') >= 0);
    assert.strictEqual(byId.pollinations.model, 'openai');
    assert.ok(byId.pollinations.models.length > 0);
    assert.ok(/45 s/.test(byId.pollinations.priceLabel), 'priceLabel indica el límite de 45 s: ' + byId.pollinations.priceLabel);
    assert.strictEqual(byId.ollama.tier, 'free');
    assert.strictEqual(byId.ollama.noKey, true);
    assert.ok(byId.ollama.baseUrl.indexOf('localhost:11434') >= 0);
    assert.ok(/OLLAMA_ORIGINS/.test(byId.ollama.corsHint));
    assert.ok(byId.openrouter.baseUrl.indexOf('openrouter.ai/api/v1') >= 0);
    assert.ok(byId.openrouter.models.some(function (m) { return /:free$/.test(m); }), 'modelos :free de OpenRouter');
    assert.ok(byId.openrouter.model.indexOf(':free') >= 0, 'modelo por defecto gratis: ' + byId.openrouter.model);
    assert.ok(byId.openrouter.models.indexOf('baidu/ernie-5.5-flash-preview:free') >= 0);
    assert.ok(byId.openrouter.models.indexOf('liquid/lfm-3-1.7b:free') >= 0);
    assert.ok(byId.groq.baseUrl.indexOf('api.groq.com/openai/v1') >= 0);
    assert.strictEqual(byId.groq.model, 'llama-3.3-70b-versatile');
    assert.strictEqual(byId.gemini.kind, 'gemini');
    assert.strictEqual(byId.gemini.baseUrl, 'https://generativelanguage.googleapis.com/v1beta');
    assert.ok(byId.github.baseUrl.indexOf('models.inference.ai.azure.com') >= 0);
    assert.ok(byId.mistral.baseUrl.indexOf('api.mistral.ai/v1') >= 0);
    assert.ok(byId.cerebras.baseUrl.indexOf('api.cerebras.ai/v1') >= 0);
    assert.strictEqual(byId.deepseek.tier, 'cheap');
    assert.strictEqual(byId.deepseek.model, 'deepseek-chat');
    assert.strictEqual(byId.openai.tier, 'cheap');
    assert.strictEqual(byId.openai.model, 'gpt-4o-mini');
    assert.ok(byId.xai.baseUrl.indexOf('api.x.ai/v1') >= 0);
    assert.strictEqual(byId.xai.model, 'grok-3-mini');
    assert.strictEqual(byId.anthropic.kind, 'anthropic');
    assert.strictEqual(byId.anthropic.baseUrl, 'https://api.anthropic.com');
    assert.ok(byId.anthropic.models.indexOf('claude-3-5-haiku-latest') >= 0);
    assert.strictEqual(byId.custom.tier, 'custom');
    assert.strictEqual(P[P.length - 1].id, 'custom', 'custom al final');
    assert.strictEqual(AI.providerMeta('claude').id, 'anthropic');
    assert.strictEqual(AI.providerMeta('grok').id, 'xai');
  });

  await test('normalización de baseUrl y endpoints por proveedor', function () {
    assert.strictEqual(I.normalizeBaseUrl('openai', 'https://api.openai.com'), 'https://api.openai.com/v1');
    assert.strictEqual(I.normalizeBaseUrl('openai', 'https://api.openai.com/v1/'), 'https://api.openai.com/v1');
    assert.strictEqual(I.normalizeBaseUrl('groq', 'https://api.groq.com/openai/v1'), 'https://api.groq.com/openai/v1');
    assert.strictEqual(I.normalizeBaseUrl('github', 'https://models.inference.ai.azure.com'), 'https://models.inference.ai.azure.com');
    assert.strictEqual(I.normalizeBaseUrl('custom', 'https://mi-proxy.example.com/v1'), 'https://mi-proxy.example.com/v1');
    assert.strictEqual(I.normalizeBaseUrl('ollama', 'http://localhost:11434'), 'http://localhost:11434/v1');
    assert.strictEqual(I.completionsUrl('https://api.groq.com/openai/v1'), 'https://api.groq.com/openai/v1/chat/completions');
    assert.strictEqual(I.completionsUrl('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1/chat/completions');
    assert.strictEqual(I.completionsUrl(''), '');
    assert.strictEqual(I.anthropicUrl('https://api.anthropic.com'), 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(I.anthropicUrl('https://api.anthropic.com/v1'), 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(I.anthropicUrl('https://api.anthropic.com/v1/messages'), 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(I.anthropicUrl(''), '');
    const groq = I.normalizeProviderConfig({ provider: 'groq' });
    assert.strictEqual(groq.kind, 'openai');
    assert.strictEqual(groq.label, 'Groq');
    assert.strictEqual(groq.baseUrl, 'https://api.groq.com/openai/v1');
    assert.strictEqual(groq.model, 'llama-3.3-70b-versatile');
    const anth = I.normalizeProviderConfig({ provider: 'anthropic' });
    assert.strictEqual(anth.kind, 'anthropic');
    assert.strictEqual(anth.baseUrl, 'https://api.anthropic.com');
    assert.strictEqual(I.normalizeProviderConfig({ provider: 'claude' }).provider, 'anthropic');
    assert.strictEqual(I.normalizeProviderConfig({ provider: 'telegrama' }).provider, 'none');
    assert.deepStrictEqual(I.missingConfig(I.normalizeProviderConfig({ provider: 'none' })), []);
    assert.deepStrictEqual(I.missingConfig(I.normalizeProviderConfig({ provider: 'openai', apiKey: '' })), ['la clave de API']);
    assert.deepStrictEqual(I.missingConfig(I.normalizeProviderConfig({ provider: 'custom' })), ['la URL base', 'el modelo']);
  });

  await test('requestLLM Anthropic: /v1/messages, cabeceras y SSE content_block_delta', async function () {
    const encoder = new TextEncoder();
    const sse = [
      'event: message_start',
      'data: {"type":"message_start","message":{"id":"msg_1"}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hola "}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Claude"}}',
      '',
      'event: message_stop',
      'data: {"type":"message_stop"}',
      '',
      ''
    ].join('\n');
    let captured = null;
    const fakeFetch = async function (url, init) {
      captured = { url: url, init: init };
      const stream = new ReadableStream({ start: function (c) { c.enqueue(encoder.encode(sse)); c.close(); } });
      return new Response(stream, { status: 200 });
    };
    const deltas = [];
    const out = await I.requestLLM({
      config: { provider: 'anthropic', apiKey: 'ak-test', model: 'claude-3-5-haiku-latest', maxTokens: 120, temperature: 0.2 },
      messages: [{ role: 'user', content: 'Analiza BTC' }],
      system: 'Sistema de prueba',
      fetchImpl: fakeFetch,
      onDelta: function (piece) { deltas.push(piece); }
    });
    assert.strictEqual(out.text, 'Hola Claude');
    assert.deepStrictEqual(deltas, ['Hola ', 'Claude']);
    assert.strictEqual(captured.url, 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(captured.init.headers['x-api-key'], 'ak-test');
    assert.strictEqual(captured.init.headers['anthropic-version'], '2023-06-01');
    assert.strictEqual(captured.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.strictEqual(captured.init.headers.Authorization, undefined);
    const body = JSON.parse(captured.init.body);
    assert.strictEqual(body.stream, true);
    assert.strictEqual(body.system, 'Sistema de prueba');
    assert.strictEqual(body.max_tokens, 120);
    assert.strictEqual(body.model, 'claude-3-5-haiku-latest');
    assert.deepStrictEqual(body.messages, [{ role: 'user', content: 'Analiza BTC' }]);
  });

  await test('probeProvider: local, ok, 401, 429, CORS, missing y endpoints', async function () {
    const before = fetchCalls;
    const local = await AI.probeProvider('none');
    assert.strictEqual(local.ok, true);
    assert.strictEqual(local.provider, 'none');
    assert.ok(/motor local/i.test(local.message));
    assert.strictEqual(fetchCalls, before, 'probe local no usa red');

    const jsonResponse = function (obj, status) {
      return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
    };
    let seen = null;
    const okOpenai = await AI.probeProvider('openai', { apiKey: 'k', model: 'gpt-4o-mini' }, {
      fetchImpl: async function (url, init) { seen = { url: url, init: init }; return jsonResponse({ choices: [{ message: { content: 'pong' } }] }); }
    });
    assert.strictEqual(okOpenai.ok, true);
    assert.strictEqual(okOpenai.status, 200);
    assert.strictEqual(okOpenai.provider, 'openai');
    assert.strictEqual(okOpenai.model, 'gpt-4o-mini');
    assert.ok(okOpenai.ms >= 0);
    assert.ok(/Conexión correcta/.test(okOpenai.message));
    assert.strictEqual(seen.url, 'https://api.openai.com/v1/chat/completions');
    const sent = JSON.parse(seen.init.body);
    assert.strictEqual(sent.max_tokens, 8);
    assert.strictEqual(sent.stream, false);
    assert.strictEqual(sent.messages[0].content, 'ping');

    const unauthorized = await AI.probeProvider({ provider: 'openai', apiKey: 'bad', model: 'gpt-4o-mini' }, null, {
      fetchImpl: async function () { return new Response('unauthorized', { status: 401 }); }
    });
    assert.strictEqual(unauthorized.ok, false);
    assert.strictEqual(unauthorized.status, 401);
    assert.ok(/Clave de API inválida/.test(unauthorized.message));

    const limited = await AI.probeProvider({ provider: 'groq', apiKey: 'k', model: 'llama-3.3-70b-versatile' }, null, {
      fetchImpl: async function () { return new Response('rate limit', { status: 429 }); }
    });
    assert.strictEqual(limited.status, 429);
    assert.ok(/Límite/.test(limited.message));

    const notFound = await AI.probeProvider({ provider: 'openai', apiKey: 'k', model: 'no-existe' }, null, {
      fetchImpl: async function () { return new Response('model not found', { status: 404 }); }
    });
    assert.ok(/Modelo o URL no encontrados/.test(notFound.message));

    const network = await AI.probeProvider({ provider: 'openai', apiKey: 'k', model: 'gpt-4o-mini' }, null, {
      fetchImpl: async function () { throw new TypeError('Failed to fetch'); }
    });
    assert.strictEqual(network.ok, false);
    assert.strictEqual(network.status, 0);
    assert.ok(/CORS/.test(network.message));

    const missing = await AI.probeProvider('deepseek', { apiKey: '', model: '' }, {
      fetchImpl: async function () { throw new Error('no debería llamarse'); }
    });
    assert.strictEqual(missing.ok, false);
    assert.ok(/Falta configurar/.test(missing.message));
    assert.ok(/clave/.test(missing.message));

    const ollama = await AI.probeProvider('ollama', null, {
      fetchImpl: async function (url) {
        assert.ok(url.indexOf('localhost:11434/v1/chat/completions') >= 0, 'URL de Ollama: ' + url);
        return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
      }
    });
    assert.strictEqual(ollama.ok, true);
    assert.strictEqual(ollama.provider, 'ollama');

    const ollamaDown = await AI.probeProvider('ollama', null, {
      fetchImpl: async function () { throw new TypeError('Failed to fetch'); }
    });
    assert.strictEqual(ollamaDown.ok, false);
    assert.ok(/Ollama|OLLAMA_ORIGINS/i.test(ollamaDown.message));

    let anthSeen = null;
    const anth = await AI.probeProvider('anthropic', { apiKey: 'ak', model: 'claude-3-5-haiku-latest' }, {
      fetchImpl: async function (url, init) { anthSeen = { url: url, init: init }; return jsonResponse({ content: [{ type: 'text', text: 'pong' }] }); }
    });
    assert.strictEqual(anth.ok, true);
    assert.strictEqual(anthSeen.url, 'https://api.anthropic.com/v1/messages');
    assert.strictEqual(anthSeen.init.headers['x-api-key'], 'ak');
    assert.strictEqual(JSON.parse(anthSeen.init.body).stream, false);

    let gemSeen = null;
    const gem = await AI.probeProvider({ provider: 'gemini', apiKey: 'gk', model: 'gemini-2.0-flash' }, null, {
      fetchImpl: async function (url) { gemSeen = url; return jsonResponse({ candidates: [{ content: { parts: [{ text: 'pong' }] } }] }); }
    });
    assert.strictEqual(gem.ok, true);
    assert.ok(gemSeen.indexOf(':generateContent') >= 0);
    assert.ok(gemSeen.indexOf('key=gk') >= 0);

    const hang = await AI.probeProvider('openai', { apiKey: 'k', model: 'm' }, {
      timeoutMs: 30,
      fetchImpl: function (url, init) {
        return new Promise(function (resolve, reject) {
          init.signal.addEventListener('abort', function () {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          });
        });
      }
    });
    assert.strictEqual(hang.ok, false);
    assert.ok(/no respondió/i.test(hang.message));
  });

  await test('pestaña IA: recomendación de gratis y estado con labels del catálogo', async function () {
    const dom = makeDom();
    global.document = dom.document;
    try {
      const host = dom.document.createElement('div');
      const settings = { ai: { provider: 'none' } };
      const ctx = {
        getSymbol: function () { return BTC_SPEC; },
        getSymbolId: function () { return 'BTCUSDT'; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return makeCandles(80, 1700000000, 90000); },
        getSettings: function () { return settings; },
        toast: function () {},
        openTab: function () {},
        bus: { on: function () { return function () {}; }, emit: function () {} },
        util: U
      };
      const api = AI.mount(host, ctx);
      assert.ok(api, 'mount');
      assert.strictEqual(I.state.refs.statusText.textContent, 'Motor local (sin clave)');
      assert.ok(!I.state.refs.reco.classList.contains('hidden'), 'recomendación visible');
      const shell = textOf(host.children[0]);
      assert.ok(/Empieza gratis/.test(shell));
      assert.ok(shell.indexOf('OpenRouter') >= 0 && shell.indexOf('Gemini') >= 0 && shell.indexOf('Groq') >= 0);
      assert.ok(shell.indexOf('Pollinations') >= 0, 'recomendación incluye Pollinations');
      assert.ok(shell.indexOf('Ver opciones') >= 0);

      settings.ai = { provider: 'openai', apiKey: 'k', model: 'gpt-4o-mini' };
      AI.refresh();
      assert.strictEqual(I.state.refs.statusText.textContent, 'IA conectada: OpenAI (ChatGPT) · gpt-4o-mini');
      assert.ok(I.state.refs.reco.classList.contains('hidden'), 'recomendación oculta con proveedor');

      settings.ai = { provider: 'anthropic', apiKey: '', model: '' };
      AI.refresh();
      assert.strictEqual(I.state.refs.statusText.textContent, 'Anthropic Claude · falta configuración');
      assert.ok(/Falta la clave de API/.test(I.state.refs.hint.textContent));
      assert.ok(!I.state.refs.hint.classList.contains('hidden'));

      AI.destroy();
    } finally {
      delete global.document;
    }
  });

  await test('Pollinations: gratis sin clave, transporte NO streaming y probe', async function () {
    assert.strictEqual(AI.providerMeta('pollinations').noKey, true);
    assert.strictEqual(AI.providerMeta('pollinations').model, 'openai');
    assert.strictEqual(I.pollinationsUrl('https://text.pollinations.ai/openai'), 'https://text.pollinations.ai/openai');
    assert.strictEqual(I.pollinationsUrl('https://text.pollinations.ai'), 'https://text.pollinations.ai/openai');
    assert.strictEqual(I.pollinationsUrl(''), 'https://text.pollinations.ai/openai');

    let captured = null;
    const deltas = [];
    const out = await I.requestLLM({
      config: { provider: 'pollinations' },
      messages: [{ role: 'user', content: 'Analiza BTC' }],
      system: 'Sistema',
      fetchImpl: async function (url, init) {
        captured = { url: url, init: init };
        return new Response(JSON.stringify({ choices: [{ message: { content: 'Hola desde Pollinations' } }] }), { status: 200 });
      },
      onDelta: function (piece) { deltas.push(piece); }
    });
    assert.strictEqual(out.text, 'Hola desde Pollinations');
    assert.deepStrictEqual(deltas, ['Hola desde Pollinations'], 'emite un único delta');
    assert.strictEqual(out.provider, 'pollinations');
    assert.strictEqual(out.model, 'openai');
    assert.strictEqual(captured.url, 'https://text.pollinations.ai/openai');
    assert.strictEqual(captured.init.method, 'POST');
    assert.strictEqual(captured.init.headers.Authorization, undefined);
    const body = JSON.parse(captured.init.body);
    assert.strictEqual(body.stream, false);
    assert.strictEqual(body.model, 'openai');
    assert.strictEqual(body.messages[0].role, 'system');
    assert.strictEqual(body.messages[0].content, 'Sistema');

    let httpErr = null;
    try {
      await I.requestLLM({
        config: { provider: 'pollinations' },
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: async function () { return new Response('fail', { status: 500 }); }
      });
    } catch (e) { httpErr = e; }
    assert.ok(httpErr && httpErr.ivKind === 'http', 'HTTP 500 debe rechazar');
    assert.strictEqual(httpErr.status, 500);

    let emptyErr = null;
    try {
      await I.requestLLM({
        config: { provider: 'pollinations' },
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: async function () { return new Response(JSON.stringify({ choices: [] }), { status: 200 }); }
      });
    } catch (e) { emptyErr = e; }
    assert.ok(emptyErr && /vac[ií]a/i.test(emptyErr.message), 'respuesta vacía con mensaje claro');

    let probeSeen = null;
    const probe = await AI.probeProvider('pollinations', null, {
      fetchImpl: async function (url, init) {
        probeSeen = { url: url, init: init };
        return new Response(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }), { status: 200 });
      }
    });
    assert.strictEqual(probe.ok, true);
    assert.strictEqual(probe.provider, 'pollinations');
    assert.strictEqual(probeSeen.url, 'https://text.pollinations.ai/openai');
    assert.strictEqual(JSON.parse(probeSeen.init.body).stream, false);
    assert.ok(/Conexión correcta/.test(probe.message));

    const limited = await AI.probeProvider('pollinations', null, {
      fetchImpl: async function () {
        return new Response(JSON.stringify({ code: 'FREE_LIMIT', message: 'Free limit reached: 1 reply every 45 seconds per IP.' }), { status: 402 });
      }
    });
    assert.strictEqual(limited.ok, false);
    assert.strictEqual(limited.status, 402);
    assert.ok(/45 s/i.test(limited.message), limited.message);
    assert.ok(/Pollinations/.test(limited.message), limited.message);
  });

  await test('normalizadores de modelos: OpenRouter (gratis/precio/orden/filtro) y Pollinations', function () {
    const payload = {
      data: [
        { id: 'paid/expensive', name: 'Caro', context_length: 1000, architecture: { modality: 'text->text' }, pricing: { prompt: '0.00001', completion: '0.00002' } },
        { id: 'free/one:free', name: 'Gratis A', context_length: 2000, architecture: { modality: 'text->text' }, pricing: { prompt: '0', completion: '0' } },
        { id: 'paid/cheap', name: 'Barato', context_length: 500, architecture: { modality: 'text->text' }, pricing: { prompt: '0.0000005', completion: '0.0000015' } },
        { id: 'image/gen', name: 'Imagen', architecture: { modality: 'text->image', output_modalities: ['image'] }, pricing: { prompt: '0', completion: '0' } },
        { id: 'noprice/free:free', name: 'Sin precio', architecture: { modality: 'text->text' } },
        { id: 'openai/text-embedding-3-small', name: 'Embedding', pricing: { prompt: '0.00000002', completion: '0' } }
      ]
    };
    const models = I.normalizeOpenRouterModels(payload);
    assert.ok(models.length >= 4, 'modelos: ' + models.length);
    assert.ok(!models.some(function (m) { return m.id === 'image/gen'; }), 'filtra modelos que no devuelven texto');
    assert.ok(!models.some(function (m) { return m.id === 'openai/text-embedding-3-small'; }), 'filtra embeddings por id');
    assert.strictEqual(models[0].id, 'free/one:free');
    assert.strictEqual(models[0].free, true);
    assert.strictEqual(models[0].pricePer1M, 0);
    assert.strictEqual(models[0].provider, 'free');
    assert.strictEqual(models[0].context, 2000);
    const cheap = models.filter(function (m) { return m.id === 'paid/cheap'; })[0];
    assert.ok(cheap && cheap.free === false);
    assert.ok(Math.abs(cheap.pricePer1M - 2) < 1e-9, 'pricePer1M=' + cheap.pricePer1M);
    assert.ok(Math.abs(cheap.promptPrice - 0.0000005) < 1e-15);
    assert.strictEqual(models[models.length - 1].id, 'paid/expensive', 'los más caros al final');
    assert.ok(models.some(function (m) { return m.id === 'noprice/free:free' && m.free === true && m.pricePer1M === null; }));

    const poll = I.normalizePollinationsModels([
      { name: 'openai-fast', description: 'GPT', context_length: 1000, output_modalities: ['text'], aliases: ['openai'] },
      { name: 'flux', output_modalities: ['image'] }
    ]);
    assert.ok(poll.some(function (m) { return m.id === 'openai-fast' && m.free && m.pricePer1M === 0; }));
    assert.ok(poll.some(function (m) { return m.id === 'openai'; }), 'incluye el alias openai');
    assert.ok(!poll.some(function (m) { return m.id === 'flux'; }), 'excluye modelos de imagen');

    const gem = I.normalizeGeminiModels({
      models: [
        { name: 'models/gemini-2.0-flash', displayName: 'Gemini Flash', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1000 },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
      ]
    });
    assert.strictEqual(gem.length, 1);
    assert.strictEqual(gem[0].id, 'gemini-2.0-flash');
    assert.strictEqual(gem[0].provider, 'gemini');

    const gen = I.normalizeGenericModels({ data: [{ id: 'gpt-4o-mini' }, { id: 'text-embedding-3-small' }] }, 'openai');
    assert.strictEqual(gen.length, 1);
    assert.strictEqual(gen[0].id, 'gpt-4o-mini');
    assert.strictEqual(gen[0].pricePer1M, null);
  });

  await test('listModels: catálogo público, caché 10 min, force y errores claros', async function () {
    I.clearModelCache();
    const openrouterPayload = {
      data: [
        { id: 'free/a:free', name: 'A', context_length: 1000, architecture: { modality: 'text->text' }, pricing: { prompt: '0', completion: '0' } },
        { id: 'paid/b', name: 'B', context_length: 1000, architecture: { modality: 'text->text' }, pricing: { prompt: '0.000001', completion: '0.000002' } }
      ]
    };
    let calls = 0;
    const fake = async function (url, init) {
      calls++;
      assert.strictEqual(init.method, 'GET');
      assert.strictEqual(url, 'https://openrouter.ai/api/v1/models');
      return new Response(JSON.stringify(openrouterPayload), { status: 200 });
    };
    const first = await AI.listModels('openrouter', { provider: 'openrouter' }, { fetchImpl: fake });
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.cached, false);
    assert.strictEqual(first.source, 'openrouter');
    assert.strictEqual(first.models.length, 2);
    assert.strictEqual(first.models[0].free, true);
    assert.ok(typeof first.note === 'string' && first.note.length > 10);
    const second = await AI.listModels('openrouter', { provider: 'openrouter' }, { fetchImpl: fake });
    assert.strictEqual(second.ok, true);
    assert.strictEqual(second.cached, true, 'la segunda consulta sale de caché');
    assert.strictEqual(calls, 1);
    await AI.listModels('openrouter', { provider: 'openrouter' }, { fetchImpl: fake, force: true });
    assert.strictEqual(calls, 2, 'force ignora la caché');

    I.clearModelCache();
    const noKey = await AI.listModels('groq', { provider: 'groq' }, { fetchImpl: async function () { throw new Error('no debería llamarse'); } });
    assert.strictEqual(noKey.ok, false);
    assert.ok(/clave de API/.test(noKey.error), noKey.error);

    const httpErr = await AI.listModels('openrouter', { provider: 'openrouter' }, { fetchImpl: async function () { return new Response('boom', { status: 500 }); }, force: true });
    assert.strictEqual(httpErr.ok, false);
    assert.ok(/HTTP 500/.test(httpErr.error), httpErr.error);

    const netErr = await AI.listModels('openrouter', { provider: 'openrouter' }, { fetchImpl: async function () { throw new TypeError('Failed to fetch'); }, force: true });
    assert.strictEqual(netErr.ok, false);
    assert.ok(/CORS|red/i.test(netErr.error), netErr.error);

    const local = await AI.listModels('none');
    assert.strictEqual(local.ok, true);
    assert.deepStrictEqual(local.models, []);
    assert.strictEqual(local.source, 'local');

    I.clearModelCache();
    const poll = await AI.listModels('pollinations', { provider: 'pollinations' }, {
      fetchImpl: async function (url) {
        assert.ok(url.indexOf('text.pollinations.ai/models') >= 0, url);
        return new Response(JSON.stringify([{ name: 'openai-fast', aliases: ['openai'], output_modalities: ['text'] }]), { status: 200 });
      }
    });
    assert.strictEqual(poll.ok, true);
    assert.ok(poll.models.some(function (m) { return m.id === 'openai' && m.free; }));

    I.clearModelCache();
    let gemUrl = '';
    const gem = await AI.listModels('gemini', { provider: 'gemini', apiKey: 'gk' }, {
      fetchImpl: async function (url) {
        gemUrl = url;
        return new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
      }
    });
    assert.strictEqual(gem.ok, true);
    assert.ok(gemUrl.indexOf('key=gk') >= 0, gemUrl);
    assert.strictEqual(gem.models[0].id, 'gemini-2.0-flash');
  });

  await test('auto-fallback OpenRouter: 404 de modelo → catálogo gratis → reintento único', async function () {
    I.clearModelCache();
    const encoder = new TextEncoder();
    const calls = { models: 0, post: [] };
    const catalog = {
      data: [
        { id: 'free/best:free', name: 'Best free', architecture: { modality: 'text->text' }, pricing: { prompt: '0', completion: '0' } },
        { id: 'paid/x', name: 'Paid', architecture: { modality: 'text->text' }, pricing: { prompt: '0.000001', completion: '0.000002' } }
      ]
    };
    const sse = 'data: {"choices":[{"delta":{"content":"respuesta ok"}}]}\n\ndata: [DONE]\n\n';
    const fake = async function (url, init) {
      if (init && init.method === 'GET') {
        calls.models++;
        return new Response(JSON.stringify(catalog), { status: 200 });
      }
      const body = JSON.parse(init.body);
      calls.post.push(body.model);
      if (calls.post.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 404 });
      }
      const stream = new ReadableStream({ start: function (c) { c.enqueue(encoder.encode(sse)); c.close(); } });
      return new Response(stream, { status: 200 });
    };
    const out = await I.requestLLM({
      config: { provider: 'openrouter', apiKey: 'k', model: 'gone/model' },
      messages: [{ role: 'user', content: 'Hola' }],
      fetchImpl: fake
    });
    assert.strictEqual(out.text, 'respuesta ok');
    assert.strictEqual(out.model, 'free/best:free', 'devuelve el modelo gratis usado');
    assert.strictEqual(calls.models, 1, 'consulta el catálogo una vez');
    assert.deepStrictEqual(calls.post, ['gone/model', 'free/best:free']);

    I.clearModelCache();
    let postCount = 0;
    const fake2 = async function (url, init) {
      if (init && init.method === 'GET') return new Response(JSON.stringify(catalog), { status: 200 });
      postCount++;
      return new Response('not found', { status: 404 });
    };
    let err = null;
    try {
      await I.requestLLM({
        config: { provider: 'openrouter', apiKey: 'k', model: 'gone/model' },
        messages: [{ role: 'user', content: 'x' }],
        fetchImpl: fake2
      });
    } catch (e) { err = e; }
    assert.ok(err && err.ivKind === 'http', 'si el fallback también falla, se rechaza');
    assert.strictEqual(postCount, 2, 'solo se reintenta una vez');
  });

  await test('hints accionables en llmErrorMarkdown (CORS, modelo, clave)', function () {
    const net = I.llmErrorMarkdown({ ivKind: 'network', message: 'Failed to fetch' });
    assert.ok(/Pollinations/.test(net));
    assert.ok(/OpenRouter/.test(net));
    assert.ok(/CORS/.test(net));
    const notFound = I.llmErrorMarkdown({ ivKind: 'http', status: 404, message: 'Modelo o URL no encontrados (HTTP 404).' });
    assert.ok(/Buscar modelos/.test(notFound));
    assert.ok(/gratis/i.test(notFound));
    const auth = I.llmErrorMarkdown({ ivKind: 'http', status: 401, message: 'Clave inválida' });
    assert.ok(/clave/i.test(auth));
    assert.ok(/Pollinations/.test(auth));
    const timeout = I.llmErrorMarkdown({ ivKind: 'timeout', message: 'timeout' });
    assert.ok(/Pollinations|OpenRouter/.test(timeout));
  });

  await test('hint 402 FREE_LIMIT de Pollinations (1 respuesta/45 s)', function () {
    const err = {
      ivKind: 'http',
      status: 402,
      message: 'El proveedor limita las peticiones gratuitas (HTTP 402): has alcanzado el cupo temporal. Detalle: {"code":"FREE_LIMIT","message":"Free limit reached: 1 reply every 45 seconds per IP..."}'
    };
    const md = I.llmErrorMarkdown(err);
    assert.ok(/45 s/.test(md), md);
    assert.ok(/Pollinations/.test(md), md);
    assert.ok(/OpenRouter/.test(md), md);
    assert.ok(/Ollama/.test(md), md);
    assert.strictEqual(I.isFreeLimitMessage('{"code":"FREE_LIMIT","message":"Free limit reached: 1 reply every 45 seconds per IP."}'), true);
    assert.strictEqual(I.isFreeLimitMessage('rate limit exceeded'), true);
    assert.strictEqual(I.isFreeLimitMessage('La cuenta no tiene saldo (HTTP 402).'), false);
    const generic = I.llmErrorMarkdown({ ivKind: 'http', status: 402, message: 'La cuenta del proveedor no tiene saldo o crédito (HTTP 402).' });
    assert.ok(/saldo|facturación|gratuita/i.test(generic), generic);
  });

  await test('CHAT_SYSTEM_PROMPT: natural, directo y anti-JSON', function () {
    const prompt = I.CHAT_SYSTEM_PROMPT;
    assert.strictEqual(typeof prompt, 'string');
    assert.ok(prompt.length > 300, 'prompt demasiado corto');
    assert.ok(/español/i.test(prompt));
    assert.ok(/natural/i.test(prompt));
    assert.ok(/cercano/i.test(prompt));
    assert.ok(/frases cortas/i.test(prompt));
    assert.ok(/jerga/i.test(prompt));
    assert.ok(/no vuelques el json/i.test(prompt), 'debe prohibir volcar el JSON');
    assert.ok(/tablas/i.test(prompt), 'debe prohibir tablas salvo petición');
    assert.ok(/pocas cifras/i.test(prompt));
    assert.ok(/si faltan datos/i.test(prompt));
    assert.ok(/educativo/i.test(prompt));
    assert.ok(/asesoría financiera/i.test(prompt));
    assert.notStrictEqual(prompt, I.SYSTEM_PROMPT, 'el chat no debe usar el prompt de informes');
    assert.ok(/markdown/i.test(I.SYSTEM_PROMPT), 'SYSTEM_PROMPT (informes) se mantiene');
    assert.ok(I.THINKING_HTML.indexOf('ai-thinking') >= 0, 'Pensando animado');
  });

  await test('chat: #aiChatExpand alterna ai-chat-focus y Esc restaura', function () {
    const dom = makeDom();
    global.document = dom.document;
    try {
      const host = dom.document.createElement('div');
      const settings = { ai: { provider: 'none' } };
      const ctx = {
        getSymbol: function () { return BTC_SPEC; },
        getSymbolId: function () { return 'BTCUSDT'; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return makeCandles(80, 1700000000, 90000); },
        getSettings: function () { return settings; },
        toast: function () {}, openTab: function () {},
        bus: { on: function () { return function () {}; }, emit: function () {} },
        util: U
      };
      const api = AI.mount(host, ctx);
      assert.ok(api, 'mount');
      const btn = I.state.refs.btnExpand;
      assert.ok(btn, 'refs.btnExpand');
      assert.strictEqual(btn.attrs.id, 'aiChatExpand');
      assert.strictEqual(btn.attrs['aria-pressed'], 'false');
      assert.ok(/Ampliar/.test(textOf(btn)));
      assert.ok(btn.title.indexOf('Ampliar') >= 0);

      btn.click();
      assert.ok(I.state.refs.root.classList.contains('ai-chat-focus'), 'clase ai-chat-focus activa');
      assert.strictEqual(btn.attrs['aria-pressed'], 'true');
      assert.ok(/Restaurar/.test(textOf(btn)));

      btn.click();
      assert.ok(!I.state.refs.root.classList.contains('ai-chat-focus'), 'segundo clic restaura');
      assert.strictEqual(btn.attrs['aria-pressed'], 'false');

      btn.click();
      assert.ok(I.state.refs.root.classList.contains('ai-chat-focus'));
      dom.document.dispatch('keydown', { key: 'Escape' });
      assert.ok(!I.state.refs.root.classList.contains('ai-chat-focus'), 'Esc restaura');

      const css = dom.document.getElementById('ai-css').textContent;
      assert.ok(css.indexOf('flex:1 1 auto;min-height:140px;max-height:none') >= 0, 'chat log crece');
      assert.ok(css.indexOf('font-size:13px;line-height:1.55') >= 0, 'burbujas 13px/1.55');
      assert.ok(css.indexOf('.ai-root.ai-chat-focus .ai-cards') >= 0, 'CSS focus oculta tarjetas');
      assert.ok(css.indexOf('.ai-root.ai-chat-focus .ai-output') >= 0, 'CSS focus oculta informe');
      assert.ok(css.indexOf('@keyframes ai-think') >= 0, 'puntos animados');
      const shell = textOf(I.state.refs.root);
      assert.ok(shell.indexOf('¿Qué está pasando con BTC/USDT?') >= 0, 'sugerencia natural');
      assert.ok(shell.indexOf('Explícamelo como si empezara') >= 0);
      assert.ok(shell.indexOf('¿Qué riesgo ves?') >= 0);
      assert.ok(shell.indexOf('Resumen en 3 frases') >= 0);
      AI.destroy();
    } finally {
      delete global.document;
    }
  });

  await test('sendChat usa CHAT_SYSTEM_PROMPT (no SYSTEM_PROMPT)', async function () {
    const dom = makeDom();
    const originalFetch = global.fetch;
    const encoder = new TextEncoder();
    const sse = 'data: {"choices":[{"delta":{"content":"Hola, todo tranquilo."}}]}\n\ndata: [DONE]\n\n';
    let captured = null;
    global.fetch = async function (url, init) {
      captured = { url: url, init: init };
      const stream = new ReadableStream({ start: function (c) { c.enqueue(encoder.encode(sse)); c.close(); } });
      return new Response(stream, { status: 200 });
    };
    global.document = dom.document;
    try {
      const host = dom.document.createElement('div');
      const settings = { ai: { provider: 'openai', apiKey: 'k', model: 'gpt-4o-mini' } };
      const ctx = {
        getSymbol: function () { return BTC_SPEC; },
        getSymbolId: function () { return 'BTCUSDT'; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return makeCandles(80, 1700000000, 90000); },
        getSettings: function () { return settings; },
        toast: function () {}, openTab: function () {},
        bus: { on: function () { return function () {}; }, emit: function () {} },
        util: U
      };
      const api = AI.mount(host, ctx);
      await api.send('¿Qué está pasando?');
      assert.ok(captured, 'debe llamar al proveedor');
      const body = JSON.parse(captured.init.body);
      assert.strictEqual(body.messages[0].role, 'system');
      assert.strictEqual(body.messages[0].content, I.CHAT_SYSTEM_PROMPT, 'usa el prompt del chat');
      assert.notStrictEqual(body.messages[0].content, I.SYSTEM_PROMPT);
      assert.ok(/no vuelques el json/i.test(body.messages[0].content));
      const last = body.messages[body.messages.length - 1];
      assert.strictEqual(last.role, 'user');
      assert.ok(last.content.indexOf('Pregunta del usuario: ¿Qué está pasando?') >= 0);
      assert.strictEqual(I.state.chatHistory.length, 2, 'historial user+assistant');
      assert.strictEqual(I.state.chatHistory[0].role, 'user');
      assert.strictEqual(I.state.chatHistory[1].role, 'assistant');
      AI.destroy();
    } finally {
      delete global.document;
      global.fetch = originalFetch;
    }
  });

  await test('sub-pestañas IA: 5 pestañas, Chat por defecto, aria y paneles', function () {
    const dom = makeDom();
    global.document = dom.document;
    try {
      const host = dom.document.createElement('div');
      const settings = { ai: { provider: 'none' } };
      const ctx = {
        getSymbol: function () { return BTC_SPEC; },
        getSymbolId: function () { return 'BTCUSDT'; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return makeCandles(80, 1700000000, 90000); },
        getSettings: function () { return settings; },
        toast: function () {}, openTab: function () {},
        bus: { on: function () { return function () {}; }, emit: function () {} },
        util: U
      };
      const api = AI.mount(host, ctx);
      assert.ok(api, 'mount');
      assert.strictEqual(I.state.aiTab, 'chat', 'Chat por defecto');
      const btns = I.state.refs.tabBtns;
      assert.deepStrictEqual(Object.keys(btns), ['chat', 'resumen', 'technical', 'fundamental', 'portfolio']);
      const labels = [];
      Object.keys(btns).forEach(function (id) {
        const b = btns[id];
        assert.strictEqual(b.attrs['data-ai-tab'], id);
        assert.strictEqual(b.attrs.role, 'tab');
        labels.push(textOf(b).trim());
      });
      assert.deepStrictEqual(labels, ['Chat', 'Resumen', 'Técnico', 'Fundamental', 'Cartera']);
      assert.strictEqual(btns.resumen.attrs['data-ai-tab'], 'resumen', 'id público resumen (SPEC §33)');
      assert.strictEqual(btns.resumen.attrs['aria-controls'], 'ai-panel-resumen');
      assert.strictEqual(I.state.refs.panels.resumen.attrs.id, 'ai-panel-resumen');
      assert.strictEqual(I.state.refs.panels.resumen.attrs['data-ai-panel'], 'resumen');
      /* El alias interno antiguo sigue funcionando pero se normaliza a resumen */
      assert.strictEqual(I.setAiTab('summary'), 'resumen', 'alias summary → resumen');
      assert.strictEqual(I.state.aiTab, 'resumen');
      assert.strictEqual(I.setAiTab('resumen'), 'resumen');
      assert.strictEqual(I.state.aiTab, 'resumen');
      assert.strictEqual(btns.chat.attrs['aria-selected'], 'false');
      I.setAiTab('chat');
      assert.strictEqual(btns.chat.attrs['aria-selected'], 'true');
      assert.strictEqual(btns.resumen.attrs['aria-selected'], 'false');
      assert.ok(I.state.refs.tabBar.className.indexOf('ai-subtabs') >= 0);
      assert.strictEqual(I.state.refs.tabBar.attrs.role, 'tablist');

      /* Chat activo: tarjetas y salida ocultas (paneles no activos) */
      assert.ok(I.state.refs.panels.chat.classList.contains('active'));
      assert.ok(!I.state.refs.panels.resumen.classList.contains('active'));
      assert.ok(!I.state.refs.panels.technical.classList.contains('active'));
      const cardsPanel = I.state.refs.cards.parentNode;
      assert.strictEqual(cardsPanel, I.state.refs.panels.resumen, 'las tarjetas viven en Resumen');

      /* Cambio de pestaña vía API */
      assert.strictEqual(api.setTab('resumen'), 'resumen');
      assert.strictEqual(I.state.aiTab, 'resumen');
      assert.ok(I.state.refs.panels.resumen.classList.contains('active'));
      assert.ok(!I.state.refs.panels.chat.classList.contains('active'));
      assert.strictEqual(btns.resumen.attrs['aria-selected'], 'true');
      assert.strictEqual(btns.chat.attrs['aria-selected'], 'false');

      /* Cada pestaña tiene su botón y su host de salida */
      ['technical', 'fundamental', 'portfolio'].forEach(function (id) {
        assert.ok(I.state.refs.panels[id], 'panel ' + id);
        assert.ok(I.state.refs.outHosts[id], 'host de salida ' + id);
        const text = textOf(I.state.refs.panels[id]);
        if (id === 'technical') assert.ok(text.indexOf('Generar informe técnico') >= 0);
        if (id === 'fundamental') assert.ok(text.indexOf('Generar informe fundamental') >= 0);
        if (id === 'portfolio') assert.ok(text.indexOf('Analizar cartera') >= 0);
        assert.ok(text.indexOf('ai-tab-help') >= 0 || text.length > 20);
      });

      /* La tarjeta de salida se mueve a la pestaña activa */
      I.setAiTab('technical');
      assert.strictEqual(I.state.refs.outCard.parentNode, I.state.refs.outHosts.technical);
      I.setAiTab('fundamental');
      assert.strictEqual(I.state.refs.outCard.parentNode, I.state.refs.outHosts.fundamental);
      I.setAiTab('portfolio');
      assert.strictEqual(I.state.refs.outCard.parentNode, I.state.refs.outHosts.portfolio);
      I.setAiTab('chat');
      assert.strictEqual(I.state.aiTab, 'chat');
      I.setAiTab('no-existe');
      assert.strictEqual(I.state.aiTab, 'chat', 'pestaña desconocida → Chat');

      /* Ampliar también oculta estado y barra */
      const css = dom.document.getElementById('ai-css').textContent;
      assert.ok(css.indexOf('.ai-root.ai-chat-focus .ai-head,.ai-root.ai-chat-focus .ai-subtabs') >= 0);
      AI.destroy();
    } finally {
      delete global.document;
    }
  });

  await test('salidas separadas por pestaña, Copiar activo y limpieza al cambiar de símbolo', async function () {
    const dom = makeDom();
    global.document = dom.document;
    const originalCopy = U.copyText;
    const busHandlers = {};
    let symbol = { id: 'BTCUSDT', label: 'BTC/USDT', name: 'Bitcoin', type: 'crypto', currency: 'USD' };
    try {
      const host = dom.document.createElement('div');
      const settings = { ai: { provider: 'none' } };
      const ctx = {
        getSymbol: function () { return symbol; },
        getSymbolId: function () { return symbol.id; },
        getInterval: function () { return '1h'; },
        getCandles: function () { return makeCandles(80, 1700000000, 90000); },
        getSettings: function () { return settings; },
        toast: function () {}, openTab: function () {},
        bus: {
          on: function (evt, fn) { (busHandlers[evt] = busHandlers[evt] || []).push(fn); return function () {}; },
          emit: function (evt, payload) { (busHandlers[evt] || []).slice().forEach(function (fn) { fn(payload); }); }
        },
        util: U
      };
      const api = AI.mount(host, ctx);
      assert.strictEqual(I.state.aiTab, 'chat');

      /* Chat: un mensaje local conserva historial luego */
      await api.send('hola');
      assert.strictEqual(I.state.chatHistory.length, 2);

      /* Generar técnico: cambia a su pestaña y llena SOLO su salida */
      await api.run('technical');
      assert.strictEqual(I.state.aiTab, 'technical', 'generar cambia a su pestaña');
      assert.ok(I.state.outputs.technical.indexOf('# Informe técnico') >= 0, 'salida técnica guardada');
      assert.strictEqual(I.state.outputs.full, '');
      assert.strictEqual(I.state.outputs.fundamental, '');
      assert.strictEqual(I.state.outputs.portfolio, '');
      assert.ok(I.state.refs.out.innerHTML.indexOf('Informe técnico') >= 0, 'pinta la activa');
      assert.strictEqual(I.state.refs.out.scrollTop, 0);

      /* Generar completo desde Resumen: no mezcla salidas */
      await api.run('full');
      assert.strictEqual(I.state.aiTab, 'resumen');
      assert.ok(I.state.outputs.full.indexOf('# Informe completo') >= 0);
      assert.ok(I.state.outputs.technical.indexOf('# Informe técnico') >= 0, 'la técnica se conserva');
      assert.ok(I.state.refs.out.innerHTML.indexOf('Informe completo') >= 0);
      assert.strictEqual(I.state.refs.out.innerHTML.indexOf('Informe técnico'), -1, 'no mezcla salidas');

      /* Volver a Técnico: muestra su salida guardada */
      I.setAiTab('technical');
      assert.ok(I.state.refs.out.innerHTML.indexOf('Informe técnico') >= 0);
      assert.strictEqual(I.state.refs.out.innerHTML.indexOf('Informe completo'), -1);

      /* Copiar copia la pestaña activa */
      let copied = null;
      U.copyText = function (text) { copied = text; return Promise.resolve(true); };
      I.state.refs.btnCopy.click();
      await new Promise(function (r) { setTimeout(r, 0); });
      assert.strictEqual(copied, I.state.outputs.technical, 'copia la salida de Técnico');
      I.setAiTab('resumen');
      copied = null;
      I.state.refs.btnCopy.click();
      await new Promise(function (r) { setTimeout(r, 0); });
      assert.strictEqual(copied, I.state.outputs.full, 'copia la salida de Resumen');

      /* Placeholder propio al limpiar salidas */
      I.clearAllOutputs();
      I.setAiTab('fundamental');
      assert.ok(/Generar informe fundamental/.test(I.state.refs.outEmpty.textContent), 'placeholder fundamental');
      assert.ok(I.state.refs.outEmpty.className.indexOf('hidden') === -1, 'placeholder visible');
      assert.strictEqual(I.state.refs.out.innerHTML, '');

      /* Cambio de símbolo: limpia salidas y conserva el chat */
      const historyBefore = I.state.chatHistory.length;
      I.setAiTab('resumen');
      symbol = { id: 'ETHUSDT', label: 'ETH/USDT', name: 'Ethereum', type: 'crypto', currency: 'USD' };
      ctx.bus.emit('app:symbol', { spec: symbol, interval: '1h' });
      await new Promise(function (r) { setTimeout(r, 140); });
      assert.deepStrictEqual(I.state.outputs, { technical: '', fundamental: '', full: '', portfolio: '' }, 'salidas limpias');
      assert.strictEqual(I.state.chatHistory.length, historyBefore, 'el chat conserva historial');
      assert.ok(documentTruthy(), 'sanity');
      AI.destroy();
    } finally {
      U.copyText = originalCopy;
      delete global.document;
    }
    function documentTruthy() { return true; }
  });

  console.log('');
  if (failures.length) {
    console.error('FALLARON ' + failures.length + ' de ' + (passed + failures.length) + ' pruebas');
    process.exitCode = 1;
  } else {
    console.log('OK ' + passed + ' pruebas');
  }
})().catch(function (err) {
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
