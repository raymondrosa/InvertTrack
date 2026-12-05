/*!
 * InverTrack · tests/chart.test.js
 * Pruebas de la lógica pura del motor de gráfico (sin DOM ni red).
 * Ejecutar: node tests/chart.test.js
 * Rol: chart-dev · Fecha: 2026-12-03
 */
'use strict';

const assert = require('assert');
const path = require('path');

/* Cargamos js/chart.js en un global simulado. El módulo no toca el DOM al
 * cargarse: solo define IV.Chart y su API pura. */
global.IV = {
  util: {
    intervalMs: function (tf) {
      const TF = { '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };
      return TF[tf] || 3600000;
    }
  }
};
global.window = global;
require(path.join(__dirname, '..', 'js', 'chart.js'));

const Chart = global.IV.Chart;
const P = Chart && Chart.pure;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    failures.push({ name: name, err: err });
    console.log('  FALLA  ' + name + ' :: ' + (err && err.message ? err.message : String(err)));
  }
}

function approx(actual, expected, eps) {
  const e = eps == null ? 1e-9 : eps;
  assert.ok(Math.abs(actual - expected) <= e, 'esperado ' + expected + ' ±' + e + ', obtenido ' + actual);
}

function isNum(v) { return typeof v === 'number' && isFinite(v); }

function makeCandles(n, baseSec, stepSec) {
  const out = [];
  const t0 = baseSec == null ? 1733251200 : baseSec;
  const step = stepSec == null ? 3600 : stepSec;
  let price = 100;
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = o + Math.sin(i / 5) * 2 + 0.1;
    out.push({
      t: t0 + i * step,
      o: o,
      h: Math.max(o, c) + 1,
      l: Math.min(o, c) - 1,
      c: c,
      v: 10 + (i % 7)
    });
    price = c;
  }
  return out;
}

function makeGeo(view, priceMin, priceMax) {
  const plotW = 936;
  const plotH = 500;
  const span = view.to - view.from;
  return {
    dpr: 2,
    width: 1000,
    height: 600,
    plot: { x: 0, y: 0, w: plotW, h: plotH },
    priceAxis: { x: plotW, y: 0, w: 64, h: 572 },
    timeAxis: { x: 0, y: 572, w: 1000, h: 28 },
    pane: null,
    barSpacing: plotW / span,
    priceMin: priceMin == null ? 90 : priceMin,
    priceMax: priceMax == null ? 110 : priceMax,
    paneMin: null,
    paneMax: null,
    visible: { from: view.from, to: view.to },
    candles: 1000
  };
}

/* ============================================================
 * API disponible
 * ============================================================ */
test('IV.Chart y IV.Chart.pure existen', function () {
  assert.strictEqual(typeof Chart, 'function');
  assert.strictEqual(typeof P, 'object');
  ['xForIndex', 'indexForX', 'yForPrice', 'priceForY', 'xForTime', 'timeForX',
    'fitView', 'zoomView', 'panView', 'clampViewPosition', 'centerView',
    'nearestCandleIndex', 'buildScale', 'priceTicks', 'formatTimeLabel'].forEach(function (k) {
    assert.strictEqual(typeof P[k], 'function', 'falta pure.' + k);
  });
  ['sma', 'ema', 'bollinger', 'vwap', 'rsi', 'macd', 'stoch'].forEach(function (k) {
    assert.strictEqual(typeof P.ind[k], 'function', 'falta pure.ind.' + k);
  });
});

/* ============================================================
 * Escalas y ticks
 * ============================================================ */
test('niceStep respeta la progresión 1/2/2.5/5/10', function () {
  approx(P.niceStep(3), 5);
  approx(P.niceStep(0.3), 0.5);
  approx(P.niceStep(1), 1);
  approx(P.niceStep(4), 5);
  approx(P.niceStep(12), 20);
  approx(P.niceStep(0.00004), 0.00005);
});

test('stepDecimals calcula decimales según el paso', function () {
  assert.strictEqual(P.stepDecimals(5), 0);
  assert.strictEqual(P.stepDecimals(1), 0);
  assert.strictEqual(P.stepDecimals(2.5), 1);
  assert.strictEqual(P.stepDecimals(0.25), 2);
  assert.strictEqual(P.stepDecimals(0.1), 1);
  assert.strictEqual(P.stepDecimals(0.000025), 6);
});

test('priceTicks genera valores ascendentes dentro del rango', function () {
  const t = P.priceTicks(88.4, 111.6, 6);
  assert.deepStrictEqual(t.values, [90, 95, 100, 105, 110]);
  assert.strictEqual(t.step, 5);
  assert.strictEqual(t.decimals, 0);
});

test('priceTicks funciona con rangos muy pequeños', function () {
  const t = P.priceTicks(0.0001, 0.0002, 5);
  assert.ok(t.values.length >= 4, 'pocos ticks: ' + t.values.length);
  approx(t.values[0], 0.0001, 1e-9);
  approx(t.values[t.values.length - 1], 0.0002, 1e-9);
  for (let i = 1; i < t.values.length; i++) assert.ok(t.values[i] > t.values[i - 1]);
  assert.ok(t.decimals >= 5);
});

test('priceTicks soporta rangos negativos y cruza el cero', function () {
  const t = P.priceTicks(-12, 8, 5);
  assert.ok(t.values.length >= 3);
  assert.ok(t.values.some(function (v) { return v === 0; }), 'debe incluir 0');
  for (let i = 0; i < t.values.length; i++) {
    assert.ok(t.values[i] >= -12 - 1e-9 && t.values[i] <= 8 + 1e-9);
  }
});

/* ============================================================
 * Geometría: convención exacta del SPEC §7
 * ============================================================ */
test('xForIndex usa la fórmula del SPEC', function () {
  const g = makeGeo({ from: 100, to: 334 });
  assert.strictEqual(g.barSpacing, 4);
  assert.strictEqual(P.xForIndex(g, 105), 0 + (105 - 100 + 0.5) * 4);
  assert.strictEqual(P.xForIndex(g, 100), 2);
  assert.strictEqual(P.xForIndex(g, 100.5), 4);
});

test('indexForX es la inversa exacta de xForIndex', function () {
  const g = makeGeo({ from: 100, to: 334 });
  [0, 100, 123.75, 250, 333].forEach(function (i) {
    approx(P.indexForX(g, P.xForIndex(g, i)), i, 1e-9);
  });
  [0, 17, 400.5, 935].forEach(function (x) {
    approx(P.xForIndex(g, P.indexForX(g, x)), x, 1e-9);
  });
});

