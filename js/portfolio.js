/*!
 * InverTrack · js/portfolio.js
 * Pestaña «Cartera»: posiciones con P&L en vivo, totales, donut de asignación,
 * tabla ordenable, formulario modal con validación, persistencia local
 * (iv.portfolio.v1) e importación/exportación JSON y CSV.
 * Rol: panels-dev · 2026-12-03
 *
 * API pública (SPEC §10):
 *   IV.Portfolio.mount(el, ctx) -> void
 *   IV.Portfolio.positions()    -> position[]
 *   IV.Portfolio.refresh()      -> void
 *
 * Ampliación documentada: IV.Portfolio.calc expone la lógica pura (sin DOM)
 * usada por esta pestaña y por tests/panels.test.js. No altera el contrato.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  /* ============================================================
   * Constantes y estado
   * ============================================================ */
  const STORE_KEY = 'portfolio.v1';
  const CONCENTRATION_LIMIT = 40; // % del valor de la cartera
  const PALETTE = ['#2962ff', '#26a69a', '#f5a623', '#e040fb', '#ef5350',
    '#00bcd4', '#8bc34a', '#ff9800', '#9c27b0', '#78909c'];
  /* Campos por los que se puede ordenar la lista de posiciones. */
  const SORT_FIELDS = [
    { key: 'value', label: 'Valor' },
    { key: 'pnlPct', label: 'P&L %' },
    { key: 'pnl', label: 'P&L' },
    { key: 'symbol', label: 'Símbolo' },
    { key: 'qty', label: 'Cantidad' },
    { key: 'avgPrice', label: 'P. medio' },
    { key: 'price', label: 'P. actual' }
  ];
  /* Colores del rayo de entrada: según el precio actual frente al precio medio. */
  const ENTRY_COLORS = { up: '#26a69a', down: '#ef5350', neutral: '#2962ff' };

  const state = {
    mounted: false,
    ctx: null,
    el: null,
    root: null,
    refs: {},
    data: { cash: 0, currency: 'USD', positions: [] },
    quotes: Object.create(null),
    quoteIds: '',
    lastFetch: Object.create(null),
    offBus: [],
    unsub: null,
    sort: { key: 'value', dir: 'desc' },
    renderTimer: null
  };

  /* ============================================================
   * Helpers defensivos
   * ============================================================ */
  function ctxApi() {
    return state.ctx && typeof state.ctx === 'object' ? state.ctx : {};
  }

  function toast(msg, type, ms) {
    const c = ctxApi();
    try {
      if (typeof c.toast === 'function') { c.toast(msg, type, ms); return; }
    } catch (_) { /* ignora */ }
    try { U.toast(msg, type, ms); } catch (_) { /* ignora */ }
  }

  function confirmDialog(msg, opts) {
    const c = ctxApi();
    try {
      if (typeof c.confirm === 'function') return Promise.resolve(c.confirm(msg, opts));
    } catch (_) { /* ignora */ }
    try { return U.confirm(msg, opts); } catch (_) { return Promise.resolve(false); }
  }

  function emit(evt, payload) {
    try {
      const bus = ctxApi().bus || U.bus;
      if (bus && typeof bus.emit === 'function') bus.emit(evt, payload);
    } catch (_) { /* ignora */ }
  }

  function market() {
    const M = IV.Market;
    return M && typeof M === 'object' ? M : null;
  }

  function specFor(symbolId) {
    const id = symbolId == null ? '' : String(symbolId);
    const M = market();
    try {
      if (M && typeof M.byId === 'function') {
        const spec = M.byId(id);
        if (spec && typeof spec === 'object' && spec.id) return spec;
      }
    } catch (_) { /* ignora */ }
    return {
      id: id, label: id, name: id, type: 'custom',
      currency: (state.data && state.data.currency) || 'USD', exchange: '', basePrice: 1
    };
  }

  function symbolLabel(symbolId) {
    const spec = specFor(symbolId);
    return (spec && (spec.label || spec.id)) || String(symbolId || '');
  }

  function getActiveSymbolId() {
    const c = ctxApi();
    try {
      if (typeof c.getSymbolId === 'function') return String(c.getSymbolId() || '');
    } catch (_) { /* ignora */ }
    return '';
  }

  function candlesSafe() {
    const c = ctxApi();
    try {
      if (typeof c.getCandles === 'function') {
        const list = c.getCandles();
        return Array.isArray(list) ? list : [];
      }
    } catch (_) { /* ignora */ }
    return [];
  }

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /** Convierte números o textos («1.234,5» / «1234.5») a número; NaN si no es válido. */
  /**
   * Convierte un número o texto localizado (es/en) a número; NaN si no es válido.
   * Reglas SPEC §31:
   *  - con ambos separadores, el último es decimal y el otro de miles;
   *  - solo puntos/comas en grupos de 3 y sin empezar por 0 → separador de miles;
   *  - en cualquier otro caso el separador es decimal (permite `.00005`).
   */
  function toNum(v) {
    if (isNum(v)) return v;
    if (typeof v === 'number') return NaN; // NaN / Infinity
    if (typeof v !== 'string') return NaN;
    let s = v.trim().replace(/\s+/g, '');
    if (!s) return NaN;
    let sign = 1;
    if (s.charAt(0) === '-' || s.charAt(0) === '+') {
      if (s.charAt(0) === '-') sign = -1;
      s = s.slice(1);
    }
    if (!s) return NaN;
    const signed = (sign < 0 ? '-' : '') + s;
    if (!/^[0-9.,]+$/.test(s)) {
      // Notación científica (1e-5) sí; cualquier otra cosa no.
      if (!/^-?\d+(?:[eE][+-]?\d+)?$/.test(signed)) return NaN;
      const exp = Number(signed);
      return isFinite(exp) ? exp : NaN;
    }
    const hasDot = s.indexOf('.') >= 0;
    const hasComma = s.indexOf(',') >= 0;
    let out;
    if (hasDot && hasComma) {
      const dotLast = s.lastIndexOf('.') > s.lastIndexOf(',');
      const decimalSep = dotLast ? '.' : ',';
      const groupSep = dotLast ? ',' : '.';
      out = s.split(groupSep).join('');
      out = out.replace(decimalSep, '.');
      if (out.indexOf('.') !== out.lastIndexOf('.')) return NaN;
    } else if (hasDot) {
      if (/^\d{1,3}(?:\.\d{3})+$/.test(s) && s.charAt(0) !== '0') {
        out = s.split('.').join('');
      } else {
        out = s;
      }
    } else if (hasComma) {
      if (/^\d{1,3}(?:,\d{3})+$/.test(s) && s.charAt(0) !== '0') {
        out = s.split(',').join('');
      } else {
        out = s.replace(/,/g, '.');
        if (out.indexOf('.') !== out.lastIndexOf('.')) return NaN;
      }
    } else {
      out = s;
    }
    const n = Number(out);
    if (!isFinite(n)) return NaN;
    return sign * n;
  }

  /**
   * Advertencia no bloqueante si el precio medio parece un error de formato
   * (más de 1000× por debajo de la cotización en cripto).
   */
  function priceScaleWarning(avgPrice, currentPrice, symbolType) {
    const type = String(symbolType === null || symbolType === undefined ? '' : symbolType)
      .trim().toLowerCase();
    if (type !== 'crypto') return null;
    if (!isNum(avgPrice) || avgPrice <= 0) return null;
    if (!isNum(currentPrice) || currentPrice <= 0) return null;
    if (avgPrice >= currentPrice / 1000) return null;
    return 'El precio medio parece demasiado bajo: el precio actual es ' +
      U.fmt.price(currentPrice) + '. ¿Quisiste escribir ' + U.fmt.price(avgPrice * 1000) + '? ' +
      'Recuerda que 49.000 = 49000 y 0,00005 = .00005 (los puntos pueden ser miles).';
  }

  function stamp() {
    try { return new Date().toISOString().slice(0, 10); } catch (_) { return 'cartera'; }
  }

  /* ============================================================
   * Lógica pura (testeable en node)
   * ============================================================ */
  /** Normaliza `openedAt`: acepta segundos Unix (10 dígitos) o milisegundos. */
  function openedAtMs(value) {
    if (!isNum(value) || value <= 0) return null;
    if (value > 1e8 && value < 1e12) return value * 1000;
    return value;
  }

  function sanitizePosition(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const symbolId = typeof raw.symbolId === 'string' ? raw.symbolId.trim() : '';
    const qty = toNum(raw.qty);
    const avgPrice = toNum(raw.avgPrice);
    if (!symbolId || !isNum(qty) || qty <= 0 || !isNum(avgPrice) || avgPrice <= 0) return null;
    const openedAt = openedAtMs(raw.openedAt);
    return {
      id: (typeof raw.id === 'string' && raw.id) ? raw.id : U.uid('pos'),
      symbolId: symbolId,
      qty: qty,
      avgPrice: avgPrice,
      openedAt: openedAt === null ? Date.now() : openedAt,
      note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
      showEntryRay: raw.showEntryRay === true
    };
  }

  function sanitizeData(raw) {
    const out = { cash: 0, currency: 'USD', positions: [] };
    if (!raw || typeof raw !== 'object') return out;
    const cash = toNum(raw.cash);
    if (isNum(cash)) out.cash = Math.max(0, cash);
    if (typeof raw.currency === 'string' && /^[A-Za-z]{2,4}$/.test(raw.currency.trim())) {
      out.currency = raw.currency.trim().toUpperCase();
    }
    const list = Array.isArray(raw.positions) ? raw.positions : [];
    for (let i = 0; i < list.length; i++) {
      const pos = sanitizePosition(list[i]);
      if (pos) out.positions.push(pos);
    }
    return out;
  }

  function positionMetrics(position, quote) {
    const p = position || {};
    const qtyRaw = toNum(p.qty);
    const avgRaw = toNum(p.avgPrice);
    const qty = isNum(qtyRaw) ? qtyRaw : 0;
    const avg = isNum(avgRaw) ? avgRaw : 0;
    const invested = qty * avg;
    // Una cotización solo es válida si el precio es finito y positivo.
    const quotedPrice = quote && isNum(quote.price) && quote.price > 0 ? quote.price : null;
    const estimated = quotedPrice === null;
    const mark = estimated ? avg : quotedPrice;
    const value = qty * mark;
    const pnl = estimated ? 0 : value - invested;
    const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;

    /* P&L del día: usar change/changePct y derivar el que falte (SPEC §27). */
    let dayPnl = 0;
    let dayPct = null;
    if (!estimated) {
      const changeRaw = toNum(quote.change);
      const pctRaw = toNum(quote.changePct);
      const hasChange = isNum(changeRaw);
      const hasPct = isNum(pctRaw);
      if (hasChange) {
        dayPnl = changeRaw * qty;
        if (hasPct) {
          dayPct = pctRaw;
        } else {
          const previous = quotedPrice - changeRaw;
          dayPct = previous > 0 ? (changeRaw / previous) * 100 : null;
        }
      } else if (hasPct) {
        const denom = 1 + pctRaw / 100;
        if (denom > 0) {
          const previous = quotedPrice / denom;
          if (isNum(previous) && previous > 0) {
            dayPnl = (quotedPrice - previous) * qty;
            dayPct = pctRaw;
          }
        }
      }
    }
    if (!isNum(dayPnl)) dayPnl = 0;
    if (!isNum(dayPct)) dayPct = null;

    return {
      id: p.id,
      symbolId: p.symbolId,
      symbolLabel: symbolLabel(p.symbolId),
      note: p.note || '',
      qty: qty,
      avgPrice: avg,
      openedAt: openedAtMs(p.openedAt),
      showEntryRay: p.showEntryRay === true,
      invested: invested,
      price: estimated ? null : quotedPrice,
      estimated: estimated,
      value: value,
      pnl: pnl,
      pnlPct: pnlPct,
      dayPnl: dayPnl,
      dayPct: dayPct
    };
  }

  function totals(positions, quotes) {
    const list = Array.isArray(positions) ? positions : [];
    const map = quotes && typeof quotes === 'object' ? quotes : {};
    const rows = list.map(function (p) { return positionMetrics(p, map[p && p.symbolId]); });
    let marketValue = 0;
    let invested = 0;
    let pnl = 0;
    let dayPnl = 0;
    let quoted = 0;
    rows.forEach(function (r) {
      marketValue += isNum(r.value) ? r.value : 0;
      invested += isNum(r.invested) ? r.invested : 0;
      pnl += isNum(r.pnl) ? r.pnl : 0;
      dayPnl += isNum(r.dayPnl) ? r.dayPnl : 0;
      if (!r.estimated) quoted++;
    });
    const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
    const prevValue = marketValue - dayPnl;
    const dayPct = prevValue > 0 ? (dayPnl / prevValue) * 100 : null;
    let best = null;
    let worst = null;
    rows.forEach(function (r) {
      if (r.estimated) return;
      if (!best || r.pnlPct > best.pnlPct) best = r;
      if (!worst || r.pnlPct < worst.pnlPct) worst = r;
    });
    return {
      rows: rows,
      count: rows.length,
      quoted: quoted,
      estimated: rows.length - quoted,
      marketValue: marketValue,
      invested: invested,
      pnl: pnl,
      pnlPct: pnlPct,
      dayPnl: dayPnl,
      dayPct: dayPct,
      best: best,
      worst: worst
    };
  }

  /** Asignación por activo: agrupa por symbolId y suma su valor (SPEC §27). */
  function allocation(input) {
    const rows = Array.isArray(input) ? input : (input && Array.isArray(input.rows) ? input.rows : []);
    const groups = Object.create(null);
    const order = [];
    rows.forEach(function (r) {
      if (!r) return;
      const symbolId = r.symbolId === null || r.symbolId === undefined ? '' : String(r.symbolId);
      const value = isNum(r.value) ? r.value : 0;
      let group = groups[symbolId];
      if (!group) {
        group = groups[symbolId] = {
          id: r.id,
          symbolId: symbolId,
          symbolLabel: r.symbolLabel || symbolLabel(symbolId),
          value: 0,
          ids: [],
          count: 0
        };
        order.push(group);
      }
      group.value += value;
      if (r.id && group.ids.indexOf(r.id) < 0) group.ids.push(r.id);
      group.count++;
    });
    let total = 0;
    order.forEach(function (g) { total += g.value; });
    const out = order.map(function (g) {
      return {
        id: g.id,
        symbolId: g.symbolId,
        symbolLabel: g.symbolLabel,
        value: g.value,
        weight: total > 0 ? (g.value / total) * 100 : 0,
        ids: g.ids.slice(),
        count: g.count
      };
    });
    out.sort(function (a, b) { return b.value - a.value; });
    return out;
  }

  function concentration(input) {
    const alloc = allocation(input);
    let max = null;
    alloc.forEach(function (a) { if (!max || a.weight > max.weight) max = a; });
    return {
      symbolId: max ? max.symbolId : null,
      symbolLabel: max ? max.symbolLabel : null,
      weight: max ? max.weight : 0,
      over: !!max && max.weight > CONCENTRATION_LIMIT,
      limit: CONCENTRATION_LIMIT
    };
  }

  function validatePosition(draft) {
    const errors = {};
    const d = draft && typeof draft === 'object' ? draft : {};
    if (!d.symbolId || !String(d.symbolId).trim()) errors.symbolId = 'Selecciona un símbolo.';
    const qty = toNum(d.qty);
    if (!isNum(qty)) errors.qty = 'Escribe una cantidad válida.';
    else if (qty <= 0) errors.qty = 'La cantidad debe ser mayor que 0.';
    const avg = toNum(d.avgPrice);
    if (!isNum(avg)) errors.avgPrice = 'Escribe un precio medio válido.';
    else if (avg <= 0) errors.avgPrice = 'El precio medio debe ser mayor que 0.';
    if (d.note && String(d.note).length > 200) errors.note = 'La nota no puede superar 200 caracteres.';
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  function sortRows(rows, key, dir) {
    const list = Array.isArray(rows) ? rows.slice() : [];
    const sign = dir === 'desc' ? -1 : 1;
    const k = key || 'value';
    list.sort(function (a, b) {
      if (k === 'symbol') {
        const x = String(a.symbolId || '').toLowerCase();
        const y = String(b.symbolId || '').toLowerCase();
        if (x < y) return -1 * sign;
        if (x > y) return 1 * sign;
        return 0;
      }
      let x = toNum(a[k]);
      let y = toNum(b[k]);
      if (!isNum(x)) x = 0;
      if (!isNum(y)) y = 0;
      return (x - y) * sign;
    });
    return list;
  }

  /* ---------- Entradas de posición en el gráfico (SPEC §25) ---------- */
  let entryDateFmt = null;

  /** Fecha corta tipo «12 mar» para la etiqueta del rayo de entrada. */
  function shortEntryDate(tsMs) {
    try {
      const date = new Date(isNum(tsMs) ? tsMs : 0);
      if (!isFinite(date.getTime())) return '';
      if (!entryDateFmt) {
        try {
          entryDateFmt = new Intl.DateTimeFormat(U.LOCALE || 'es-BO', {
            day: '2-digit', month: 'short'
          });
        } catch (_) {
          entryDateFmt = new Intl.DateTimeFormat('es', { day: '2-digit', month: 'short' });
        }
      }
      return entryDateFmt.format(date).replace(/\.$/, '').replace(/-/g, ' ');
    } catch (_) {
      return '';
    }
  }

  /** Etiqueta tipo «Compra 0,42 @ 48.200,00 · 12 mar». */
  function entryLabel(position) {
    const p = position || {};
    const qty = toNum(p.qty);
    const avg = toNum(p.avgPrice);
    const opened = openedAtMs(p.openedAt);
    const date = shortEntryDate(opened === null ? 0 : opened);
    let label = 'Compra ' + (isNum(qty) ? U.fmt.qty(qty) : '—') +
      ' @ ' + (isNum(avg) ? U.fmt.price(avg) : '—');
    if (date) label += ' · ' + date;
    return label;
  }

  /** Verde si el precio actual supera el de compra, rojo si está por debajo. */
  function entryColor(avgPrice, quotePrice) {
    if (isNum(avgPrice) && isNum(quotePrice)) {
      if (quotePrice > avgPrice) return ENTRY_COLORS.up;
      if (quotePrice < avgPrice) return ENTRY_COLORS.down;
    }
    return ENTRY_COLORS.neutral;
  }

  /** Filas para IV.Drawings.syncPositionRays() (sin DOM). */
  function buildEntryLines(positions, quotes, symbolId) {
    const list = Array.isArray(positions) ? positions : [];
    const map = quotes && typeof quotes === 'object' ? quotes : {};
    const filter = symbolId === null || symbolId === undefined ? '' : String(symbolId);
    const out = [];
    list.forEach(function (p) {
      if (!p || p.showEntryRay !== true) return;
      if (filter && String(p.symbolId) !== filter) return;
      const quote = map[p.symbolId];
      const quotePrice = quote && isNum(quote.price) && quote.price > 0 ? quote.price : null;
      const opened = openedAtMs(p.openedAt);
      out.push({
        positionId: p.id,
        symbolId: p.symbolId,
        t: (opened === null ? 0 : opened) / 1000,
        price: p.avgPrice,
        qty: p.qty,
        label: entryLabel(p),
        color: entryColor(p.avgPrice, quotePrice)
      });
    });
    return out;
  }

  /** Alterna la marca de entrada de una posición sin mutar la lista original. */
  function toggleEntryRay(positions, positionId) {
    const list = Array.isArray(positions) ? positions : [];
    let changed = false;
    const next = list.map(function (p) {
      if (!p || p.id !== positionId) return p;
      changed = true;
      return Object.assign({}, p, { showEntryRay: p.showEntryRay !== true });
    });
    return { positions: next, changed: changed };
  }

  /**
   * Acepta: array de posiciones, {cash,currency,positions} o el volcado completo
   * de IV.util.storage.exportAll({data:{'portfolio.v1':…}}).
   * Devuelve {ok, data?, count, skipped, error?}.
   */
  function parseImport(raw) {
    if (raw === null || raw === undefined) {
      return { ok: false, error: 'El archivo está vacío o no se pudo leer.' };
    }
    let src = raw;
    if (typeof raw === 'string') {
      try { src = JSON.parse(raw); } catch (_) {
        return { ok: false, error: 'El contenido no es un JSON válido.' };
      }
    }
    if (src && typeof src === 'object' && src.data && typeof src.data === 'object' && !Array.isArray(src.data)) {
      const data = src.data;
      const inner = data['portfolio.v1'] !== undefined ? data['portfolio.v1']
        : (data['iv.portfolio.v1'] !== undefined ? data['iv.portfolio.v1'] : null);
      if (inner !== undefined && inner !== null) src = inner;
    }
    if (Array.isArray(src)) src = { positions: src };
    if (!src || typeof src !== 'object') {
      return { ok: false, error: 'Formato no reconocido: se esperaba un objeto de cartera.' };
    }
    const list = Array.isArray(src.positions) ? src.positions : null;
    if (!list) {
      return { ok: false, error: 'El JSON no contiene una lista «positions».' };
    }
    const data = sanitizeData(src);
    if (!data.positions.length && list.length > 0) {
      return { ok: false, error: 'Ninguna posición tiene símbolo, cantidad y precio medio válidos.' };
    }
    return {
      ok: true,
      data: data,
      count: data.positions.length,
      skipped: Math.max(0, list.length - data.positions.length)
    };
  }

  /* ============================================================
   * Persistencia
   * ============================================================ */
  function loadData() {
    let raw = null;
    try { raw = U.storage.get(STORE_KEY, null); } catch (_) { raw = null; }
    return sanitizeData(raw);
  }

  function saveData() {
    try { return !!U.storage.set(STORE_KEY, state.data); } catch (_) { return false; }
  }

  /* ============================================================
   * Cotizaciones en vivo
   * ============================================================ */
  function positionIds() {
    return U.uniq(state.data.positions.map(function (p) { return p.symbolId; }));
  }

  function normalQuote(id, quote) {
    const out = Object.assign({}, quote);
    if (!out.id) out.id = id;
    return out;
  }

  function mergeQuotes(map) {
    if (!map || typeof map !== 'object') return false;
    let hit = false;
    const ids = positionIds();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const q = map[id];
      if (q && typeof q === 'object' && isNum(q.price)) {
        state.quotes[id] = normalQuote(id, q);
        hit = true;
      }
    }
    return hit;
  }

  function scheduleRender() {
    if (state.renderTimer) return;
    state.renderTimer = setTimeout(function () {
      state.renderTimer = null;
      renderAll();
    }, 120);
  }

  function fetchQuotes(ids) {
    const M = market();
    if (!M || typeof M.quote !== 'function') return;
    const now = Date.now();
    ids.forEach(function (id) {
      if (state.quotes[id] && now - (state.lastFetch[id] || 0) < 30000) return;
      state.lastFetch[id] = now;
      try {
        const res = M.quote(specFor(id));
        if (res && typeof res.then === 'function') {
          res.then(function (quote) {
            if (quote && typeof quote === 'object' && isNum(quote.price)) {
              state.quotes[id] = normalQuote(id, quote);
              scheduleRender();
            }
          }, function () { /* ignorado a propósito */ });
        }
      } catch (_) { /* proveedor no disponible */ }
    });
  }

  function syncQuotes() {
    const ids = positionIds();
    const key = ids.join('|');
    if (key === state.quoteIds && state.unsub) return;
    if (state.unsub) {
      try { state.unsub(); } catch (_) { /* ignora */ }
      state.unsub = null;
    }
    state.quoteIds = key;
    if (!ids.length) return;
    const M = market();
    if (M && typeof M.subscribeQuotes === 'function') {
      try {
        const specs = ids.map(specFor);
        state.unsub = M.subscribeQuotes(specs, function (quotesById) {
          try { if (mergeQuotes(quotesById)) scheduleRender(); } catch (_) { /* ignora */ }
        });
      } catch (e) {
        U.log('portfolio.subscribeQuotes', e);
        state.unsub = null;
      }
    }
    fetchQuotes(ids);
  }

  function onAppQuotes(payload) {
    try {
      const quotes = payload && (payload.quotes || payload);
      if (!quotes) return;
      let hit = false;
      const ids = positionIds();
      if (Array.isArray(quotes)) {
        quotes.forEach(function (q) {
          if (q && q.id && ids.indexOf(q.id) >= 0 && isNum(q.price)) {
            state.quotes[q.id] = normalQuote(q.id, q);
            hit = true;
          }
        });
      } else if (typeof quotes === 'object') {
        hit = mergeQuotes(quotes);
      }
      if (hit) scheduleRender();
    } catch (_) { /* ignora */ }
  }

  /* ============================================================
   * Estilos (inyectados una única vez)
   * ============================================================ */
  const CSS = [
    '#tab-portfolio .pf-root{display:flex;flex-direction:column;gap:10px;padding:10px 12px 22px;min-width:0}',
    '.pf-metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;min-width:0}',
    '.pf-metric{display:flex;flex-direction:column;gap:2px;padding:9px 10px;min-width:0}',
    '.pf-metric-label{font-size:10.5px;letter-spacing:.04em;text-transform:uppercase;color:var(--text-3,#8a93a6)}',
    '.pf-metric-value{font-size:16px;font-weight:650;line-height:1.25;font-variant-numeric:tabular-nums;color:var(--text,#e6e9f0);overflow-wrap:anywhere}',
    '.pf-metric-value.up{color:var(--up,#26a69a)}',
    '.pf-metric-value.down{color:var(--down,#ef5350)}',
    '.pf-metric-sub{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-2,#a7b0c0);min-height:16px}',
    '.pf-bestworst{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:3px 12px;font-size:11px;color:var(--text-2,#a7b0c0);padding:0 2px}',
    '.pf-bestworst .up{color:var(--up,#26a69a)}',
    '.pf-bestworst .down{color:var(--down,#ef5350)}',
    '.pf-cashline{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--text-2,#a7b0c0);padding:0 2px}',
    '.pf-cashline b{color:var(--text,#e6e9f0);font-weight:600}',
    '.pf-cashline .btn{margin-left:auto}',
    '.pf-conc{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:1.4;padding:8px 10px;border:1px solid rgba(240,185,11,.45);background:rgba(240,185,11,.12);border-radius:var(--radius-sm,8px);color:var(--text,#e6e9f0)}',
    '.pf-conc-icon{color:var(--warn,#f0b90b);font-weight:700}',
    '.pf-card{margin:0;overflow:hidden;min-width:0}',
    '.pf-card .card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.pf-count{font-weight:400}',
    '.pf-alloc-body{display:flex;align-items:center;gap:14px;flex-wrap:wrap;min-width:0}',
    '.pf-donut{flex:0 0 auto;width:138px;height:138px;max-width:100%}',
    '.pf-legend{flex:1 1 130px;min-width:120px;display:flex;flex-direction:column;gap:5px;max-height:170px;overflow:auto}',
    '.pf-legend-row{display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--text-2,#a7b0c0);min-width:0}',
    '.pf-dot{width:9px;height:9px;border-radius:3px;flex:0 0 auto}',
    '.pf-legend-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;color:var(--text,#e6e9f0)}',
    '.pf-legend-val{font-variant-numeric:tabular-nums;flex:0 0 auto}',
    '.pf-actions{display:flex;flex-wrap:wrap;gap:5px;justify-content:flex-end}',
    '.pf-pos-body{padding:0}',
    '.pf-listwrap{min-width:0;max-width:100%}',
    '.pf-sortbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 11px;border-bottom:1px solid var(--border,#2a3140);background:var(--bg-1,#1e222d)}',
    '.pf-sortlabel{font-size:10.5px;letter-spacing:.04em;text-transform:uppercase}',
    '.pf-sortsel{flex:1 1 auto;min-width:0;max-width:150px;padding:3px 6px;font-size:11.5px;height:auto}',
    '.pf-sortdir{flex:0 0 auto;min-width:26px;padding:2px 6px;font-size:11px;line-height:1.2}',
    '.pf-list{display:flex;flex-direction:column;min-width:0}',
    '.pf-row{display:flex;flex-direction:column;gap:3px;padding:8px 11px;border-bottom:1px solid var(--border,#2a3140);min-width:0}',
    '.pf-row:last-child{border-bottom:0}',
    '.pf-row:hover{background:var(--bg-3,rgba(255,255,255,.03))}',
    '.pf-row-top{display:flex;align-items:baseline;gap:8px;min-width:0}',
    '.pf-row-head{display:flex;align-items:baseline;gap:5px;min-width:0;flex:1 1 auto;overflow:hidden}',
    '.pf-row-sym{font-weight:650;color:var(--text,#e6e9f0);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
    '.pf-row-id{font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}',
    '.pf-row-nums{display:flex;align-items:center;gap:5px;flex:0 0 auto;white-space:nowrap}',
    '.pf-row-value{font-size:12.5px;font-weight:650;color:var(--text,#e6e9f0);font-variant-numeric:tabular-nums}',
    '.pf-row-meta{display:flex;align-items:center;justify-content:space-between;gap:3px 8px;flex-wrap:wrap;min-width:0;font-size:11px;line-height:1.35}',
    '.pf-row-meta-left{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}',
    '.pf-row-meta-right{display:flex;align-items:center;gap:4px;margin-left:auto;flex-wrap:wrap;justify-content:flex-end}',
    '.pf-meta{white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--text-2,#a7b0c0)}',
    '.pf-meta-sep{color:var(--text-3,#8a93a6)}',
    '.pf-meta-pnl{white-space:nowrap;font-weight:650;font-variant-numeric:tabular-nums;color:var(--text,#e6e9f0)}',
    '.pf-est-row .pf-row-sym,.pf-est-row .pf-meta,.pf-est-row .pf-meta-pnl{opacity:.86}',
    '.pf-row-actions{display:inline-flex;gap:2px;justify-content:flex-end;flex:0 0 auto}',
    '.pf-row-actions .btn{width:24px;height:24px;min-width:0;padding:0;line-height:1;font-size:13px;display:inline-flex;align-items:center;justify-content:center}',
    '.pf-entry-toggle{font-size:12px}',
    '.pf-entry-toggle.on{color:var(--accent,#2962ff);border-color:var(--accent,#2962ff)}',
    '.pf-entry-badge{font-size:9.5px;padding:1px 6px;white-space:nowrap}',
    '.pf-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:22px 12px;text-align:center}',
    '.pf-empty-title{font-weight:600;color:var(--text,#e6e9f0)}',
    '.pf-foot{padding:0 4px;line-height:1.4}',
    '.pf-form{display:flex;flex-direction:column;gap:10px}',
    '.pf-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}',
    '.pf-picker{position:relative}',
    '.pf-suggest{position:absolute;top:100%;left:0;right:0;z-index:40;margin-top:2px;background:var(--bg-2,#171b26);border:1px solid var(--border-2,#333c4e);border-radius:var(--radius-sm,8px);box-shadow:var(--shadow,0 12px 30px rgba(0,0,0,.45));max-height:230px;overflow:auto;padding:3px}',
    '.pf-suggest-item{display:flex;flex-direction:column;gap:1px;width:100%;text-align:left;border:0;background:transparent;color:var(--text,#e6e9f0);padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit}',
    '.pf-suggest-item:hover,.pf-suggest-item:focus-visible{background:var(--accent-soft,rgba(41,98,255,.16))}',
    '.pf-suggest-label{font-weight:600;font-size:12.5px}',
    '.pf-suggest-name{font-size:11px;color:var(--text-3,#8a93a6)}',
    '.pf-picked{margin-top:4px;min-height:14px;font-size:11px}',
    '.pf-err{color:var(--down,#ef5350);font-size:11px;margin-top:3px;display:block}',
    '.pf-invalid{border-color:var(--down,#ef5350)!important}',
    '.pf-price-hint{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px;font-size:11px;color:var(--text-3,#8a93a6)}',
    '.pf-price-hint .btn{padding:1px 7px;font-size:10.5px}',
    '.pf-avg-warn{margin-top:4px;font-size:11px;line-height:1.35;color:var(--warn,#f0b90b);overflow-wrap:anywhere}',
    '@media (max-width:1100px){.pf-metric{padding:8px}.pf-metric-value{font-size:14px}.pf-metric-label{font-size:10px}}',
    '@media (max-width:420px){.pf-metrics{grid-template-columns:1fr}}'
  ].join('\n');

  function injectStyles() {
    try {
      if (document.getElementById('portfolio-css')) return;
      const style = document.createElement('style');
      style.id = 'portfolio-css';
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {
      U.log('portfolio.injectStyles', e);
    }
  }

  /* ============================================================
   * Render
   * ============================================================ */
  function buildShell(el) {
    U.clear(el);
    const refs = (state.refs = {});
    const root = U.el('div', { class: 'pf-root' });

    refs.metrics = U.el('div', { class: 'pf-metrics' });
    refs.cashLine = U.el('div', { class: 'pf-cashline' });
    refs.conc = U.el('div', { class: 'pf-conc hidden', attrs: { role: 'status' } });

    refs.donut = U.el('canvas', {
      class: 'pf-donut',
      width: 138,
      height: 138,
      attrs: { 'aria-label': 'Asignación de la cartera', role: 'img' }
    });
    refs.legend = U.el('div', { class: 'pf-legend' });

    const allocCard = U.el('div', { class: 'card pf-card' },
      U.el('div', { class: 'card-head' }, U.el('div', { class: 'card-title' }, 'Asignación')),
      U.el('div', { class: 'card-body pf-alloc-body' }, refs.donut, refs.legend)
    );

    refs.count = U.el('span', { class: 'pf-count muted small' });
    refs.table = U.el('div', { class: 'pf-listwrap' });

    const actions = U.el('div', { class: 'pf-actions' },
      U.el('button', { class: 'btn primary sm', type: 'button', title: 'Añadir una posición', on: { click: function () { openForm(); } } }, '＋ Posición'),
      U.el('button', { class: 'btn ghost sm', type: 'button', title: 'Exportar la cartera a JSON', on: { click: exportJson } }, 'JSON'),
      U.el('button', { class: 'btn ghost sm', type: 'button', title: 'Exportar la cartera a CSV', on: { click: exportCsv } }, 'CSV'),
      U.el('button', { class: 'btn ghost sm', type: 'button', title: 'Importar una cartera desde JSON', on: { click: importJson } }, 'Importar'),
      U.el('button', { class: 'btn ghost sm', type: 'button', title: 'Vaciar la cartera', on: { click: clearPortfolio } }, 'Limpiar')
    );

    const posCard = U.el('div', { class: 'card pf-card' },
      U.el('div', { class: 'card-head' },
        U.el('div', { class: 'card-title' }, 'Posiciones ', refs.count),
        actions
      ),
      U.el('div', { class: 'card-body pf-pos-body' }, refs.table)
    );

    root.appendChild(refs.metrics);
    root.appendChild(refs.cashLine);
    root.appendChild(refs.conc);
    root.appendChild(allocCard);
    root.appendChild(posCard);
    root.appendChild(U.el('div', { class: 'pf-foot small muted' },
      'Guardado en este navegador. Si un símbolo no tiene cotización se usa el precio medio y el valor se marca como estimado.'));
    el.appendChild(root);
    state.root = root;
  }

  function currency() {
    return (state.data && state.data.currency) || 'USD';
  }

  function toneClass(v) {
    if (!isNum(v)) return 'muted';
    return v >= 0 ? 'up' : 'down';
  }

  function pctBadge(v) {
    if (!isNum(v)) return U.el('span', { class: 'badge muted' }, '—');
    return U.el('span', { class: 'badge ' + toneClass(v) }, U.fmt.pct(v));
  }

  function metricCard(label, valueText, tone, subNode) {
    return U.el('div', { class: 'card pf-metric' },
      U.el('div', { class: 'pf-metric-label' }, label),
      U.el('div', { class: 'pf-metric-value ' + (tone || '') }, valueText),
      subNode || U.el('div', { class: 'pf-metric-sub' })
    );
  }

  function renderMetrics(t) {
    const wrap = state.refs.metrics;
    if (!wrap) return;
    U.clear(wrap);
    const cur = currency();
    wrap.appendChild(metricCard(
      'Valor de mercado',
      U.fmt.money(t.marketValue, cur),
      '',
      U.el('div', { class: 'pf-metric-sub' },
        t.count + (t.count === 1 ? ' posición' : ' posiciones') +
        (t.estimated ? ' · ' + t.estimated + ' sin cotización' : ''))
    ));
    wrap.appendChild(metricCard(
      'Invertido',
      U.fmt.money(t.invested, cur),
      '',
      U.el('div', { class: 'pf-metric-sub' }, 'Coste de adquisición')
    ));
    wrap.appendChild(metricCard(
      'P&L total',
      U.fmt.money(t.pnl, cur),
      toneClass(t.pnl),
      U.el('div', { class: 'pf-metric-sub' }, pctBadge(t.pnlPct), ' sobre el invertido')
    ));
    wrap.appendChild(metricCard(
      'P&L del día',
      U.fmt.money(t.dayPnl, cur),
      toneClass(t.dayPnl),
      U.el('div', { class: 'pf-metric-sub' }, pctBadge(t.dayPct), ' variación 24 h')
    ));
    const bestWorst = U.el('div', { class: 'pf-bestworst' });
    if (t.best && t.worst) {
      bestWorst.appendChild(U.el('span', {}, 'Mejor: ',
        U.el('b', { class: 'up' }, t.best.symbolLabel + ' ' + U.fmt.pct(t.best.pnlPct))));
      bestWorst.appendChild(U.el('span', {}, 'Peor: ',
        U.el('b', { class: 'down' }, t.worst.symbolLabel + ' ' + U.fmt.pct(t.worst.pnlPct))));
    } else {
      bestWorst.appendChild(U.el('span', { class: 'muted' }, 'Aún sin cotizaciones para comparar el rendimiento.'));
    }
    wrap.appendChild(bestWorst);
  }

  function renderCash(t) {
    const wrap = state.refs.cashLine;
    if (!wrap) return;
    U.clear(wrap);
    const cur = currency();
    wrap.appendChild(U.el('span', {}, 'Efectivo: ',
      U.el('b', { class: 'mono num' }, U.fmt.money(state.data.cash, cur))));
    wrap.appendChild(U.el('span', { class: 'muted', attrs: { 'aria-hidden': 'true' } }, '·'));
    wrap.appendChild(U.el('span', {}, 'Total cuenta: ',
      U.el('b', { class: 'mono num' }, U.fmt.money(t.marketValue + state.data.cash, cur))));
    wrap.appendChild(U.el('button', {
      class: 'btn ghost sm', type: 'button', title: 'Editar el efectivo disponible',
      on: { click: editCash }
    }, 'Editar'));
  }

  function renderConcentration(t) {
    const node = state.refs.conc;
    if (!node) return;
    const c = concentration(t);
    if (!c.over) {
      node.classList.add('hidden');
      U.clear(node);
      return;
    }
    U.clear(node);
    node.appendChild(U.el('span', { class: 'pf-conc-icon', attrs: { 'aria-hidden': 'true' } }, '⚠'));
    node.appendChild(U.el('span', {},
      'Concentración: ',
      U.el('b', {}, c.symbolLabel || c.symbolId || '—'),
      ' representa ' + U.fmt.pct(c.weight, 1, false) +
      ' del valor de las posiciones (sin efectivo; más del ' + CONCENTRATION_LIMIT + ' %). ',
      'Diversificar reduce el riesgo por activo.'));
    node.classList.remove('hidden');
  }

  function drawDonut(canvas, slices) {
    if (!canvas) return;
    const size = 138;
    const dpr = Math.min(3, (global.devicePixelRatio || 1));
    try {
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      canvas.style.width = size + 'px';
      canvas.style.height = size + 'px';
      const g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const r = 59;
      const ir = 37;
      if (!slices.length) {
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.arc(cx, cy, ir, 0, Math.PI * 2, true);
        g.fillStyle = 'rgba(128,128,128,.18)';
        g.fill();
        return;
      }
      let total = 0;
      slices.forEach(function (s) { total += s.weight; });
      let angle = -Math.PI / 2;
      slices.forEach(function (s) {
        const frac = total > 0 ? s.weight / total : 0;
        const end = angle + frac * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx, cy);
        g.arc(cx, cy, r, angle, end);
        g.closePath();
        g.fillStyle = s.color || PALETTE[0];
        g.fill();
        angle = end;
      });
      g.globalCompositeOperation = 'destination-out';
      g.beginPath();
      g.arc(cx, cy, ir, 0, Math.PI * 2);
      g.fill();
      g.globalCompositeOperation = 'source-over';
    } catch (e) {
      U.log('portfolio.drawDonut', e);
    }
  }

  function renderDonut(t) {
    const canvas = state.refs.donut;
    const legend = state.refs.legend;
    if (!canvas || !legend) return;
    const colored = allocation(t).map(function (slice, i) {
      return Object.assign({}, slice, { color: PALETTE[i % PALETTE.length] });
    });
    drawDonut(canvas, colored);
    U.clear(legend);
    if (!colored.length) {
      legend.appendChild(U.el('div', { class: 'empty small' }, 'Añade posiciones para ver la asignación.'));
      return;
    }
    colored.slice(0, 8).forEach(function (slice) {
      legend.appendChild(U.el('div', { class: 'pf-legend-row' },
        U.el('span', { class: 'pf-dot', style: { background: slice.color } }),
        U.el('span', { class: 'pf-legend-name', title: slice.symbolId }, slice.symbolLabel),
        U.el('span', { class: 'pf-legend-val' }, U.fmt.pct(slice.weight, 1, false))
      ));
    });
    if (colored.length > 8) {
      legend.appendChild(U.el('div', { class: 'pf-legend-row muted small' },
        '+ ' + (colored.length - 8) + ' activos más'));
    }
  }

  function toggleSortDir() {
    state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
    renderAll();
  }

  function sortSelectNode() {
    const select = U.el('select', {
      class: 'select pf-sortsel',
      attrs: { 'aria-label': 'Ordenar las posiciones' }
    }, SORT_FIELDS.map(function (field) {
      return U.el('option', { value: field.key }, field.label);
    }));
    select.value = state.sort.key;
    select.addEventListener('change', function () {
      const key = select.value;
      state.sort.key = key;
      state.sort.dir = key === 'symbol' ? 'asc' : 'desc';
      renderAll();
    });
    return select;
  }

  function renderSortBar() {
    return U.el('div', { class: 'pf-sortbar' },
      U.el('span', { class: 'pf-sortlabel muted', attrs: { 'aria-hidden': 'true' } }, 'Ordenar'),
      sortSelectNode(),
      U.el('button', {
        class: 'btn ghost sm pf-sortdir',
        type: 'button',
        title: state.sort.dir === 'asc'
          ? 'Orden ascendente (clic para descendente)'
          : 'Orden descendente (clic para ascendente)',
        attrs: { 'aria-label': 'Invertir el orden' },
        on: { click: toggleSortDir }
      }, state.sort.dir === 'asc' ? '▲' : '▼')
    );
  }

  /** Fila compacta de 2 líneas por posición; cabe en paneles de 320-384 px. */
  function positionRow(r, cur) {
    const symbolTitle = r.symbolLabel + (r.note ? ' · ' + r.note : '') + ' · ' + r.symbolId;
    const head = U.el('div', { class: 'pf-row-head' },
      U.el('span', { class: 'pf-row-sym', title: symbolTitle }, r.symbolLabel),
      U.el('span', { class: 'pf-row-id small muted', title: r.symbolId }, r.symbolId)
    );
    const nums = U.el('div', { class: 'pf-row-nums' },
      U.el('span', {
        class: 'pf-row-value',
        title: r.estimated ? 'Valor estimado con el precio medio' : 'Valor de mercado'
      }, U.fmt.money(r.value, cur)),
      r.estimated
        ? U.el('span', { class: 'badge muted', title: 'Sin cotización: valor estimado' }, 'est.')
        : pctBadge(r.pnlPct)
    );

    const left = U.el('div', { class: 'pf-row-meta-left' },
      r.showEntryRay
        ? U.el('span', {
          class: 'badge info pf-entry-badge',
          title: 'Entrada marcada en el gráfico'
        }, 'En gráfico')
        : null,
      U.el('span', { class: 'pf-meta', title: 'Cantidad × precio medio' },
        U.fmt.qty(r.qty) + ' × ' + U.fmt.price(r.avgPrice)),
      U.el('span', { class: 'pf-meta-sep', attrs: { 'aria-hidden': 'true' } }, '→'),
      r.estimated
        ? U.el('span', { class: 'pf-meta', title: 'Sin cotización disponible' }, 'sin cotización')
        : U.el('span', { class: 'pf-meta', title: 'Precio actual' }, U.fmt.price(r.price))
    );

    const right = U.el('div', { class: 'pf-row-meta-right' },
      r.estimated
        ? U.el('span', { class: 'pf-meta-pnl muted', title: 'P&L no disponible sin cotización' }, '—')
        : U.el('span', {
          class: 'pf-meta-pnl ' + toneClass(r.pnl),
          title: 'P&L absoluto'
        }, (r.pnl > 0 ? '+' : '') + U.fmt.money(r.pnl, cur)),
      U.el('div', { class: 'pf-row-actions' },
        U.el('button', {
          class: 'btn ghost sm pf-entry-toggle' + (r.showEntryRay ? ' on' : ''),
          type: 'button',
          title: r.showEntryRay
            ? 'Dejar de marcar la entrada en el gráfico'
            : 'Marcar la entrada en el gráfico',
          attrs: {
            'aria-label': r.showEntryRay
              ? 'Quitar la marca de entrada del gráfico'
              : 'Marcar la entrada de ' + r.symbolLabel + ' en el gráfico',
            'aria-pressed': r.showEntryRay ? 'true' : 'false'
          },
          on: { click: function () { toggleEntryMark(r.id); } }
        }, r.showEntryRay ? '◉' : '○'),
        U.el('button', {
          class: 'btn ghost icon sm', type: 'button', title: 'Editar posición',
          attrs: { 'aria-label': 'Editar ' + r.symbolLabel },
          on: { click: function () { openForm(r.id); } }
        }, '✎'),
        U.el('button', {
          class: 'btn ghost icon sm', type: 'button', title: 'Eliminar posición',
          attrs: { 'aria-label': 'Eliminar ' + r.symbolLabel },
          on: { click: function () { removePosition(r.id); } }
        }, '✕')
      )
    );

    return U.el('div', {
      class: 'pf-row' + (r.estimated ? ' pf-est-row' : ''),
      attrs: { role: 'listitem' }
    },
      U.el('div', { class: 'pf-row-top' }, head, nums),
      U.el('div', { class: 'pf-row-meta' }, left, right)
    );
  }

  function renderPositions(t) {
    const wrap = state.refs.table;
    if (!wrap) return;
    U.clear(wrap);
    if (state.refs.count) {
      state.refs.count.textContent = t.count ? '· ' + t.count : '';
    }
    const rows = sortRows(t.rows, state.sort.key, state.sort.dir);
    if (!rows.length) {
      wrap.appendChild(U.el('div', { class: 'pf-empty' },
        U.el('div', { class: 'pf-empty-title' }, 'Tu cartera está vacía'),
        U.el('div', { class: 'small muted' }, 'Añade tu primera posición para seguir su P&L en vivo, o importa un JSON.'),
        U.el('button', {
          class: 'btn primary sm', type: 'button',
          on: { click: function () { openForm(); } }
        }, '＋ Añadir posición')
      ));
      return;
    }
    wrap.appendChild(renderSortBar());
    const cur = currency();
    const list = U.el('div', { class: 'pf-list', attrs: { role: 'list' } });
    rows.forEach(function (r) {
      try { list.appendChild(positionRow(r, cur)); } catch (e) { U.log('portfolio.positionRow', e); }
    });
    wrap.appendChild(list);
  }

  function renderAll() {
    if (!state.mounted) return;
    try {
      const t = totals(state.data.positions, state.quotes);
      renderMetrics(t);
      renderCash(t);
      renderConcentration(t);
      renderDonut(t);
      renderPositions(t);
    } catch (e) {
      U.log('portfolio.renderAll', e);
    }
  }

  /* ============================================================
   * Selector de símbolo (autocompletado, sin dependencias)
   * ============================================================ */
  function symbolPicker(opts) {
    const options = opts || {};
    const picker = { spec: null };
    const input = U.el('input', {
      class: 'input',
      type: 'text',
      placeholder: 'Buscar símbolo (ej. BTCUSDT, AAPL)…',
      autocomplete: 'off',
      spellcheck: false,
      attrs: { 'aria-autocomplete': 'list' }
    });
    const picked = U.el('div', { class: 'pf-picked small muted' });
    const list = U.el('div', { class: 'pf-suggest hidden', attrs: { role: 'listbox' } });
    const wrap = U.el('div', { class: 'pf-picker' }, input, list, picked);

    function search(q) {
      const c = ctxApi();
      try {
        if (typeof c.searchSymbols === 'function') {
          const res = c.searchSymbols(q, 8);
          if (Array.isArray(res)) return res;
        }
      } catch (_) { /* ignora */ }
      const M = market();
      try {
        if (M && typeof M.search === 'function') {
          const res = M.search(q, 8);
          if (Array.isArray(res)) return res;
        }
      } catch (_) { /* ignora */ }
      return [];
    }

    function showList(items) {
      U.clear(list);
      if (!items || !items.length) {
        list.classList.add('hidden');
        return;
      }
      items.slice(0, 8).forEach(function (spec) {
        if (!spec) return;
        const label = spec.label || spec.id || '';
        const sub = [spec.id, spec.exchange, spec.name].filter(Boolean).join(' · ');
        list.appendChild(U.el('button', {
          class: 'pf-suggest-item',
          type: 'button',
          attrs: { role: 'option' },
          on: { click: function () { choose(spec); } }
        },
          U.el('span', { class: 'pf-suggest-label' }, label),
          U.el('span', { class: 'pf-suggest-name' }, sub)
        ));
      });
      list.classList.remove('hidden');
    }

    function refreshSuggest() {
      const q = input.value.trim();
      let results = search(q);
      if (!results.length) results = search('');
      showList(results);
    }

    function choose(spec) {
      picker.spec = spec;
      input.value = spec.label || spec.id || '';
      picked.textContent = [spec.id, spec.exchange, spec.name].filter(Boolean).join(' · ');
      list.classList.add('hidden');
      if (typeof options.onPick === 'function') {
        try { options.onPick(spec); } catch (_) { /* ignora */ }
      }
    }

    function resolve() {
      if (picker.spec && picker.spec.id) return picker.spec;
      const raw = input.value.trim();
      if (!raw) return null;
      // 1) coincidencia exacta de identificador o etiqueta en la búsqueda
      const found = search(raw);
      if (found && found.length) {
        const lower = raw.toLowerCase();
        for (let i = 0; i < found.length; i++) {
          const candidate = found[i];
          if (!candidate) continue;
          if ((candidate.id && String(candidate.id).toLowerCase() === lower) ||
              (candidate.label && String(candidate.label).toLowerCase() === lower)) {
            return candidate;
          }
        }
      }
      // 2) identificador exacto del catálogo (o spec sintético del proveedor)
      const M = market();
      try {
        if (M && typeof M.byId === 'function') {
          const spec = M.byId(raw);
          if (spec && spec.id) return spec;
        }
      } catch (_) { /* ignora */ }
      if (found && found.length && found[0]) return found[0];
      return {
        id: raw, label: raw, name: raw, exchange: '',
        currency: currency(), type: 'custom', basePrice: 1
      };
    }

    const debounced = U.debounce(refreshSuggest, 160);
    input.addEventListener('input', function () {
      picker.spec = null;
      picked.textContent = '';
      debounced();
    });
    input.addEventListener('focus', refreshSuggest);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        list.classList.add('hidden');
      } else if (e.key === 'Enter') {
        if (!list.classList.contains('hidden')) {
          const first = list.querySelector('.pf-suggest-item');
          if (first) { e.preventDefault(); first.click(); }
        }
      }
    });
    function onDocPointer(e) {
      try { if (!wrap.contains(e.target)) list.classList.add('hidden'); } catch (_) { /* ignora */ }
    }
    try { document.addEventListener('pointerdown', onDocPointer); } catch (_) { /* ignora */ }

    if (options.value) {
      input.value = String(options.value);
      try {
        const M = market();
        if (M && typeof M.byId === 'function') {
          const spec = M.byId(input.value);
          if (spec && spec.id) {
            picker.spec = spec;
            input.value = spec.label || spec.id;
            picked.textContent = [spec.id, spec.exchange, spec.name].filter(Boolean).join(' · ');
          }
        }
      } catch (_) { /* ignora */ }
    }

    picker.wrap = wrap;
    picker.input = input;
    picker.resolve = resolve;
    picker.destroy = function () {
      try { document.removeEventListener('pointerdown', onDocPointer); } catch (_) { /* ignora */ }
    };
    return picker;
  }

  function currentPriceFor(spec) {
    if (!spec || !spec.id) return null;
    try {
      const q = state.quotes[spec.id];
      if (q && isNum(q.price)) return q.price;
    } catch (_) { /* ignora */ }
    if (spec.id === getActiveSymbolId()) {
      const candles = candlesSafe();
      if (candles.length) {
        const last = candles[candles.length - 1];
        if (last && isNum(last.c)) return last.c;
      }
    }
    if (isNum(spec.basePrice)) return spec.basePrice;
    return null;
  }

  function setFieldError(input, span, msg) {
    if (!input || !span) return;
    try {
      if (msg) {
        input.classList.add('pf-invalid');
        span.textContent = msg;
        span.classList.remove('hidden');
      } else {
        input.classList.remove('pf-invalid');
        span.textContent = '';
        span.classList.add('hidden');
      }
    } catch (_) { /* ignora */ }
  }

  /* ============================================================
   * Formulario modal
   * ============================================================ */
  function openForm(positionId) {
    try {
      const existing = positionId
        ? state.data.positions.filter(function (p) { return p.id === positionId; })[0]
        : null;
      const initialSymbol = existing ? existing.symbolId : (getActiveSymbolId() || '');
      const picker = symbolPicker({
        value: initialSymbol,
        onPick: function () { updateAvgWarning(); }
      });

      const symbolErr = U.el('span', { class: 'pf-err small hidden' });
      const qtyErr = U.el('span', { class: 'pf-err small hidden' });
      const avgErr = U.el('span', { class: 'pf-err small hidden' });
      const noteErr = U.el('span', { class: 'pf-err small hidden' });

      const qtyInput = U.el('input', {
        class: 'input', type: 'text', inputmode: 'decimal', placeholder: '0',
        value: existing ? String(existing.qty) : ''
      });
      const avgInput = U.el('input', {
        class: 'input', type: 'text', inputmode: 'decimal', placeholder: '0',
        value: existing ? String(existing.avgPrice) : ''
      });
      const noteInput = U.el('input', {
        class: 'input', type: 'text', placeholder: 'Opcional: motivo, objetivo…',
        value: existing ? String(existing.note || '') : ''
      });

      if (!existing && !avgInput.value) {
        const price = currentPriceFor(specFor(initialSymbol));
        if (isNum(price)) avgInput.value = String(price);
      }

      const priceHint = U.el('div', { class: 'pf-price-hint' });
      priceHint.appendChild(U.el('span', {}, 'Precio de referencia (opcional): '));
      priceHint.appendChild(U.el('button', {
        class: 'btn ghost sm', type: 'button',
        on: {
          click: function () {
            const spec = picker.resolve();
            const price = currentPriceFor(spec);
            if (!isNum(price)) {
              toast('Aún no hay cotización para ese símbolo.', 'warn');
              return;
            }
            avgInput.value = String(price);
            setFieldError(avgInput, avgErr, null);
            updateAvgWarning();
          }
        }
      }, 'Usar precio actual'));

      const formatHint = U.el('span', { class: 'hint' },
        'Formato: 49.000 o 49000 · 0,00005 o .00005');
      const avgWarn = U.el('div', {
        class: 'pf-avg-warn small hidden',
        attrs: { role: 'status' }
      });

      function updateAvgWarning() {
        try {
          const spec = picker.spec || picker.resolve() || specFor(initialSymbol);
          const currentPrice = currentPriceFor(spec);
          const msg = priceScaleWarning(toNum(avgInput.value), currentPrice, spec && spec.type);
          if (msg) {
            avgWarn.textContent = msg;
            avgWarn.classList.remove('hidden');
          } else {
            avgWarn.textContent = '';
            avgWarn.classList.add('hidden');
          }
        } catch (e) {
          U.log('portfolio.avgWarning', e);
        }
      }
      avgInput.addEventListener('input', updateAvgWarning);
      picker.input.addEventListener('change', updateAvgWarning);
      picker.input.addEventListener('input', updateAvgWarning);

      const body = U.el('div', { class: 'pf-form' },
        U.el('div', { class: 'field' },
          U.el('label', {}, 'Símbolo *'),
          picker.wrap,
          U.el('span', { class: 'hint' }, 'Busca por nombre o identificador; también puedes escribir uno nuevo.'),
          symbolErr),
        U.el('div', { class: 'pf-form-grid' },
          U.el('div', { class: 'field' },
            U.el('label', {}, 'Cantidad *'),
            qtyInput,
            qtyErr),
          U.el('div', { class: 'field' },
            U.el('label', {}, 'Precio medio *'),
            avgInput,
            avgErr,
            formatHint,
            avgWarn,
            priceHint)),
        U.el('div', { class: 'field' },
          U.el('label', {}, 'Nota'),
          noteInput,
          noteErr)
      );

      function save() {
        const spec = picker.resolve();
        const draft = {
          symbolId: spec ? spec.id : '',
          qty: qtyInput.value,
          avgPrice: avgInput.value,
          note: noteInput.value.trim()
        };
        const result = validatePosition(draft);
        setFieldError(picker.input, symbolErr, result.errors.symbolId);
        setFieldError(qtyInput, qtyErr, result.errors.qty);
        setFieldError(avgInput, avgErr, result.errors.avgPrice);
        setFieldError(noteInput, noteErr, result.errors.note);
        if (!result.ok) {
          if (result.errors.symbolId) picker.input.focus();
          else if (result.errors.qty) qtyInput.focus();
          else if (result.errors.avgPrice) avgInput.focus();
          return false;
        }
        const position = {
          id: existing ? existing.id : U.uid('pos'),
          symbolId: spec.id,
          qty: toNum(draft.qty),
          avgPrice: toNum(draft.avgPrice),
          openedAt: existing ? existing.openedAt : Date.now(),
          note: draft.note.slice(0, 200),
          showEntryRay: existing ? existing.showEntryRay === true : false
        };
        if (existing) {
          state.data.positions = state.data.positions.map(function (p) {
            return p.id === existing.id ? position : p;
          });
        } else {
          state.data.positions.push(position);
        }
        saveData();
        syncQuotes();
        renderAll();
        emit('portfolio:changed', positions());
        toast(existing ? 'Posición actualizada.' : 'Posición añadida a la cartera.', 'success');
        return true;
      }

      U.modal({
        title: existing ? 'Editar posición' : 'Añadir posición',
        body: body,
        width: '470px',
        actions: [
          { label: 'Cancelar', kind: 'ghost' },
          { label: existing ? 'Guardar cambios' : 'Añadir', kind: 'primary', onClick: save }
        ],
        onClose: function () { picker.destroy(); }
      });

      setTimeout(function () {
        try {
          if (existing) qtyInput.focus(); else picker.input.focus();
          updateAvgWarning();
        } catch (_) { /* ignora */ }
      }, 60);
    } catch (e) {
      U.log('portfolio.openForm', e);
      toast('No se pudo abrir el formulario de posición.', 'error');
    }
  }

  /* ============================================================
   * Acciones de cartera
   * ============================================================ */
  /** Alterna «Marcar en el gráfico» de una posición, persiste y notifica. */
  function toggleEntryMark(positionId) {
    try {
      const result = toggleEntryRay(state.data.positions, positionId);
      if (!result.changed) return;
      state.data.positions = result.positions;
      saveData();
      renderAll();
      emit('portfolio:changed', positions());
      const position = state.data.positions.filter(function (p) { return p.id === positionId; })[0];
      toast(position && position.showEntryRay === true
        ? 'Entrada marcada en el gráfico.'
        : 'Marca de entrada quitada del gráfico.', 'info');
    } catch (e) {
      U.log('portfolio.toggleEntryMark', e);
    }
  }

  function removePosition(id) {
    try {
      const position = state.data.positions.filter(function (p) { return p.id === id; })[0];
      if (!position) return;
      confirmDialog('¿Eliminar la posición de ' + symbolLabel(position.symbolId) + '?', {
        title: 'Eliminar posición', okLabel: 'Eliminar', danger: true
      }).then(function (ok) {
        if (!ok) return;
        state.data.positions = state.data.positions.filter(function (p) { return p.id !== id; });
        saveData();
        syncQuotes();
        renderAll();
        emit('portfolio:changed', positions());
        toast('Posición eliminada.', 'info');
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('portfolio.removePosition', e);
    }
  }

  function editCash() {
    try {
      const initial = String(state.data.cash || 0);
      U.prompt('Efectivo disponible', initial, {
        hint: 'Saldo en ' + currency() + ' para calcular el total de la cuenta.',
        placeholder: '0'
      }).then(function (value) {
        if (value === null || value === undefined) return;
        const cash = toNum(value);
        if (!isNum(cash) || cash < 0) {
          toast('Escribe un importe válido (0 o más).', 'warn');
          return;
        }
        state.data.cash = cash;
        saveData();
        renderAll();
        emit('portfolio:changed', positions());
        toast('Efectivo actualizado.', 'success');
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('portfolio.editCash', e);
    }
  }

  function exportJson() {
    try {
      if (!state.data.positions.length && !state.data.cash) {
        toast('La cartera está vacía: no hay nada que exportar.', 'warn');
        return;
      }
      const payload = {
        app: 'InverTrack',
        kind: 'portfolio',
        version: IV.VERSION || '1.0.0',
        exportedAt: new Date().toISOString(),
        data: U.deepClone(state.data)
      };
      const ok = U.download('cartera-invertrack-' + stamp() + '.json',
        JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
      if (ok !== false) toast('Cartera exportada en JSON.', 'success');
    } catch (e) {
      U.log('portfolio.exportJson', e);
      toast('No se pudo exportar la cartera.', 'error');
    }
  }

  function exportCsv() {
    try {
      if (!state.data.positions.length) {
        toast('La cartera está vacía: no hay nada que exportar.', 'warn');
        return;
      }
      const t = totals(state.data.positions, state.quotes);
      const byId = Object.create(null);
      state.data.positions.forEach(function (p) { byId[p.id] = p; });
      const headers = ['Símbolo', 'Identificador', 'Cantidad', 'Precio medio',
        'Precio actual', 'Valor de mercado', 'P&L', 'P&L %', 'P&L día', 'Nota',
        'En gráfico', 'Estimado'];
      const rows = sortRows(t.rows, state.sort.key, state.sort.dir).map(function (r) {
        const p = byId[r.id] || {};
        return [
          r.symbolLabel, r.symbolId, r.qty, r.avgPrice,
          r.estimated ? '' : r.price, r.value, r.pnl, r.pnlPct, r.dayPnl,
          p.note || '', p.showEntryRay === true ? 'sí' : 'no', r.estimated ? 'sí' : 'no'
        ];
      });
      const csv = '\ufeff' + U.toCSV(rows, headers);
      const ok = U.download('cartera-invertrack-' + stamp() + '.csv', csv, 'text/csv;charset=utf-8');
      if (ok !== false) toast('Cartera exportada en CSV.', 'success');
    } catch (e) {
      U.log('portfolio.exportCsv', e);
      toast('No se pudo exportar la cartera a CSV.', 'error');
    }
  }

  function applyImport(parsed) {
    state.data = parsed.data;
    saveData();
    syncQuotes();
    renderAll();
    emit('portfolio:changed', positions());
    const extra = parsed.skipped ? ' (' + parsed.skipped + ' posiciones descartadas por datos inválidos)' : '';
    toast('Cartera importada: ' + parsed.count +
      (parsed.count === 1 ? ' posición' : ' posiciones') + extra + '.', 'success', 5200);
  }

  function importJson() {
    try {
      U.pickFile('.json,application/json').then(function (file) {
        if (!file || typeof file.text !== 'string') return;
        const parsed = parseImport(file.text);
        if (!parsed.ok) {
          toast(parsed.error || 'No se pudo interpretar el archivo.', 'error', 6000);
          return;
        }
        if (state.data.positions.length) {
          confirmDialog('Se reemplazará la cartera actual (' + state.data.positions.length +
            ' posiciones) por la del archivo. ¿Continuar?', {
            title: 'Importar cartera', okLabel: 'Importar'
          }).then(function (ok) { if (ok) applyImport(parsed); }, function () { /* cancelado */ });
        } else {
          applyImport(parsed);
        }
      }, function () { /* archivo no elegido */ });
    } catch (e) {
      U.log('portfolio.importJson', e);
      toast('No se pudo importar la cartera.', 'error');
    }
  }

  function clearPortfolio() {
    try {
      if (!state.data.positions.length && !state.data.cash) {
        toast('La cartera ya está vacía.', 'info');
        return;
      }
      confirmDialog('¿Vaciar la cartera? Se eliminarán todas las posiciones y el efectivo guardado.', {
        title: 'Vaciar cartera', okLabel: 'Vaciar', danger: true
      }).then(function (ok) {
        if (!ok) return;
        state.data = { cash: 0, currency: state.data.currency || 'USD', positions: [] };
        saveData();
        syncQuotes();
        renderAll();
        emit('portfolio:changed', positions());
        toast('Cartera vaciada.', 'info');
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('portfolio.clearPortfolio', e);
    }
  }

  /* ============================================================
   * Ciclo de vida / API pública
   * ============================================================ */
  function cleanup() {
    if (state.unsub) {
      try { state.unsub(); } catch (_) { /* ignora */ }
      state.unsub = null;
    }
    state.offBus.forEach(function (off) {
      try { off(); } catch (_) { /* ignora */ }
    });
    state.offBus = [];
    if (state.renderTimer) {
      clearTimeout(state.renderTimer);
      state.renderTimer = null;
    }
    state.mounted = false;
  }

  function mount(el, ctx) {
    if (!el || typeof el.appendChild !== 'function') {
      U.log('portfolio.mount: contenedor inválido');
      return;
    }
    try {
      cleanup();
      state.ctx = ctx && typeof ctx === 'object' ? ctx : {};
      state.el = el;
      state.data = loadData();
      state.quotes = Object.create(null);
      state.lastFetch = Object.create(null);
      state.quoteIds = '';
      state.sort = { key: 'value', dir: 'desc' };
      injectStyles();
      buildShell(el);
      state.mounted = true;
      const bus = ctxApi().bus || U.bus;
      if (bus && typeof bus.on === 'function') {
        state.offBus.push(bus.on('app:quotes', onAppQuotes));
      }
      renderAll();
      syncQuotes();
    } catch (e) {
      U.log('portfolio.mount', e);
      toast('No se pudo iniciar la cartera.', 'error');
    }
  }

  function positions() {
    try { return U.deepClone(state.data.positions); } catch (_) { return []; }
  }

  /** Líneas de entrada (rayos) para las posiciones marcadas en el gráfico. */
  function entryLines(symbolId) {
    try {
      return buildEntryLines(state.data.positions, state.quotes, symbolId);
    } catch (e) {
      U.log('portfolio.entryLines', e);
      return [];
    }
  }

  function refresh() {
    try {
      if (!state.mounted) return;
      state.data = loadData();
      state.quoteIds = '';
      syncQuotes();
      renderAll();
    } catch (e) {
      U.log('portfolio.refresh', e);
    }
  }

  IV.Portfolio = {
    mount: mount,
    positions: positions,
    entryLines: entryLines,
    refresh: refresh,
    /* Ampliación: lógica pura expuesta para pruebas y reutilización. */
    calc: {
      CONCENTRATION_LIMIT: CONCENTRATION_LIMIT,
      ENTRY_COLORS: Object.assign({}, ENTRY_COLORS),
      SORT_FIELDS: SORT_FIELDS.map(function (field) {
        return { key: field.key, label: field.label };
      }),
      toNum: toNum,
      symbolLabel: symbolLabel,
      sanitizePosition: sanitizePosition,
      sanitizeData: sanitizeData,
      positionMetrics: positionMetrics,
      totals: totals,
      allocation: allocation,
      concentration: concentration,
      validatePosition: validatePosition,
      sortRows: sortRows,
      shortEntryDate: shortEntryDate,
      entryLabel: entryLabel,
      entryColor: entryColor,
      buildEntryLines: buildEntryLines,
      toggleEntryRay: toggleEntryRay,
      priceScaleWarning: priceScaleWarning,
      parseImport: parseImport
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
