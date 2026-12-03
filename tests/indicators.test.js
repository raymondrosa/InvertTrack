/*!
 * InverTrack · tests/indicators.test.js
 * Pruebas de lógica pura de IV.Indicators. Sin red, sin DOM.
 * Ejecutar:
 *   node tests/indicators.test.js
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

const I = globalThis.IV.Indicators;
const U = globalThis.IV.util;

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg + ' (recibido: ' + actual + ', esperado: ' + expected + ')');
  passed++;
}
function near(actual, expected, tol, msg) {
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= tol,
    msg + ' (recibido: ' + actual + ', esperado: ' + expected + ' ±' + tol + ')'
  );
  passed++;
}

/* ------------------------------------------------------------------
 * Constructores de velas
 * ------------------------------------------------------------------ */
const T0 = 1700000000; // 2023-11-14T22:13:20Z
const STEP = 3600;

/** Velas a partir de cierres; apertura = cierre anterior, mechas de ±pad. */
function fromCloses(closes, opts) {
  opts = opts || {};
  const t0 = opts.t0 || T0;
  const step = opts.step || STEP;
  const pad = opts.pad == null ? 1 : opts.pad;
  return closes.map(function (c, i) {
    return {
      t: t0 + i * step,
      o: i ? closes[i - 1] : c,
      h: c + pad,
      l: c - pad,
      c: c,
      v: opts.volumes ? opts.volumes[i] : 1000
    };
  });
}

/** Vela explícita. */
function candle(t, o, h, l, c, v) {
  return { t: t, o: o, h: h, l: l, c: c, v: v == null ? 100 : v };
}