test('yForPrice/priceForY son inversas y respetan el eje invertido', function () {
  const g = makeGeo({ from: 0, to: 234 });
  assert.strictEqual(P.yForPrice(g, 110), 0);
  assert.strictEqual(P.yForPrice(g, 90), 500);
  assert.strictEqual(P.yForPrice(g, 100), 250);
  [90, 95.5, 100, 105.25, 110].forEach(function (p) {
    approx(P.priceForY(g, P.yForPrice(g, p)), p, 1e-9);
  });
  [0, 125.5, 499].forEach(function (y) {
    approx(P.yForPrice(g, P.priceForY(g, y)), y, 1e-9);
  });
});

test('xForTime devuelve el centro de la vela en su tiempo', function () {
  const candles = makeCandles(200);
  const g = makeGeo({ from: 0, to: 200 });
  [0, 1, 50, 150, 199].forEach(function (i) {
    approx(P.xForTime(g, candles, 3600, candles[i].t), P.xForIndex(g, i), 1e-9);
  });
});

test('xForTime extrapola fuera de rango con la duración del marco', function () {
  const candles = makeCandles(50);
  const g = makeGeo({ from: 10, to: 40 });
  const antes = candles[0].t - 2 * 3600;
  const despues = candles[49].t + 3 * 3600;
  approx(P.xForTime(g, candles, 3600, antes), P.xForIndex(g, -2), 1e-9);
  approx(P.xForTime(g, candles, 3600, despues), P.xForIndex(g, 52), 1e-9);
});

test('timeForX es inversa de xForTime (centros y puntos medios)', function () {
  const candles = makeCandles(120);
  const g = makeGeo({ from: 0, to: 120 });
  [0, 1, 40, 119].forEach(function (i) {
    approx(P.timeForX(g, candles, 3600, P.xForIndex(g, i)), candles[i].t, 1e-3);
    if (i < 119) approx(P.timeForX(g, candles, 3600, P.xForIndex(g, i + 0.5)), candles[i].t + 1800, 1e-3);
  });
  approx(P.timeForX(g, candles, 3600, P.xForIndex(g, -1)), candles[0].t - 3600, 1e-3);
  approx(P.timeForX(g, candles, 3600, P.xForIndex(g, 121)), candles[119].t + 2 * 3600, 1e-3);
});

test('tiempos con series vacías no rompen', function () {
  const g = makeGeo({ from: 0, to: 100 });
  assert.strictEqual(P.xForTime(g, [], 3600, 1733251200), g.plot.x);
  assert.strictEqual(P.timeForX(g, [], 3600, 5), null);
  assert.strictEqual(P.timeAtIndex([], 3600, 0), null);
  assert.strictEqual(P.indexForTime([], 3600, 1733251200), null);
});

/* ============================================================
 * Vista: fit, zoom anclado y pan
 * ============================================================ */
test('fitView muestra las últimas initialBars velas', function () {
  const v = P.fitView(1000, 160, 4000);
  assert.strictEqual(v.to, 1001);
  approx(v.to - v.from, 160);
  assert.ok(v.from < 1000 && v.to > 999);
});

test('fitView con pocas velas usa el mínimo de 20 barras', function () {
  const v = P.fitView(5, 160, 20);
  approx(v.to - v.from, 20);
  assert.strictEqual(v.to, 6);
  assert.strictEqual(v.from, -14);
});

test('fitView con serie vacía no produce NaN', function () {
  const v = P.fitView(0, 160, 4000);
  assert.strictEqual(v.from, 0);
  assert.strictEqual(v.to, 160);
});

test('zoomView ancla el índice bajo el cursor', function () {
  const view = { from: 841, to: 1001 };
  const anchor = 900.25;
  [0.5, 2, 1.25].forEach(function (factor) {
    const g1 = makeGeo(view);
    const next = P.zoomView(view, anchor, factor, 20, 1000);
    const g2 = makeGeo(next);
    const xAntes = P.xForIndex(g1, anchor);
    const xDespues = P.xForIndex(g2, anchor);
    approx(xDespues, xAntes, 1e-6);
  });
});

test('zoomView respeta los límites de barras visibles', function () {
  const view = { from: 100, to: 400 };
  const maxZoomOut = P.zoomView(view, 250, 1e9, 20, 1000);
  approx(maxZoomOut.to - maxZoomOut.from, 1000);
  const maxZoomIn = P.zoomView(view, 250, 1e-9, 20, 1000);
  approx(maxZoomIn.to - maxZoomIn.from, 20);
});

test('panView desplaza la vista sin cambiar el zoom', function () {
  const view = { from: 100, to: 300 };
  const next = P.panView(view, 5);
  assert.strictEqual(next.from, 95);
  assert.strictEqual(next.to, 295);
  approx(next.to - next.from, 200);
});

test('clampViewPosition evita perder los datos de vista', function () {
  const lejosDerecha = P.clampViewPosition({ from: 5000, to: 5100 }, 1000);
  assert.ok(lejosDerecha.from <= 1000);
  assert.ok(lejosDerecha.to - lejosDerecha.from > 99);
  const lejosIzquierda = P.clampViewPosition({ from: -500, to: -400 }, 1000);
  assert.ok(lejosIzquierda.from >= -100);
  assert.ok(lejosIzquierda.to - lejosIzquierda.from > 99);
});

/* ============================================================
 * Centrado en un comentario (SPEC §18.2: chart.centerOn)
 * ============================================================ */
test('nearestCandleIndex encuentra el índice exacto y respeta los bordes', function () {
  const candles = makeCandles(900);
  assert.strictEqual(P.nearestCandleIndex(candles, candles[450].t), 450);
  assert.strictEqual(P.nearestCandleIndex(candles, candles[0].t - 5000), 0);
  assert.strictEqual(P.nearestCandleIndex(candles, candles[899].t + 5000), 899);
  assert.strictEqual(P.nearestCandleIndex(candles, NaN), -1);
  assert.strictEqual(P.nearestCandleIndex([], candles[0].t), -1);
  assert.strictEqual(P.nearestCandleIndex(null, 0), -1);
});

