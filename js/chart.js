/*!
 * InverTrack · js/chart.js
 * Motor de gráfico de velas sobre canvas: precio + volumen, rejilla, ejes,
 * crosshair, zoom/pan, indicadores superpuestos (EMA/SMA/BB/VWAP), oscilador
 * (RSI/MACD/Estocástico), price lines, línea de último precio, snapshot PNG y
 * geometría exacta compartida con la capa de dibujos.
 * Expone `IV.Chart` (constructor) y `IV.Chart.pure` (lógica pura testeable).
 * Rol: chart-dev · Fecha: 2026-12-03
 * Sin dependencias externas; script clásico apto para file://.
 */
(function (global) {
  'use strict';

  const IV = global.IV || (global.IV = {});
  const U = IV.util || {};

  /* ============================================================
   * 1. Constantes y paletas
   * ============================================================ */

  const DEFAULTS = {
    theme: 'dark',
    showVolume: true,
    rightAxis: 64,
    timeAxis: 28,
    initialBars: 160,
    paneRatio: 0.26
  };

  const MIN_BARS = 20;
  const MAX_BARS = 12000;                /* SPEC §22.2: fitAll hasta 12000 barras */
  const COMPRESSED_BAR_SPACING = 1.6;    /* < 1.6 px/vela => modo comprimido */
  const PANE_RATIO_MIN = 0.12;
  const PANE_RATIO_MAX = 0.5;
  const PANE_DIVIDER_HIT = 5;            /* ±5 px del divisor precio/oscilador */
  const PRICE_DRAG_SENSITIVITY = 180;    /* px por e-fold del zoom vertical (SPEC §26) */
  const TIME_DRAG_SENSITIVITY = 180;     /* px por e-fold del zoom horizontal (SPEC §26) */

  const FALLBACK_COLORS = {
    dark: {
      bg: '#0b0e15', grid: '#1a2030', text: '#9099ad', text2: '#c3cad9',
      up: '#26a69a', down: '#ef5350', crosshair: '#5f6879',
      watermark: 'rgba(255,255,255,0.035)'
    },
    light: {
      bg: '#ffffff', grid: '#eef1f6', text: '#6d7688', text2: '#333b4c',
      up: '#0a9c83', down: '#ef3b48', crosshair: '#a7aebc',
      watermark: 'rgba(15,23,42,0.045)'
    }
  };

  const CSS_CHART_VARS = {
    bg: '--chart-bg',
    grid: '--chart-grid',
    text: '--chart-text',
    text2: '--chart-text-2',
    up: '--chart-up',
    down: '--chart-down',
    crosshair: '--chart-crosshair',
    watermark: '--chart-watermark'
  };

  const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const FONTS = {
    tiny: '10px ' + FONT_FAMILY,
    small: '11px ' + FONT_FAMILY,
    smallBold: '600 11px ' + FONT_FAMILY,
    label: '12px ' + FONT_FAMILY,
    labelBold: '600 12px ' + FONT_FAMILY,
    msg: '14px ' + FONT_FAMILY,
    axis: '11px ' + FONT_FAMILY
  };

  const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  const IND_DEFAULT_COLORS = {
    ema20: '#f5a623',
    ema50: '#4caf50',
    ema200: '#e91e63',
    bb: '#7e57c2',
    vwap: '#00bcd4',
    sma: '#2962ff'
  };
  const IND_PALETTE = ['#f5a623', '#4caf50', '#e91e63', '#7e57c2', '#2962ff', '#00bcd4', '#ff9800', '#8bc34a'];

  const PANE_COLORS = {
    rsi: '#7e57c2',
    macd: '#2962ff',
    signal: '#f5a623',
    stochK: '#2962ff',
    stochD: '#f5a623'
  };

  /* ============================================================
   * 2. Utilidades internas
   * ============================================================ */

  function clamp(v, min, max) { return v < min ? min : v > max ? max : v; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function numOr(v, fallback) { return isNum(v) ? v : fallback; }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function crisp(v) { return Math.round(v) + 0.5; }

  function emit(evt, payload) {
    try {
      if (U && U.bus && typeof U.bus.emit === 'function') U.bus.emit(evt, payload);
    } catch (_) { /* nunca romper por un listener */ }
  }

  function fmtPrice(v) {
    if (!isNum(v)) return '—';
    if (U && U.fmt && typeof U.fmt.price === 'function') {
      try { return U.fmt.price(v); } catch (_) { /* fallback */ }
    }
    return v.toFixed(Math.abs(v) >= 1 ? 2 : 6);
  }

  function fmtPriceFixed(v, decimals) {
    const d = clamp(Math.round(numOr(decimals, 2)), 0, 8);
    if (U && U.fmt && typeof U.fmt.num === 'function') {
      try { return U.fmt.num(v, d); } catch (_) { /* fallback */ }
    }
    return isNum(v) ? v.toFixed(d) : '—';
  }

  function fmtPct(v) {
    if (!isNum(v)) return '—';
    if (U && U.fmt && typeof U.fmt.pct === 'function') {
      try { return U.fmt.pct(v, 2, true); } catch (_) { /* fallback */ }
    }
    return (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawPill(ctx, centerX, centerY, text, font, fill, textColor, minX, maxX) {
    ctx.save();
    ctx.font = font;
    const label = String(text);
    const w = Math.ceil(ctx.measureText(label).width) + 10;
    const h = 16;
    let left = centerX - w / 2;
    if (isNum(minX) && left < minX) left = minX;
    if (isNum(maxX) && left + w > maxX) left = maxX - w;
    const top = Math.round(centerY - h / 2);
    roundRectPath(ctx, left, top, w, h, 3);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, left + w / 2, top + h / 2 + 0.5);
    ctx.restore();
    return w;
  }

  /* Placa translúcida redondeada para la leyenda: usa globalAlpha con el color
   * de fondo del tema, así funciona con cualquier formato de color CSS. */
  function paintPlate(ctx, x, y, w, h, r, bg, border, alpha) {
    if (!(w > 0) || !(h > 0)) return;
    const a = clamp(numOr(alpha, 0.7), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = bg;
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.globalAlpha = clamp(a * 0.75, 0, 1);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  function paintLegendText(ctx, text, x, y, font, color) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(text), x, Math.round(y));
    return ctx.measureText(String(text)).width;
  }

  /* ============================================================
   * 3. Normalización de velas
   * ============================================================ */

  function normalizeCandle(c) {
    if (!c || typeof c !== 'object') return null;
    const t = Number(c.t);
    const o = Number(c.o);
    const h = Number(c.h);
    const l = Number(c.l);
    const cl = Number(c.c);
    if (!isFinite(t) || !isFinite(o) || !isFinite(h) || !isFinite(l) || !isFinite(cl)) return null;
    const hi = Math.max(h, o, cl, l);
    const lo = Math.min(l, o, cl, h);
    const v = Number(c.v);
    return { t: t, o: o, h: hi, l: lo, c: cl, v: isFinite(v) && v > 0 ? v : 0 };
  }

  function normalizeSeries(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const c = normalizeCandle(list[i]);
      if (c) out.push(c);
    }
    if (out.length > 1) {
      let sorted = true;
      for (let i = 1; i < out.length; i++) {
        if (out[i].t < out[i - 1].t) { sorted = false; break; }
      }
      if (!sorted) out.sort(function (a, b) { return a.t - b.t; });
      let w = 1;
      for (let i = 1; i < out.length; i++) {
        if (out[i].t === out[w - 1].t) out[w - 1] = out[i];
        else out[w++] = out[i];
      }
      out.length = w;
    }
    return out;
  }

  /* ============================================================
   * 4. Indicadores (matemática pura, series alineadas por índice)
   *    NaN = valor no disponible. Usamos Float64Array por rendimiento.
   * ============================================================ */

  function smaSeries(values, period) {
    const n = values.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    const p = Math.round(numOr(period, 20));
    if (!(p > 0) || n === 0) return out;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (isNum(v)) { sum += v; count++; }
      if (i >= p) {
        const old = values[i - p];
        if (isNum(old)) { sum -= old; count--; }
      }
      if (i >= p - 1 && count === p) out[i] = sum / p;
    }
    return out;
  }

  function emaSeries(values, period) {
    const n = values.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    const p = Math.round(numOr(period, 20));
    if (!(p > 0) || n === 0) return out;
    const alpha = 2 / (p + 1);
    let prev = NaN;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (!isNum(v)) continue;
      if (!isNum(prev)) {
        sum += v;
        count++;
        if (count === p) {
          prev = sum / p;
          out[i] = prev;
          sum = 0;
          count = 0;
        }
      } else {
        prev = v * alpha + prev * (1 - alpha);
        out[i] = prev;
      }
    }
    return out;
  }

  function bollingerSeries(values, period, mult) {
    const n = values.length;
    const upper = new Float64Array(n);
    const mid = new Float64Array(n);
    const lower = new Float64Array(n);
    upper.fill(NaN);
    mid.fill(NaN);
    lower.fill(NaN);
    const p = Math.round(numOr(period, 20));
    const m = isNum(mult) ? mult : 2;
    if (!(p > 0) || n === 0) return { upper: upper, mid: mid, lower: lower };
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (i >= p) {
        const old = values[i - p];
        if (isNum(old)) { sum -= old; count--; }
      }
      if (isNum(v)) { sum += v; count++; }
      if (i >= p - 1 && count === p) {
        const mean = sum / p;
        let sq = 0;
        for (let k = i - p + 1; k <= i; k++) {
          const d = values[k] - mean;
          sq += d * d;
        }
        const sd = Math.sqrt(sq / p);
        mid[i] = mean;
        upper[i] = mean + m * sd;
        lower[i] = mean - m * sd;
      }
    }
    return { upper: upper, mid: mid, lower: lower };
  }

  function vwapSeries(candles, period) {
    const n = candles.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    if (n === 0) return out;
    const p = period && isNum(period) ? Math.round(period) : 0;
    if (p > 0) {
      let cumPV = 0;
      let cumV = 0;
      for (let i = 0; i < n; i++) {
        const c = candles[i];
        const tp = (c.h + c.l + c.c) / 3;
        const vol = isNum(c.v) ? c.v : 0;
        cumPV += tp * vol;
        cumV += vol;
        if (i >= p) {
          const o = candles[i - p];
          const otp = (o.h + o.l + o.c) / 3;
          const ovol = isNum(o.v) ? o.v : 0;
          cumPV -= otp * ovol;
          cumV -= ovol;
        }
        if (i >= p - 1) out[i] = cumV > 0 ? cumPV / cumV : NaN;
      }
      return out;
    }
    let cumPV = 0;
    let cumV = 0;
    let cumTP = 0;
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const tp = (c.h + c.l + c.c) / 3;
      const vol = isNum(c.v) ? c.v : 0;
      cumPV += tp * vol;
      cumV += vol;
      cumTP += tp;
      out[i] = cumV > 0 ? cumPV / cumV : cumTP / (i + 1);
    }
    return out;
  }

  function rsiSeries(values, period) {
    const n = values.length;
    const out = new Float64Array(n);
    out.fill(NaN);
    const p = Math.round(numOr(period, 14));
    if (!(p > 0) || n <= p) return out;
    let gain = 0;
    let loss = 0;
    for (let i = 1; i <= p; i++) {
      const d = values[i] - values[i - 1];
      if (d > 0) gain += d;
      else loss -= d;
    }
    let avgGain = gain / p;
    let avgLoss = loss / p;
    out[p] = avgLoss === 0 ? 100 : avgGain === 0 ? 0 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = p + 1; i < n; i++) {
      const d = values[i] - values[i - 1];
      const up = d > 0 ? d : 0;
      const dn = d < 0 ? -d : 0;
      avgGain = (avgGain * (p - 1) + up) / p;
      avgLoss = (avgLoss * (p - 1) + dn) / p;
      out[i] = avgLoss === 0 ? 100 : avgGain === 0 ? 0 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function macdSeries(values, fast, slow, signal) {
    const n = values.length;
    const f = Math.round(numOr(fast, 12));
    const s = Math.round(numOr(slow, 26));
    const sigP = Math.round(numOr(signal, 9));
    const fastArr = emaSeries(values, f);
    const slowArr = emaSeries(values, s);
    const macd = new Float64Array(n);
    macd.fill(NaN);
    for (let i = 0; i < n; i++) {
      if (isNum(fastArr[i]) && isNum(slowArr[i])) macd[i] = fastArr[i] - slowArr[i];
    }
    const sig = emaSeries(macd, sigP);
    const hist = new Float64Array(n);
    hist.fill(NaN);
    for (let i = 0; i < n; i++) {
      if (isNum(macd[i]) && isNum(sig[i])) hist[i] = macd[i] - sig[i];
    }
    return { macd: macd, signal: sig, hist: hist };
  }

  function stochSeries(candles, kPeriod, dPeriod, smooth) {
    const n = candles.length;
    const kp = Math.round(numOr(kPeriod, 14));
    const dp = Math.round(numOr(dPeriod, 3));
    const sp = Math.round(numOr(smooth, 3));
    const raw = new Float64Array(n);
    raw.fill(NaN);
    if (n === 0 || !(kp > 0)) return { k: raw, d: new Float64Array(n).fill(NaN) };
    for (let i = kp - 1; i < n; i++) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - kp + 1; j <= i; j++) {
        const c = candles[j];
        if (c.h > hi) hi = c.h;
        if (c.l < lo) lo = c.l;
      }
      raw[i] = hi === lo ? 50 : (candles[i].c - lo) / (hi - lo) * 100;
    }
    const k = smaSeries(raw, sp);
    const d = new Float64Array(n);
    d.fill(NaN);
    if (!(dp > 0)) return { k: k, d: d };
    for (let i = dp - 1; i < n; i++) {
      let sum = 0;
      let count = 0;
      for (let j = i - dp + 1; j <= i; j++) {
        if (isNum(k[j])) { sum += k[j]; count++; }
      }
      if (count === dp) d[i] = sum / dp;
    }
    return { k: k, d: d };
  }

  /* ============================================================
   * 5. Lógica pura de geometría, tiempo, escalas y ticks
   * ============================================================ */

  function xForIndex(g, i) {
    if (!g) return 0;
    const bs = numOr(g.barSpacing, 1);
    const from = numOr(g.visible && g.visible.from, 0);
    return g.plot.x + (i - from + 0.5) * bs;
  }

  function indexForX(g, x) {
    if (!g) return 0;
    const bs = numOr(g.barSpacing, 1);
    const from = numOr(g.visible && g.visible.from, 0);
    if (!(bs > 0)) return from;
    return from + (x - g.plot.x) / bs - 0.5;
  }

  function yForPrice(g, price) {
    if (!g) return 0;
    const range = numOr(g.priceMax, 1) - numOr(g.priceMin, 0);
    if (!(range > 0) || !(g.plot.h > 0)) return g.plot.y + g.plot.h / 2;
    return g.plot.y + (g.priceMax - price) / range * g.plot.h;
  }

  function priceForY(g, y) {
    if (!g) return 0;
    const range = numOr(g.priceMax, 1) - numOr(g.priceMin, 0);
    if (!(range > 0) || !(g.plot.h > 0)) return numOr(g.priceMax, 0);
    return g.priceMax - (y - g.plot.y) / g.plot.h * range;
  }

  function timeAtIndex(candles, intervalSec, index) {
    const n = candles ? candles.length : 0;
    if (!n || !isNum(index)) return null;
    const dt = isNum(intervalSec) && intervalSec > 0 ? intervalSec : 3600;
    if (index <= 0) return candles[0].t + index * dt;
    if (index >= n - 1) return candles[n - 1].t + (index - (n - 1)) * dt;
    const i = Math.floor(index);
    const f = index - i;
    const a = candles[i];
    const b = candles[i + 1];
    const step = b && b.t > a.t ? b.t - a.t : dt;
    return a.t + f * step;
  }

  function indexForTime(candles, intervalSec, t) {
    const n = candles ? candles.length : 0;
    if (!n || !isNum(t)) return null;
    const dt = isNum(intervalSec) && intervalSec > 0 ? intervalSec : 3600;
    if (t <= candles[0].t) return (t - candles[0].t) / dt;
    if (t >= candles[n - 1].t) return (n - 1) + (t - candles[n - 1].t) / dt;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = candles[lo];
    const b = candles[hi];
    const span = b.t - a.t;
    return span > 0 ? lo + (t - a.t) / span : lo;
  }

  /* Índice de la vela cuyo `t` es el más cercano a `time` (búsqueda binaria).
   * Si `time` queda fuera de la serie devuelve el borde (0 o n-1); si no hay
   * velas o `time` no es numérico devuelve -1. En empate exacto gana la vela
   * anterior (la de menor índice). */
  function nearestCandleIndex(candles, t) {
    const n = candles ? candles.length : 0;
    if (!n || !isNum(t)) return -1;
    if (t <= candles[0].t) return 0;
    if (t >= candles[n - 1].t) return n - 1;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].t <= t) lo = mid;
      else hi = mid;
    }
    return (t - candles[lo].t) <= (candles[hi].t - t) ? lo : hi;
  }

  function xForTime(g, candles, intervalSec, t) {
    if (!g) return 0;
    if (!candles || !candles.length) return g.plot.x;
    const idx = indexForTime(candles, intervalSec, t);
    if (!isNum(idx)) return g.plot.x;
    return xForIndex(g, idx);
  }

  function timeForX(g, candles, intervalSec, x) {
    if (!g || !candles || !candles.length) return null;
    const idx = indexForX(g, x);
    return timeAtIndex(candles, intervalSec, idx);
  }

  function barsSpan(view) {
    return Math.max(0, (view ? view.to : 0) - (view ? view.from : 0));
  }

  function fitView(n, initialBars, maxSpan) {
    const cap = clamp(numOr(maxSpan, MAX_BARS), MIN_BARS, MAX_BARS);
    const want = clamp(numOr(initialBars, DEFAULTS.initialBars), MIN_BARS, cap);
    if (!(n > 0)) return { from: 0, to: want };
    const to = n + 1;
    return { from: to - want, to: to };
  }

  function zoomView(view, anchor, factor, minSpan, maxSpan) {
    const base = view || { from: 0, to: 1 };
    const f = numOr(factor, 1);
    const span = Math.max(1e-9, barsSpan(base));
    const minS = Math.max(1, numOr(minSpan, MIN_BARS));
    const maxS = Math.max(minS, numOr(maxSpan, MAX_BARS));
    const newSpan = clamp(span * (f > 0 ? f : 1), minS, maxS);
    const k = (numOr(anchor, 0) - base.from + 0.5) / span;
    const from = numOr(anchor, 0) + 0.5 - k * newSpan;
    return { from: from, to: from + newSpan };
  }

  function panView(view, bars) {
    const base = view || { from: 0, to: 1 };
    const b = numOr(bars, 0);
    return { from: base.from - b, to: base.to - b };
  }

  function clampViewPosition(view, n) {
    const base = view || { from: 0, to: 1 };
    if (!(n > 0)) return { from: base.from, to: base.to };
    const span = Math.max(1e-9, barsSpan(base));
    const minFrom = -span * 0.6;
    const maxFrom = Math.max(minFrom, n - span * 0.4);
    const from = clamp(base.from, minFrom, maxFrom);
    return { from: from, to: from + span };
  }

  /* Vista que deja `index` en el centro horizontal conservando el número de
   * barras visibles de `view` (zoom actual), acotado a [minBars, maxSpan].
   * El índice "centrado" cumple: from + span/2 - 0.5 === index. */
  function centerView(view, index, minBars, maxSpan) {
    const base = view || { from: 0, to: 1 };
    const minS = Math.max(MIN_BARS, numOr(minBars, MIN_BARS));
    const maxS = Math.max(minS, numOr(maxSpan, MAX_BARS));
    const span = clamp(barsSpan(base), minS, maxS);
    const from = numOr(index, 0) + 0.5 - span / 2;
    return { from: from, to: from + span };
  }

  /* Vista para "Todo" (SPEC §22.2): todas las velas cargadas, respetando el
   * mínimo de 20 y el máximo de 12000 barras visibles. Si la serie supera el
   * máximo se muestran las 12000 más recientes. Pura y testeable con node. */
  function fitAllView(n, maxBars) {
    const count = Math.max(0, Math.floor(numOr(n, 0)));
    const cap = Math.max(MIN_BARS, Math.min(MAX_BARS, Math.floor(numOr(maxBars, MAX_BARS))));
    if (!(count > 0)) return { from: 0, to: 0 };
    if (count > cap) return { from: count - cap, to: count };
    return { from: 0, to: Math.max(MIN_BARS, count) };
  }

  /* Proporción del oscilador acotada al rango del contrato (SPEC §22.2). */
  function clampPaneRatio(ratio) {
    return clamp(numOr(Number(ratio), DEFAULTS.paneRatio), PANE_RATIO_MIN, PANE_RATIO_MAX);
  }

  /* Modo comprimido: demasiadas velas por píxel para dibujarlas por separado. */
  function shouldCompress(barSpacing) {
    return isNum(barSpacing) && barSpacing < COMPRESSED_BAR_SPACING;
  }

  /* Agrega velas en "buckets" (uno por columna de píxel aprox.) para el modo
   * comprimido: high/low/close/open y volumen sumado por bucket. Pura. */
  function compressCandles(candles, fromIdx, toIdx, buckets) {
    const n = candles ? candles.length : 0;
    const bc = Math.max(1, Math.floor(numOr(buckets, 1)));
    const high = new Float64Array(bc);
    const low = new Float64Array(bc);
    const close = new Float64Array(bc);
    const open = new Float64Array(bc);
    const volume = new Float64Array(bc);
    high.fill(NaN);
    low.fill(NaN);
    close.fill(NaN);
    open.fill(NaN);
    let a = clamp(Math.floor(numOr(fromIdx, 0)), 0, Math.max(0, n - 1));
    let b = clamp(Math.floor(numOr(toIdx, n - 1)), 0, Math.max(0, n - 1));
    if (!n || b < a) {
      return { high: high, low: low, close: close, open: open, volume: volume, buckets: bc, first: a, last: -1 };
    }
    const count = b - a + 1;
    for (let i = a; i <= b; i++) {
      const c = candles[i];
      if (!c) continue;
      let k = Math.floor((i - a) / count * bc);
      if (k < 0) k = 0;
      else if (k >= bc) k = bc - 1;
      if (!isNum(high[k])) {
        high[k] = c.h;
        low[k] = c.l;
        open[k] = c.o;
      } else {
        if (c.h > high[k]) high[k] = c.h;
        if (c.l < low[k]) low[k] = c.l;
      }
      close[k] = c.c;
      if (c.v > 0) volume[k] += c.v;
    }
    return { high: high, low: low, close: close, open: open, volume: volume, buckets: bc, first: a, last: b };
  }

  /* ============================================================
   * 5.b Escalas ajustables con barras de eje (SPEC §26)
   * ============================================================ */

  /* Valida/normaliza un rango de precio manual. Devuelve null si no es usable
   * (no finito, o min === max); si vienen invertidos los ordena. */
  function clampPriceScale(min, max) {
    let lo = Number(min);
    let hi = Number(max);
    if (!isFinite(lo) || !isFinite(hi) || lo === hi) return null;
    if (lo > hi) { const tmp = lo; lo = hi; hi = tmp; }
    return { min: lo, max: hi };
  }

  /* Escala de precio tras arrastrar la barra del eje vertical `dy` píxeles:
   * estira/comprime verticalmente (dy>0 comprime => zoom in) manteniendo el
   * precio anclado (`anchorPrice`) a la misma altura. Pura y defensiva. */
  function priceScaleForDrag(startScale, anchorPrice, dy) {
    const scale = clampPriceScale(startScale && startScale.min, startScale && startScale.max);
    if (!scale) return null;
    const span = scale.max - scale.min;
    const factor = clamp(Math.exp(-numOr(Number(dy), 0) / PRICE_DRAG_SENSITIVITY), 0.05, 20);
    const anchor = clamp(numOr(Number(anchorPrice), (scale.min + scale.max) / 2), scale.min, scale.max);
    const newSpan = span * factor;
    if (!(newSpan > 0) || !isFinite(newSpan)) return null;
    const newMax = anchor + (scale.max - anchor) * factor;
    const newMin = newMax - newSpan;
    if (!isFinite(newMin) || !isFinite(newMax) || !(newMax > newMin)) return null;
    return { min: newMin, max: newMax };
  }

  /* barSpacing resultante de arrastrar la barra del eje temporal `dx` px.
   * dx>0 separa más las velas (zoom horizontal in). Acotado a [min,max]. */
  function barSpacingForAxisDrag(startBarSpacing, dx, minSpacing, maxSpacing) {
    const start = Math.max(1e-6, numOr(Number(startBarSpacing), 1));
    const lo = Math.max(1e-6, numOr(Number(minSpacing), 1e-6));
    const hi = Math.max(lo, numOr(Number(maxSpacing), 1e6));
    const factor = Math.exp(numOr(Number(dx), 0) / TIME_DRAG_SENSITIVITY);
    let bs = start * factor;
    if (bs === Infinity) bs = hi;
    else if (!(bs > 0)) bs = lo;
    else if (!isFinite(bs)) bs = start;
    return clamp(bs, lo, hi);
  }

  /* Vista temporal resultante del arrastre horizontal del eje, con el índice
   * anclado (misma posición de píxel) y el zoom acotado a [minSpan,maxSpan]. */
  function timeViewForAxisDrag(view, anchor, startBarSpacing, dx, minSpan, maxSpan) {
    const base = view || { from: 0, to: 1 };
    const startBS = Math.max(1e-6, numOr(Number(startBarSpacing), 1));
    const minS = Math.max(1, numOr(Number(minSpan), MIN_BARS));
    const maxS = Math.max(minS, numOr(Number(maxSpan), MAX_BARS));
    const targetBS = barSpacingForAxisDrag(startBS, dx, 1e-6, 1e9);
    const factor = targetBS > 0 ? startBS / targetBS : 1;
    const span = Math.max(1e-9, barsSpan(base));
    const clampedFactor = clamp(factor, minS / span, maxS / span);
    return zoomView(base, anchor, clampedFactor, minS, maxS);
  }

  /* Zona de eje bajo el puntero: 'price' (barra derecha), 'time' (barra
   * inferior) o null. En la esquina inferior derecha gana el eje temporal. */
  function axisAt(g, pos) {
    if (!g || !pos) return null;
    const ta = g.timeAxis;
    if (ta && ta.h > 0 && pos.y >= ta.y && pos.y <= ta.y + ta.h) return 'time';
    const ax = g.priceAxis;
    if (ax && ax.w > 0 && pos.x >= ax.x && pos.x <= ax.x + ax.w && pos.y >= ax.y && pos.y <= ax.y + ax.h) return 'price';
    return null;
  }

  function visibleRangeIndices(view, n) {
    if (!(n > 0)) return { from: 0, to: -1, count: 0 };
    let a = clamp(Math.floor(numOr(view && view.from, 0)), 0, n - 1);
    let b = clamp(Math.ceil(numOr(view && view.to, n)) - 1, 0, n - 1);
    if (b < a) b = a;
    return { from: a, to: b, count: b - a + 1 };
  }

  function buildScale(candles, view, extras) {
    const n = candles ? candles.length : 0;
    if (!n) return { min: 0, max: 1, volMax: 1 };
    const range = visibleRangeIndices(view, n);
    let min = Infinity;
    let max = -Infinity;
    let volMax = 0;
    for (let i = range.from; i <= range.to; i++) {
      const c = candles[i];
      if (!c) continue;
      if (c.l < min) min = c.l;
      if (c.h > max) max = c.h;
      if (c.v > volMax) volMax = c.v;
    }
    if (!isFinite(min) || !isFinite(max)) {
      const last = candles[n - 1];
      min = last.l;
      max = last.h;
    }
    if (extras && extras.length) {
      for (let k = 0; k < extras.length; k++) {
        const arr = extras[k];
        if (!arr || !arr.length) continue;
        for (let i = range.from; i <= range.to; i++) {
          const v = arr[i];
          if (!isNum(v)) continue;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    if (!(min < max)) {
      const pad = Math.abs(min) * 0.01 || 1;
      min -= pad;
      max += pad;
    } else {
      const pad = (max - min) * 0.08;
      min -= pad;
      max += pad;
    }
    return { min: min, max: max, volMax: volMax > 0 ? volMax : 1 };
  }

  function niceStep(raw) {
    if (!isNum(raw) || raw <= 0) return 1;
    const exp = Math.floor(Math.log10(raw));
    const f = raw / Math.pow(10, exp);
    const nice = [1, 2, 2.5, 5, 10];
    let mant = 10;
    for (let i = 0; i < nice.length; i++) {
      if (f <= nice[i] + 1e-9) { mant = nice[i]; break; }
    }
    return mant * Math.pow(10, exp);
  }

  function stepDecimals(step) {
    if (!isNum(step) || step <= 0) return 2;
    let d = Math.max(0, -Math.floor(Math.log10(step) + 1e-12));
    let scaled = step * Math.pow(10, d);
    let guard = 0;
    while (Math.abs(scaled - Math.round(scaled)) > 1e-6 && guard < 8) {
      d++;
      scaled *= 10;
      guard++;
    }
    return Math.min(d, 8);
  }

  function priceTicks(min, max, count) {
    const lo = numOr(min, 0);
    const hi = numOr(max, 1);
    if (!(hi > lo)) return { values: [lo], step: 1, decimals: stepDecimals(1) };
    const target = clamp(Math.round(numOr(count, 6)), 2, 12);
    const step = niceStep((hi - lo) / Math.max(1, target - 1));
    const decimals = stepDecimals(step);
    const values = [];
    const first = Math.ceil(lo / step - 1e-9) * step;
    for (let v = first; v <= hi + step * 1e-6 && values.length < 64; v += step) {
      values.push(Number(v.toFixed(decimals)));
    }
    return { values: values, step: step, decimals: decimals };
  }

  function barStepFor(barSpacing, minPx) {
    const bs = numOr(barSpacing, 1);
    if (!(bs > 0)) return 1;
    const raw = Math.max(1, numOr(minPx, 88) / bs);
    const steps = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 240, 480, 960, 2000, 4000, 8000];
    for (let i = 0; i < steps.length; i++) {
      if (raw <= steps[i]) return steps[i];
    }
    return steps[steps.length - 1];
  }

  function formatTimeLabel(tsSec, tf, isDayStart) {
    if (!isNum(tsSec)) return '';
    const d = new Date(tsSec * 1000);
    if (!isFinite(d.getTime())) return '';
    const m = MONTHS[d.getMonth()] || '';
    if (tf === '1w') return m + ' ' + String(d.getFullYear()).slice(-2);
    if (tf === '1d') return pad2(d.getDate()) + ' ' + m;
    if (isDayStart) return pad2(d.getDate()) + ' ' + m;
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatCrosshairTime(tsSec) {
    if (!isNum(tsSec)) return '';
    const d = new Date(tsSec * 1000);
    if (!isFinite(d.getTime())) return '';
    const m = MONTHS[d.getMonth()] || '';
    return pad2(d.getDate()) + ' ' + m + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* Plan de columnas alineadas (fila O H L C de la leyenda): etiqueta y valor
   * comparten ancho uniforme y dejan una separación fija entre columnas.
   * Función pura y testeable con node. */
  function columnLayout(labelWidths, valueWidths, gap) {
    const n = Math.min(labelWidths ? labelWidths.length : 0, valueWidths ? valueWidths.length : 0);
    const g = Math.max(0, numOr(gap, 12));
    let labelW = 0;
    let valueW = 0;
    for (let i = 0; i < n; i++) {
      labelW = Math.max(labelW, numOr(labelWidths[i], 0));
      valueW = Math.max(valueW, numOr(valueWidths[i], 0));
    }
    const colWidth = labelW + 4 + valueW;
    const offsets = [];
    for (let i = 0; i < n; i++) offsets.push(i * (colWidth + g));
    return {
      columns: n,
      labelWidth: labelW,
      valueWidth: valueW,
      colWidth: colWidth,
      gap: g,
      offsets: offsets,
      totalWidth: n > 0 ? offsets[n - 1] + colWidth : 0
    };
  }

  /* Variación % de una vela respecto al cierre anterior (o a su apertura).
   * Pura y defensiva; usada por la leyenda. */
  function changePctAt(candles, idx) {
    const c = candles && candles[idx];
    if (!c) return null;
    if (idx > 0 && candles[idx - 1] && candles[idx - 1].c) {
      return (c.c - candles[idx - 1].c) / candles[idx - 1].c * 100;
    }
    return c.o ? (c.c - c.o) / c.o * 100 : null;
  }

  /* ============================================================
   * 6. Constructor del gráfico
   * ============================================================ */

  function defaultGeometry() {
    return {
      dpr: 1,
      width: 0,
      height: 0,
      plot: { x: 0, y: 0, w: 0, h: 0 },
      priceAxis: { x: 0, y: 0, w: 0, h: 0 },
      timeAxis: { x: 0, y: 0, w: 0, h: 0 },
      pane: null,
      barSpacing: 1,
      priceMin: 0,
      priceMax: 1,
      paneMin: null,
      paneMax: null,
      visible: { from: 0, to: 1 },
      candles: 0
    };
  }

  function copyGeometry(g) {
    return {
      dpr: g.dpr,
      width: g.width,
      height: g.height,
      plot: { x: g.plot.x, y: g.plot.y, w: g.plot.w, h: g.plot.h },
      priceAxis: { x: g.priceAxis.x, y: g.priceAxis.y, w: g.priceAxis.w, h: g.priceAxis.h },
      timeAxis: { x: g.timeAxis.x, y: g.timeAxis.y, w: g.timeAxis.w, h: g.timeAxis.h },
      pane: g.pane ? { x: g.pane.x, y: g.pane.y, w: g.pane.w, h: g.pane.h } : null,
      barSpacing: g.barSpacing,
      priceMin: g.priceMin,
      priceMax: g.priceMax,
      paneMin: g.paneMin,
      paneMax: g.paneMax,
      visible: { from: g.visible.from, to: g.visible.to },
      candles: g.candles
    };
  }

  function normalizeIndicator(item, index) {
    if (!item || typeof item !== 'object') return null;
    const type = String(item.type || '').toLowerCase();
    if (type !== 'ema' && type !== 'sma' && type !== 'bb' && type !== 'vwap') return null;
    let period = Number(item.period);
    if (type === 'vwap') {
      period = isFinite(period) && period > 0 ? Math.round(period) : null;
    } else {
      period = isFinite(period) && period > 0 ? clamp(Math.round(period), 1, 1000) : 20;
    }
    const mult = isFinite(Number(item.mult)) ? clamp(Number(item.mult), 0.1, 10) : 2;
    let color = typeof item.color === 'string' && item.color ? item.color : '';
    if (!color) color = defaultIndicatorColor(type, period, index);
    return { type: type, period: period, mult: mult, color: color };
  }

  function defaultIndicatorColor(type, period, index) {
    if (type === 'bb') return IND_DEFAULT_COLORS.bb;
    if (type === 'vwap') return IND_DEFAULT_COLORS.vwap;
    if (type === 'ema') {
      if (period === 20) return IND_DEFAULT_COLORS.ema20;
      if (period === 50) return IND_DEFAULT_COLORS.ema50;
      if (period === 200) return IND_DEFAULT_COLORS.ema200;
    }
    if (type === 'sma') {
      if (period === 20) return IND_DEFAULT_COLORS.sma;
    }
    return IND_PALETTE[(index || 0) % IND_PALETTE.length];
  }

  function normalizePane(pane) {
    if (!pane || typeof pane !== 'object') return null;
    const type = String(pane.type || '').toLowerCase();
    if (type === 'rsi') {
      return { type: 'rsi', period: clamp(Math.round(numOr(Number(pane.period), 14)), 2, 200) };
    }
    if (type === 'macd') {
      const fast = clamp(Math.round(numOr(Number(pane.fast), 12)), 2, 100);
      const slow = clamp(Math.round(numOr(Number(pane.slow), 26)), fast + 1, 200);
      const signal = clamp(Math.round(numOr(Number(pane.signal), 9)), 2, 100);
      return { type: 'macd', fast: fast, slow: slow, signal: signal };
    }
    if (type === 'stoch') {
      return {
        type: 'stoch',
        k: clamp(Math.round(numOr(Number(pane.k), 14)), 2, 200),
        d: clamp(Math.round(numOr(Number(pane.d), 3)), 1, 100),
        smooth: clamp(Math.round(numOr(Number(pane.smooth), 3)), 1, 100)
      };
    }
    return null;
  }

  function Chart(container, opts) {
    if (!container || typeof container.appendChild !== 'function') {
      throw new Error('IV.Chart: se requiere un contenedor DOM válido.');
    }
    const o = opts || {};
    this.opts = {
      theme: o.theme === 'light' ? 'light' : 'dark',
      showVolume: o.showVolume !== false,
      rightAxis: clamp(Math.round(numOr(o.rightAxis, DEFAULTS.rightAxis)), 0, 400),
      timeAxis: clamp(Math.round(numOr(o.timeAxis, DEFAULTS.timeAxis)), 0, 120),
      initialBars: clamp(Math.round(numOr(o.initialBars, DEFAULTS.initialBars)), MIN_BARS, MAX_BARS),
      paneRatio: clamp(numOr(o.paneRatio, DEFAULTS.paneRatio), PANE_RATIO_MIN, PANE_RATIO_MAX)
    };
    this.container = container;
    this.el = null;
    this.layers = { price: null, draw: null };
    this.theme = this.opts.theme;
    this._colors = this._readColors();
    this._candles = [];
    this._closes = new Float64Array(0);
    this._dataState = 'loading';
    this._symbol = null;
    this._symbolLabel = '';
    this._timeframe = '1h';
    this._intervalSec = 3600;
    this._indicators = [];
    this._overlays = [];
    this._pane = null;
    this._paneSeries = null;
    this._paneScale = { min: 0, max: 100 };
    this._priceLines = [];
    this._priceScaleMode = 'auto';
    this._manualScale = null;
    this._view = { from: 0, to: this.opts.initialBars };
    this._scale = { min: 0, max: 1 };
    this._volMax = 1;
    this._w = 0;
    this._h = 0;
    this._dpr = 1;
    this._rightAxis = this.opts.rightAxis;
    this._plotW = 0;
    this._geo = null;
    this._priceTicks = { values: [], step: 1, decimals: 2 };
    this._timeTicks = [];
    this._layoutDirty = true;
    this._viewDirty = true;
    this._scaleDirty = true;
    this._ticksDirty = true;
    this._raf = 0;
    this._destroyed = false;
    this._renderFails = 0;
    this._drag = null;
    this._paneDrag = null;
    this._paneHover = false;
    this._paneRatioTimer = 0;
    this._priceDrag = null;
    this._timeAxisDrag = null;
    this._priceAxisHover = false;
    this._timeAxisHover = false;
    this._priceScaleEmitTimer = 0;
    this._suppressClick = false;
    this._suppressTimer = 0;
    this._cursor = '';
    this._crosshair = {
      inside: false, x: 0, y: 0, index: null, time: null,
      price: null, candle: null, snapX: 0, insidePrice: false
    };
    this._listeners = [];
    this._ro = null;
    this._onWindowResize = null;
    this._offSymbol = null;
    this._buildDom();
    this._bindEvents();
    this.resize();
    this.fitContent();
    this.requestDraw();
  }

  /* ============================================================
   * 7. DOM, tamaño, tema y destrucción
   * ============================================================ */

  Chart.prototype._readColors = function () {
    const base = FALLBACK_COLORS[this.theme === 'light' ? 'light' : 'dark'];
    const out = {};
    let cs = null;
    try {
      const doc = global.document;
      if (doc && doc.documentElement && typeof global.getComputedStyle === 'function') {
        cs = global.getComputedStyle(doc.documentElement);
      }
    } catch (_) { cs = null; }
    const keys = Object.keys(CSS_CHART_VARS);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      let val = '';
      if (cs && typeof cs.getPropertyValue === 'function') {
        try { val = String(cs.getPropertyValue(CSS_CHART_VARS[key]) || '').trim(); } catch (_) { val = ''; }
      }
      out[key] = val || base[key];
    }
    return out;
  };

  Chart.prototype._buildDom = function () {
    const doc = global.document;
    if (!doc) throw new Error('IV.Chart: no hay document disponible.');
    try {
      const cs = typeof global.getComputedStyle === 'function' ? global.getComputedStyle(this.container) : null;
      if (!cs || cs.position === 'static' || !cs.position) {
        this.container.style.position = 'relative';
      }
    } catch (_) { /* contenedor sin estilo calculable */ }

    const root = doc.createElement('div');
    root.className = 'chart-engine';
    const rs = root.style;
    rs.position = 'absolute';
    rs.top = '0';
    rs.left = '0';
    rs.right = '0';
    rs.bottom = '0';
    rs.overflow = 'hidden';
    rs.touchAction = 'none';
    rs.userSelect = 'none';
    rs.webkitUserSelect = 'none';
    rs.cursor = 'crosshair';
    rs.zIndex = '1';

    const price = doc.createElement('canvas');
    price.className = 'chart-canvas';
    const ps = price.style;
    ps.position = 'absolute';
    ps.top = '0';
    ps.left = '0';
    ps.display = 'block';
    ps.pointerEvents = 'none';
    ps.zIndex = '1';

    const draw = doc.createElement('canvas');
    draw.className = 'draw-canvas';
    const ds = draw.style;
    ds.position = 'absolute';
    ds.top = '0';
    ds.left = '0';
    ds.display = 'block';
    ds.pointerEvents = 'auto';
    ds.zIndex = '2';

    root.appendChild(price);
    root.appendChild(draw);
    this.container.appendChild(root);

    this.el = root;
    this._canvas = price;
    this._drawCanvas = draw;
    this.layers.price = price;
    this.layers.draw = draw;
    try { this._ctx = price.getContext('2d'); } catch (_) { this._ctx = null; }
    try { this._dctx = draw.getContext('2d'); } catch (_) { this._dctx = null; }
    this._sizeCanvases(0, 0);
  };

  Chart.prototype._sizeCanvases = function (w, h) {
    const dpr = this._dpr || 1;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    const list = [this._canvas, this._drawCanvas];
    for (let i = 0; i < list.length; i++) {
      const cv = list[i];
      if (!cv) continue;
      if (cv.width !== pw) cv.width = pw;
      if (cv.height !== ph) cv.height = ph;
      cv.style.width = Math.max(0, w) + 'px';
      cv.style.height = Math.max(0, h) + 'px';
    }
  };

  Chart.prototype.resize = function () {
    if (this._destroyed) return { width: 0, height: 0 };
    let w = 0;
    let h = 0;
    try {
      const rect = this.container.getBoundingClientRect ? this.container.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0) { w = rect.width; h = rect.height; }
      else { w = this.container.clientWidth || 0; h = this.container.clientHeight || 0; }
    } catch (_) { w = 0; h = 0; }
    w = Math.max(0, Math.round(w));
    h = Math.max(0, Math.round(h));
    let dpr = 1;
    try { dpr = Math.max(1, Math.min(4, global.devicePixelRatio || 1)); } catch (_) { dpr = 1; }
    const changed = w !== this._w || h !== this._h || dpr !== this._dpr;
    this._w = w;
    this._h = h;
    this._dpr = dpr;
    this._rightAxis = w > 0 ? Math.min(this.opts.rightAxis, Math.max(0, w - 20)) : this.opts.rightAxis;
    this._plotW = Math.max(0, w - this._rightAxis);
    try { this._sizeCanvases(w, h); } catch (_) { /* canvas no disponible */ }
    this._colors = this._readColors();
    this._layoutDirty = true;
    this._scaleDirty = true;
    this._ticksDirty = true;
    this._capViewSpan();
    if (changed) emit('chart:resize', { width: w, height: h, dpr: dpr });
    this._emitVisible();
    this.requestDraw();
    return { width: w, height: h, dpr: dpr };
  };

  Chart.prototype._bindEvents = function () {
    const self = this;
    function on(target, type, fn, options) {
      if (!target || typeof target.addEventListener !== 'function') return;
      const bound = fn.bind(self);
      target.addEventListener(type, bound, options || false);
      self._listeners.push({ target: target, type: type, fn: bound, options: options || false });
    }
    on(this.container, 'pointerdown', this._handlePointerDown);
    on(this.container, 'pointermove', this._handlePointerMove);
    on(this.container, 'pointerup', this._handlePointerUp);
    on(this.container, 'pointercancel', this._handlePointerCancel);
    on(this.container, 'pointerleave', this._handlePointerLeave);
    on(this.container, 'wheel', this._handleWheel, { passive: false });
    on(this.container, 'click', this._handleClick);
    on(this.container, 'dblclick', this._handleDblClick);
    on(this.container, 'contextmenu', this._handleContextMenu);
    on(global, 'pointerup', this._handlePointerUp);
    on(global, 'pointercancel', this._handlePointerCancel);

    try {
      if (typeof global.addEventListener === 'function' && global !== this.container) {
        const debounced = (U && typeof U.debounce === 'function')
          ? U.debounce(function () { self.resize(); }, 80)
          : function () { self.resize(); };
        global.addEventListener('resize', debounced);
        this._onWindowResize = debounced;
        this._listeners.push({ target: global, type: 'resize', fn: debounced, options: false });
      }
    } catch (_) { this._onWindowResize = null; }

    try {
      if (typeof global.ResizeObserver === 'function') {
        this._ro = new global.ResizeObserver(function () { self.resize(); });
        this._ro.observe(this.container);
      }
    } catch (_) { this._ro = null; }

    if (U && U.bus && typeof U.bus.on === 'function') {
      try {
        this._offSymbol = U.bus.on('app:symbol', function (payload) {
          try {
            if (!payload) return;
            if (payload.spec) self._symbol = payload.spec;
            const label = payload.spec ? (payload.spec.label || payload.spec.id) : payload.symbolId;
            if (label) self._symbolLabel = String(label);
            if (payload.interval) self.setTimeframe(payload.interval);
            self.requestDraw();
          } catch (_) { /* nunca romper por un evento */ }
        });
      } catch (_) { this._offSymbol = null; }
    }
  };

  Chart.prototype._unbindEvents = function () {
    for (let i = 0; i < this._listeners.length; i++) {
      const L = this._listeners[i];
      try { L.target.removeEventListener(L.type, L.fn, L.options); } catch (_) { /* ignore */ }
    }
    this._listeners.length = 0;
    if (this._onWindowResize) {
      try { global.removeEventListener('resize', this._onWindowResize); } catch (_) { /* ignore */ }
      if (typeof this._onWindowResize.cancel === 'function') this._onWindowResize.cancel();
      this._onWindowResize = null;
    }
    if (this._ro) {
      try { this._ro.disconnect(); } catch (_) { /* ignore */ }
      this._ro = null;
    }
    if (this._offSymbol) {
      try { this._offSymbol(); } catch (_) { /* ignore */ }
      this._offSymbol = null;
    }
  };

  Chart.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._raf && typeof global.cancelAnimationFrame === 'function') {
      try { global.cancelAnimationFrame(this._raf); } catch (_) { /* ignore */ }
    }
    this._raf = 0;
    if (this._suppressTimer) {
      try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
      this._suppressTimer = 0;
    }
    if (this._paneRatioTimer) {
      try { clearTimeout(this._paneRatioTimer); } catch (_) { /* ignore */ }
      this._paneRatioTimer = 0;
    }
    if (this._priceScaleEmitTimer) {
      try { clearTimeout(this._priceScaleEmitTimer); } catch (_) { /* ignore */ }
      this._priceScaleEmitTimer = 0;
    }
    this._paneDrag = null;
    this._paneHover = false;
    this._priceDrag = null;
    this._timeAxisDrag = null;
    this._priceAxisHover = false;
    this._timeAxisHover = false;
    this._unbindEvents();
    if (this.el && this.el.parentNode) {
      try { this.el.parentNode.removeChild(this.el); } catch (_) { /* ignore */ }
    }
    this.el = null;
    this._canvas = null;
    this._drawCanvas = null;
    this._ctx = null;
    this._dctx = null;
    this.layers.price = null;
    this.layers.draw = null;
    this._candles = [];
    this._closes = new Float64Array(0);
    this._overlays = [];
    this._paneSeries = null;
    this._geo = null;
    this._drag = null;
  };

  /* ============================================================
   * 8. API de datos y configuración
   * ============================================================ */

  Chart.prototype._recomputeDerived = function () {
    const n = this._candles.length;
    const closes = new Float64Array(n);
    for (let i = 0; i < n; i++) closes[i] = this._candles[i].c;
    this._closes = closes;
    this._computeOverlays();
    this._computePane();
    this._scaleDirty = true;
    this._ticksDirty = true;
  };

  Chart.prototype.setData = function (candles, options) {
    if (this._destroyed) return;
    const o = options || {};
    const reset = o.resetView !== false;
    /* SPEC §26: el rango manual de precio se resetea al cambiar datos/símbolo/intervalo. */
    const wasManualScale = this._priceScaleMode === 'manual';
    if (wasManualScale) {
      this._priceScaleMode = 'auto';
      this._manualScale = null;
      this._scaleDirty = true;
    }
    const prevN = this._candles.length;
    this._candles = normalizeSeries(candles);
    const n = this._candles.length;
    this._dataState = n ? 'ready' : 'empty';
    this._recomputeDerived();
    this._layoutDirty = true;
    this._renderFails = 0;
    if (reset || prevN === 0 || n === 0) {
      this.fitContent();
      if (wasManualScale) this._emitPriceScale(true);
      return;
    }
    const growth = n - prevN;
    if (growth > 0 && this._view.to >= prevN - 0.5) {
      this._applyView(this._view.from + growth, this._view.to + growth);
    } else {
      this._capViewSpan();
      this._viewDirty = true;
      this._ticksDirty = true;
      this._scaleDirty = true;
      this._emitVisible();
      this.requestDraw();
    }
    if (wasManualScale) this._emitPriceScale(true);
  };

  Chart.prototype.updateLast = function (candle) {
    if (this._destroyed) return;
    const c = normalizeCandle(candle);
    if (!c) return;
    const n = this._candles.length;
    if (!n) {
      this.setData([candle], { resetView: false });
      return;
    }
    const last = this._candles[n - 1];
    if (c.t === last.t) {
      this._candles[n - 1] = c;
    } else if (c.t > last.t) {
      this._candles.push(c);
      if (this._view.to >= n - 0.5) this._applyView(this._view.from + 1, this._view.to + 1);
    } else {
      return;
    }
    this._dataState = 'ready';
    this._recomputeDerived();
    this._scaleDirty = true;
    this._ticksDirty = true;
    this.requestDraw();
  };

  Chart.prototype.setTimeframe = function (tf) {
    if (this._destroyed) return;
    /* SPEC §26: cambiar de marco temporal resetea la escala manual de precio. */
    const wasManualScale = this._priceScaleMode === 'manual';
    if (wasManualScale) {
      this._priceScaleMode = 'auto';
      this._manualScale = null;
      this._scaleDirty = true;
    }
    const next = typeof tf === 'string' && tf ? tf : '1h';
    this._timeframe = next;
    let ms = 3600000;
    if (U && typeof U.intervalMs === 'function') {
      try { ms = numOr(U.intervalMs(next), 3600000); } catch (_) { ms = 3600000; }
    }
    this._intervalSec = ms / 1000;
    this._ticksDirty = true;
    if (wasManualScale) this._emitPriceScale(true);
    this.requestDraw();
  };

  Chart.prototype.setIndicators = function (list) {
    if (this._destroyed) return;
    const arr = Array.isArray(list) ? list : [];
    const out = [];
    for (let i = 0; i < arr.length && out.length < 12; i++) {
      const spec = normalizeIndicator(arr[i], out.length);
      if (spec) out.push(spec);
    }
    this._indicators = out;
    this._computeOverlays();
    this._scaleDirty = true;
    this._ticksDirty = true;
    this.requestDraw();
  };

  Chart.prototype.setPane = function (pane) {
    if (this._destroyed) return;
    this._pane = normalizePane(pane);
    this._computePane();
    this._layoutDirty = true;
    this._scaleDirty = true;
    this._ticksDirty = true;
    this._capViewSpan();
    this.requestDraw();
  };

  /* SPEC §22.2: fija la proporción del oscilador (clamp 0.12–0.5), recalcula
   * la geometría, repinta y emite chart:paneRatio. */
  Chart.prototype.setPaneRatio = function (ratio) {
    if (this._destroyed) return false;
    const value = Number(ratio);
    if (!isFinite(value)) return false;
    const next = clamp(value, PANE_RATIO_MIN, PANE_RATIO_MAX);
    if (next === this.opts.paneRatio) return true;
    this._applyPaneRatio(next);
    this._emitPaneRatio(true);
    return true;
  };

  Chart.prototype._applyPaneRatio = function (ratio) {
    const value = Number(ratio);
    if (!isFinite(value)) return false;
    const next = clamp(value, PANE_RATIO_MIN, PANE_RATIO_MAX);
    if (Math.abs(next - this.opts.paneRatio) < 1e-6) return false;
    this.opts.paneRatio = next;
    this._layoutDirty = true;
    this._scaleDirty = true;
    this._ticksDirty = true;
    this.requestDraw();
    return true;
  };

  /* Emisión de chart:paneRatio. Durante el arrastre se limita a ~8/s para no
   * saturar a los listeners; al soltar se fuerza el valor final. */
  Chart.prototype._emitPaneRatio = function (force) {
    if (!force) {
      if (this._paneRatioTimer) return;
      const self = this;
      this._paneRatioTimer = setTimeout(function () {
        self._paneRatioTimer = 0;
      }, 120);
    }
    emit('chart:paneRatio', { ratio: this.opts.paneRatio });
  };

  /* ============================================================
   * 8.b Escalas ajustables con barras de eje (SPEC §26)
   * ============================================================ */

  /* Fija la escala vertical: 'auto' (autoscale) o 'manual' con {min,max}.
   * En manual sin rango se congela el rango actual. Emite chart:priceScale. */
  Chart.prototype.setPriceScaleMode = function (mode, range) {
    if (this._destroyed) return false;
    const nextMode = mode === 'manual' ? 'manual' : mode === 'auto' ? 'auto' : null;
    if (!nextMode) return false;
    if (nextMode === 'manual') {
      this._ensureScale();
      let next = null;
      if (range && typeof range === 'object') {
        next = clampPriceScale(range.min, range.max);
        if (!next) return false;
      } else {
        next = clampPriceScale(this._scale.min, this._scale.max);
      }
      if (!next) return false;
      this._manualScale = next;
      this._priceScaleMode = 'manual';
    } else {
      this._priceScaleMode = 'auto';
      this._manualScale = null;
    }
    this._scaleDirty = true;
    this._ticksDirty = true;
    this.requestDraw();
    this._emitPriceScale(true);
    return true;
  };

  /* SPEC §26: resetea ambas escalas (autoscale de precio + fitContent). */
  Chart.prototype.resetScales = function () {
    if (this._destroyed) return false;
    this._priceScaleMode = 'auto';
    this._manualScale = null;
    this._scaleDirty = true;
    this._ticksDirty = true;
    this.fitContent();
    this._emitPriceScale(true);
    this.requestDraw();
    return true;
  };

  /* Emite chart:priceScale {mode,min,max}. Durante el arrastre se limita a
   * ~8/s; al soltar se fuerza el valor final. */
  Chart.prototype._emitPriceScale = function (force) {
    if (!force) {
      if (this._priceScaleEmitTimer) return;
      const self = this;
      this._priceScaleEmitTimer = setTimeout(function () {
        self._priceScaleEmitTimer = 0;
      }, 120);
    }
    this._ensureScale();
    emit('chart:priceScale', {
      mode: this._priceScaleMode,
      min: this._scale.min,
      max: this._scale.max
    });
  };

  /* Arranca el arrastre de la barra del eje de precio (escala vertical). */
  Chart.prototype._beginPriceDrag = function (e, pos, g) {
    this._ensureScale();
    /* El modo manual solo se fija cuando el arrastre supera el umbral: un clic
     * simple en el eje no debe congelar la autoescala. */
    this._priceDrag = {
      id: e.pointerId,
      startY: pos.y,
      startScale: { min: this._scale.min, max: this._scale.max },
      anchorPrice: priceForY(g, pos.y),
      moved: false
    };
    this._hideCrosshair(true);
    try {
      if (this.container.setPointerCapture && e.pointerId !== undefined) {
        this.container.setPointerCapture(e.pointerId);
      }
    } catch (_) { /* sin captura */ }
    try { e.preventDefault(); } catch (_) { /* ignore */ }
    this._suppressClick = false;
    if (this._suppressTimer) {
      try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
      this._suppressTimer = 0;
    }
    this._setCursor('ns-resize');
  };

  /* Arranca el arrastre de la barra del eje temporal (zoom horizontal). */
  Chart.prototype._beginTimeAxisDrag = function (e, pos, g) {
    const cap = this._spanCap();
    const plotW = Math.max(1, g.plot.w);
    this._timeAxisDrag = {
      id: e.pointerId,
      startX: pos.x,
      startView: { from: this._view.from, to: this._view.to },
      startBarSpacing: g.barSpacing,
      anchor: clamp(indexForX(g, pos.x), g.visible.from, Math.max(g.visible.from, g.visible.to - 1)),
      minBarSpacing: plotW / Math.max(MIN_BARS, cap),
      maxBarSpacing: plotW / MIN_BARS,
      moved: false
    };
    this._hideCrosshair(true);
    try {
      if (this.container.setPointerCapture && e.pointerId !== undefined) {
        this.container.setPointerCapture(e.pointerId);
      }
    } catch (_) { /* sin captura */ }
    try { e.preventDefault(); } catch (_) { /* ignore */ }
    this._suppressClick = false;
    if (this._suppressTimer) {
      try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
      this._suppressTimer = 0;
    }
    this._setCursor('ew-resize');
  };

  Chart.prototype.setPriceLines = function (lines) {
    if (this._destroyed) return;
    const arr = Array.isArray(lines) ? lines : [];
    const out = [];
    for (let i = 0; i < arr.length && out.length < 200; i++) {
      const item = arr[i];
      if (!item) continue;
      const price = Number(item.price);
      if (!isFinite(price)) continue;
      const style = item.style === 'dashed' || item.style === 'dotted' ? item.style : 'solid';
      out.push({
        price: price,
        color: typeof item.color === 'string' && item.color ? item.color : '#2962ff',
        label: item.label == null ? '' : String(item.label),
        style: style
      });
    }
    this._priceLines = out;
    this.requestDraw();
  };

  Chart.prototype.setTheme = function (theme) {
    if (this._destroyed) return;
    this.theme = theme === 'light' ? 'light' : 'dark';
    this.opts.theme = this.theme;
    this._colors = this._readColors();
    this.requestDraw();
  };

  /* Método extra (no listado en el SPEC, aditivo): fija la etiqueta del símbolo
   * mostrada en la leyenda/marca de agua. También se actualiza al escuchar
   * `app:symbol` en el bus. */
  Chart.prototype.setSymbol = function (spec) {
    if (this._destroyed) return;
    if (typeof spec === 'string') {
      this._symbolLabel = spec;
    } else if (spec && typeof spec === 'object') {
      this._symbol = spec;
      this._symbolLabel = String(spec.label || spec.id || '');
    }
    this.requestDraw();
  };

  /* ============================================================
   * 9. Escalas, ticks y geometría
   * ============================================================ */

  Chart.prototype._spanCap = function () {
    /* SPEC §22.2: hasta 12000 barras visibles. Con barSpacing < 1.6 px el modo
     * comprimido sustituye a las velas, por lo que el tope ya no se recorta al
     * ancho del área (ese recorte impedía fitAll en series largas). */
    const n = this._candles.length;
    return Math.max(MIN_BARS, Math.min(MAX_BARS, n > 0 ? n : MAX_BARS));
  };

  Chart.prototype._capViewSpan = function () {
    const n = this._candles.length;
    const cap = this._spanCap();
    let from = this._view.from;
    let to = this._view.to;
    let span = to - from;
    if (!(span > 0)) {
      span = Math.min(this.opts.initialBars, cap);
      from = (n > 0 ? n + 1 : 0) - span;
      to = from + span;
    }
    if (span > cap) {
      to = from + cap;
      span = cap;
    }
    if (from !== this._view.from || to !== this._view.to) {
      this._view.from = from;
      this._view.to = to;
      this._viewDirty = true;
      this._ticksDirty = true;
      this._scaleDirty = true;
    }
  };

  Chart.prototype._ensureScale = function () {
    if (!this._scaleDirty) return;
    this._scaleDirty = false;
    /* NOTA: las price lines (alertas) no intervienen en la autoescala para que
     * una alerta lejana no aplaste la vista de las velas. */
    const extras = [];
    for (let k = 0; k < this._overlays.length; k++) {
      const ov = this._overlays[k];
      if (ov.type === 'bb') {
        extras.push(ov.upper);
        extras.push(ov.lower);
      } else if (ov.values) {
        extras.push(ov.values);
      }
    }
    const s = buildScale(this._candles, this._view, extras);
    const manual = this._priceScaleMode === 'manual'
      ? clampPriceScale(this._manualScale && this._manualScale.min, this._manualScale && this._manualScale.max)
      : null;
    if (manual) {
      this._scale.min = manual.min;
      this._scale.max = manual.max;
    } else {
      if (this._priceScaleMode === 'manual') {
        this._priceScaleMode = 'auto';
        this._manualScale = null;
      }
      this._scale.min = s.min;
      this._scale.max = s.max;
    }
    this._volMax = s.volMax;
    this._ensurePaneScale();
    this._ticksDirty = true;
  };

  Chart.prototype._ensurePaneScale = function () {
    const series = this._paneSeries;
    if (!this._pane || !series) {
      this._paneScale = { min: 0, max: 100 };
      return;
    }
    if (series.type !== 'macd') {
      this._paneScale = { min: 0, max: 100 };
      return;
    }
    const n = this._candles.length;
    const range = visibleRangeIndices(this._view, n);
    let min = Infinity;
    let max = -Infinity;
    const arrays = [series.macd, series.signalLine, series.hist];
    for (let k = 0; k < arrays.length; k++) {
      const arr = arrays[k];
      if (!arr) continue;
      for (let i = range.from; i <= range.to; i++) {
        const v = arr[i];
        if (!isNum(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!isFinite(min) || !isFinite(max)) { min = -1; max = 1; }
    if (min > 0) min = 0;
    if (max < 0) max = 0;
    if (!(min < max)) { min -= 1; max += 1; }
    const pad = (max - min) * 0.15;
    this._paneScale = { min: min - pad, max: max + pad };
  };

  Chart.prototype._computeOverlays = function () {
    const specs = this._indicators;
    const out = [];
    for (let k = 0; k < specs.length; k++) {
      const spec = specs[k];
      if (spec.type === 'ema') {
        const values = emaSeries(this._closes, spec.period);
        out.push({ type: 'ema', period: spec.period, color: spec.color, width: 1.5, values: values, label: 'EMA' + spec.period });
      } else if (spec.type === 'sma') {
        const values = smaSeries(this._closes, spec.period);
        out.push({ type: 'sma', period: spec.period, color: spec.color, width: 1.5, values: values, label: 'SMA' + spec.period });
      } else if (spec.type === 'bb') {
        const bb = bollingerSeries(this._closes, spec.period, spec.mult);
        out.push({
          type: 'bb', period: spec.period, mult: spec.mult, color: spec.color,
          upper: bb.upper, mid: bb.mid, lower: bb.lower,
          label: 'BB' + spec.period + ' ' + spec.mult
        });
      } else if (spec.type === 'vwap') {
        /* EXTENSIÓN: `period` opcional; el contrato del SPEC no lo incluye,
         * pero si llega se usa VWAP rodante en lugar del anclado a la serie. */
        const values = vwapSeries(this._candles, spec.period);
        out.push({
          type: 'vwap', period: spec.period, color: spec.color, width: 1.5,
          values: values, label: 'VWAP' + (spec.period ? spec.period : '')
        });
      }
    }
    this._overlays = out;
  };

  Chart.prototype._computePane = function () {
    const pane = this._pane;
    if (!pane) {
      this._paneSeries = null;
      this._paneScale = { min: 0, max: 100 };
      return;
    }
    if (pane.type === 'rsi') {
      this._paneSeries = {
        type: 'rsi',
        period: pane.period,
        values: rsiSeries(this._closes, pane.period),
        color: PANE_COLORS.rsi,
        label: 'RSI ' + pane.period
      };
      this._paneScale = { min: 0, max: 100 };
    } else if (pane.type === 'macd') {
      const m = macdSeries(this._closes, pane.fast, pane.slow, pane.signal);
      this._paneSeries = {
        type: 'macd',
        fast: pane.fast, slow: pane.slow, signal: pane.signal,
        macd: m.macd, signalLine: m.signal, hist: m.hist,
        color: PANE_COLORS.macd,
        label: 'MACD ' + pane.fast + ' ' + pane.slow + ' ' + pane.signal
      };
      this._paneScale = { min: -1, max: 1 };
    } else if (pane.type === 'stoch') {
      const s = stochSeries(this._candles, pane.k, pane.d, pane.smooth);
      this._paneSeries = {
        type: 'stoch',
        k: pane.k, d: pane.d, smooth: pane.smooth,
        kLine: s.k, dLine: s.d,
        color: PANE_COLORS.stochK,
        label: 'Estocástico ' + pane.k + ' ' + pane.d
      };
      this._paneScale = { min: 0, max: 100 };
    }
  };

  Chart.prototype._computeGeometry = function () {
    const W = this._w;
    const H = this._h;
    const dpr = this._dpr || 1;
    const ta = Math.max(0, Math.min(this.opts.timeAxis, H));
    const usableH = Math.max(0, H - ta);
    const hasPane = !!this._pane;
    let paneH = 0;
    if (hasPane) {
      paneH = Math.round(usableH * this.opts.paneRatio);
      const minPriceH = Math.min(120, usableH * 0.35);
      if (paneH > usableH - minPriceH) paneH = Math.max(0, Math.floor(usableH - minPriceH));
    }
    const priceH = Math.max(0, usableH - paneH);
    const ra = numOr(this._rightAxis, this.opts.rightAxis);
    const plotW = Math.max(0, W - ra);
    const span = Math.max(1e-9, this._view.to - this._view.from);
    const barSpacing = plotW > 0 ? plotW / span : 1;
    const geo = {
      dpr: dpr,
      width: W,
      height: H,
      plot: { x: 0, y: 0, w: plotW, h: priceH },
      priceAxis: { x: plotW, y: 0, w: Math.max(0, W - plotW), h: usableH },
      timeAxis: { x: 0, y: usableH, w: W, h: ta },
      pane: hasPane ? { x: 0, y: priceH, w: plotW, h: paneH } : null,
      barSpacing: barSpacing,
      priceMin: this._scale.min,
      priceMax: this._scale.max,
      paneMin: hasPane ? this._paneScale.min : null,
      paneMax: hasPane ? this._paneScale.max : null,
      visible: { from: this._view.from, to: this._view.to },
      candles: this._candles.length
    };
    return geo;
  };

  Chart.prototype._syncGeometry = function () {
    this._ensureScale();
    const paneMin = this._pane ? this._paneScale.min : null;
    const paneMax = this._pane ? this._paneScale.max : null;
    const geo = this._geo;
    const stale = !geo ||
      this._layoutDirty ||
      this._viewDirty ||
      geo.priceMin !== this._scale.min ||
      geo.priceMax !== this._scale.max ||
      geo.paneMin !== paneMin ||
      geo.paneMax !== paneMax;
    if (stale) {
      this._geo = this._computeGeometry();
      this._layoutDirty = false;
      this._viewDirty = false;
    }
    return this._geo;
  };

  Chart.prototype._ensureTicks = function () {
    if (!this._ticksDirty) return;
    this._ticksDirty = false;
    const g = this._syncGeometry();
    const target = clamp(Math.round(g.plot.h / 58), 5, 7);
    this._priceTicks = priceTicks(this._scale.min, this._scale.max, target);
    const list = [];
    const n = this._candles.length;
    if (n && g.plot.w > 0) {
      const step = barStepFor(g.barSpacing, 88);
      const tf = this._timeframe;
      const first = Math.max(0, Math.ceil(g.visible.from / step) * step);
      const last = Math.min(n - 1, Math.ceil(g.visible.to));
      let prevDay = -1;
      for (let i = first; i <= last; i += step) {
        const c = this._candles[i];
        if (!c) continue;
        const x = xForIndex(g, i);
        if (x < g.plot.x + 1 || x > g.plot.x + g.plot.w - 1) continue;
        const d = new Date(c.t * 1000);
        const dayKey = d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
        let label;
        if (tf === '1d' || tf === '1w') label = formatTimeLabel(c.t, tf, false);
        else label = formatTimeLabel(c.t, tf, dayKey !== prevDay);
        list.push({ i: i, x: x, t: c.t, label: label });
        prevDay = dayKey;
      }
    }
    this._timeTicks = list;
  };

  Chart.prototype.geometry = function () {
    if (this._destroyed) return defaultGeometry();
    this._ensureScale();
    return copyGeometry(this._syncGeometry());
  };

  Chart.prototype._geoOrZero = function () {
    if (this._destroyed) return defaultGeometry();
    this._ensureScale();
    return this._syncGeometry();
  };

  Chart.prototype.xForIndex = function (i) {
    return xForIndex(this._geoOrZero(), numOr(Number(i), 0));
  };

  Chart.prototype.indexForX = function (x) {
    return indexForX(this._geoOrZero(), numOr(Number(x), 0));
  };

  Chart.prototype.yForPrice = function (p) {
    return yForPrice(this._geoOrZero(), numOr(Number(p), 0));
  };

  Chart.prototype.priceForY = function (y) {
    return priceForY(this._geoOrZero(), numOr(Number(y), 0));
  };

  Chart.prototype.xForTime = function (t) {
    return xForTime(this._geoOrZero(), this._candles, this._intervalSec, Number(t));
  };

  Chart.prototype.timeForX = function (x) {
    return timeForX(this._geoOrZero(), this._candles, this._intervalSec, numOr(Number(x), 0));
  };

  Chart.prototype.getVisible = function () {
    const n = this._candles.length;
    const from = clamp(Math.floor(this._view.from), 0, n);
    const to = clamp(Math.ceil(this._view.to), 0, n);
    return { from: from, to: to > from ? to : from };
  };

  /* API pública: serie de velas actual. Devuelve un array nuevo (copia
   * superficial) para que nadie mute `_candles` por accidente (push/splice/
   * reordenar); las velas son las mismas referencias, así que no se duplica
   * memoria en los bucles de alertas/IA. Sin datos o tras destroy() => []. */
  Chart.prototype.candles = function () {
    if (!this || this._destroyed || !this._candles) return [];
    return this._candles.slice();
  };

  Chart.prototype._emitVisible = function () {
    emit('chart:visible', {
      from: this._view.from,
      to: this._view.to,
      bars: this._view.to - this._view.from
    });
  };

  Chart.prototype._applyView = function (from, to) {
    if (!isNum(from) || !isNum(to) || !(to > from)) return;
    this._view.from = from;
    this._view.to = to;
    this._viewDirty = true;
    this._ticksDirty = true;
    this._scaleDirty = true;
    this._emitVisible();
    this.requestDraw();
  };

  Chart.prototype.fitContent = function () {
    if (this._destroyed) return;
    const n = this._candles.length;
    const cap = this._spanCap();
    const want = Math.min(this.opts.initialBars, cap);
    const v = fitView(n, want, cap);
    this._view.from = v.from;
    this._view.to = v.to;
    this._viewDirty = true;
    this._ticksDirty = true;
    this._scaleDirty = true;
    this._emitVisible();
    this.requestDraw();
  };

  /* SPEC §22.2: rango "Todo". Muestra todas las velas cargadas (from=0, to=n),
   * respetando el mínimo de 20 y el máximo de 12000 barras visibles. Emite
   * chart:visible y repinta. Devuelve true si pudo recolocar la vista. */
  Chart.prototype.fitAll = function () {
    if (this._destroyed) return false;
    const n = this._candles.length;
    if (!n) return false;
    const v = fitAllView(n, MAX_BARS);
    this._view.from = v.from;
    this._view.to = v.to;
    this._viewDirty = true;
    this._ticksDirty = true;
    this._scaleDirty = true;
    this._emitVisible();
    this.requestDraw();
    return true;
  };

  /* SPEC §18.2: centra en pantalla la vela cuyo `t` es el más cercano a
   * `time` manteniendo el zoom actual (nunca menos de 20 velas y sin superar
   * el cap de zoom vigente). `price` se acepta por contrato pero NO se usa:
   * el eje de precio conserva su autoescala y solo cambia la vista temporal.
   * Devuelve true si pudo recolocar la vista; false si no hay velas, `time`
   * no es válido o el chart fue destruido. */
  Chart.prototype.centerOn = function (time, price, opts) {
    if (this._destroyed) return false;
    const n = this._candles.length;
    if (!n) return false;
    const o = opts && typeof opts === 'object' ? opts
      : (price && typeof price === 'object' ? price : null);
    const idx = nearestCandleIndex(this._candles, Number(time));
    if (idx < 0) return false;
    const index = clamp(idx, 0, n - 1);
    const cap = this._spanCap();
    const minBars = Math.max(MIN_BARS, Math.round(numOr(o && o.minBars, MIN_BARS)));
    const next = clampViewPosition(centerView(this._view, index, minBars, cap), n);
    this._applyView(next.from, next.to);
    return true;
  };

  Chart.prototype._pointInChart = function (g, pos) {
    if (!g) return false;
    const plot = g.plot;
    const inX = pos.x >= plot.x && pos.x <= plot.x + plot.w;
    const inPrice = inX && pos.y >= plot.y && pos.y <= plot.y + plot.h;
    const inPane = !!(g.pane && inX && pos.y >= g.pane.y && pos.y <= g.pane.y + g.pane.h);
    return inPrice || inPane;
  };

  /* ============================================================
   * 10. Repintado (rAF deduplicado)
   * ============================================================ */

  Chart.prototype.requestDraw = function () {
    if (this._destroyed) return;
    if (this._raf) return;
    const self = this;
    if (typeof global.requestAnimationFrame !== 'function') {
      this._render();
      return;
    }
    this._raf = global.requestAnimationFrame(function () {
      self._raf = 0;
      self._render();
    });
  };

  Chart.prototype._render = function () {
    if (this._destroyed || !this._ctx) return;
    if (!(this._w > 0) || !(this._h > 0)) return;
    try {
      this._ensureScale();
      const g = this._syncGeometry();
      this._ensureTicks();
      this._paint(g);
      this._renderFails = 0;
      emit('chart:draw', { width: g.width, height: g.height });
    } catch (err) {
      if (U && typeof U.log === 'function') {
        try { U.log('chart: error al dibujar', err); } catch (_) { /* ignore */ }
      }
      this._renderFails++;
      if (this._renderFails === 6 && U && typeof U.toast === 'function') {
        try { U.toast('El gráfico tuvo un problema al dibujar.', 'error'); } catch (_) { /* ignore */ }
      }
    }
  };

  /* ============================================================
   * 11. Pintura
   * ============================================================ */

  Chart.prototype._paint = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const n = this._candles.length;
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, g.width, g.height);
    if (n > 0) {
      this._paintGrid(g);
      if (shouldCompress(g.barSpacing)) {
        /* SPEC §22.2: demasiadas velas por píxel => línea de cierre + banda */
        if (this.opts.showVolume) this._paintVolumeCompressed(g);
        this._paintCompressed(g);
      } else {
        if (this.opts.showVolume) this._paintVolume(g);
        this._paintCandles(g);
      }
      this._paintOverlays(g);
      this._paintPriceLines(g);
      this._paintLastPrice(g);
      if (g.pane) this._paintPane(g);
      this._paintAxes(g);
      this._paintPriceLineLabels(g);
      this._paintWatermark(g);
      this._paintLegend(g);
      this._paintCrosshair(g);
    } else {
      this._paintEmpty(g);
      this._paintCrosshair(g);
    }
  };

  Chart.prototype._paintGrid = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    if (!(plot.w > 0) || !(plot.h > 0)) return;
    ctx.save();
    ctx.strokeStyle = col.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const values = this._priceTicks.values;
    for (let i = 0; i < values.length; i++) {
      const y = yForPrice(g, values[i]);
      if (y < plot.y + 0.5 || y > plot.y + plot.h - 0.5) continue;
      const yy = crisp(y);
      ctx.moveTo(plot.x, yy);
      ctx.lineTo(plot.x + plot.w, yy);
    }
    const ticks = this._timeTicks;
    for (let i = 0; i < ticks.length; i++) {
      const x = crisp(ticks[i].x);
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, plot.y + plot.h);
      if (g.pane) {
        ctx.moveTo(x, g.pane.y);
        ctx.lineTo(x, g.pane.y + g.pane.h);
      }
    }
    ctx.stroke();
    ctx.restore();
  };

  Chart.prototype._paintVolume = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    if (range.count <= 0 || !(plot.h > 0)) return;
    const volH = plot.h * 0.18;
    const baseY = plot.y + plot.h;
    const bs = g.barSpacing;
    const w = Math.max(1, Math.min(bs * 0.72, 40));
    ctx.save();
    ctx.globalAlpha = 0.28;
    for (let i = range.from; i <= range.to; i++) {
      const c = this._candles[i];
      if (!c || !(c.v > 0)) continue;
      const h = (c.v / this._volMax) * volH;
      if (!(h > 0)) continue;
      const x = xForIndex(g, i);
      ctx.fillStyle = c.c >= c.o ? col.up : col.down;
      ctx.fillRect(Math.round(x - w / 2), Math.round(baseY - h), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  Chart.prototype._paintCandles = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    if (range.count <= 0) return;
    const bs = g.barSpacing;
    const bodyW = Math.max(1, Math.min(bs * 0.7, 30));
    for (let i = range.from; i <= range.to; i++) {
      const c = this._candles[i];
      if (!c) continue;
      const x = xForIndex(g, i);
      if (x + bodyW < plot.x - 1 || x - bodyW > plot.x + plot.w + 1) continue;
      const up = c.c >= c.o;
      const color = up ? col.up : col.down;
      const yH = yForPrice(g, c.h);
      const yL = yForPrice(g, c.l);
      const yO = yForPrice(g, c.o);
      const yC = yForPrice(g, c.c);
      const cx = crisp(x);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, Math.round(Math.min(yH, yL)));
      ctx.lineTo(cx, Math.round(Math.max(yH, yL)));
      ctx.stroke();
      const top = Math.round(Math.min(yO, yC));
      const bh = Math.max(1, Math.round(Math.abs(yC - yO)));
      const left = Math.round(x - bodyW / 2);
      const bw = Math.max(1, Math.round(bodyW));
      ctx.fillStyle = color;
      ctx.fillRect(left, top, bw, bh);
    }
  };

  /* Modo comprimido (SPEC §22.2): volumen agregado por columna de píxel. */
  Chart.prototype._paintVolumeCompressed = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    if (range.count <= 0 || !(plot.h > 0) || !(plot.w > 0)) return;
    const buckets = clamp(Math.ceil(plot.w), 1, 4000);
    const data = compressCandles(this._candles, range.from, range.to, buckets);
    let maxV = 0;
    for (let k = 0; k < buckets; k++) if (data.volume[k] > maxV) maxV = data.volume[k];
    if (!(maxV > 0)) return;
    const volH = plot.h * 0.18;
    const baseY = plot.y + plot.h;
    const bucketW = plot.w / buckets;
    ctx.save();
    ctx.globalAlpha = 0.28;
    for (let k = 0; k < buckets; k++) {
      const v = data.volume[k];
      if (!(v > 0)) continue;
      const h = (v / maxV) * volH;
      if (!(h > 0)) continue;
      const x = plot.x + (k + 0.5) * bucketW;
      const up = isNum(data.close[k]) && isNum(data.open[k]) ? data.close[k] >= data.open[k] : true;
      ctx.fillStyle = up ? col.up : col.down;
      const bw = Math.max(1, Math.round(bucketW * 0.72));
      ctx.fillRect(Math.round(x - bw / 2), Math.round(baseY - h), bw, Math.max(1, Math.round(h)));
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  /* Modo comprimido (SPEC §22.2): línea de cierre + banda high/low sutil, en
   * lugar de velas individuales ilegibles. Ejes, último precio, leyenda,
   * indicadores y volumen siguen dibujándose igual. */
  Chart.prototype._paintCompressed = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    if (range.count <= 0 || !(plot.h > 0) || !(plot.w > 0)) return;
    const buckets = clamp(Math.ceil(plot.w), 1, 4000);
    const data = compressCandles(this._candles, range.from, range.to, buckets);
    const firstC = this._candles[data.first];
    const lastC = this._candles[data.last];
    if (!firstC || !lastC) return;
    const color = lastC.c >= firstC.o ? col.up : col.down;
    const bucketW = plot.w / buckets;
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();

    /* Banda de máximos/mínimos */
    let started = false;
    ctx.beginPath();
    for (let k = 0; k < buckets; k++) {
      const v = data.high[k];
      if (!isNum(v)) { started = false; continue; }
      const x = plot.x + (k + 0.5) * bucketW;
      const y = yForPrice(g, v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    if (started) {
      for (let k = buckets - 1; k >= 0; k--) {
        const v = data.low[k];
        if (!isNum(v)) continue;
        ctx.lineTo(plot.x + (k + 0.5) * bucketW, yForPrice(g, v));
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    /* Línea de cierre */
    let startedClose = false;
    ctx.beginPath();
    for (let k = 0; k < buckets; k++) {
      const v = data.close[k];
      if (!isNum(v)) { startedClose = false; continue; }
      const x = plot.x + (k + 0.5) * bucketW;
      const y = yForPrice(g, v);
      if (!startedClose) { ctx.moveTo(x, y); startedClose = true; }
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  };

  function strokeSeries(ctx, g, arr, range, color, width, step) {
    if (!arr) return;
    const s = Math.max(1, Math.floor(numOr(step, 1)));
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.5;
    ctx.beginPath();
    let started = false;
    for (let i = range.from; i <= range.to; i += s) {
      const v = arr[i];
      if (!isNum(v)) { started = false; continue; }
      const x = xForIndex(g, i);
      const y = yForPrice(g, v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    if (s > 1) {
      const iLast = range.from + Math.floor((range.to - range.from) / s) * s;
      const v = arr[range.to];
      if (iLast < range.to && isNum(v)) {
        const x = xForIndex(g, range.to);
        const y = yForPrice(g, v);
        if (!started) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  function fillBand(ctx, g, upper, lower, range, color, step) {
    if (!upper || !lower) return;
    const s = Math.max(1, Math.floor(numOr(step, 1)));
    ctx.beginPath();
    let started = false;
    for (let i = range.from; i <= range.to; i += s) {
      const v = upper[i];
      if (!isNum(v)) { started = false; continue; }
      const x = xForIndex(g, i);
      const y = yForPrice(g, v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    if (!started) return;
    const lastAligned = range.from + Math.floor((range.to - range.from) / s) * s;
    for (let i = lastAligned; i >= range.from; i -= s) {
      const v = lower[i];
      if (!isNum(v)) continue;
      ctx.lineTo(xForIndex(g, i), yForPrice(g, v));
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.09;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  Chart.prototype._paintOverlays = function (g) {
    if (!this._overlays.length) return;
    const ctx = this._ctx;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    if (range.count <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(g.plot.x, g.plot.y, g.plot.w, g.plot.h);
    ctx.clip();
    const step = shouldCompress(g.barSpacing)
      ? clamp(Math.round(1 / Math.max(g.barSpacing, 1e-4)), 1, 64)
      : 1;
    for (let k = 0; k < this._overlays.length; k++) {
      const ov = this._overlays[k];
      if (ov.type === 'bb') {
        fillBand(ctx, g, ov.upper, ov.lower, range, ov.color, step);
        strokeSeries(ctx, g, ov.upper, range, ov.color, 1, step);
        strokeSeries(ctx, g, ov.lower, range, ov.color, 1, step);
        strokeSeries(ctx, g, ov.mid, range, ov.color, 1.5, step);
      } else {
        strokeSeries(ctx, g, ov.values, range, ov.color, ov.width || 1.5, step);
      }
    }
    ctx.restore();
  };

  Chart.prototype._paintPriceLines = function (g) {
    if (!this._priceLines.length) return;
    const ctx = this._ctx;
    const plot = g.plot;
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    for (let i = 0; i < this._priceLines.length; i++) {
      const line = this._priceLines[i];
      const y = yForPrice(g, line.price);
      if (y < plot.y - 1 || y > plot.y + plot.h + 1) continue;
      ctx.strokeStyle = line.color;
      ctx.lineWidth = 1;
      if (line.style === 'dotted') ctx.setLineDash([2, 3]);
      else if (line.style === 'dashed') ctx.setLineDash([5, 4]);
      else ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(plot.x, crisp(y));
      ctx.lineTo(plot.x + plot.w, crisp(y));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  };

  Chart.prototype._paintPriceLineLabels = function (g) {
    if (!this._priceLines.length) return;
    const ctx = this._ctx;
    const ax = g.priceAxis;
    if (!(ax.w > 24)) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ax.x, ax.y, ax.w, ax.h);
    ctx.clip();
    ctx.font = FONTS.tiny;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < this._priceLines.length; i++) {
      const line = this._priceLines[i];
      const y = yForPrice(g, line.price);
      if (y < ax.y + 6 || y > ax.y + ax.h - 6) continue;
      const text = line.label ? (line.label + ' ' + fmtPriceFixed(line.price, this._priceTicks.decimals)) : fmtPriceFixed(line.price, this._priceTicks.decimals);
      ctx.fillStyle = line.color;
      ctx.fillText(text, ax.x + 5, Math.round(y));
    }
    ctx.restore();
  };

  Chart.prototype._paintLastPrice = function (g) {
    const n = this._candles.length;
    if (!n) return;
    const c = this._candles[n - 1];
    const plot = g.plot;
    const y = yForPrice(g, c.c);
    if (y < plot.y - 1 || y > plot.y + plot.h + 1) return;
    const ctx = this._ctx;
    const col = this._colors;
    const color = c.c >= c.o ? col.up : col.down;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(plot.x, crisp(y));
    ctx.lineTo(plot.x + plot.w, crisp(y));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    const ax = g.priceAxis;
    if (ax.w > 30) {
      const text = fmtPriceFixed(c.c, this._priceTicks.decimals);
      drawPill(ctx, ax.x + ax.w / 2, y, text, FONTS.tiny, color, '#ffffff', ax.x + 1, ax.x + ax.w - 1);
    }
  };

  Chart.prototype._paintPane = function (g) {
    const series = this._paneSeries;
    const pane = g.pane;
    if (!series || !pane || !(pane.w > 0) || !(pane.h > 0)) return;
    const ctx = this._ctx;
    const col = this._colors;
    const n = this._candles.length;
    const range = visibleRangeIndices(g.visible, n);
    const min = numOr(g.paneMin, 0);
    const max = numOr(g.paneMax, 1);
    const rangeP = Math.max(1e-9, max - min);
    function yFor(v) {
      return pane.y + (max - v) / rangeP * pane.h;
    }
    const bands = series.type === 'rsi' ? [30, 70] : series.type === 'stoch' ? [20, 80] : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(pane.x, pane.y, pane.w, pane.h);
    ctx.clip();
    if (bands) {
      ctx.strokeStyle = col.grid;
      ctx.lineWidth = 1;
      for (let i = 0; i < bands.length; i++) {
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(pane.x, crisp(yFor(bands[i])));
        ctx.lineTo(pane.x + pane.w, crisp(yFor(bands[i])));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (series.type === 'macd') {
      ctx.strokeStyle = col.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pane.x, crisp(yFor(0)));
      ctx.lineTo(pane.x + pane.w, crisp(yFor(0)));
      ctx.stroke();
      const zero = yFor(0);
      const step = shouldCompress(g.barSpacing)
        ? clamp(Math.round(1 / Math.max(g.barSpacing, 1e-4)), 1, 64)
        : 1;
      const bw = Math.max(1, Math.min(g.barSpacing * 0.6 * step, 24));
      for (let i = range.from; i <= range.to; i += step) {
        const v = series.hist[i];
        if (!isNum(v)) continue;
        const y = yFor(v);
        ctx.fillStyle = v >= 0 ? col.up : col.down;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(Math.round(xForIndex(g, i) - bw / 2), Math.round(Math.min(zero, y)), Math.max(1, Math.round(bw)), Math.max(1, Math.round(Math.abs(y - zero))));
      }
      ctx.globalAlpha = 1;
      strokePaneSeries(ctx, g, series.macd, range, yFor, PANE_COLORS.macd, 1.5, step);
      strokePaneSeries(ctx, g, series.signalLine, range, yFor, PANE_COLORS.signal, 1.2, step);
    } else if (series.type === 'stoch') {
      const step = shouldCompress(g.barSpacing)
        ? clamp(Math.round(1 / Math.max(g.barSpacing, 1e-4)), 1, 64)
        : 1;
      strokePaneSeries(ctx, g, series.kLine, range, yFor, PANE_COLORS.stochK, 1.3, step);
      strokePaneSeries(ctx, g, series.dLine, range, yFor, PANE_COLORS.stochD, 1.1, step);
    } else if (series.type === 'rsi') {
      const step = shouldCompress(g.barSpacing)
        ? clamp(Math.round(1 / Math.max(g.barSpacing, 1e-4)), 1, 64)
        : 1;
      strokePaneSeries(ctx, g, series.values, range, yFor, series.color, 1.4, step);
    }
    ctx.restore();

    if (bands) {
      ctx.save();
      ctx.font = FONTS.tiny;
      ctx.fillStyle = col.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const ax = g.priceAxis;
      for (let i = 0; i < bands.length; i++) {
        ctx.fillText(String(bands[i]), ax.x + 5, Math.round(yFor(bands[i])));
      }
      ctx.restore();
    }
  };

  function strokePaneSeries(ctx, g, arr, range, yFor, color, width, step) {
    if (!arr) return;
    const s = Math.max(1, Math.floor(numOr(step, 1)));
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.2;
    ctx.beginPath();
    let started = false;
    for (let i = range.from; i <= range.to; i += s) {
      const v = arr[i];
      if (!isNum(v)) { started = false; continue; }
      const x = xForIndex(g, i);
      const y = yFor(v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    if (s > 1) {
      const iLast = range.from + Math.floor((range.to - range.from) / s) * s;
      const v = arr[range.to];
      if (iLast < range.to && isNum(v)) {
        const x = xForIndex(g, range.to);
        const y = yFor(v);
        if (!started) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  Chart.prototype._paintAxes = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const ax = g.priceAxis;
    const ta = g.timeAxis;
    if (!(g.width > 0) || !(g.height > 0)) return;

    /* SPEC §26: realce y grip de las barras de ajuste de escala. */
    const priceAxisActive = !!this._priceDrag || !!this._priceAxisHover;
    const timeAxisActive = !!this._timeAxisDrag || !!this._timeAxisHover;
    if (priceAxisActive || timeAxisActive) {
      ctx.save();
      ctx.fillStyle = col.grid;
      if (priceAxisActive && ax.w > 0 && ax.h > 0) ctx.fillRect(ax.x, ax.y, ax.w, ax.h);
      if (timeAxisActive && ta.h > 0) ctx.fillRect(0, ta.y, g.width, ta.h);
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = priceAxisActive ? 0.9 : 0.35;
    ctx.fillStyle = priceAxisActive ? col.text2 : col.text;
    if (ax.w > 0) {
      const gx = Math.round(ax.x + ax.w / 2);
      const gy = Math.round(plot.h * 0.5);
      for (let i = -1; i <= 1; i++) ctx.fillRect(gx - 5, gy + i * 3 - 1, 10, 1);
    }
    if (ta.h > 0) {
      ctx.globalAlpha = timeAxisActive ? 0.9 : 0.35;
      ctx.fillStyle = timeAxisActive ? col.text2 : col.text;
      const gx2 = Math.round(plot.w * 0.5);
      const gy2 = Math.round(ta.y + ta.h / 2);
      for (let i = -1; i <= 1; i++) ctx.fillRect(gx2 + i * 3 - 1, gy2 - 5, 1, 10);
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = col.grid;
    ctx.lineWidth = 1;
    if (plot.w > 0 && plot.h > 0) {
      ctx.beginPath();
      ctx.moveTo(crisp(plot.x + plot.w), plot.y);
      ctx.lineTo(crisp(plot.x + plot.w), ta.y);
      ctx.stroke();
    }
    if (ta.h > 0) {
      ctx.beginPath();
      ctx.moveTo(0, crisp(ta.y));
      ctx.lineTo(g.width, crisp(ta.y));
      ctx.stroke();
    }
    if (g.pane && g.pane.w > 0) {
      /* Divisor redimensionable (SPEC §22.2): resalta al hover/arrastre y
       * muestra un pequeño grip central como pista de que se puede arrastrar. */
      const activeDivider = !!this._paneDrag || !!this._paneHover;
      ctx.strokeStyle = activeDivider ? col.text2 : col.grid;
      ctx.lineWidth = activeDivider ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(plot.x, crisp(g.pane.y));
      ctx.lineTo(plot.x + plot.w, crisp(g.pane.y));
      ctx.stroke();
      ctx.lineWidth = 1;
      if (activeDivider) {
        ctx.save();
        ctx.fillStyle = col.text2;
        const gx = Math.round(plot.x + plot.w / 2);
        for (let i = -1; i <= 1; i++) {
          ctx.fillRect(gx - 8, Math.round(g.pane.y) + i * 3 - 1, 16, 1);
        }
        ctx.restore();
      }
    }
    ctx.restore();

    ctx.save();
    ctx.font = FONTS.axis;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = col.text;
    const values = this._priceTicks.values;
    for (let i = 0; i < values.length; i++) {
      const y = yForPrice(g, values[i]);
      if (y < plot.y + 6 || y > plot.y + plot.h - 6) continue;
      ctx.fillText(fmtPriceFixed(values[i], this._priceTicks.decimals), ax.x + 6, Math.round(y));
    }
    if (g.pane) {
      const p = g.pane;
      const min = numOr(g.paneMin, 0);
      const max = numOr(g.paneMax, 1);
      const rangeP = Math.max(1e-9, max - min);
      const pTicks = priceTicks(min, max, 3);
      for (let i = 0; i < pTicks.values.length; i++) {
        const v = pTicks.values[i];
        const y = p.y + (max - v) / rangeP * p.h;
        if (y < p.y + 6 || y > p.y + p.h - 6) continue;
        ctx.fillText(fmtPriceFixed(v, pTicks.decimals), ax.x + 6, Math.round(y));
      }
    }
    ctx.restore();

    if (ta.h > 0) {
      ctx.save();
      ctx.font = FONTS.axis;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = col.text;
      const ticks = this._timeTicks;
      for (let i = 0; i < ticks.length; i++) {
        const label = ticks[i].label;
        if (!label) continue;
        const tw = ctx.measureText(label).width;
        const x = ticks[i].x;
        if (x - tw / 2 < 2 || x + tw / 2 > plot.w - 2) continue;
        ctx.fillText(label, x, Math.round(ta.y + ta.h / 2));
      }
      ctx.restore();
    }
  };

  Chart.prototype._paintLegend = function (g) {
    const n = this._candles.length;
    if (!n) return;
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    if (!(plot.w > 60) || !(plot.h > 40)) return;
    const ch = this._crosshair;
    let ci = n - 1;
    if (ch.inside && isNum(ch.index)) ci = clamp(ch.index, 0, n - 1);
    const c = this._candles[ci];
    if (!c) return;

    /* La leyenda se pinta al final, después de velas, indicadores, price lines,
     * ejes y marca de agua (ver _paint), para quedar siempre por encima. Lleva
     * una placa translúcida redondeada + sombra suave de texto para que no se
     * confunda con las velas/líneas que quedan debajo. */

    const symbol = this._symbolLabel || '';
    const tfText = this._timeframe ? '· ' + this._timeframe : '';
    /* Medimos también la última vela: así la placa no cambia de tamaño al mover
     * el crosshair (evita parpadeos/jitter de anchura). */
    const lastC = this._candles[n - 1] || c;
    const chg = changePctAt(this._candles, ci);
    const chgLast = changePctAt(this._candles, n - 1);
    const chgText = chg === null ? '' : fmtPct(chg);
    const chgTextLast = chgLast === null ? '' : fmtPct(chgLast);
    const chgColor = chg !== null && chg >= 0 ? col.up : col.down;
    const ohlcLabels = ['O', 'H', 'L', 'C'];
    const ohlcValues = [fmtPrice(c.o), fmtPrice(c.h), fmtPrice(c.l), fmtPrice(c.c)];
    const ohlcValuesLast = [fmtPrice(lastC.o), fmtPrice(lastC.h), fmtPrice(lastC.l), fmtPrice(lastC.c)];
    const indRows = [];
    for (let k = 0; k < this._overlays.length; k++) {
      const ov = this._overlays[k];
      let val = NaN;
      if (ov.type === 'bb') val = ov.mid[ci];
      else if (ov.values) val = ov.values[ci];
      let lastVal = NaN;
      if (ov.type === 'bb') lastVal = ov.mid[n - 1];
      else if (ov.values) lastVal = ov.values[n - 1];
      const name = ov.type === 'bb' ? 'BB' + ov.period + ' ' + ov.mult : ov.label;
      indRows.push({
        color: ov.color,
        text: name + ' ' + (isNum(val) ? fmtPrice(val) : '—'),
        textLast: name + ' ' + (isNum(lastVal) ? fmtPrice(lastVal) : '—')
      });
    }

    /* Medición previa: placa, ancho de filas y columnas alineadas de O H L C */
    const padX = 8;
    const padY = 6;
    const rowH1 = 16;
    const rowH = 15;
    const gapY = 2;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = FONTS.small;
    const labelWidth = ctx.measureText('O').width;
    ctx.font = FONTS.labelBold;
    const symW = symbol ? ctx.measureText(symbol).width : 0;
    ctx.font = FONTS.small;
    const tfW = tfText ? ctx.measureText(tfText).width : 0;
    ctx.font = FONTS.smallBold;
    const chgW = Math.max(
      chgText ? ctx.measureText(chgText).width : 0,
      chgTextLast ? ctx.measureText(chgTextLast).width : 0
    );
    ctx.font = FONTS.small;
    const valueWidths = ohlcValues.map(function (t, i) {
      return Math.max(ctx.measureText(t).width, ctx.measureText(ohlcValuesLast[i]).width);
    });
    const cols = columnLayout([labelWidth, labelWidth, labelWidth, labelWidth], valueWidths, 14);
    ctx.font = FONTS.tiny;
    const indWidths = indRows.map(function (r) {
      return Math.max(ctx.measureText(r.text).width, ctx.measureText(r.textLast).width);
    });
    ctx.restore();

    const row1W = (symbol ? symW : 0) + (tfText ? 8 + tfW : 0) + (chgText || chgTextLast ? 10 + chgW : 0);
    let contentW = Math.max(row1W, cols.totalWidth);
    for (let i = 0; i < indWidths.length; i++) contentW = Math.max(contentW, indWidths[i]);

    const left = plot.x + 4;
    const top = plot.y + 4;
    const plateW = Math.max(0, Math.min(plot.w - 8, contentW + padX * 2));
    const row1Top = top + padY;
    const row2Top = row1Top + rowH1 + gapY;
    const indTop = row2Top + rowH + gapY;
    const maxPlateH = Math.max(0, plot.h - 8);
    /* si el panel es bajo, recorta filas de indicadores hasta que quepan */
    let visibleInd = indRows.length;
    while (visibleInd > 0) {
      const bottom = indTop + visibleInd * (rowH + gapY) - gapY;
      if (bottom + padY - top <= maxPlateH) break;
      visibleInd--;
    }
    const contentBottom = visibleInd > 0
      ? indTop + visibleInd * (rowH + gapY) - gapY
      : row2Top + rowH;
    const plateH = Math.max(0, Math.min(maxPlateH, contentBottom + padY - top + 2));
    if (!(plateW > 0) || !(plateH > 0)) return;

    paintPlate(ctx, left, top, plateW, plateH, 5, col.bg, col.grid, this.theme === 'light' ? 0.8 : 0.72);

    /* Texto con sombra suave del color del fondo del tema (halo de contraste) */
    ctx.save();
    roundRectPath(ctx, left, top, plateW, plateH, 5);
    ctx.clip();
    ctx.shadowColor = this.theme === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;

    const x0 = left + padX;
    const y1 = row1Top + rowH1 / 2;
    let x = x0;
    if (symbol) x += paintLegendText(ctx, symbol, x, y1, FONTS.labelBold, col.text2) + 8;
    if (tfText) x += paintLegendText(ctx, tfText, x, y1, FONTS.small, col.text) + 10;
    if (chgText) paintLegendText(ctx, chgText, x, y1, FONTS.smallBold, chgColor);

    const y2 = row2Top + rowH / 2;
    for (let i = 0; i < ohlcLabels.length; i++) {
      const colX = x0 + cols.offsets[i];
      paintLegendText(ctx, ohlcLabels[i], colX, y2, FONTS.small, col.text);
      paintLegendText(
        ctx,
        ohlcValues[i],
        colX + cols.labelWidth + 4,
        y2,
        FONTS.small,
        i === 3 ? (c.c >= c.o ? col.up : col.down) : col.text2
      );
    }

    for (let k = 0; k < visibleInd; k++) {
      const yk = indTop + k * (rowH + gapY) + rowH / 2;
      paintLegendText(ctx, indRows[k].text, x0, yk, FONTS.tiny, indRows[k].color);
    }
    ctx.restore();

    /* Leyenda del oscilador: placa y sombra propias sobre sus propias líneas */
    const paneSeries = this._paneSeries;
    if (paneSeries && g.pane) {
      let label = '';
      let color = paneSeries.color;
      if (paneSeries.type === 'rsi') {
        const v = paneSeries.values[ci];
        if (isNum(v)) { label = 'RSI ' + paneSeries.period + ' ' + fmtPriceFixed(v, 2); color = PANE_COLORS.rsi; }
      } else if (paneSeries.type === 'macd') {
        const m = paneSeries.macd[ci];
        const s = paneSeries.signalLine[ci];
        if (isNum(m) && isNum(s)) label = 'MACD ' + paneSeries.fast + ' ' + paneSeries.slow + ' ' + paneSeries.signal + ' ' + fmtPriceFixed(m, 2) + ' · ' + fmtPriceFixed(s, 2);
      } else if (paneSeries.type === 'stoch') {
        const kv = paneSeries.kLine[ci];
        const dv = paneSeries.dLine[ci];
        if (isNum(kv) && isNum(dv)) label = 'Estocástico ' + paneSeries.k + ' ' + paneSeries.d + ' · K ' + fmtPriceFixed(kv, 2) + ' · D ' + fmtPriceFixed(dv, 2);
      }
      if (label) {
        ctx.save();
        ctx.font = FONTS.tiny;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const lw = Math.min(g.pane.w - 8, ctx.measureText(label).width + 16);
        if (lw > 0) {
          const pLeft = plot.x + 4;
          const pTop = g.pane.y + 4;
          const pH = 21;
          paintPlate(ctx, pLeft, pTop, lw, pH, 4, col.bg, col.grid, this.theme === 'light' ? 0.76 : 0.68);
          roundRectPath(ctx, pLeft, pTop, lw, pH, 4);
          ctx.clip();
          ctx.shadowColor = this.theme === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.9)';
          ctx.shadowBlur = 3;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 1;
          paintLegendText(ctx, label, pLeft + 8, pTop + pH / 2, FONTS.tiny, color);
        }
        ctx.restore();
      }
    }
  };

  Chart.prototype._paintWatermark = function (g) {
    const plot = g.plot;
    if (!(plot.w > 120) || !(plot.h > 120)) return;
    const ctx = this._ctx;
    const col = this._colors;
    const cx = plot.x + plot.w / 2;
    const cy = plot.y + plot.h / 2;
    const size = Math.round(clamp(plot.w * 0.055, 20, 60));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = col.watermark;
    if (this._symbolLabel) {
      ctx.font = '700 ' + size + 'px ' + FONT_FAMILY;
      ctx.fillText(this._symbolLabel, cx, cy - size * 0.35);
      ctx.font = '600 ' + Math.round(size * 0.38) + 'px ' + FONT_FAMILY;
      ctx.fillText('InverTrack', cx, cy + size * 0.5);
    } else {
      ctx.font = '700 ' + size + 'px ' + FONT_FAMILY;
      ctx.fillText('InverTrack', cx, cy);
    }
    ctx.restore();
  };

  Chart.prototype._paintEmpty = function (g) {
    const ctx = this._ctx;
    const col = this._colors;
    if (g.width <= 0 || g.height <= 0) return;
    const cx = g.plot.w > 0 ? g.plot.x + g.plot.w / 2 : g.width / 2;
    const cy = g.plot.h > 0 ? g.plot.y + g.plot.h / 2 : g.height / 2;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = col.text2;
    ctx.font = FONTS.msg;
    ctx.fillText(this._dataState === 'loading' ? 'Cargando velas…' : 'Sin datos', cx, cy - 8);
    ctx.font = FONTS.small;
    ctx.fillStyle = col.text;
    const sub = this._symbolLabel ? this._symbolLabel + ' · ' + this._timeframe : 'InverTrack';
    ctx.fillText(sub, cx, cy + 14);
    ctx.restore();
  };

  Chart.prototype._paintCrosshair = function (g) {
    const ch = this._crosshair;
    if (!ch.inside) return;
    const ctx = this._ctx;
    const col = this._colors;
    const plot = g.plot;
    const x = crisp(isNum(ch.snapX) ? ch.snapX : ch.x);
    const y = Math.round(ch.y) + 0.5;
    ctx.save();
    ctx.strokeStyle = col.crosshair;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, g.timeAxis.y);
    if (ch.insidePrice) {
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
    } else if (g.pane) {
      ctx.moveTo(g.pane.x, y);
      ctx.lineTo(g.pane.x + g.pane.w, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const timeLabel = formatCrosshairTime(ch.time);
    if (timeLabel && g.timeAxis.h > 0) {
      drawPill(ctx, clamp(x, 40, plot.w - 40), g.timeAxis.y + g.timeAxis.h / 2, timeLabel, FONTS.tiny, col.text2, col.bg, 1, g.width - 1);
    }
    if (ch.insidePrice && isNum(ch.price) && g.priceAxis.w > 30) {
      drawPill(ctx, g.priceAxis.x + g.priceAxis.w / 2, y, fmtPriceFixed(ch.price, this._priceTicks.decimals), FONTS.tiny, col.text2, col.bg, g.priceAxis.x + 1, g.width - 1);
    }
  };

  /* ============================================================
   * 12. Interacción
   * ============================================================ */

  Chart.prototype._eventPos = function (e) {
    let x = numOr(e && e.clientX, 0);
    let y = numOr(e && e.clientY, 0);
    try {
      const rect = this.container.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        x = (x - rect.left) * (this._w > 0 ? this._w / rect.width : 1);
        y = (y - rect.top) * (this._h > 0 ? this._h / rect.height : 1);
      } else if (rect) {
        x -= rect.left;
        y -= rect.top;
      }
    } catch (_) { /* sin rect */ }
    return { x: x, y: y };
  };

  Chart.prototype._pointInfo = function (pos) {
    const g = this._geoOrZero();
    const n = this._candles.length;
    const plot = g.plot;
    const inX = pos.x >= plot.x && pos.x <= plot.x + plot.w;
    const inPrice = inX && pos.y >= plot.y && pos.y <= plot.y + plot.h;
    const inPane = !!(g.pane && inX && pos.y >= g.pane.y && pos.y <= g.pane.y + g.pane.h);
    const inside = inPrice || inPane;
    let index = null;
    let time = null;
    let candle = null;
    if (n && inX && g.barSpacing > 0) {
      const raw = indexForX(g, pos.x);
      const ci = clamp(Math.round(raw), 0, n - 1);
      candle = this._candles[ci] || null;
      index = ci;
      time = candle ? candle.t : null;
    }
    const price = inPrice ? priceForY(g, pos.y) : null;
    return {
      x: pos.x, y: pos.y, index: index, time: time, price: price,
      candle: candle, inside: inside, insidePrice: inPrice, insidePane: inPane,
      snapX: index !== null ? xForIndex(g, index) : pos.x
    };
  };

  Chart.prototype._setCursor = function (value) {
    const next = value || 'crosshair';
    if (this._cursor === next || !this.el) return;
    this._cursor = next;
    try { this.el.style.cursor = next; } catch (_) { /* ignore */ }
  };

  Chart.prototype._hideCrosshair = function (silent) {
    const ch = this._crosshair;
    if (!ch.inside) return;
    ch.inside = false;
    ch.candle = null;
    ch.index = null;
    ch.price = null;
    ch.time = null;
    this.requestDraw();
    if (silent) return;
    emit('chart:crosshair', {
      x: ch.x, y: ch.y, index: null, time: null, price: null,
      inside: false, candle: null
    });
  };

  Chart.prototype._suppressNextClick = function () {
    this._suppressClick = true;
    const self = this;
    if (this._suppressTimer) {
      try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
    }
    this._suppressTimer = setTimeout(function () {
      self._suppressTimer = 0;
      self._suppressClick = false;
    }, 0);
  };

  /* ¿El puntero está sobre el divisor precio/oscilador (±5 px, SPEC §22.2)? */
  Chart.prototype._nearPaneDivider = function (g, pos) {
    if (!g || !g.pane || !(g.pane.h > 0) || !(g.plot.w > 0)) return false;
    if (pos.x < g.plot.x || pos.x > g.plot.x + g.plot.w) return false;
    return Math.abs(pos.y - g.pane.y) <= PANE_DIVIDER_HIT;
  };

  Chart.prototype._syncCursor = function (pos) {
    if (!this.el) return;
    if (this._priceDrag) { this._setCursor('ns-resize'); return; }
    if (this._timeAxisDrag) { this._setCursor('ew-resize'); return; }
    if (this._paneDrag) { this._setCursor('row-resize'); return; }
    if (this._drag) { this._setCursor('grabbing'); return; }
    const g = this._geoOrZero();
    const axis = axisAt(g, pos);
    const priceHover = axis === 'price';
    const timeHover = axis === 'time';
    if (priceHover !== this._priceAxisHover || timeHover !== this._timeAxisHover) {
      this._priceAxisHover = priceHover;
      this._timeAxisHover = timeHover;
      this.requestDraw();
    }
    if (priceHover) { this._setCursor('ns-resize'); return; }
    if (timeHover) { this._setCursor('ew-resize'); return; }
    const near = this._nearPaneDivider(g, pos);
    if (near !== this._paneHover) {
      this._paneHover = near;
      this.requestDraw();
    }
    this._setCursor(near ? 'row-resize' : (this._pointInChart(g, pos) ? 'crosshair' : 'default'));
  };

  Chart.prototype._handlePointerDown = function (e) {
    if (this._destroyed || !this._candles.length) return;
    if (e.button !== 0 && e.button !== 1) return;
    const pos = this._eventPos(e);
    const g = this._syncGeometry();
    /* SPEC §26: las barras de los ejes tienen prioridad y no inician pan ni
     * crosshair. Se comprueban antes del divisor del oscilador y del pan. */
    const axis = axisAt(g, pos);
    if (axis === 'price') { this._beginPriceDrag(e, pos, g); return; }
    if (axis === 'time') { this._beginTimeAxisDrag(e, pos, g); return; }
    /* SPEC §22.2: arrastrar el divisor del oscilador (±5 px) redimensiona el
     * panel y NO inicia pan. Se comprueba antes que cualquier otro arrastre. */
    if (this._nearPaneDivider(g, pos)) {
      this._paneDrag = {
        id: e.pointerId,
        usableH: Math.max(1, g.timeAxis.y),
        moved: false
      };
      this._hideCrosshair();
      try {
        if (this.container.setPointerCapture && e.pointerId !== undefined) {
          this.container.setPointerCapture(e.pointerId);
        }
      } catch (_) { /* sin captura */ }
      try { e.preventDefault(); } catch (_) { /* ignore */ }
      this._suppressClick = false;
      if (this._suppressTimer) {
        try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
        this._suppressTimer = 0;
      }
      this._setCursor('row-resize');
      return;
    }
    if (!this._pointInChart(g, pos)) return;
    this._drag = {
      id: e.pointerId,
      startX: pos.x,
      startY: pos.y,
      view: { from: this._view.from, to: this._view.to },
      barSpacing: g.barSpacing,
      moved: false,
      button: e.button
    };
    try {
      if (this.container.setPointerCapture && e.pointerId !== undefined) {
        this.container.setPointerCapture(e.pointerId);
      }
    } catch (_) { /* sin captura */ }
    try { e.preventDefault(); } catch (_) { /* ignore */ }
    this._suppressClick = false;
    if (this._suppressTimer) {
      try { clearTimeout(this._suppressTimer); } catch (_) { /* ignore */ }
      this._suppressTimer = 0;
    }
    this._setCursor('grabbing');
  };

  Chart.prototype._handlePointerMove = function (e) {
    if (this._destroyed) return;
    const pos = this._eventPos(e);
    if (this._priceDrag) {
      /* Escala vertical (SPEC §26): estira/comprime manteniendo el precio
       * anclado bajo el cursor. El modo manual se activa al primer movimiento. */
      const priceDrag = this._priceDrag;
      const dy = pos.y - priceDrag.startY;
      if (!priceDrag.moved && Math.abs(dy) > 1) priceDrag.moved = true;
      if (priceDrag.moved) {
        if (this._priceScaleMode !== 'manual') {
          this._manualScale = { min: priceDrag.startScale.min, max: priceDrag.startScale.max };
          this._priceScaleMode = 'manual';
          this._scaleDirty = true;
          this._ticksDirty = true;
          this._emitPriceScale(true);
        }
        const next = priceScaleForDrag(priceDrag.startScale, priceDrag.anchorPrice, dy);
        if (next) {
          this._manualScale = next;
          this._scaleDirty = true;
          this._ticksDirty = true;
          this._emitPriceScale(false);
          this.requestDraw();
        }
      }
      this._syncCursor(pos);
      return;
    }
    if (this._timeAxisDrag) {
      /* Zoom horizontal (SPEC §26) anclado al punto de arrastre. */
      const timeDrag = this._timeAxisDrag;
      const dx = pos.x - timeDrag.startX;
      if (!timeDrag.moved && Math.abs(dx) > 1) timeDrag.moved = true;
      if (timeDrag.moved) {
        const next = timeViewForAxisDrag(
          timeDrag.startView, timeDrag.anchor, timeDrag.startBarSpacing, dx, MIN_BARS, this._spanCap()
        );
        const clamped = clampViewPosition(next, this._candles.length);
        this._applyView(clamped.from, clamped.to);
      }
      this._syncCursor(pos);
      return;
    }
    if (this._paneDrag) {
      const usableH = this._paneDrag.usableH > 0 ? this._paneDrag.usableH : 1;
      const ratio = (usableH - pos.y) / usableH;
      if (this._applyPaneRatio(ratio)) {
        this._paneDrag.moved = true;
        this._emitPaneRatio(false);
      }
      this._syncCursor(pos);
      return;
    }
    if (this._drag) {
      const dx = pos.x - this._drag.startX;
      const dy = pos.y - this._drag.startY;
      if (!this._drag.moved && Math.abs(dx) + Math.abs(dy) > 3) this._drag.moved = true;
      if (this._drag.moved) {
        const bars = dx / (this._drag.barSpacing > 0 ? this._drag.barSpacing : 1);
        const next = clampViewPosition(panView(this._drag.view, bars), this._candles.length);
        this._applyView(next.from, next.to);
        emit('chart:pan', { from: this._view.from, to: this._view.to });
      }
    }
    this._updateCrosshair(pos);
    this._syncCursor(pos);
  };

  Chart.prototype._updateCrosshair = function (pos) {
    const g = this._syncGeometry();
    const ch = this._crosshair;
    const n = this._candles.length;
    const plot = g.plot;
    const inX = pos.x >= plot.x && pos.x <= plot.x + plot.w;
    const inPrice = inX && pos.y >= plot.y && pos.y <= plot.y + plot.h;
    const inPane = !!(g.pane && inX && pos.y >= g.pane.y && pos.y <= g.pane.y + g.pane.h);
    const inside = inPrice || inPane;
    ch.x = pos.x;
    ch.y = pos.y;
    ch.inside = inside;
    ch.insidePrice = inPrice;
    ch.price = inPrice ? priceForY(g, pos.y) : null;
    if (inside && n && g.barSpacing > 0) {
      const ci = clamp(Math.round(indexForX(g, pos.x)), 0, n - 1);
      const c = this._candles[ci] || null;
      ch.candle = c;
      ch.index = ci;
      ch.snapX = xForIndex(g, ci);
      ch.time = c ? c.t : null;
    } else {
      ch.candle = null;
      ch.index = null;
      ch.snapX = ch.x;
      ch.time = null;
    }
    this.requestDraw();
    emit('chart:crosshair', {
      x: pos.x, y: pos.y, index: ch.index, time: ch.time,
      price: ch.price, inside: inside, candle: ch.candle
    });
  };

  Chart.prototype._handlePointerUp = function (e) {
    if (this._priceDrag) {
      const priceDrag = this._priceDrag;
      this._priceDrag = null;
      try {
        if (this.container.releasePointerCapture && priceDrag.id !== undefined) {
          this.container.releasePointerCapture(priceDrag.id);
        }
      } catch (_) { /* sin captura */ }
      this._emitPriceScale(true);
      if (priceDrag.moved) this._suppressNextClick();
      this._syncCursor(this._eventPos(e));
      return;
    }
    if (this._timeAxisDrag) {
      const timeDrag = this._timeAxisDrag;
      this._timeAxisDrag = null;
      try {
        if (this.container.releasePointerCapture && timeDrag.id !== undefined) {
          this.container.releasePointerCapture(timeDrag.id);
        }
      } catch (_) { /* sin captura */ }
      if (timeDrag.moved) this._suppressNextClick();
      this._syncCursor(this._eventPos(e));
      return;
    }
    if (this._paneDrag) {
      const paneDrag = this._paneDrag;
      this._paneDrag = null;
      try {
        if (this.container.releasePointerCapture && paneDrag.id !== undefined) {
          this.container.releasePointerCapture(paneDrag.id);
        }
      } catch (_) { /* sin captura */ }
      /* Valor final garantizado aunque la emisión throttled estuviera en curso */
      this._emitPaneRatio(true);
      if (paneDrag.moved) this._suppressNextClick();
      this._syncCursor(this._eventPos(e));
      return;
    }
    if (!this._drag) return;
    const drag = this._drag;
    this._drag = null;
    try {
      if (this.container.releasePointerCapture && drag.id !== undefined) {
        this.container.releasePointerCapture(drag.id);
      }
    } catch (_) { /* sin captura */ }
    if (drag.moved) this._suppressNextClick();
    this._syncCursor(this._eventPos(e));
  };

  Chart.prototype._handlePointerCancel = function () {
    if (this._priceDrag) {
      const priceDrag = this._priceDrag;
      this._priceDrag = null;
      try {
        if (this.container.releasePointerCapture && priceDrag.id !== undefined) {
          this.container.releasePointerCapture(priceDrag.id);
        }
      } catch (_) { /* sin captura */ }
      this._emitPriceScale(true);
      this._setCursor('crosshair');
      return;
    }
    if (this._timeAxisDrag) {
      const timeDrag = this._timeAxisDrag;
      this._timeAxisDrag = null;
      try {
        if (this.container.releasePointerCapture && timeDrag.id !== undefined) {
          this.container.releasePointerCapture(timeDrag.id);
        }
      } catch (_) { /* sin captura */ }
      this._setCursor('crosshair');
      return;
    }
    if (this._paneDrag) {
      const paneDrag = this._paneDrag;
      this._paneDrag = null;
      try {
        if (this.container.releasePointerCapture && paneDrag.id !== undefined) {
          this.container.releasePointerCapture(paneDrag.id);
        }
      } catch (_) { /* sin captura */ }
      this._emitPaneRatio(true);
      this._setCursor('crosshair');
      return;
    }
    if (!this._drag) return;
    this._drag = null;
    this._setCursor('crosshair');
  };

  Chart.prototype._handlePointerLeave = function () {
    if (this._destroyed) return;
    let redraw = false;
    if (this._paneHover) { this._paneHover = false; redraw = true; }
    if (this._priceAxisHover) { this._priceAxisHover = false; redraw = true; }
    if (this._timeAxisHover) { this._timeAxisHover = false; redraw = true; }
    if (redraw) this.requestDraw();
    this._hideCrosshair();
  };

  Chart.prototype._handleWheel = function (e) {
    if (this._destroyed || !this._candles.length) return;
    if (this._paneDrag || this._priceDrag || this._timeAxisDrag) return;
    try { e.preventDefault(); } catch (_) { /* ignore */ }
    const g = this._syncGeometry();
    const pos = this._eventPos(e);
    let dy = numOr(e.deltaY, 0);
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 100;
    if (!isFinite(dy) || dy === 0) return;
    const factor = Math.exp(clamp(dy, -260, 260) * 0.0018);
    if (!(factor > 0) || !isFinite(factor)) return;
    const anchor = clamp(indexForX(g, pos.x), g.visible.from, g.visible.to - 1);
    const cap = this._spanCap();
    const next = clampViewPosition(zoomView(this._view, anchor, factor, MIN_BARS, cap), this._candles.length);
    this._applyView(next.from, next.to);
    emit('chart:zoom', {
      from: this._view.from,
      to: this._view.to,
      barSpacing: this._syncGeometry().barSpacing,
      factor: factor
    });
  };

  Chart.prototype._handleClick = function (e) {
    if (this._destroyed) return;
    if (this._suppressClick) {
      this._suppressClick = false;
      return;
    }
    const info = this._pointInfo(this._eventPos(e));
    emit('chart:click', {
      x: info.x, y: info.y, index: info.index, time: info.time,
      price: info.price, button: e.button, event: e
    });
  };

  Chart.prototype._handleDblClick = function (e) {
    if (this._destroyed) return;
    const pos = this._eventPos(e);
    const g = this._syncGeometry();
    const info = this._pointInfo(pos);
    const axis = axisAt(g, pos);
    const payload = { x: info.x, y: info.y, index: info.index, price: info.price, axis: axis, event: e };
    /* SPEC §26: doble clic en el eje de precio => autoescala; en el de tiempo
     * => fitContent. En el área de velas se mantiene el comportamiento previo. */
    if (axis === 'price') {
      this.setPriceScaleMode('auto');
      emit('chart:dblclick', payload);
      return;
    }
    this.fitContent();
    emit('chart:dblclick', payload);
  };

  Chart.prototype._handleContextMenu = function (e) {
    if (this._destroyed) return;
    try { e.preventDefault(); } catch (_) { /* ignore */ }
    const info = this._pointInfo(this._eventPos(e));
    emit('chart:contextmenu', {
      x: info.x, y: info.y, index: info.index, price: info.price,
      time: info.time, event: e
    });
  };

  /* ============================================================
   * 13. Captura PNG
   * ============================================================ */

  Chart.prototype.snapshot = function () {
    if (this._destroyed) return '';
    try {
      if (this._raf && typeof global.cancelAnimationFrame === 'function') {
        try { global.cancelAnimationFrame(this._raf); } catch (_) { /* ignore */ }
        this._raf = 0;
      }
      this._ensureScale();
      const g = this._syncGeometry();
      this._ensureTicks();
      this._paint(g);
      emit('chart:draw', { width: g.width, height: g.height, snapshot: true });
      const doc = global.document;
      if (!doc || !this._canvas) return '';
      const out = doc.createElement('canvas');
      out.width = Math.max(1, this._canvas.width);
      out.height = Math.max(1, this._canvas.height);
      const c = out.getContext('2d');
      if (!c) return '';
      c.fillStyle = this._colors.bg;
      c.fillRect(0, 0, out.width, out.height);
      c.drawImage(this._canvas, 0, 0);
      if (this._drawCanvas) {
        try { c.drawImage(this._drawCanvas, 0, 0); } catch (_) { /* capa de dibujos opcional */ }
      }
      return out.toDataURL('image/png');
    } catch (_) {
      try { return this._canvas ? this._canvas.toDataURL('image/png') : ''; } catch (__) { return ''; }
    }
  };

  /* ============================================================
   * 14. Exportación
   * ============================================================ */

  IV.Chart = Chart;

  /* Lógica pura expuesta para pruebas ejecutables con node (sin DOM). */
  Chart.pure = {
    clamp: clamp,
    isNum: isNum,
    xForIndex: xForIndex,
    indexForX: indexForX,
    yForPrice: yForPrice,
    priceForY: priceForY,
    timeAtIndex: timeAtIndex,
    indexForTime: indexForTime,
    nearestCandleIndex: nearestCandleIndex,
    xForTime: xForTime,
    timeForX: timeForX,
    barsSpan: barsSpan,
    fitView: fitView,
    fitAllView: fitAllView,
    clampPaneRatio: clampPaneRatio,
    shouldCompress: shouldCompress,
    compressCandles: compressCandles,
    clampPriceScale: clampPriceScale,
    priceScaleForDrag: priceScaleForDrag,
    barSpacingForAxisDrag: barSpacingForAxisDrag,
    timeViewForAxisDrag: timeViewForAxisDrag,
    axisAt: axisAt,
    zoomView: zoomView,
    panView: panView,
    clampViewPosition: clampViewPosition,
    centerView: centerView,
    visibleRangeIndices: visibleRangeIndices,
    buildScale: buildScale,
    niceStep: niceStep,
    stepDecimals: stepDecimals,
    priceTicks: priceTicks,
    barStepFor: barStepFor,
    formatTimeLabel: formatTimeLabel,
    formatCrosshairTime: formatCrosshairTime,
    columnLayout: columnLayout,
    normalizeSeries: normalizeSeries,
    ind: {
      sma: smaSeries,
      ema: emaSeries,
      bollinger: bollingerSeries,
      vwap: vwapSeries,
      rsi: rsiSeries,
      macd: macdSeries,
      stoch: stochSeries
    }
  };
  Chart.DEFAULTS = DEFAULTS;
  Chart.version = '1.0.0';
})(typeof window !== 'undefined' ? window : globalThis);