/** Generador congruencial lineal determinista (para series sintéticas). */
function lcg(seed) {
  let s = seed >>> 0;
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomWalk(n, start, seed) {
  const r = lcg(seed == null ? 42 : seed);
  const closes = [start];
  for (let i = 1; i < n; i++) {
    const drift = 0.0004;
    const shock = (r() - 0.5) * 0.02;
    closes.push(closes[i - 1] * (1 + drift + shock));
  }
  return closes;
}

function assertSeries(series, candles, label) {
  ok(Array.isArray(series), label + ': devuelve array');
  ok(series.length > 0, label + ': serie no vacía');
  const times = candles.map(function (c) { return c.t; });
  for (let i = 0; i < series.length; i++) {
    ok(series[i] && typeof series[i] === 'object', label + ': elemento ' + i + ' es objeto');
    ok(times.indexOf(series[i].t) >= 0, label + ': t de elemento ' + i + ' pertenece a las velas');
    ok(typeof series[i].v === 'number' && isFinite(series[i].v), label + ': v finito en ' + i);
    if (i > 0) ok(series[i].t > series[i - 1].t, label + ': tiempos ascendentes');
  }
}

/* ==================================================================
 * 1. Medias móviles
 * ================================================================== */
(function testSma() {
  const cs = fromCloses([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const s = I.sma(cs, 3);
  eq(s.length, 8, 'sma: longitud n-period+1');
  eq(s[0].t, cs[2].t, 'sma: primera vela con ventana completa');
  near(s[0].v, 2, 1e-12, 'sma(1..3)=2');
  near(s[7].v, 9, 1e-12, 'sma: última media de 8,9,10 = 9');
  near(s[3].v, 5, 1e-12, 'sma: ventana 4,5,6 = 5');
  eq(I.sma(cs, 0).length, 0, 'sma: period inválido devuelve []');
  eq(I.sma(cs, 11).length, 0, 'sma: pocos datos devuelve []');
  assertSeries(I.sma(fromCloses(randomWalk(120, 100, 1)), 20), fromCloses(randomWalk(120, 100, 1)), 'sma');
})();

(function testEma() {
  // Rampa lineal: EMA(period) = x - (period-1)/2 exactamente (semilla SMA).
  const cs = fromCloses([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const e = I.ema(cs, 3);
  eq(e.length, 8, 'ema: longitud n-period+1');
  eq(e[0].t, cs[2].t, 'ema: semilla en vela period-1');
  near(e[0].v, 2, 1e-12, 'ema: semilla = SMA(1,2,3)=2');
  const expected = [2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = 0; i < expected.length; i++) near(e[i].v, expected[i], 1e-9, 'ema: rampa exacta idx ' + i);
  const cs2 = fromCloses(randomWalk(200, 100, 7));
  const e2 = I.ema(cs2, 20);
  // La EMA debe estar dentro del rango de cierres recientes.
  const last = e2[e2.length - 1].v;
  near(last, cs2[cs2.length - 1].c, 5, 'ema20: cerca del último cierre con sigma pequeño');
  assertSeries(e2, cs2, 'ema');
})();

(function testWma() {
  const cs = fromCloses([1, 2, 3]);
  const w = I.wma(cs, 3);
  eq(w.length, 1, 'wma: una ventana');
  near(w[0].v, (1 * 1 + 2 * 2 + 3 * 3) / 6, 1e-12, 'wma: (1+4+9)/6');
  near(I.wma(fromCloses([1, 2, 3, 4, 5]), 3)[2].v, (3 * 1 + 4 * 2 + 5 * 3) / 6, 1e-12, 'wma: segunda ventana');
})();

/* ==================================================================
 * 2. RSI (Wilder) — verificación manual con series conocidas
 * ================================================================== */
(function testRsi() {
  // Serie estrictamente alcista -> sin pérdidas -> RSI 100.
  const up = fromCloses(Array.from({ length: 40 }, function (_, i) { return 100 + i; }));
  const rUp = I.rsi(up, 14);
  eq(rUp.length, 40 - 14, 'rsi: longitud n-period');
  near(rUp[rUp.length - 1].v, 100, 1e-12, 'rsi: serie alcista pura = 100');

  // Serie estrictamente bajista -> RSI 0.
  const down = fromCloses(Array.from({ length: 40 }, function (_, i) { return 200 - i; }));
  near(I.rsi(down, 14)[0].v, 0, 1e-12, 'rsi: serie bajista pura = 0');

  // Serie plana -> 50 (convención documentada: sin ganancia ni pérdida).
  const flat = fromCloses(new Array(40).fill(100));
  near(I.rsi(flat, 14)[0].v, 50, 1e-12, 'rsi: serie plana = 50');

  // Verificación MANUAL (Wilder, period 5) con cierres 10,11,13,12,14,15,16,15.
  const manual = fromCloses([10, 11, 13, 12, 14, 15, 16, 15]);
  const r = I.rsi(manual, 5);
  // Primer tramo de 5 cambios: +1, +2, -1, +2, +1 -> ganancias 6, pérdidas 1.
  // avgGain = 6/5 = 1.2 ; avgLoss = 1/5 = 0.2 ; RS = 6 ; RSI = 100 - 100/7.
  const expectedFirst = 100 - 100 / (1 + (6 / 5) / (1 / 5));
  near(r[0].v, expectedFirst, 1e-9, 'rsi: primer valor manual = 100-100/7');
  near(expectedFirst, 85.71428571428571, 1e-9, 'rsi: 85.714... (comprobación manual)');
  // Siguiente cambio: +1 -> avgGain = (1.2*4+1)/5 = 1.16 ; avgLoss = (0.2*4)/5 = 0.16.
  const expectedSecond = 100 - 100 / (1 + 1.16 / 0.16);
  near(r[1].v, expectedSecond, 1e-9, 'rsi: segundo valor manual');
  // Suavizado de Wilder: pérdidas solo pueden crecer si aparece un cierre menor.
  for (let i = 0; i < r.length; i++) ok(r[i].v >= 0 && r[i].v <= 100, 'rsi: rango 0..100 idx ' + i);

  // Alternancia +1/-1: primer RSI exactamente 50 (7 ganancias y 7 pérdidas).
  const alt = fromCloses(Array.from({ length: 60 }, function (_, i) { return 100 + (i % 2); }));
  const rAlt = I.rsi(alt, 14);
  near(rAlt[0].v, 50, 1e-9, 'rsi: alternancia perfecta primer valor = 50');
  for (let i = 0; i < rAlt.length; i++) near(rAlt[i].v, 50, 10, 'rsi: alternancia se mantiene cerca de 50 idx ' + i);
  // Alineación
  assertSeries(I.rsi(fromCloses(randomWalk(150, 100, 3)), 14), fromCloses(randomWalk(150, 100, 3)), 'rsi');
})();

/* ==================================================================
 * 3. MACD — verificación manual con rampa lineal
 * ================================================================== */
(function testMacd() {
  // Rampa x_t = t: EMA(p) = t - (p-1)/2; MACD = (26-1)/2 - (12-1)/2 = 7 constante.
  const closes = Array.from({ length: 120 }, function (_, i) { return i + 1; });
  const cs = fromCloses(closes);
  const m = I.macd(cs, {});
  ok(m.macd.length === 120 - 26 + 1, 'macd: comienza en slow-1');
  near(m.macd[0].v, 7, 1e-9, 'macd: primer valor de rampa = 7 (hand-check)');
  near(m.macd[m.macd.length - 1].v, 7, 1e-9, 'macd: último valor de rampa = 7');
  eq(m.signal.length, m.macd.length - 9 + 1, 'macd: señal empieza tras signal periodos');
  near(m.signal[m.signal.length - 1].v, 7, 1e-9, 'macd: señal de rampa = 7');
  near(m.hist[m.hist.length - 1].v, 0, 1e-9, 'macd: histograma de rampa = 0');
  eq(m.hist.length, m.signal.length, 'macd: hist alineado con señal');
  // hist = macd - signal en cada punto común
  const byT = {};
  m.macd.forEach(function (p) { byT[p.t] = p.v; });
  for (let i = 0; i < m.signal.length; i++) {
    near(m.hist[i].v, byT[m.signal[i].t] - m.signal[i].v, 1e-9, 'macd: hist = macd - signal idx ' + i);
    eq(m.hist[i].t, m.signal[i].t, 'macd: hist y señal comparten t');
  }
  // Serie constante -> todo 0
  const flat = I.macd(fromCloses(new Array(80).fill(50)), {});
  near(flat.macd[flat.macd.length - 1].v, 0, 1e-12, 'macd: serie plana = 0');
  near(flat.hist[flat.hist.length - 1].v, 0, 1e-12, 'macd: histograma plano = 0');
  // Parámetros personalizados
  const c = I.macd(fromCloses(randomWalk(100, 100, 11)), { fast: 3, slow: 8, signal: 2 });
  ok(c.macd.length === 100 - 8 + 1, 'macd: respeta parámetros fast/slow');
  ok(c.signal.length > 0, 'macd: señal con parámetros personalizados');
  // Alineación
  const csr = fromCloses(randomWalk(150, 100, 5));
  assertSeries(csr && I.macd(csr, {}).macd, csr, 'macd.macd');
})();

/* ==================================================================
 * 4. Bollinger
 * ================================================================== */
(function testBollinger() {
  const flat = I.bollinger(fromCloses(new Array(60).fill(100)), { period: 20, mult: 2 });
  eq(flat.mid.length, 41, 'bb: longitud n-period+1');
  near(flat.upper[0].v, 100, 1e-12, 'bb: serie plana, banda superior = 100');
  near(flat.lower[0].v, 100, 1e-12, 'bb: serie plana, banda inferior = 100');
  const cs = fromCloses(Array.from({ length: 80 }, function (_, i) { return 100 + i * 0.5; }));
  const bb = I.bollinger(cs, { period: 20, mult: 2 });
  eq(bb.upper.length, bb.mid.length, 'bb: bandas alineadas (upper)');
  eq(bb.lower.length, bb.mid.length, 'bb: bandas alineadas (lower)');
  // La media de la última ventana (cierres 130, 130.5, ..., 139.5) es 134.75.
  const lastIdx = bb.mid.length - 1;
  near(bb.mid[lastIdx].v, 134.75, 1e-9, 'bb: media manual de rampa = 134.75');
  ok(bb.upper[lastIdx].v > bb.mid[lastIdx].v, 'bb: upper > mid');
  ok(bb.lower[lastIdx].v < bb.mid[lastIdx].v, 'bb: lower < mid');
  ok(I.bollinger(cs, { period: 20, mult: 2 }).upper[0].t === cs[19].t, 'bb: primera banda en vela period-1');
  // Desviación poblacional de rampa con paso 0.5: sqrt((20^2-1)/12)*0.5
  const sd = Math.sqrt((400 - 1) / 12) * 0.5;
  near(bb.upper[lastIdx].v - bb.mid[lastIdx].v, 2 * sd, 1e-9, 'bb: anchura = mult*stdev poblacional');
})();

/* ==================================================================
 * 5. ATR
 * ================================================================== */
(function testAtr() {
  // Todas las velas con rango 2 y sin huecos -> TR = 2 -> ATR = 2.
  const flat = Array.from({ length: 40 }, function (_, i) {
    return candle(T0 + i * STEP, 10, 11, 9, 10, 100);
  });
  const a = I.atr(flat, 14);
  eq(a.length, 40 - 14 + 1, 'atr: longitud n-period+1');
  near(a[0].v, 2, 1e-12, 'atr: primer valor = 2');
  near(a[a.length - 1].v, 2, 1e-12, 'atr: se mantiene 2');
  // Hueco al alza: TR del hueco = h - cierre previo.
  const gap = [
    candle(T0, 10, 10.5, 9.5, 10, 10),
    candle(T0 + STEP, 12, 13, 11.5, 12, 10) // TR = max(1.5, 3, 2) = 3
  ];
  const tr = I.trueRange(gap);
  near(tr[0], 1, 1e-12, 'atr: TR primera vela = high-low');
  near(tr[1], 3, 1e-12, 'atr: TR con hueco = 3');
  ok(I.atr(flat, 50).length === 0, 'atr: pocos datos devuelve []');
})();

/* ==================================================================
 * 6. Estocástico
 * ================================================================== */
(function testStoch() {
  // Cierre pegado al máximo -> K = 100.
  const atHigh = Array.from({ length: 40 }, function (_, i) {
    return candle(T0 + i * STEP, 9, 10, 0, 10, 10);
  });
  const s1 = I.stoch(atHigh, {});
  ok(s1.k.length > 0, 'stoch: %K no vacío');
  near(s1.k[s1.k.length - 1].v, 100, 1e-12, 'stoch: cierre en máximo -> K=100');
  near(s1.d[s1.d.length - 1].v, 100, 1e-12, 'stoch: D=100');
  eq(s1.k[0].t, atHigh[14 - 1 + 3 - 1].t, 'stoch: primer %K = k-1 + smooth-1');
  // Cierre pegado al mínimo -> 0.
  const atLow = Array.from({ length: 40 }, function (_, i) {
    return candle(T0 + i * STEP, 10, 10, 0, 0, 10);
  });
  const s2 = I.stoch(atLow, {});
  near(s2.k[s2.k.length - 1].v, 0, 1e-12, 'stoch: cierre en mínimo -> K=0');
  // Parámetros personalizados y relación de longitudes.
  const s3 = I.stoch(fromCloses(randomWalk(120, 100, 21)), { k: 10, d: 4, smooth: 2 });
  eq(s3.k.length, 120 - 10 - 2 + 2, 'stoch: longitud %K = n - k - smooth + 2');
  eq(s3.d.length, s3.k.length - 4 + 1, 'stoch: longitud %D = %K - d + 1');
  assertSeries(I.stoch(fromCloses(randomWalk(120, 100, 31)), {}).k, fromCloses(randomWalk(120, 100, 31)), 'stoch.k');
})();

/* ==================================================================
 * 7. VWAP
 * ================================================================== */
(function testVwap() {
  const two = [
    candle(T0, 10, 10, 10, 10, 2),
    candle(T0 + STEP, 20, 20, 20, 20, 3)
  ];
  const v = I.vwap(two, {});
  eq(v.length, 2, 'vwap: una salida por vela');
  near(v[0].v, 10, 1e-12, 'vwap: primera vela = 10');
  near(v[1].v, (10 * 2 + 20 * 3) / 5, 1e-12, 'vwap: anclado = 16');
  // VWAP por periodos (rolling)
  const three = two.concat([candle(T0 + 2 * STEP, 30, 30, 30, 30, 1)]);
  const vp = I.vwap(three, { period: 2 });
  near(vp[1].v, 16, 1e-12, 'vwap: period=2 segunda vela = 16');
  near(vp[2].v, (20 * 3 + 30 * 1) / 4, 1e-12, 'vwap: period=2 tercera vela = 22.5');
  // Volumen 0 -> usa el precio típico sin romper.
  const zeroVol = I.vwap([candle(T0, 5, 6, 4, 5, 0)], {});
  near(zeroVol[0].v, 5, 1e-12, 'vwap: volumen 0 usa precio típico');
})();

/* ==================================================================
 * 8. OBV
 * ================================================================== */
(function testObv() {
  const cs = [
    candle(T0, 1, 1.2, 0.9, 1, 5),
    candle(T0 + STEP, 1, 2.1, 1.0, 2, 3),
    candle(T0 + 2 * STEP, 2, 2.1, 1.0, 1, 4)
  ];
  const o = I.obv(cs);
  eq(o.length, 3, 'obv: una salida por vela');
  eq(o[0].v, 0, 'obv: primer valor 0');
  eq(o[1].v, 3, 'obv: sube con cierre mayor (+volumen)');
  eq(o[2].v, -1, 'obv: baja con cierre menor (-volumen)');
})();

/* ==================================================================
 * 9. ADX
 * ================================================================== */
(function testAdx() {
  // Tendencia alcista pura: sin movimientos bajistas -> DX 100 -> ADX 100.
  const up = fromCloses(Array.from({ length: 80 }, function (_, i) { return 100 + i; }));
  const a = I.adx(up, 14);
  near(a[0].v, 100, 1e-9, 'adx: tendencia alcista pura = 100');
  near(a[a.length - 1].v, 100, 1e-9, 'adx: se mantiene 100');
  // Serie alterna: movimientos direccionales casi nulos -> ADX muy bajo.
  const alt = fromCloses(Array.from({ length: 80 }, function (_, i) { return 100 + (i % 2); }));
  const b = I.adx(alt, 14);
  ok(b[b.length - 1].v < 5, 'adx: serie alterna casi sin dirección -> ADX bajo (obtenido ' + b[b.length - 1].v + ')');
  eq(I.adx(up, 14).length, 80 - (2 * 14 - 2), 'adx: longitud n-(2p-2)');
  eq(I.adx(fromCloses([1, 2, 3]), 14).length, 0, 'adx: pocos datos devuelve []');
})();

/* ==================================================================
 * 10. Pivotes / soportes / resistencias
 * ================================================================== */
(function testSwingPoints() {
  // Serie con picos y valles claros.
  const closes = [1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3];
  const cs = closes.map(function (c, i) { return candle(T0 + i * STEP, c, c + 0.5, c - 0.5, c, 10); });
  const sp = I.swingPoints(cs, { lookback: 2 });
  ok(sp.length > 0, 'swing: encuentra pivotes');
  const highs = sp.filter(function (p) { return p.kind === 'high'; });
  const lows = sp.filter(function (p) { return p.kind === 'low'; });
  ok(highs.length >= 2, 'swing: al menos 2 máximos');
  ok(lows.length >= 2, 'swing: al menos 1 mínimo');
  for (let i = 0; i < sp.length; i++) {
    ok(['high', 'low'].indexOf(sp[i].kind) >= 0, 'swing: kind válido');
    ok(typeof sp[i].index === 'number' && sp[i].index > 0, 'swing: índice válido');
    ok(typeof sp[i].price === 'number', 'swing: precio numérico');
    eq(sp[i].t, cs[sp[i].index].t, 'swing: t coincide con la vela');
  }
  // lookback mayor -> menos o iguales pivotes
  ok(I.swingPoints(cs, { lookback: 4 }).length <= sp.length, 'swing: más lookback, menos pivotes');
})();

(function testSupportResistance() {
  // Oscilación determinista alrededor de 105 con extremos ~100 y ~110.
  const n = 220;
  const closes = Array.from({ length: n }, function (_, i) { return 105 + 5 * Math.sin(i * 0.35); });
  const cs = closes.map(function (c, i) { return candle(T0 + i * STEP, c, c + 0.25, c - 0.25, c, 100); });
  const sr = I.supportResistance(cs, { lookback: 200, tolerancePct: 0.6, maxLevels: 6 });
  ok(Array.isArray(sr.levels), 'sr: levels es array');
  ok(sr.levels.length > 0 && sr.levels.length <= 6, 'sr: niveles entre 1 y maxLevels');
  ok(sr.support != null, 'sr: hay soporte');
  ok(sr.resistance != null, 'sr: hay resistencia');
  const last = closes[closes.length - 1];
  ok(sr.support < last, 'sr: soporte por debajo del precio');
  ok(sr.resistance > last, 'sr: resistencia por encima del precio');
  for (let i = 0; i < sr.levels.length; i++) {
    const lv = sr.levels[i];
    ok(lv.strength >= 1 && lv.strength <= 5 && lv.strength === Math.round(lv.strength), 'sr: strength entero 1..5');
    ok(lv.touches >= 1, 'sr: touches >= 1');
    ok(['support', 'resistance', 'both'].indexOf(lv.kind) >= 0, 'sr: kind válido');
    ok(lv.price > 99 && lv.price < 111, 'sr: nivel dentro del rango observado (dato real)');
    if (i > 0) ok(lv.price >= sr.levels[i - 1].price, 'sr: niveles ordenados por precio');
  }
  // Sin datos suficientes: no lanza.
  const empty = I.supportResistance([], {});
  eq(empty.levels.length, 0, 'sr: sin velas devuelve levels vacío');
  eq(empty.support, null, 'sr: sin velas support null');
})();

/* ==================================================================
 * 11. Fibonacci
 * ================================================================== */
(function testFib() {
  const f = I.fibLevels(120, 100);
  eq(f.length, 7, 'fib: 7 niveles');
  const expected = [120, 115.28, 112.36, 110, 107.64, 104.28, 100];
  for (let i = 0; i < expected.length; i++) {
    near(f[i].price, expected[i], 1e-9, 'fib: precio nivel ' + f[i].ratio);
  }
  eq(f[0].ratio, 0, 'fib: primer ratio 0');
  eq(f[3].ratio, 0.5, 'fib: nivel 0.5');
  eq(f[6].ratio, 1, 'fib: último ratio 1');
  ok(f[3].label === '50.0%', 'fib: etiqueta 50.0%');
  ok(f[1].label === '23.6%', 'fib: etiqueta 23.6%');
  // Argumentos invertidos producen el mismo resultado.
  near(I.fibLevels(100, 120)[0].price, 120, 1e-9, 'fib: orden de argumentos indiferente');
  eq(I.fibLevels(100, 100).length, 0, 'fib: rango nulo devuelve []');
})();

/* ==================================================================
 * 12. Patrones de velas
 * ================================================================== */
(function testPatterns() {
  // Envolvente alcista: roja 10->9, luego verde 8.5->10.5 envolviendo su cuerpo.
  const cs1 = [
    candle(T0 - STEP, 9, 9.2, 8.8, 9, 100),
    candle(T0, 10, 10.2, 8.8, 9, 100),
    candle(T0 + STEP, 8.5, 10.8, 8.4, 10.5, 100)
  ];
  const p1 = I.detectPatterns(cs1);
  ok(p1.some(function (p) { return p.kind === 'bullish_engulfing' && p.direction === 'bull'; }), 'patrones: envolvente alcista');

  // Envolvente bajista
  const cs2 = [
    candle(T0 - STEP, 9, 9.2, 8.8, 9, 100),
    candle(T0, 9, 10.2, 8.8, 10, 100),
    candle(T0 + STEP, 10.5, 10.6, 8.2, 8.5, 100)
  ];
  ok(I.detectPatterns(cs2).some(function (p) { return p.kind === 'bearish_engulfing'; }), 'patrones: envolvente bajista');

  // Doji: cuerpo mínimo
  const cs3 = [
    candle(T0 - STEP, 9, 9.2, 8.8, 9, 100),
    candle(T0, 9, 11, 7, 9.05, 100),
    candle(T0 + STEP, 10, 11, 8, 10.02, 100)
  ];
  ok(I.detectPatterns(cs3).some(function (p) { return p.kind === 'doji'; }), 'patrones: doji');

  // Martillo tras caída: cuerpo pequeño arriba, sombra inferior larga.
  const cs4 = [
    candle(T0, 12, 12.1, 11.9, 12, 100),
    candle(T0 + STEP, 11, 11.1, 10.9, 11, 100),
    candle(T0 + 2 * STEP, 11, 11.1, 10.9, 11, 100),
    candle(T0 + 3 * STEP, 10.2, 10.4, 8.0, 10.4, 100)
  ];
  // cuarta vela: cuerpo 0.2, sombra inferior 2.0, superior 0
  ok(I.detectPatterns(cs4).some(function (p) { return p.kind === 'hammer' && p.direction === 'bull'; }), 'patrones: martillo');

  // Tres soldados blancos
  const cs5 = [
    candle(T0, 10, 10.5, 9.8, 10.4, 100),
    candle(T0 + STEP, 10.4, 11.3, 10.3, 11.2, 100),
    candle(T0 + 2 * STEP, 11.2, 12.2, 11.1, 12.1, 100)
  ];
  ok(I.detectPatterns(cs5).some(function (p) { return p.kind === 'three_white_soldiers'; }), 'patrones: tres soldados blancos');

  // Cada patrón tiene forma válida
  const rand = fromCloses(randomWalk(200, 100, 99));
  const all = I.detectPatterns(rand);
  for (let i = 0; i < all.length; i++) {
    ok(['bull', 'bear', 'neutral'].indexOf(all[i].direction) >= 0, 'patrones: direction válida');
    ok(typeof all[i].name === 'string' && all[i].name.length > 0, 'patrones: nombre legible');
    ok(typeof all[i].note === 'string' && all[i].note.length > 0, 'patrones: nota explicativa');
  }
  eq(I.detectPatterns([]).length, 0, 'patrones: sin velas devuelve []');
})();

/* ==================================================================
 * 13. analyze() — snapshot completo del SPEC §5
 * ================================================================== */
(function testAnalyze() {
  const closes = randomWalk(300, 100, 123);
  // Rango verdaderamente alcista: tendencia + ruido.
  const up = closes.map(function (c, i) { return c * (1 + i * 0.0008); });
  const cs = fromCloses(up);

  const a = I.analyze(cs);
  ok(a.ok === true, 'analyze: ok con 300 velas');
  eq(a.stats.candles, 300, 'analyze: stats.candles');
  eq(a.stats.from, cs[0].t, 'analyze: stats.from');
  eq(a.stats.to, cs[cs.length - 1].t, 'analyze: stats.to');
  eq(a.stats.intervalSec, STEP, 'analyze: intervalSec = mediana de diferencias');
  near(a.last, up[up.length - 1], 1e-9, 'analyze: last = último cierre');
  near(a.prevClose, up[up.length - 2], 1e-9, 'analyze: prevClose = penúltimo cierre');
  near(a.change, a.last - a.prevClose, 1e-9, 'analyze: change coherente');
  near(a.changePct, (a.change / a.prevClose) * 100, 1e-9, 'analyze: changePct coherente');

  // Indicadores superiores
  near(a.sma20, I.sma(cs, 20)[I.sma(cs, 20).length - 1].v, 1e-9, 'analyze: sma20 = último sma20');
  near(a.ema20, I.ema(cs, 20)[I.ema(cs, 20).length - 1].v, 1e-9, 'analyze: ema20 = último ema20');
  near(a.ema50, I.ema(cs, 50)[I.ema(cs, 50).length - 1].v, 1e-9, 'analyze: ema50');
  near(a.ema200, I.ema(cs, 200)[I.ema(cs, 200).length - 1].v, 1e-9, 'analyze: ema200');
  near(a.vwap, I.vwap(cs, {})[cs.length - 1].v, 1e-9, 'analyze: vwap anclado');
  near(a.momentum.rsi, I.rsi(cs, 14)[I.rsi(cs, 14).length - 1].v, 1e-9, 'analyze: rsi = último rsi');
  const macdObj = I.macd(cs, {});
  near(a.momentum.macdValue, macdObj.macd[macdObj.macd.length - 1].v, 1e-9, 'analyze: macd');
  near(a.momentum.macdSignal, macdObj.signal[macdObj.signal.length - 1].v, 1e-9, 'analyze: macd signal');
  near(a.volatility.atr, I.atr(cs, 14)[I.atr(cs, 14).length - 1].v, 1e-9, 'analyze: atr');

  // Enumeraciones del contrato
  ok(['up', 'down', 'side'].indexOf(a.trend.direction) >= 0, 'analyze: trend.direction válido');
  ok(a.trend.strength >= 0 && a.trend.strength <= 100, 'analyze: trend.strength 0..100');
  ok(typeof a.trend.label === 'string' && a.trend.label.length > 0, 'analyze: trend.label');
  ok(typeof a.trend.emaAligned === 'boolean', 'analyze: trend.emaAligned booleano');
  ok(a.trend.priceVsEma200 === 'above' || a.trend.priceVsEma200 === 'below', 'analyze: priceVsEma200');
  ok(['sobrecompra', 'sobreventa', 'neutro'].indexOf(a.momentum.rsiState) >= 0, 'analyze: rsiState válido');
  ok(['alcista', 'bajista', 'neutro'].indexOf(a.momentum.macdState) >= 0, 'analyze: macdState válido');
  ok(['baja', 'media', 'alta'].indexOf(a.volatility.regime) >= 0, 'analyze: regime válido');
  ok(['bajo', 'normal', 'alto'].indexOf(a.volume.state) >= 0, 'analyze: volume.state válido');
  ok(['Alcista fuerte', 'Alcista', 'Neutro', 'Bajista', 'Bajista fuerte'].indexOf(a.verdict) >= 0, 'analyze: verdict del contrato');
  ok(a.score >= -100 && a.score <= 100 && a.score === Math.round(a.score), 'analyze: score entero -100..100');
  ok(Array.isArray(a.levels.supports), 'analyze: levels.supports array');
  ok(Array.isArray(a.levels.resistances), 'analyze: levels.resistances array');
  ok(Array.isArray(a.levels.pivots), 'analyze: levels.pivots array');
  ok(Array.isArray(a.patterns), 'analyze: patterns array');
  for (let i = 0; i < a.patterns.length; i++) {
    ok(typeof a.patterns[i].name === 'string' && typeof a.patterns[i].direction === 'string' && typeof a.patterns[i].note === 'string', 'analyze: patrón {name,direction,note}');
  }
  ok(typeof a.structure.description === 'string' && a.structure.description.length > 0, 'analyze: structure.description');
  ok(a.range.high != null && a.range.low != null, 'analyze: range con datos');
  ok(a.range.high >= a.range.low, 'analyze: range.high >= range.low');
  ok(a.risk.suggestedStop != null && a.risk.target1 != null && a.risk.target2 != null, 'analyze: plan de riesgo numérico');
  ok(a.risk.rr != null && a.risk.rr > 0, 'analyze: R:R positivo');
  ok(['Bajo', 'Medio', 'Alto'].indexOf(a.risk.label) >= 0, 'analyze: risk.label válido');
  ok(a.levels.support == null || a.levels.support < a.last, 'analyze: soporte bajo el precio');
  ok(a.levels.resistance == null || a.levels.resistance > a.last, 'analyze: resistencia sobre el precio');

  // Tendencia alcista clara -> sesgo positivo
  ok(a.score > 0, 'analyze: serie alcista produce score > 0 (obtenido ' + a.score + ')');

  // Serie bajista -> sesgo negativo
  const downCloses = fromCloses(randomWalk(300, 100, 55).map(function (c, i) { return c * (1 - i * 0.001); }));
  const d = I.analyze(downCloses);
  ok(d.ok === true, 'analyze: ok en serie bajista');
  ok(d.score < 0, 'analyze: serie bajista produce score < 0 (obtenido ' + d.score + ')');

  // Determinismo y no mutación
  const before = JSON.stringify(cs);
  const a2 = I.analyze(cs);
  eq(JSON.stringify(cs), before, 'analyze: no muta las velas de entrada');
  eq(JSON.stringify(a), JSON.stringify(a2), 'analyze: determinista');

  // Pocas velas: ok:false + reason, sin excepciones
  const short = I.analyze(cs.slice(0, 30));
  eq(short.ok, false, 'analyze: ok false con <60 velas');
  ok(typeof short.reason === 'string' && short.reason.length > 0, 'analyze: reason presente con <60 velas');
  eq(short.stats.candles, 30, 'analyze: stats con pocas velas');
  ok('trend' in short && 'momentum' in short && 'risk' in short, 'analyze: estructura completa también con pocas velas');

  // Entradas degeneradas: nunca lanza
  eq(I.analyze([]).ok, false, 'analyze: serie vacía');
  eq(I.analyze(null).ok, false, 'analyze: null');
  eq(I.analyze(undefined).ok, false, 'analyze: undefined');
  eq(I.analyze([{ o: 1 }]).ok, false, 'analyze: velas inválidas');

  // Velas desordenadas y duplicadas: se sanean
  const shuffled = cs.slice(0, 80).reverse().concat(cs.slice(0, 5));
  const sh = I.analyze(shuffled);
  ok(sh.ok === true, 'analyze: sanea velas desordenadas/duplicadas');
  eq(sh.stats.candles, 80, 'analyze: deduplica por t');
})();

/* ==================================================================
 * 14. Robustez general (periods inválidos, series cortas)
 * ================================================================== */
(function testRobustness() {
  const cs = fromCloses(randomWalk(30, 100, 8));
  ok(I.sma(cs, -3).length === 0, 'robustez: sma period negativo');
  ok(I.ema(cs, 'x').length === 0, 'robustez: ema period no numérico');
  ok(I.rsi(cs, null).length === 30 - 14, 'robustez: rsi period null usa 14');
  eq(I.macd([], {}).macd.length, 0, 'robustez: macd sin velas');
  eq(I.bollinger([], {}).upper.length, 0, 'robustez: bollinger sin velas');
  eq(I.atr([], {}).length, 0, 'robustez: atr sin velas');
  eq(I.vwap([], {}).length, 0, 'robustez: vwap sin velas');
  eq(I.obv([], {}).length, 0, 'robustez: obv sin velas');
  const s = I.stoch([], {});
  eq(s.k.length, 0, 'robustez: stoch sin velas');
  eq(I.adx([], 14).length, 0, 'robustez: adx sin velas');
  eq(I.swingPoints([], {}).length, 0, 'robustez: swingPoints sin velas');
  eq(I.detectPatterns(null).length, 0, 'robustez: detectPatterns null');
  // No muta la entrada
  const before = JSON.stringify(cs);
  I.sma(cs, 5); I.ema(cs, 5); I.rsi(cs, 14); I.macd(cs, {}); I.bollinger(cs, {});
  I.atr(cs, 14); I.stoch(cs, {}); I.vwap(cs, {}); I.obv(cs); I.adx(cs, 14);
  I.swingPoints(cs, {}); I.supportResistance(cs, {}); I.detectPatterns(cs);
  eq(JSON.stringify(cs), before, 'robustez: los indicadores no mutan la entrada');
})();

console.log('OK ' + passed + ' pruebas');