test('nearestCandleIndex elige el t más cercano (búsqueda binaria)', function () {
  const candles = makeCandles(900);
  const a = candles[123].t;
  const b = candles[124].t;
  assert.strictEqual(P.nearestCandleIndex(candles, a + 1000), 123);
  assert.strictEqual(P.nearestCandleIndex(candles, b - 1000), 124);
  assert.strictEqual(P.nearestCandleIndex(candles, a + (b - a) / 2), 123, 'en empate gana la vela anterior');
  for (let i = 0; i < 20; i++) {
    const t = candles[i * 43].t;
    assert.strictEqual(P.nearestCandleIndex(candles, t), Math.round(P.indexForTime(candles, 3600, t)));
  }
});

test('centerView centra el índice manteniendo el zoom', function () {
  const v = P.centerView({ from: 100, to: 300 }, 450, 20, 4000);
  approx(v.to - v.from, 200);
  approx(v.from + (v.to - v.from) / 2 - 0.5, 450);
});

test('centerView respeta el mínimo de 20 velas y el cap de zoom', function () {
  const estrecha = P.centerView({ from: 100, to: 105 }, 50, 5, 4000);
  approx(estrecha.to - estrecha.from, 20);
  approx(estrecha.from + (estrecha.to - estrecha.from) / 2 - 0.5, 50);
  const capada = P.centerView({ from: 100, to: 900 }, 50, 20, 300);
  approx(capada.to - capada.from, 300);
  assert.ok(capada.from < 50 && capada.to > 50);
});

/* Reemplazo mínimo de Chart para probar centerOn (usa la vista, _spanCap y
 * _applyView reales; solo stubea el repintado y la emisión del bus). */
function makeFakeChart(candles, view) {
  return {
    _destroyed: false,
    _candles: candles,
    _view: view || { from: 740, to: 900 },
    _plotW: 0,
    _scale: { min: 90, max: 110 },
    _viewDirty: false,
    _ticksDirty: false,
    _scaleDirty: false,
    _draws: 0,
    _visible: [],
    _spanCap: Chart.prototype._spanCap,
    _applyView: Chart.prototype._applyView,
    _emitVisible: function () {
      this._visible.push({ from: this._view.from, to: this._view.to });
    },
    requestDraw: function () { this._draws++; }
  };
}

test('centerOn centra la vela buscada con 900 velas y mantiene el zoom', function () {
  const candles = makeCandles(900);
  const chart = makeFakeChart(candles, { from: 740, to: 900 });
  const ok = Chart.prototype.centerOn.call(chart, candles[450].t);
  assert.strictEqual(ok, true);
  const span = chart._view.to - chart._view.from;
  approx(span, 160, 1e-9);
  approx(chart._view.from + span / 2 - 0.5, 450, 1e-9);
  assert.ok(Math.floor(chart._view.from) <= 450 && 450 < Math.ceil(chart._view.to));
  assert.strictEqual(chart._viewDirty, true, 'debe marcar la vista sucia');
  assert.strictEqual(chart._ticksDirty, true, 'debe marcar los ticks sucios');
  assert.strictEqual(chart._scaleDirty, true, 'debe marcar la escala sucia');
  assert.strictEqual(chart._visible.length, 1, 'debe emitir chart:visible');
  assert.strictEqual(chart._draws, 1, 'debe pedir un repintado');
  assert.deepStrictEqual(chart._scale, { min: 90, max: 110 }, 'no debe tocar la escala de precio');
});

test('centerOn acerca al borde si el tiempo queda fuera de la serie', function () {
  const candles = makeCandles(900);
  const inicio = makeFakeChart(candles, { from: 740, to: 900 });
  assert.strictEqual(Chart.prototype.centerOn.call(inicio, candles[0].t - 1e6), true);
  assert.ok(inicio._view.from <= 0 && inicio._view.to > 0);
  const fin = makeFakeChart(candles, { from: 0, to: 160 });
  assert.strictEqual(Chart.prototype.centerOn.call(fin, candles[899].t + 1e6), true);
  assert.ok(fin._view.from < 899 && fin._view.to >= 899);
});

test('centerOn devuelve false sin velas, destroyed o time inválido', function () {
  const vacio = makeFakeChart([], { from: 0, to: 160 });
  assert.strictEqual(Chart.prototype.centerOn.call(vacio, 100), false);
  assert.strictEqual(vacio._draws, 0, 'sin velas no debe repintar');
  const muerto = makeFakeChart(makeCandles(200), { from: 40, to: 200 });
  muerto._destroyed = true;
  assert.strictEqual(Chart.prototype.centerOn.call(muerto, 100), false);
  const chart = makeFakeChart(makeCandles(200), { from: 40, to: 200 });
  assert.strictEqual(Chart.prototype.centerOn.call(chart, 'no-es-tiempo'), false);
  assert.strictEqual(Chart.prototype.centerOn.call(chart, undefined), false);
  assert.strictEqual(chart._draws, 0, 'con time inválido no debe repintar');
});

test('centerOn respeta opts.minBars, el mínimo de 20 velas y el cap', function () {
  const candles = makeCandles(900);
  const ancha = makeFakeChart(candles, { from: 740, to: 900 });
  assert.strictEqual(Chart.prototype.centerOn.call(ancha, candles[450].t, null, { minBars: 400 }), true);
  approx(ancha._view.to - ancha._view.from, 400);
  const estrecha = makeFakeChart(candles, { from: 100, to: 105 });
  assert.strictEqual(Chart.prototype.centerOn.call(estrecha, candles[50].t, null, { minBars: 1 }), true);
  approx(estrecha._view.to - estrecha._view.from, 20);
  const capada = makeFakeChart(candles, { from: 0, to: 4000 });
  assert.strictEqual(Chart.prototype.centerOn.call(capada, candles[450].t), true);
  approx(capada._view.to - capada._view.from, 900, 1e-9);
});

test('centerOn acepta opts como segundo argumento (price opcional)', function () {
  const candles = makeCandles(900);
  const chart = makeFakeChart(candles, { from: 740, to: 900 });
  assert.strictEqual(Chart.prototype.centerOn.call(chart, candles[450].t, { minBars: 300 }), true);
  approx(chart._view.to - chart._view.from, 300);
  const conPrecio = makeFakeChart(candles, { from: 740, to: 900 });
  assert.strictEqual(Chart.prototype.centerOn.call(conPrecio, candles[450].t, 12345, { minBars: 400 }), true);
  approx(conPrecio._view.to - conPrecio._view.from, 400);
});

