/*!
 * InverTrack · js/indicators.js
 * Indicadores técnicos PUROS (sin DOM ni red) y snapshot de análisis `analyze()`.
 * Expone `IV.Indicators`. Depende de `js/util.js` (IV.util).
 * Autor: data-dev · 2026-12-03
 *
 * Convenciones:
 *  - Las velas de entrada son `{t (s), o, h, l, c, v}`; aquí se sanean, ordenan
 *    por `t` y se deduplican antes de calcular (nunca se muta la entrada).
 *  - Toda serie se devuelve como `[{t, v}]` alineada por vela y solo desde que
 *    hay datos suficientes. La alineación es exacta: `t` es el de la vela.
 *  - Las funciones no lanzan excepciones con entradas inválidas: devuelven [] o
 *    el objeto con series vacías.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  const YEAR_SEC = 365 * 86400;
  const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

  /* ============================================================
   * Utilidades internas
   * ============================================================ */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function toPeriod(p) {
    const n = Math.floor(Number(p));
    return isNum(n) && n >= 1 ? n : 0;
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function mean(arr) {
    if (!arr.length) return NaN;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  /** Sanea velas: numéricas finitas, h/l ordenados, ascendentes y sin duplicados. */
  function clean(candles) {
    if (!Array.isArray(candles) || !candles.length) return [];
    const out = [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (!c || typeof c !== 'object') continue;
      let t = Number(c.t), o = Number(c.o), h = Number(c.h), l = Number(c.l), cl = Number(c.c);
      const v = c.v == null ? 0 : Number(c.v);
      if (!isNum(t) || !isNum(o) || !isNum(h) || !isNum(l) || !isNum(cl)) continue;
      if (l > h) { const tmp = h; h = l; l = tmp; }
      out.push({ t: t, o: o, h: h, l: l, c: cl, v: isNum(v) && v > 0 ? v : 0 });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    const uniq = [];
    for (let i = 0; i < out.length; i++) {
      if (uniq.length && uniq[uniq.length - 1].t === out[i].t) uniq[uniq.length - 1] = out[i];
      else uniq.push(out[i]);
    }
    return uniq;
  }

  function lastValue(series) {
    return series && series.length ? series[series.length - 1].v : null;
  }

  /** EMA dispersa sobre valores; null donde no hay suficientes datos. */
  function emaValues(values, period) {
    const out = new Array(values.length).fill(null);
    const p = toPeriod(period);
    if (!p || values.length < p) return out;
    const k = 2 / (p + 1);
    let sum = 0;
    for (let i = 0; i < p; i++) sum += values[i];
    let prev = sum / p; // semilla = SMA del primer tramo
    out[p - 1] = prev;
    for (let i = p; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  /** SMA sobre una serie [{t,v}] ya existente. */
  function smaSeries(src, period) {
    const p = toPeriod(period);
    const out = [];
    if (!p || !src || src.length < p) return out;
    let sum = 0;
    for (let i = 0; i < src.length; i++) {
      sum += src[i].v;
      if (i >= p) sum -= src[i - p].v;
      if (i >= p - 1) out.push({ t: src[i].t, v: sum / p });
    }
    return out;
  }

  /** Desviación típica poblacional de un tramo de cierres. */
  function popStdev(values, from, count) {
    let m = 0;
    for (let i = from; i < from + count; i++) m += values[i];
    m /= count;
    let acc = 0;
    for (let i = from; i < from + count; i++) {
      const d = values[i] - m;
      acc += d * d;
    }
    return Math.sqrt(acc / count);
  }

  /* ============================================================
   * Medias móviles
   * ============================================================ */
  function sma(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period);
    if (!p || cs.length < p) return [];
    const out = [];
    let sum = 0;
    for (let i = 0; i < cs.length; i++) {
      sum += cs[i].c;
      if (i >= p) sum -= cs[i - p].c;
      if (i >= p - 1) out.push({ t: cs[i].t, v: sum / p });
    }
    return out;
  }

  /** EMA con semilla SMA del primer tramo (convención TradingView). */
  function ema(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period);
    if (!p || cs.length < p) return [];
    const out = [];
    const k = 2 / (p + 1);
    let sum = 0;
    for (let i = 0; i < p; i++) sum += cs[i].c;
    let prev = sum / p;
    out.push({ t: cs[p - 1].t, v: prev });
    for (let i = p; i < cs.length; i++) {
      prev = cs[i].c * k + prev * (1 - k);
      out.push({ t: cs[i].t, v: prev });
    }
    return out;
  }

  /** WMA con pesos lineales 1..period. */
  function wma(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period);
    if (!p || cs.length < p) return [];
    const denom = (p * (p + 1)) / 2;
    const out = [];
    for (let i = p - 1; i < cs.length; i++) {
      let acc = 0;
      for (let k = 0; k < p; k++) acc += cs[i - p + 1 + k].c * (k + 1);
      out.push({ t: cs[i].t, v: acc / denom });
    }
    return out;
  }

  /* ============================================================
   * RSI (Wilder)
   * ============================================================ */
  function rsiFrom(avgGain, avgLoss) {
    if (avgGain === 0 && avgLoss === 0) return 50; // serie totalmente plana
    if (avgLoss === 0) return 100;
    if (avgGain === 0) return 0;
    return 100 - 100 / (1 + avgGain / avgLoss);
  }

  function rsi(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period == null ? 14 : period);
    if (!p || cs.length <= p) return [];
    let gain = 0, loss = 0;
    for (let i = 1; i <= p; i++) {
      const d = cs[i].c - cs[i - 1].c;
      if (d >= 0) gain += d; else loss -= d;
    }
    let avgGain = gain / p;
    let avgLoss = loss / p;
    const out = [{ t: cs[p].t, v: rsiFrom(avgGain, avgLoss) }];
    for (let i = p + 1; i < cs.length; i++) {
      const d = cs[i].c - cs[i - 1].c;
      const g = d > 0 ? d : 0;
      const l = d < 0 ? -d : 0;
      avgGain = (avgGain * (p - 1) + g) / p;
      avgLoss = (avgLoss * (p - 1) + l) / p;
      out.push({ t: cs[i].t, v: rsiFrom(avgGain, avgLoss) });
    }
    return out;
  }

  /* ============================================================
   * MACD
   * ============================================================ */
  function macd(candles, opts) {
    const cs = clean(candles);
    const o = opts || {};
    const fast = toPeriod(o.fast == null ? 12 : o.fast);
    const slow = toPeriod(o.slow == null ? 26 : o.slow);
    const sig = toPeriod(o.signal == null ? 9 : o.signal);
    if (!fast || !slow || !sig || cs.length < slow) return { macd: [], signal: [], hist: [] };

    const closes = cs.map(function (c) { return c.c; });
    const emaFast = emaValues(closes, fast);
    const emaSlow = emaValues(closes, slow);
    const macdSparse = new Array(cs.length).fill(null);
    let first = -1;
    for (let i = 0; i < cs.length; i++) {
      if (emaFast[i] != null && emaSlow[i] != null) {
        macdSparse[i] = emaFast[i] - emaSlow[i];
        if (first < 0) first = i;
      }
    }
    if (first < 0) return { macd: [], signal: [], hist: [] };
    const macdSeq = macdSparse.slice(first);
    const sigSparse = emaValues(macdSeq, sig);

    const macdOut = [], sigOut = [], histOut = [];
    for (let i = 0; i < cs.length; i++) {
      if (macdSparse[i] == null) continue;
      macdOut.push({ t: cs[i].t, v: macdSparse[i] });
      const si = i - first;
      if (si >= 0 && sigSparse[si] != null) {
        sigOut.push({ t: cs[i].t, v: sigSparse[si] });
        histOut.push({ t: cs[i].t, v: macdSparse[i] - sigSparse[si] });
      }
    }
    return { macd: macdOut, signal: sigOut, hist: histOut };
  }

  /* ============================================================
   * Bandas de Bollinger
   * ============================================================ */
  function bollinger(candles, opts) {
    const cs = clean(candles);
    const o = opts || {};
    const p = toPeriod(o.period == null ? 20 : o.period);
    const mult = isNum(+o.mult) && +o.mult > 0 ? +o.mult : 2;
    if (!p || cs.length < p) return { upper: [], mid: [], lower: [] };
    const closes = cs.map(function (c) { return c.c; });
    const upper = [], mid = [], lower = [];
    for (let i = p - 1; i < cs.length; i++) {
      const m = mean(closes.slice(i - p + 1, i + 1));
      const sd = popStdev(closes, i - p + 1, p);
      mid.push({ t: cs[i].t, v: m });
      upper.push({ t: cs[i].t, v: m + mult * sd });
      lower.push({ t: cs[i].t, v: m - mult * sd });
    }
    return { upper: upper, mid: mid, lower: lower };
  }

  /* ============================================================
   * ATR / rango verdadero
   * ============================================================ */
  function trueRanges(cs) {
    const tr = new Array(cs.length);
    for (let i = 0; i < cs.length; i++) {
      if (i === 0) tr[i] = cs[i].h - cs[i].l;
      else tr[i] = Math.max(
        cs[i].h - cs[i].l,
        Math.abs(cs[i].h - cs[i - 1].c),
        Math.abs(cs[i].l - cs[i - 1].c)
      );
    }
    return tr;
  }

  /** ATR de Wilder: semilla = media de los `period` primeros TR. */
  function atr(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period == null ? 14 : period);
    if (!p || cs.length < p) return [];
    const tr = trueRanges(cs);
    let sum = 0;
    for (let i = 0; i < p; i++) sum += tr[i];
    let prev = sum / p;
    const out = [{ t: cs[p - 1].t, v: prev }];
    for (let i = p; i < cs.length; i++) {
      prev = (prev * (p - 1) + tr[i]) / p;
      out.push({ t: cs[i].t, v: prev });
    }
    return out;
  }

  /* ============================================================
   * Estocástico (%K suavizado / %D)
   * ============================================================ */
  function stoch(candles, opts) {
    const cs = clean(candles);
    const o = opts || {};
    const kP = toPeriod(o.k == null ? 14 : o.k);
    const dP = toPeriod(o.d == null ? 3 : o.d);
    const smooth = toPeriod(o.smooth == null ? 3 : o.smooth);
    if (!kP || !dP || !smooth || cs.length < kP) return { k: [], d: [] };
    const raw = [];
    for (let i = kP - 1; i < cs.length; i++) {
      let hh = -Infinity, ll = Infinity;
      for (let j = i - kP + 1; j <= i; j++) {
        if (cs[j].h > hh) hh = cs[j].h;
        if (cs[j].l < ll) ll = cs[j].l;
      }
      const rng = hh - ll;
      raw.push({ t: cs[i].t, v: rng > 0 ? (100 * (cs[i].c - ll)) / rng : 50 });
    }
    const kS = smaSeries(raw, smooth);
    const dS = smaSeries(kS, dP);
    return { k: kS, d: dS };
  }

  /* ============================================================
   * VWAP
   * ============================================================ */
  function vwap(candles, opts) {
    const cs = clean(candles);
    if (!cs.length) return [];
    const o = opts || {};
    const p = o.period == null ? 0 : toPeriod(o.period);
    const out = [];
    const pvArr = [], vArr = [];
    let cumPV = 0, cumV = 0, prev = null;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      const tp = (c.h + c.l + c.c) / 3;
      const pv = tp * c.v;
      pvArr.push(pv);
      vArr.push(c.v);
      cumPV += pv;
      cumV += c.v;
      if (p > 0 && i >= p) {
        cumPV -= pvArr[i - p];
        cumV -= vArr[i - p];
      }
      let val;
      if (cumV > 1e-12) val = cumPV / cumV;
      else val = prev == null ? tp : prev;
      out.push({ t: c.t, v: val });
      prev = val;
    }
    return out;
  }

  /* ============================================================
   * OBV
   * ============================================================ */
  function obv(candles) {
    const cs = clean(candles);
    const out = [];
    let acc = 0;
    for (let i = 0; i < cs.length; i++) {
      if (i > 0) {
        if (cs[i].c > cs[i - 1].c) acc += cs[i].v;
        else if (cs[i].c < cs[i - 1].c) acc -= cs[i].v;
      }
      out.push({ t: cs[i].t, v: acc });
    }
    return out;
  }

  /* ============================================================
   * ADX (Wilder)
   * ============================================================ */
  function adx(candles, period) {
    const cs = clean(candles);
    const p = toPeriod(period == null ? 14 : period);
    if (!p || cs.length < 2 * p) return [];
    const n = cs.length;
    const tr = trueRanges(cs);
    const plusDM = new Array(n).fill(0);
    const minusDM = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      const up = cs[i].h - cs[i - 1].h;
      const down = cs[i - 1].l - cs[i].l;
      plusDM[i] = up > down && up > 0 ? up : 0;
      minusDM[i] = down > up && down > 0 ? down : 0;
    }
    // sumas de Wilder iniciales sobre los primeros `p` elementos
    let sumTr = 0, sumP = 0, sumM = 0;
    for (let i = 0; i < p; i++) { sumTr += tr[i]; sumP += plusDM[i]; sumM += minusDM[i]; }
    const dx = new Array(n).fill(null);
    function computeDX(i) {
      const pdi = sumTr > 0 ? (100 * sumP) / sumTr : 0;
      const mdi = sumTr > 0 ? (100 * sumM) / sumTr : 0;
      const total = pdi + mdi;
      dx[i] = total > 0 ? (100 * Math.abs(pdi - mdi)) / total : 0;
    }
    computeDX(p - 1);
    for (let i = p; i < n; i++) {
      sumTr = sumTr - sumTr / p + tr[i];
      sumP = sumP - sumP / p + plusDM[i];
      sumM = sumM - sumM / p + minusDM[i];
      computeDX(i);
    }
    // ADX = media de Wilder de DX; primer valor en 2p-2
    let value = 0;
    for (let i = p - 1; i <= 2 * p - 2; i++) value += dx[i];
    value /= p;
    const out = [{ t: cs[2 * p - 2].t, v: value }];
    for (let i = 2 * p - 1; i < n; i++) {
      value = (value * (p - 1) + dx[i]) / p;
      out.push({ t: cs[i].t, v: value });
    }
    return out;
  }

  /* ============================================================
   * Pivotes (swing points)
   * ============================================================ */
  function swingPoints(candles, opts) {
    const cs = clean(candles);
    const o = opts || {};
    const lb = toPeriod(o.lookback == null ? 5 : o.lookback) || 1;
    const out = [];
    for (let i = lb; i <= cs.length - 1 - lb; i++) {
      let isHigh = true, isLow = true;
      for (let k = 1; k <= lb; k++) {
        if (!(cs[i].h > cs[i - k].h && cs[i].h >= cs[i + k].h)) isHigh = false;
        if (!(cs[i].l < cs[i - k].l && cs[i].l <= cs[i + k].l)) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) out.push({ index: i, t: cs[i].t, price: cs[i].h, kind: 'high' });
      if (isLow) out.push({ index: i, t: cs[i].t, price: cs[i].l, kind: 'low' });
    }
    return out;
  }

  /* ============================================================
   * Soportes y resistencias por agrupamiento (clustering) con tolerancia
   * ============================================================ */
  function supportResistance(candles, opts) {
    const cs = clean(candles);
    const o = opts || {};
    const lookback = toPeriod(o.lookback == null ? 120 : o.lookback) || 120;
    const tol = isNum(+o.tolerancePct) && +o.tolerancePct > 0 ? +o.tolerancePct : 0.6;
    const maxLevels = toPeriod(o.maxLevels == null ? 6 : o.maxLevels) || 6;
    const empty = { levels: [], support: null, resistance: null };
    if (cs.length < 5) return empty;

    const window = cs.slice(Math.max(0, cs.length - lookback));
    const last = window[window.length - 1].c;
    const pivots = swingPoints(window, { lookback: window.length >= 40 ? 3 : 2 });
    if (!pivots.length) {
      // Sin pivotes claros: al menos el mínimo/máximo del tramo como referencia.
      let hi = -Infinity, lo = Infinity;
      for (let i = 0; i < window.length; i++) {
        if (window[i].h > hi) hi = window[i].h;
        if (window[i].l < lo) lo = window[i].l;
      }
      return {
        levels: [],
        support: lo < last ? lo : null,
        resistance: hi > last ? hi : null
      };
    }

    // Agrupamiento greedy por cercanía relativa a la media del grupo.
    const sorted = pivots.slice().sort(function (a, b) { return a.price - b.price; });
    const clusters = [];
    for (let i = 0; i < sorted.length; i++) {
      const price = sorted[i].price;
      let target = null;
      for (let k = 0; k < clusters.length; k++) {
        const cl = clusters[k];
        const meanPrice = cl.sum / cl.count;
        if (Math.abs(price - meanPrice) / meanPrice * 100 <= tol) { target = cl; break; }
      }
      if (target) {
        target.sum += price;
        target.count += 1;
      } else {
        clusters.push({ sum: price, count: 1 });
      }
    }

    // Toques reales: velas del tramo cuyo rango cruza el nivel (±tol %).
    const levels = clusters.map(function (cl) {
      const price = cl.sum / cl.count;
      let touches = 0;
      const band = (price * tol) / 100;
      for (let i = 0; i < window.length; i++) {
        if (window[i].h >= price - band && window[i].l <= price + band) touches++;
      }
      const ratio = touches / window.length;
      const strength = clamp(
        1 + Math.round((ratio >= 0.25 ? 4 : ratio >= 0.18 ? 3 : ratio >= 0.12 ? 2 : ratio >= 0.06 ? 1 : 0)),
        1, 5
      );
      const bandPct = tol / 100;
      const kind = price < last * (1 - bandPct) ? 'support'
        : price > last * (1 + bandPct) ? 'resistance'
          : 'both';
      return { price: price, strength: strength, touches: touches, kind: kind };
    });

    // Top `maxLevels` por fuerza y, a igualdad, por cercanía al precio actual.
    levels.sort(function (a, b) {
      if (b.strength !== a.strength) return b.strength - a.strength;
      return Math.abs(a.price - last) - Math.abs(b.price - last);
    });
    const top = levels.slice(0, maxLevels).sort(function (a, b) { return a.price - b.price; });

    let support = null, resistance = null;
    for (let i = 0; i < top.length; i++) {
      const lv = top[i];
      if ((lv.kind === 'support' || lv.kind === 'both') && lv.price < last) {
        if (support == null || lv.price > support) support = lv.price;
      }
      if ((lv.kind === 'resistance' || lv.kind === 'both') && lv.price > last) {
        if (resistance == null || lv.price < resistance) resistance = lv.price;
      }
    }
    // Fallback: máximo/mínimo del tramo (datos reales, nunca inventados).
    if (support == null) {
      let lo = Infinity;
      for (let i = 0; i < window.length; i++) if (window[i].l < lo) lo = window[i].l;
      if (lo < last) support = lo;
    }
    if (resistance == null) {
      let hi = -Infinity;
      for (let i = 0; i < window.length; i++) if (window[i].h > hi) hi = window[i].h;
      if (hi > last) resistance = hi;
    }
    return { levels: top, support: support, resistance: resistance };
  }

  /* ============================================================
   * Fibonacci
   * ============================================================ */
  function fibLevels(high, low) {
    const h = Number(high), l = Number(low);
    if (!isNum(h) || !isNum(l) || h === l) return [];
    const top = Math.max(h, l), bottom = Math.min(h, l);
    const span = top - bottom;
    return FIB_RATIOS.map(function (r) {
      return { ratio: r, label: (r * 100).toFixed(1) + '%', price: top - span * r };
    });
  }

  /* ============================================================
   * Patrones de velas
   * ============================================================ */
  function detectPatterns(candles) {
    const cs = clean(candles);
    const out = [];
    if (cs.length < 3) return out;

    function candleStats(c) {
      const body = Math.abs(c.c - c.o);
      const range = c.h - c.l;
      const upper = c.h - Math.max(c.o, c.c);
      const lower = Math.min(c.o, c.c) - c.l;
      return { body: body, range: range, upper: upper, lower: lower, bull: c.c >= c.o };
    }

    for (let i = 1; i < cs.length; i++) {
      const cur = cs[i];
      const prev = cs[i - 1];
      const s = candleStats(cur);
      const sp = candleStats(prev);
      if (s.range <= 0) continue;

      // Doji
      if (s.body <= s.range * 0.1) {
        out.push({
          index: i, kind: 'doji', direction: 'neutral', name: 'Doji',
          note: 'Cuerpo muy pequeño: indecisión entre compradores y vendedores.'
        });
      }

      // Martillo / estrella fugaz (con contexto de tendencia previa)
      const downtrend = i >= 3 && cs[i - 1].c < cs[i - 3].c;
      const uptrend = i >= 3 && cs[i - 1].c > cs[i - 3].c;
      if (s.body > 0 && s.lower >= s.body * 2 && s.upper <= s.body && downtrend) {
        out.push({
          index: i, kind: 'hammer', direction: 'bull', name: 'Martillo',
          note: 'Sombra inferior larga tras caída: posible giro al alza.'
        });
      }
      if (s.body > 0 && s.upper >= s.body * 2 && s.lower <= s.body && uptrend) {
        out.push({
          index: i, kind: 'shooting_star', direction: 'bear', name: 'Estrella fugaz',
          note: 'Sombra superior larga tras subida: posible giro a la baja.'
        });
      }

      // Envolventes
      if (sp.body > 0) {
        if (sp.bull === false && s.bull === true && cur.c >= prev.o && cur.o <= prev.c) {
          out.push({
            index: i, kind: 'bullish_engulfing', direction: 'bull', name: 'Envolvente alcista',
            note: 'La vela verde envuelve por completo el cuerpo de la vela roja anterior.'
          });
        }
        if (sp.bull === true && s.bull === false && cur.c <= prev.o && cur.o >= prev.c) {
          out.push({
            index: i, kind: 'bearish_engulfing', direction: 'bear', name: 'Envolvente bajista',
            note: 'La vela roja envuelve por completo el cuerpo de la vela verde anterior.'
          });
        }
      }

      // Estrella de la mañana / del atardecer (3 velas)
      if (i >= 2) {
        const first = cs[i - 2];
        const mid = cs[i - 1];
        const sf = candleStats(first);
        const sm = candleStats(mid);
        if (sf.body > 0 && sm.range > 0 && sf.bull === false && s.bull === true &&
          sm.body <= sm.range * 0.35 && first.c > mid.c && cur.c > (first.o + first.c) / 2) {
          out.push({
            index: i, kind: 'morning_star', direction: 'bull', name: 'Estrella de la mañana',
            note: 'Tres velas con giro tras caída: señal de posible recuperación.'
          });
        }
        if (sf.body > 0 && sm.range > 0 && sf.bull === true && s.bull === false &&
          sm.body <= sm.range * 0.35 && first.c < mid.c && cur.c < (first.o + first.c) / 2) {
          out.push({
            index: i, kind: 'evening_star', direction: 'bear', name: 'Estrella del atardecer',
            note: 'Tres velas con giro tras subida: señal de posible agotamiento.'
          });
        }
      }

      // Tres soldados blancos / tres cuervos negros (necesita 3 velas)
      if (i >= 2) {
        const c0 = candleStats(cs[i - 2]), c1 = candleStats(cs[i - 1]);
        const c2 = s;
        if (c0.bull && c1.bull && c2.bull && cs[i].c > cs[i - 1].c && cs[i - 1].c > cs[i - 2].c &&
          c0.body > 0 && c1.body > 0 && c2.body > 0) {
          out.push({
            index: i, kind: 'three_white_soldiers', direction: 'bull', name: 'Tres soldados blancos',
            note: 'Tres velas alcistas consecutivas con cierres crecientes: presión compradora.'
          });
        }
        if (!c0.bull && !c1.bull && !c2.bull && cs[i].c < cs[i - 1].c && cs[i - 1].c < cs[i - 2].c &&
          c0.body > 0 && c1.body > 0 && c2.body > 0) {
          out.push({
            index: i, kind: 'three_black_crows', direction: 'bear', name: 'Tres cuervos negros',
            note: 'Tres velas bajistas consecutivas con cierres decrecientes: presión vendedora.'
          });
        }
      }
    }
    return out;
  }

  /* ============================================================
   * analyze() — snapshot técnico completo (SPEC §5)
   * ============================================================ */
  function emptySnapshot(reason) {
    return {
      ok: false,
      reason: reason || 'Sin datos suficientes',
      last: null,
      prevClose: null,
      change: null,
      changePct: null,
      ema20: null,
      ema50: null,
      ema200: null,
      sma20: null,
      sma50: null,
      sma200: null,
      vwap: null,
      trend: { direction: 'side', strength: 0, label: 'Lateral', emaAligned: false, priceVsEma200: null, slopePct: null },
      momentum: { rsi: null, rsiState: 'neutro', macdValue: null, macdSignal: null, macdHist: null, macdState: 'neutro', stochK: null, stochD: null },
      volatility: { atr: null, atrPct: null, bbWidth: null, bbPctB: null, regime: 'media' },
      volume: { last: null, avg20: null, ratio: null, state: 'normal' },
      levels: { support: null, resistance: null, supports: [], resistances: [], pivots: [] },
      structure: { higherHighs: 0, higherLows: 0, lowerHighs: 0, lowerLows: 0, description: 'Datos insuficientes para describir la estructura.' },
      range: { high: null, low: null, high52w: null, low52w: null, drawdownPct: null, distToHighPct: null, distToLowPct: null },
      patterns: [],
      score: 0,
      verdict: 'Neutro',
      risk: { atrPct: null, label: 'Medio', suggestedStop: null, target1: null, target2: null, rr: null },
      stats: { candles: 0, from: null, to: null, intervalSec: null }
    };
  }

  function decimalDigitsFor(v) {
    const a = Math.abs(v);
    if (!isNum(a) || a === 0) return 2;
    if (a >= 100) return 2;
    if (a >= 1) return 2;
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 4;
    if (a >= 0.001) return 5;
    return 6;
  }

  function roundPrice(v, ref) {
    if (!isNum(v)) return null;
    const f = Math.pow(10, decimalDigitsFor(ref));
    return Math.round(v * f) / f;
  }

  function medianDiff(cs) {
    if (cs.length < 2) return null;
    const diffs = [];
    for (let i = 1; i < cs.length; i++) diffs.push(cs[i].t - cs[i - 1].t);
    diffs.sort(function (a, b) { return a - b; });
    const m = Math.floor(diffs.length / 2);
    return diffs.length % 2 ? diffs[m] : (diffs[m - 1] + diffs[m]) / 2;
  }

  function analyze(candles) {
    let snap;
    try {
      snap = analyzeImpl(candles);
    } catch (e) {
      snap = emptySnapshot('No se pudo analizar la serie: ' + (e && e.message ? e.message : 'error'));
    }
    return snap;
  }

  function analyzeImpl(candles) {
    const cs = clean(candles);
    const n = cs.length;
    const snap = emptySnapshot(null);
    const stats = snap.stats;
    stats.candles = n;
    stats.from = n ? cs[0].t : null;
    stats.to = n ? cs[n - 1].t : null;
    stats.intervalSec = n > 1 ? medianDiff(cs) : null;

    if (!n) {
      snap.ok = false;
      snap.reason = 'No hay velas para analizar.';
      return snap;
    }

    const last = cs[n - 1].c;
    const prevClose = n > 1 ? cs[n - 2].c : null;
    snap.last = last;
    snap.prevClose = prevClose;
    snap.change = prevClose != null ? last - prevClose : null;
    snap.changePct = prevClose ? ((last - prevClose) / prevClose) * 100 : null;

    // --- Medias y VWAP ---
    const ema20 = lastValue(ema(cs, 20));
    const ema50 = lastValue(ema(cs, 50));
    const ema200 = lastValue(ema(cs, 200));
    const sma20 = lastValue(sma(cs, 20));
    const sma50 = lastValue(sma(cs, 50));
    const sma200 = lastValue(sma(cs, 200));
    const vwapSeries = vwap(cs, {});
    snap.ema20 = ema20;
    snap.ema50 = ema50;
    snap.ema200 = ema200;
    snap.sma20 = sma20;
    snap.sma50 = sma50;
    snap.sma200 = sma200;
    snap.vwap = lastValue(vwapSeries);

    // --- Momentum ---
    const rsiSeries = rsi(cs, 14);
    const rsiVal = lastValue(rsiSeries);
    const macdObj = macd(cs, {});
    const macdValue = lastValue(macdObj.macd);
    const macdSignal = lastValue(macdObj.signal);
    const macdHist = lastValue(macdObj.hist);
    const stochObj = stoch(cs, {});
    const stochK = lastValue(stochObj.k);
    const stochD = lastValue(stochObj.d);

    snap.momentum.rsi = rsiVal;
    snap.momentum.rsiState = rsiVal == null ? 'neutro' : rsiVal >= 70 ? 'sobrecompra' : rsiVal <= 30 ? 'sobreventa' : 'neutro';
    snap.momentum.macdValue = macdValue;
    snap.momentum.macdSignal = macdSignal;
    snap.momentum.macdHist = macdHist;
    snap.momentum.macdState = macdHist == null ? 'neutro' : macdHist > 0 ? 'alcista' : macdHist < 0 ? 'bajista' : 'neutro';
    snap.momentum.stochK = stochK;
    snap.momentum.stochD = stochD;

    // --- Volatilidad ---
    const atrVal = lastValue(atr(cs, 14));
    const bb = bollinger(cs, { period: 20, mult: 2 });
    const bbUpper = lastValue(bb.upper);
    const bbMid = lastValue(bb.mid);
    const bbLower = lastValue(bb.lower);
    const atrPct = atrVal != null && last ? (atrVal / last) * 100 : null;
    const bbWidth = bbUpper != null && bbMid ? ((bbUpper - bbLower) / bbMid) * 100 : null;
    const bbPctB = bbUpper != null && bbUpper !== bbLower ? ((last - bbLower) / (bbUpper - bbLower)) * 100 : null;
    snap.volatility.atr = atrVal;
    snap.volatility.atrPct = atrPct;
    snap.volatility.bbWidth = bbWidth;
    snap.volatility.bbPctB = bbPctB;
    snap.volatility.regime = atrPct == null ? 'media' : atrPct < 1 ? 'baja' : atrPct < 3 ? 'media' : 'alta';

    // --- Volumen ---
    const volWindow = cs.slice(Math.max(0, n - 20));
    const lastVol = cs[n - 1].v;
    const avg20 = mean(volWindow.map(function (c) { return c.v; }));
    const volRatio = avg20 > 0 ? lastVol / avg20 : null;
    snap.volume.last = lastVol;
    snap.volume.avg20 = isNum(avg20) ? avg20 : null;
    snap.volume.ratio = volRatio;
    snap.volume.state = volRatio == null ? 'normal' : volRatio < 0.7 ? 'bajo' : volRatio > 1.5 ? 'alto' : 'normal';

    // --- Niveles (soportes / resistencias / pivotes) ---
    const sr = supportResistance(cs, { lookback: Math.min(n, 180), tolerancePct: 0.6, maxLevels: 6 });
    snap.levels.support = sr.support;
    snap.levels.resistance = sr.resistance;
    const supports = [], resistances = [];
    sr.levels.forEach(function (lv) {
      if (lv.kind === 'support' || lv.kind === 'both') supports.push(lv.price);
      if (lv.kind === 'resistance' || lv.kind === 'both') resistances.push(lv.price);
    });
    supports.sort(function (a, b) { return b - a; });
    resistances.sort(function (a, b) { return a - b; });
    snap.levels.supports = supports;
    snap.levels.resistances = resistances;
    snap.levels.pivots = swingPoints(cs, { lookback: 3 }).slice(-8);

    // --- Estructura de máximos/mínimos ---
    const swings = swingPoints(cs, { lookback: 5 });
    const highs = swings.filter(function (p) { return p.kind === 'high'; }).slice(-6).map(function (p) { return p.price; });
    const lows = swings.filter(function (p) { return p.kind === 'low'; }).slice(-6).map(function (p) { return p.price; });
    let hh = 0, lh = 0, hl = 0, ll = 0;
    for (let i = 1; i < highs.length; i++) {
      if (highs[i] > highs[i - 1]) hh++; else lh++;
    }
    for (let i = 1; i < lows.length; i++) {
      if (lows[i] > lows[i - 1]) hl++; else ll++;
    }
    snap.structure.higherHighs = hh;
    snap.structure.higherLows = hl;
    snap.structure.lowerHighs = lh;
    snap.structure.lowerLows = ll;
    if (highs.length >= 2 && lows.length >= 2) {
      const lastHighUp = highs[highs.length - 1] > highs[highs.length - 2];
      const lastLowUp = lows[lows.length - 1] > lows[lows.length - 2];
      if (lastHighUp && lastLowUp) snap.structure.description = 'Máximos y mínimos crecientes (HH/HL): estructura alcista.';
      else if (!lastHighUp && !lastLowUp) snap.structure.description = 'Máximos y mínimos decrecientes (LH/LL): estructura bajista.';
      else if (lastHighUp && !lastLowUp) snap.structure.description = 'Máximos crecientes pero mínimos decrecientes: expansión con riesgo de volteo.';
      else snap.structure.description = 'Máximos decrecientes y mínimos crecientes: compresión, estructura mixta.';
    } else {
      snap.structure.description = 'Aún no hay suficientes pivotes para describir la estructura.';
    }

    // --- Rango / 52 semanas ---
    const intervalSec = stats.intervalSec;
    const barsYear = intervalSec > 0 ? Math.round((52 * 7 * 86400) / intervalSec) : n;
    const rangeWindow = cs.slice(Math.max(0, n - clamp(barsYear, 20, n)));
    let high = -Infinity, low = Infinity;
    for (let i = 0; i < rangeWindow.length; i++) {
      if (rangeWindow[i].h > high) high = rangeWindow[i].h;
      if (rangeWindow[i].l < low) low = rangeWindow[i].l;
    }
    snap.range.high = isFinite(high) ? high : null;
    snap.range.low = isFinite(low) ? low : null;
    snap.range.high52w = isFinite(high) ? high : null;
    snap.range.low52w = isFinite(low) ? low : null;
    snap.range.drawdownPct = isFinite(high) && high ? ((last - high) / high) * 100 : null;
    snap.range.distToHighPct = isFinite(high) && high ? ((high - last) / high) * 100 : null;
    snap.range.distToLowPct = isFinite(low) && low ? ((last - low) / low) * 100 : null;

    // --- Tendencia ---
    const trend = snap.trend;
    const e20Series = ema(cs, 20);
    let slopePct = null;
    if (e20Series.length > 20) {
      const a = e20Series[e20Series.length - 21].v;
      if (a) slopePct = ((e20Series[e20Series.length - 1].v - a) / a) * 100;
    }
    trend.slopePct = slopePct;
    trend.emaAligned = e0Aligned(snap);
    trend.priceVsEma200 = ema200 == null ? null : last > ema200 ? 'above' : 'below';

    let up = 0, down = 0;
    function vote(condUp, condDown) { if (condUp) up++; else if (condDown) down++; }
    if (ema20 != null && ema50 != null) vote(ema20 > ema50, ema20 < ema50);
    if (ema50 != null && ema200 != null) vote(ema50 > ema200, ema50 < ema200);
    if (ema200 != null) vote(last > ema200, last < ema200);
    if (slopePct != null) vote(slopePct > 0.1, slopePct < -0.1);
    if (ema20 != null) vote(last > ema20, last < ema20);
    const totalVotes = up + down || 1;
    if (up >= 4 && up > down) trend.direction = 'up';
    else if (down >= 4 && down > up) trend.direction = 'down';
    else if (up > down + 1) trend.direction = 'up';
    else if (down > up + 1) trend.direction = 'down';
    else trend.direction = 'side';
    trend.strength = trend.direction === 'side'
      ? Math.round((1 - Math.abs(up - down) / totalVotes) * 50)
      : Math.round((Math.max(up, down) / 5) * 100);
    trend.label = trend.direction === 'up' ? 'Alcista' : trend.direction === 'down' ? 'Bajista' : 'Lateral';

    // --- Patrones recientes ---
    const pats = detectPatterns(cs).filter(function (p) { return p.index >= Math.max(0, n - 12); });
    snap.patterns = pats.slice(-8).map(function (p) {
      return { name: p.name, direction: p.direction, note: p.note };
    });

    // --- Score técnico (-100..100) ---
    // Pesos documentados: tendencia 42, momentum 34, volatilidad/volumen 24.
    let score = 0;
    if (ema20 != null && ema50 != null) score += ema20 > ema50 ? 12 : -12;
    if (ema50 != null && ema200 != null) score += ema50 > ema200 ? 10 : -10;
    if (ema200 != null) score += last > ema200 ? 8 : -8;
    if (slopePct != null) score += clamp(slopePct * 2.5, -12, 12);
    if (macdHist != null && atrVal) score += clamp((macdHist / atrVal) * 6, -14, 14);
    if (rsiVal != null) {
      score += clamp((rsiVal - 50) * 0.5, -10, 10);
      if (rsiVal >= 75) score -= 4; // sobrecompra: prima de riesgo
      if (rsiVal <= 25) score += 4; // sobreventa: rebote probable
    }
    if (stochK != null && stochD != null) score += stochK > stochD ? 4 : stochK < stochD ? -4 : 0;
    if (volRatio != null && snap.changePct != null) {
      if (volRatio > 1.3) score += snap.changePct > 0 ? 3 : -3;
    }
    if (bbPctB != null) {
      if (bbPctB > 100) score -= 3;
      else if (bbPctB < 0) score += 3;
    }
    score = Math.round(clamp(score, -100, 100));
    snap.score = score;
    snap.verdict = score >= 55 ? 'Alcista fuerte' : score >= 15 ? 'Alcista' : score > -15 ? 'Neutro' : score > -55 ? 'Bajista' : 'Bajista fuerte';

    // --- Gestión de riesgo sugerida (derivada de ATR y niveles) ---
    const biasUp = score >= 0;
    const atrRef = atrVal == null ? last * 0.005 : atrVal;
    let stop, target1, target2;
    if (biasUp) {
      stop = last - atrRef * 1.5;
      if (sr.support != null && sr.support < last && sr.support > stop - atrRef) stop = sr.support * 0.998;
      target1 = sr.resistance != null && sr.resistance > last && sr.resistance <= last + atrRef * 4 ? sr.resistance : last + atrRef * 2;
      target2 = last + atrRef * 3.5;
    } else {
      stop = last + atrRef * 1.5;
      if (sr.resistance != null && sr.resistance > last && sr.resistance < stop + atrRef) stop = sr.resistance * 1.002;
      target1 = sr.support != null && sr.support < last && sr.support >= last - atrRef * 4 ? sr.support : last - atrRef * 2;
      target2 = last - atrRef * 3.5;
    }
    const riskAmt = Math.abs(last - stop);
    const rewardAmt = Math.abs(target1 - last);
    snap.risk.atrPct = atrPct;
    snap.risk.label = atrPct == null ? 'Medio' : atrPct < 1.2 ? 'Bajo' : atrPct < 3 ? 'Medio' : 'Alto';
    snap.risk.suggestedStop = roundPrice(stop, last);
    snap.risk.target1 = roundPrice(target1, last);
    snap.risk.target2 = roundPrice(target2, last);
    snap.risk.rr = riskAmt > 0 ? Math.round((rewardAmt / riskAmt) * 100) / 100 : null;

    // --- Ok / motivo ---
    if (n < 60) {
      snap.ok = false;
      snap.reason = 'Se necesitan al menos 60 velas para un análisis completo (hay ' + n + ').';
    } else {
      snap.ok = true;
      snap.reason = null;
    }
    return snap;
  }

  function e0Aligned(snap) {
    const e20 = snap.ema20, e50 = snap.ema50, e200 = snap.ema200;
    if (e20 == null || e50 == null || e200 == null) return false;
    return (e20 > e50 && e50 > e200) || (e20 < e50 && e50 < e200);
  }

  /* ============================================================
   * API pública
   * ============================================================ */
  IV.Indicators = {
    sma: sma,
    ema: ema,
    wma: wma,
    rsi: rsi,
    macd: macd,
    bollinger: bollinger,
    atr: atr,
    stoch: stoch,
    vwap: vwap,
    obv: obv,
    adx: adx,
    swingPoints: swingPoints,
    supportResistance: supportResistance,
    fibLevels: fibLevels,
    detectPatterns: detectPatterns,
    analyze: analyze,
    // Extras documentados (puros):
    trueRange: function (candles) { return trueRanges(clean(candles)); },
    FIB_RATIOS: FIB_RATIOS.slice()
  };
})(typeof window !== 'undefined' ? window : globalThis);