test('visibleRangeIndices recorta al rango de datos', function () {
  assert.deepStrictEqual(P.visibleRangeIndices({ from: -10.5, to: 9.5 }, 10), { from: 0, to: 9, count: 10 });
  assert.deepStrictEqual(P.visibleRangeIndices({ from: 100, to: 120 }, 10), { from: 9, to: 9, count: 1 });
  assert.deepStrictEqual(P.visibleRangeIndices({ from: 0, to: 10 }, 0), { from: 0, to: -1, count: 0 });
});

/* ============================================================
 * Autoescala
 * ============================================================ */
test('buildScale incluye altos/bajos visibles y aplica padding', function () {
  const candles = [];
  for (let i = 0; i < 5; i++) candles.push({ t: i * 3600, o: 100, h: 110, l: 90, c: 105, v: 10 });
  const s = P.buildScale(candles, { from: 0, to: 5 });
  approx(s.min, 88.4, 1e-9);
  approx(s.max, 111.6, 1e-9);
  approx(s.volMax, 10, 1e-9);
  assert.ok(s.min < 90 && s.max > 110);
});

test('buildScale amplía el rango con indicadores superpuestos', function () {
  const candles = [];
  for (let i = 0; i < 5; i++) candles.push({ t: i * 3600, o: 100, h: 110, l: 90, c: 105, v: 10 });
  const extra = new Float64Array([NaN, NaN, 50, NaN, NaN]);
  const s = P.buildScale(candles, { from: 0, to: 5 }, [extra]);
  assert.ok(s.min < 50, 'la BB inferior (50) debe quedar dentro del rango');
  approx(s.min, 45.2, 1e-6);
});

test('buildScale maneja series vacías y precios planos', function () {
  assert.deepStrictEqual(P.buildScale([], { from: 0, to: 10 }), { min: 0, max: 1, volMax: 1 });
  const plano = [{ t: 0, o: 100, h: 100, l: 100, c: 100, v: 0 }];
  const s = P.buildScale(plano, { from: 0, to: 1 });
  assert.ok(s.min < s.max);
  approx(s.min, 99, 1e-9);
  approx(s.max, 101, 1e-9);
  assert.strictEqual(s.volMax, 1);
});

/* ============================================================
 * Eje temporal
 * ============================================================ */
test('barStepFor elige separación de etiquetas coherente', function () {
  assert.strictEqual(P.barStepFor(20, 88), 5);
  assert.strictEqual(P.barStepFor(100, 88), 1);
  assert.strictEqual(P.barStepFor(2, 88), 60);
  assert.strictEqual(P.barStepFor(1, 88), 120);
  assert.ok(P.barStepFor(0, 88) >= 1);
});

test('formatTimeLabel formatea intraday, día y semana', function () {
  const d = new Date(2026, 0, 15, 14, 30, 0);
  const ts = Math.floor(d.getTime() / 1000);
  assert.strictEqual(P.formatTimeLabel(ts, '1h', false), '14:30');
  assert.strictEqual(P.formatTimeLabel(ts, '1h', true), '15 ene');
  assert.strictEqual(P.formatTimeLabel(ts, '1d', false), '15 ene');
  assert.strictEqual(P.formatTimeLabel(ts, '1w', false), 'ene 26');
  assert.strictEqual(P.formatTimeLabel(NaN, '1h', false), '');
});

test('formatCrosshairTime incluye fecha y hora', function () {
  const d = new Date(2026, 0, 15, 9, 5, 0);
  const ts = Math.floor(d.getTime() / 1000);
  assert.strictEqual(P.formatCrosshairTime(ts), '15 ene 09:05');
  assert.strictEqual(P.formatCrosshairTime(NaN), '');
});

/* ============================================================
 * Indicadores locales
 * ============================================================ */
test('SMA calcula medias móviles simples', function () {
  const out = P.ind.sma([1, 2, 3, 4], 2);
  assert.ok(isNaN(out[0]));
  approx(out[1], 1.5);
  approx(out[2], 2.5);
  approx(out[3], 3.5);
});

test('EMA se inicializa con la SMA del periodo', function () {
  const out = P.ind.ema([1, 2, 3, 4], 2);
  assert.ok(isNaN(out[0]));
  approx(out[1], 1.5);
  approx(out[2], 2.5);
  approx(out[3], 3.5);
});

test('Bollinger calcula media y desviación poblacional', function () {
  const bb = P.ind.bollinger([1, 2, 3, 4, 5], 5, 2);
  approx(bb.mid[4], 3);
  approx(bb.upper[4], 3 + 2 * Math.sqrt(2));
  approx(bb.lower[4], 3 - 2 * Math.sqrt(2));
});

test('VWAP anclado al inicio de la serie', function () {
  const candles = [
    { t: 0, o: 10, h: 10, l: 10, c: 10, v: 1 },
    { t: 60, o: 20, h: 20, l: 20, c: 20, v: 1 },
    { t: 120, o: 30, h: 30, l: 30, c: 30, v: 2 }
  ];
  const out = P.ind.vwap(candles, null);
  approx(out[0], 10);
  approx(out[1], 15);
  approx(out[2], 22.5);
});

test('RSI de Wilder acotado y correcto en extremos', function () {
  const sube = [];
  for (let i = 1; i <= 30; i++) sube.push(i);
  const rsiSube = P.ind.rsi(sube, 14);
  approx(rsiSube[14], 100);
  approx(rsiSube[29], 100);
  const baja = sube.slice().reverse();
  const rsiBaja = P.ind.rsi(baja, 14);
  approx(rsiBaja[14], 0);
  for (let i = 0; i < rsiSube.length; i++) {
    if (!isNaN(rsiSube[i])) assert.ok(rsiSube[i] >= 0 && rsiSube[i] <= 100);
  }
});

test('MACD devuelve macd/señal/histograma coherentes', function () {
  const closes = [];
  for (let i = 0; i < 120; i++) closes.push(100 + Math.sin(i / 6) * 10 + i * 0.05);
  const m = P.ind.macd(closes, 12, 26, 9);
  assert.strictEqual(m.macd.length, 120);
  assert.strictEqual(m.signal.length, 120);
  assert.strictEqual(m.hist.length, 120);
  let last = -1;
  for (let i = 0; i < 120; i++) if (!isNaN(m.hist[i])) last = i;
  assert.ok(last > 30);
  approx(m.hist[last], m.macd[last] - m.signal[last], 1e-9);
});

test('Estocástico acotado entre 0 y 100', function () {
  const candles = [];
  for (let i = 0; i < 80; i++) {
    const o = 100 + Math.sin(i / 4) * 5;
    const c = o + Math.sin(i / 3) * 2;
    candles.push({ t: i * 3600, o: o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c: c, v: 5 });
  }
  const s = P.ind.stoch(candles, 14, 3, 3);
  let finitos = 0;
  for (let i = 0; i < 80; i++) {
    if (!isNaN(s.k[i])) { finitos++; assert.ok(s.k[i] >= 0 && s.k[i] <= 100); }
    if (!isNaN(s.d[i])) assert.ok(s.d[i] >= 0 && s.d[i] <= 100);
  }
  assert.ok(finitos > 50);
  assert.ok(!isNaN(s.d[79]));
});

/* ============================================================
 * Normalización defensiva de velas
 * ============================================================ */
test('normalizeSeries ordena, deduplica y descarta inválidas', function () {
  const raw = [
    { t: 3, o: 10, h: 12, l: 9, c: 11, v: 1 },
    { t: 1, o: 10, h: 12, l: 9, c: 10.5, v: 0 },
    { t: 3, o: 11, h: 13, l: 10, c: 12, v: 2 },
    null,
    { t: 'x', o: 1, h: 1, l: 1, c: 1, v: 1 },
    { t: 2, o: 10, h: 1, l: 20, c: 11, v: -5 }
  ];
  const out = P.normalizeSeries(raw);
  assert.strictEqual(out.length, 3);
  assert.deepStrictEqual(out.map(function (c) { return c.t; }), [1, 2, 3]);
  assert.strictEqual(out[2].c, 12, 'la vela duplicada más nueva gana');
  assert.strictEqual(out[1].h, 20, 'h/l se sanean al cuerpo');
  assert.strictEqual(out[1].l, 1);
  assert.strictEqual(out[1].v, 0, 'volumen negativo se normaliza a 0');
});

test('normalizeSeries acepta entradas no-array sin romper', function () {
  assert.deepStrictEqual(P.normalizeSeries(null), []);
  assert.deepStrictEqual(P.normalizeSeries(undefined), []);
  assert.deepStrictEqual(P.normalizeSeries({}), []);
});

/* ============================================================
 * Layout de la leyenda (fila O H L C alineada)
 * ============================================================ */
test('columnLayout alinea columnas con ancho uniforme y separación fija', function () {
  const plan = P.columnLayout([7, 8, 7, 7], [40, 42, 39, 41], 12);
  assert.strictEqual(plan.columns, 4);
  assert.strictEqual(plan.labelWidth, 8);
  assert.strictEqual(plan.valueWidth, 42);
  assert.strictEqual(plan.colWidth, 8 + 4 + 42);
  assert.deepStrictEqual(plan.offsets, [0, 66, 132, 198]);
  assert.strictEqual(plan.totalWidth, 198 + 54);
  for (let i = 1; i < plan.offsets.length; i++) {
    assert.ok(plan.offsets[i] > plan.offsets[i - 1], 'las columnas deben avanzar');
  }
});

test('columnLayout tolera listas vacías o de distinta longitud', function () {
  const vacio = P.columnLayout([], [], 10);
  assert.strictEqual(vacio.columns, 0);
  assert.strictEqual(vacio.totalWidth, 0);
  assert.deepStrictEqual(vacio.offsets, []);
  const corto = P.columnLayout([5, 6, 7, 8], [10], 10);
  assert.strictEqual(corto.columns, 1);
  assert.strictEqual(corto.offsets.length, 1);
  const sinDatos = P.columnLayout(null, null, 10);
  assert.strictEqual(sinDatos.columns, 0);
  assert.strictEqual(sinDatos.totalWidth, 0);
});

/* ============================================================
 * API pública candles() (segunda fase: desacoplar de _candles)
 * ============================================================ */
test('candles() devuelve una copia superficial estable de la serie', function () {
  const serie = [
    { t: 1733251200, o: 10, h: 12, l: 9, c: 11, v: 1 },
    { t: 1733254800, o: 11, h: 13, l: 10, c: 12, v: 2 }
  ];
  const fake = { _destroyed: false, _candles: serie };
  const out = Chart.prototype.candles.call(fake);
  assert.ok(Array.isArray(out), 'debe devolver un array');
  assert.notStrictEqual(out, serie, 'el array devuelto no es el interno');
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0], serie[0], 'las velas son las mismas referencias (copia superficial)');
  out.push({ t: 999 });
  assert.strictEqual(out.length, 3);
  assert.strictEqual(serie.length, 2, 'mutar la copia no altera la serie interna');
  out.length = 0;
  assert.strictEqual(out.length, 0);
  assert.strictEqual(serie.length, 2, 'vaciar la copia no altera la serie interna');
});

test('candles() es segura vacía, sin _candles o tras destroy()', function () {
  assert.deepStrictEqual(Chart.prototype.candles.call({ _destroyed: false, _candles: [] }), []);
  assert.deepStrictEqual(Chart.prototype.candles.call({ _destroyed: true, _candles: [{ t: 1 }] }), []);
  assert.deepStrictEqual(Chart.prototype.candles.call({ _destroyed: false }), []);
  assert.deepStrictEqual(Chart.prototype.candles.call({}), []);
  assert.deepStrictEqual(Chart.prototype.candles.call(null), []);
  // Cada llamada devuelve un array independiente
  const fake = { _destroyed: false, _candles: [{ t: 1 }, { t: 2 }] };
  assert.notStrictEqual(Chart.prototype.candles.call(fake), Chart.prototype.candles.call(fake));
});

/* ============================================================
 * SPEC §22.2: fitAll(), modo comprimido y proporción del oscilador
 * ============================================================ */
test('fitAllView: 0 velas, series cortas, 12000 y series enormes', function () {
  assert.deepStrictEqual(P.fitAllView(0), { from: 0, to: 0 });
  assert.deepStrictEqual(P.fitAllView(5), { from: 0, to: 20 }, 'respeta el mínimo de 20 barras');
  assert.deepStrictEqual(P.fitAllView(160), { from: 0, to: 160 });
  assert.deepStrictEqual(P.fitAllView(900), { from: 0, to: 900 });
  assert.deepStrictEqual(P.fitAllView(12000), { from: 0, to: 12000 });
  assert.deepStrictEqual(P.fitAllView(12001), { from: 1, to: 12001 }, 'máximo 12000: recorta por la izquierda');
  assert.deepStrictEqual(P.fitAllView(20000), { from: 8000, to: 20000 });
  assert.deepStrictEqual(P.fitAllView(900, 500), { from: 400, to: 900 });
  assert.deepStrictEqual(P.fitAllView(-3), { from: 0, to: 0 });
});

test('clampPaneRatio fuerza el rango 0.12–0.5', function () {
  assert.strictEqual(P.clampPaneRatio(0.01), 0.12);
  assert.strictEqual(P.clampPaneRatio(0.99), 0.5);
  assert.strictEqual(P.clampPaneRatio(-4), 0.12);
  assert.strictEqual(P.clampPaneRatio(0.26), 0.26);
  assert.strictEqual(P.clampPaneRatio('0.3'), 0.3);
  assert.strictEqual(P.clampPaneRatio(NaN), 0.26);
  assert.strictEqual(P.clampPaneRatio(undefined), 0.26);
});

test('shouldCompress usa el umbral 1.6 px/vela', function () {
  assert.strictEqual(P.shouldCompress(0.09), true);
  assert.strictEqual(P.shouldCompress(1.59), true);
  assert.strictEqual(P.shouldCompress(1.6), false);
  assert.strictEqual(P.shouldCompress(8), false);
  assert.strictEqual(P.shouldCompress(NaN), false);
  assert.strictEqual(P.shouldCompress(undefined), false);
});

test('compressCandles agrega high/low/close/volumen por bucket', function () {
  const candles = [];
  for (let i = 0; i < 12000; i++) {
    const p = 100 + Math.sin(i / 40) * 10;
    candles.push({ t: i * 3600, o: p, h: p + 1 + (i % 3), l: p - 1 - (i % 2), c: p + 0.5, v: 1 + (i % 4) });
  }
  const data = P.compressCandles(candles, 0, 11999, 1200);
  assert.strictEqual(data.buckets, 1200);
  assert.strictEqual(data.high.length, 1200);
  assert.strictEqual(data.first, 0);
  assert.strictEqual(data.last, 11999);
  let finitos = 0;
  for (let k = 0; k < 1200; k++) {
    if (!isNum(data.high[k])) continue;
    finitos++;
    assert.ok(data.high[k] >= data.low[k], 'bucket ' + k + ': high < low');
    assert.ok(data.close[k] >= data.low[k] && data.close[k] <= data.high[k], 'bucket ' + k + ': close fuera de [low, high]');
    assert.ok(data.volume[k] > 0, 'bucket ' + k + ': sin volumen');
  }
  assert.strictEqual(finitos, 1200, 'todos los buckets deben tener datos');
  assert.ok(Math.abs(data.close[1199] - candles[11999].c) < 1e-9, 'el último bucket cierra con la última vela');
  assert.ok(data.high[0] >= candles[9].h - 1e-9, 'el primer bucket abarca 10 velas');
  assert.strictEqual(data.open[1199], candles[11990].o, 'open del bucket = primera vela del bucket');
});

test('compressCandles maneja series vacías y recorta índices', function () {
  const vacio = P.compressCandles([], 0, 10, 8);
  assert.strictEqual(vacio.buckets, 8);
  assert.strictEqual(vacio.last, -1);
  assert.ok(isNaN(vacio.high[0]));
  const candles = [];
  for (let i = 0; i < 10; i++) candles.push({ t: i, o: i, h: i + 1, l: i - 1, c: i, v: 1 });
  const data = P.compressCandles(candles, -5, 999, 4);
  assert.strictEqual(data.first, 0);
  assert.strictEqual(data.last, 9);
  assert.ok(isNum(data.close[3]));
  assert.strictEqual(P.compressCandles(null, 0, 0, 1).last, -1);
});

test('el tope de zoom admite series largas (hasta 12000 barras)', function () {
  assert.strictEqual(Chart.prototype._spanCap.call({ _candles: new Array(15000) }), 12000);
  assert.strictEqual(Chart.prototype._spanCap.call({ _candles: new Array(900) }), 900);
  assert.strictEqual(Chart.prototype._spanCap.call({ _candles: [] }), 12000);
});

test('fitAll() deja la vista 0..n (o las últimas 12000) y emite chart:visible', function () {
  const series = [];
  for (let i = 0; i < 15000; i++) series.push({ t: i * 1000 });
  const fake = {
    _destroyed: false,
    _candles: series,
    _view: { from: 4000, to: 4160 },
    _viewDirty: false,
    _ticksDirty: false,
    _scaleDirty: false,
    emits: 0,
    draws: 0,
    _emitVisible: function () { this.emits++; },
    requestDraw: function () { this.draws++; }
  };
  assert.strictEqual(Chart.prototype.fitAll.call(fake), true);
  assert.deepStrictEqual(fake._view, { from: 3000, to: 15000 }, '15000 velas: últimas 12000');
  assert.ok(fake._viewDirty && fake._ticksDirty && fake._scaleDirty);
  assert.strictEqual(fake.emits, 1, 'debe emitir chart:visible');
  assert.strictEqual(fake.draws, 1, 'debe repintar');

  const corto = {
    _destroyed: false,
    _candles: series.slice(0, 900),
    _view: { from: 500, to: 660 },
    _emitVisible: function () {},
    requestDraw: function () {}
  };
  assert.strictEqual(Chart.prototype.fitAll.call(corto), true);
  assert.deepStrictEqual(corto._view, { from: 0, to: 900 });

  assert.strictEqual(Chart.prototype.fitAll.call({ _destroyed: false, _candles: [] }), false);
  assert.strictEqual(Chart.prototype.fitAll.call({ _destroyed: true, _candles: series }), false);
});

test('setPaneRatio() clampa 0.12–0.5, recalcula geometría y avisa (fake chart)', function () {
  const fake = {
    _destroyed: false,
    opts: { paneRatio: 0.26 },
    _layoutDirty: false,
    _scaleDirty: false,
    _ticksDirty: false,
    draws: 0,
    emits: 0,
    requestDraw: function () { this.draws++; },
    _emitPaneRatio: function () { this.emits++; },
    _applyPaneRatio: Chart.prototype._applyPaneRatio
  };
  assert.strictEqual(Chart.prototype.setPaneRatio.call(fake, 0.99), true);
  assert.strictEqual(fake.opts.paneRatio, 0.5, 'clampea al máximo 0.5');
  assert.ok(fake._layoutDirty && fake._scaleDirty && fake._ticksDirty);
  assert.ok(fake.draws >= 1 && fake.emits >= 1, 'debe repintar y emitir chart:paneRatio');
  assert.strictEqual(Chart.prototype.setPaneRatio.call(fake, 0.01), true);
  assert.strictEqual(fake.opts.paneRatio, 0.12, 'clampea al mínimo 0.12');
  assert.strictEqual(Chart.prototype.setPaneRatio.call(fake, 0.35), true);
  assert.strictEqual(fake.opts.paneRatio, 0.35);
  assert.strictEqual(Chart.prototype.setPaneRatio.call(fake, NaN), false);
  assert.strictEqual(Chart.prototype.setPaneRatio.call(fake, 'x'), false);
  assert.strictEqual(Chart.prototype.setPaneRatio.call({ _destroyed: true, opts: {} }, 0.3), false);
});

/* ============================================================
 * SPEC §26: barras de ajuste de escala (precio vertical y tiempo horizontal)
 * ============================================================ */
test('clampPriceScale valida, ordena y descarta rangos no usables', function () {
  assert.deepStrictEqual(P.clampPriceScale(10, 20), { min: 10, max: 20 });
  assert.deepStrictEqual(P.clampPriceScale(20, 10), { min: 10, max: 20 });
  assert.deepStrictEqual(P.clampPriceScale('95', '105'), { min: 95, max: 105 });
  assert.strictEqual(P.clampPriceScale(10, 10), null);
  assert.strictEqual(P.clampPriceScale(NaN, 10), null);
  assert.strictEqual(P.clampPriceScale(0, Infinity), null);
  assert.strictEqual(P.clampPriceScale(undefined, undefined), null);
});

test('priceScaleForDrag estira/comprime anclado al precio y sin NaN', function () {
  const start = { min: 90, max: 110 };
  const zoomIn = P.priceScaleForDrag(start, 100, 90);
  assert.ok(zoomIn && (zoomIn.max - zoomIn.min) < 20, 'dy>0 debe comprimir el rango (zoom vertical in)');
  const zoomOut = P.priceScaleForDrag(start, 100, -90);
  assert.ok(zoomOut && (zoomOut.max - zoomOut.min) > 20, 'dy<0 debe estirar el rango');
  /* El precio anclado (100) debe quedar a la misma altura con la nueva escala. */
  const g1 = makeGeo({ from: 0, to: 234 }, start.min, start.max);
  const g2 = makeGeo({ from: 0, to: 234 }, zoomIn.min, zoomIn.max);
  approx(P.yForPrice(g1, 100), P.yForPrice(g2, 100), 1e-6);
  /* Ancla fuera del rango se acota y el resultado sigue siendo usable. */
  const fuera = P.priceScaleForDrag(start, 500, 50);
  assert.ok(fuera && isFinite(fuera.min) && isFinite(fuera.max) && fuera.max > fuera.min);
  /* Factores extremos quedan acotados y nunca dan NaN/Infinity. */
  [1e9, -1e9, NaN, Infinity, undefined].forEach(function (dy) {
    const r = P.priceScaleForDrag(start, 100, dy);
    if (r) assert.ok(isFinite(r.min) && isFinite(r.max) && r.max > r.min, 'resultado no finito para dy=' + dy);
  });
  assert.strictEqual(P.priceScaleForDrag(null, 100, 10), null);
  assert.strictEqual(P.priceScaleForDrag({ min: 5, max: 5 }, 100, 10), null);
});

test('barSpacingForAxisDrag respeta dirección, clamp y sin NaN', function () {
  assert.ok(P.barSpacingForAxisDrag(4, 120) > 4, 'dx>0 separa más las velas');
  assert.ok(P.barSpacingForAxisDrag(4, -120) < 4, 'dx<0 junta más las velas');
  approx(P.barSpacingForAxisDrag(4, 0), 4, 1e-9);
  assert.strictEqual(P.barSpacingForAxisDrag(4, 1e9, 1, 10), 10);
  assert.strictEqual(P.barSpacingForAxisDrag(4, -1e9, 1, 10), 1);
  [NaN, Infinity, -Infinity, undefined, null].forEach(function (v) {
    const bs = P.barSpacingForAxisDrag(v, v, 0.5, 40);
    assert.ok(isFinite(bs) && bs > 0, 'barSpacing no finito para ' + v);
  });
});

test('timeViewForAxisDrag ancla el punto de arrastre y acota el zoom', function () {
  const view = { from: 100, to: 260 };
  const anchor = 130;
  const g1 = makeGeo(view);
  const zoomIn = P.timeViewForAxisDrag(view, anchor, 4, 120, 20, 900);
  assert.ok((zoomIn.to - zoomIn.from) < 160, 'dx>0 debe hacer zoom horizontal in');
  const g2 = makeGeo(zoomIn);
  approx(P.xForIndex(g1, anchor), P.xForIndex(g2, anchor), 1e-6);
  const zoomOut = P.timeViewForAxisDrag(view, anchor, 4, -120, 20, 900);
  assert.ok((zoomOut.to - zoomOut.from) > 160, 'dx<0 debe hacer zoom out');
  const muyIn = P.timeViewForAxisDrag(view, anchor, 4, 1e9, 20, 300);
  approx(muyIn.to - muyIn.from, 20, 1e-6);
  const muyOut = P.timeViewForAxisDrag(view, anchor, 4, -1e9, 20, 300);
  approx(muyOut.to - muyOut.from, 300, 1e-6);
  const raro = P.timeViewForAxisDrag(null, 10, 4, NaN, 20, 900);
  assert.ok(isFinite(raro.from) && isFinite(raro.to) && raro.to > raro.from);
});

test('axisAt detecta las barras de los ejes y la esquina inferior', function () {
  const g = makeGeo({ from: 0, to: 234 });
  assert.strictEqual(P.axisAt(g, { x: 960, y: 200 }), 'price');
  assert.strictEqual(P.axisAt(g, { x: 400, y: 580 }), 'time');
  assert.strictEqual(P.axisAt(g, { x: 400, y: 200 }), null);
  assert.strictEqual(P.axisAt(g, { x: 960, y: 580 }), 'time', 'la esquina inferior derecha gana el eje temporal');
  assert.strictEqual(P.axisAt(g, { x: 1001, y: 100 }), null);
  assert.strictEqual(P.axisAt(null, { x: 0, y: 0 }), null);
  const sinEje = makeGeo({ from: 0, to: 234 });
  sinEje.priceAxis.w = 0;
  assert.strictEqual(P.axisAt(sinEje, { x: 960, y: 200 }), null);
});

test('setPriceScaleMode() fija manual, congela y vuelve a auto (fake chart)', function () {
  const fake = {
    _destroyed: false,
    _priceScaleMode: 'auto',
    _manualScale: null,
    _scale: { min: 90, max: 110 },
    _scaleDirty: false,
    _ticksDirty: false,
    draws: 0,
    emits: 0,
    _ensureScale: function () {},
    _emitPriceScale: function () { this.emits++; },
    requestDraw: function () { this.draws++; }
  };
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call(fake, 'manual', { min: 95, max: 105 }), true);
  assert.strictEqual(fake._priceScaleMode, 'manual');
  assert.deepStrictEqual(fake._manualScale, { min: 95, max: 105 });
  assert.ok(fake._scaleDirty && fake._ticksDirty && fake.draws >= 1 && fake.emits >= 1);
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call(fake, 'manual'), true);
  assert.deepStrictEqual(fake._manualScale, { min: 90, max: 110 }, 'sin rango congela el rango actual');
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call(fake, 'manual', { min: 10, max: 10 }), false, 'rango inválido');
  assert.strictEqual(fake._priceScaleMode, 'manual');
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call(fake, 'auto'), true);
  assert.strictEqual(fake._priceScaleMode, 'auto');
  assert.strictEqual(fake._manualScale, null);
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call(fake, 'bogus'), false);
  assert.strictEqual(Chart.prototype.setPriceScaleMode.call({ _destroyed: true }, 'auto'), false);
});

test('resetScales() vuelve a auto y hace fitContent (fake chart)', function () {
  const fake = {
    _destroyed: false,
    _priceScaleMode: 'manual',
    _manualScale: { min: 1, max: 2 },
    _scaleDirty: false,
    _ticksDirty: false,
    fitted: 0,
    emits: 0,
    draws: 0,
    fitContent: function () { this.fitted++; },
    _emitPriceScale: function () { this.emits++; },
    requestDraw: function () { this.draws++; }
  };
  assert.strictEqual(Chart.prototype.resetScales.call(fake), true);
  assert.strictEqual(fake._priceScaleMode, 'auto');
  assert.strictEqual(fake._manualScale, null);
  assert.strictEqual(fake.fitted, 1, 'resetScales debe hacer fitContent');
  assert.ok(fake.emits >= 1 && fake.draws >= 1);
  assert.strictEqual(Chart.prototype.resetScales.call({ _destroyed: true }), false);
});

test('setData()/setTimeframe() resetean el modo manual (fake chart)', function () {
  const fakeData = {
    _destroyed: false,
    _candles: [],
    _priceScaleMode: 'manual',
    _manualScale: { min: 1, max: 2 },
    _dataState: 'loading',
    _layoutDirty: false,
    _renderFails: 0,
    _scaleDirty: false,
    _ticksDirty: false,
    fitted: 0,
    emits: 0,
    _recomputeDerived: function () {},
    fitContent: function () { this.fitted++; },
    _emitPriceScale: function () { this.emits++; },
    requestDraw: function () {}
  };
  Chart.prototype.setData.call(fakeData, [
    { t: 1733251200, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 },
    { t: 1733254800, o: 1.5, h: 2.5, l: 1, c: 2, v: 1 }
  ]);
  assert.strictEqual(fakeData._priceScaleMode, 'auto', 'setData resetea la escala manual');
  assert.strictEqual(fakeData._manualScale, null);
  assert.ok(fakeData.fitted >= 1 && fakeData.emits >= 1);

  const fakeTf = {
    _destroyed: false,
    _priceScaleMode: 'manual',
    _manualScale: { min: 1, max: 2 },
    _scaleDirty: false,
    _ticksDirty: false,
    _timeframe: '1h',
    _intervalSec: 3600,
    emits: 0,
    _emitPriceScale: function () { this.emits++; },
    requestDraw: function () {}
  };
  Chart.prototype.setTimeframe.call(fakeTf, '4h');
  assert.strictEqual(fakeTf._priceScaleMode, 'auto');
  assert.strictEqual(fakeTf._manualScale, null);
  assert.ok(fakeTf.emits >= 1);
});

test('arrastre del eje de precio aplica escala manual sin iniciar pan (fake chart)', function () {
  const fake = {
    _destroyed: false,
    _priceDrag: { startY: 200, startScale: { min: 90, max: 110 }, anchorPrice: 100, moved: false },
    _priceScaleMode: 'manual',
    _manualScale: { min: 90, max: 110 },
    _scaleDirty: false,
    _ticksDirty: false,
    emits: 0,
    _eventPos: function () { return { x: 960, y: 260 }; },
    _syncCursor: function () {},
    _emitPriceScale: function () { this.emits++; },
    requestDraw: function () {}
  };
  Chart.prototype._handlePointerMove.call(fake, {});
  assert.ok(fake._manualScale && (fake._manualScale.max - fake._manualScale.min) < 20, 'dy>0 comprime verticalmente');
  assert.ok(fake.emits >= 1 && fake._scaleDirty);
  assert.strictEqual(fake._drag, undefined, 'no debe iniciar pan');
  assert.strictEqual(fake._priceDrag.moved, true);
});

test('arrastre del eje temporal aplica zoom sin iniciar pan (fake chart)', function () {
  const fake = {
    _destroyed: false,
    _candles: new Array(900),
    _timeAxisDrag: {
      startX: 100, startView: { from: 100, to: 260 }, startBarSpacing: 5.85,
      anchor: 130, minBarSpacing: 0.1, maxBarSpacing: 50, moved: false
    },
    applied: null,
    _eventPos: function () { return { x: 220, y: 600 }; },
    _syncCursor: function () {},
    _spanCap: function () { return 900; },
    _applyView: function (from, to) { this.applied = { from: from, to: to }; },
    requestDraw: function () {}
  };
  Chart.prototype._handlePointerMove.call(fake, {});
  assert.ok(fake.applied, 'debe aplicar una nueva vista');
  assert.ok((fake.applied.to - fake.applied.from) < 160, 'dx>0 hace zoom horizontal in');
  assert.strictEqual(fake._drag, undefined, 'no debe iniciar pan');
  assert.strictEqual(fake._timeAxisDrag.moved, true);
});

/* ============================================================
 * Resultado
 * ============================================================ */
if (failures.length) {
  console.error('\n' + failures.length + ' prueba(s) fallida(s):');
  failures.forEach(function (f) {
    console.error('\n- ' + f.name);
    console.error(f.err && f.err.stack ? f.err.stack : String(f.err));
  });
  process.exitCode = 1;
} else {
  console.log('\nOK ' + passed + ' pruebas');
}
