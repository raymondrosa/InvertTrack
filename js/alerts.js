/*!
 * InverTrack · js/alerts.js
 * Pestaña «Avisos»: alertas de precio / variación 24 h / RSI con detección de
 * cruces, notificación del navegador + sonido + historial, badge del tab,
 * líneas para el gráfico (IV.Alerts.linesFor) y persistencia local.
 * Rol: panels-dev · 2026-12-03
 *
 * API pública (SPEC §9):
 *   IV.Alerts.mount(el, ctx)
 *   IV.Alerts.items() -> alert[]
 *   IV.Alerts.linesFor(symbolId) -> [{price, color, label, style}]
 *   IV.Alerts.openCreate(prefill)
 *   IV.Alerts.refresh()
 *
 * Ampliación documentada: IV.Alerts.calc expone la lógica pura (sin DOM)
 * usada por esta pestaña y por tests/panels.test.js. No altera el contrato.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  /* ============================================================
   * Constantes y estado
   * ============================================================ */
  const STORE_KEY = 'alerts.v1';
  const HISTORY_KEY = 'alerts.history.v1';
  const PREFS_KEY = 'alerts.prefs.v1';
  const HISTORY_LIMIT = 100;
  const UI_HISTORY_LIMIT = 30;

  const KINDS = ['price', 'change', 'rsi'];
  const OPS = ['above', 'below', 'crossUp', 'crossDown'];
  const KIND_LABEL = { price: 'Precio', change: 'Variación 24 h', rsi: 'RSI(14)' };
  const OP_LABEL = {
    above: 'supera',
    below: 'baja de',
    crossUp: 'cruza hacia arriba',
    crossDown: 'cruza hacia abajo'
  };
  const OP_OPTION = {
    above: 'Supera',
    below: 'Baja de',
    crossUp: 'Cruza hacia arriba',
    crossDown: 'Cruza hacia abajo'
  };
  const UP_COLOR = '#26a69a';
  const DOWN_COLOR = '#ef5350';

  const state = {
    mounted: false,
    ctx: null,
    el: null,
    root: null,
    refs: {},
    alerts: [],
    history: [],
    quotes: Object.create(null),
    prev: Object.create(null),
    quoteIds: '',
    lastFetch: Object.create(null),
    unsub: null,
    watch: null,
    watchKey: '',
    offBus: [],
    prefs: { sound: true, notify: true },
    sessionStart: Date.now(),
    timer: null,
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
    return { id: id, label: id, name: id, type: 'custom', currency: 'USD', exchange: '', basePrice: 1 };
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

  function getIntervalSafe() {
    const c = ctxApi();
    try {
      if (typeof c.getInterval === 'function') {
        const tf = c.getInterval();
        if (typeof tf === 'string' && tf) return tf;
      }
    } catch (_) { /* ignora */ }
    return '1h';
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

  function toNum(v) {
    if (isNum(v)) return v;
    if (typeof v === 'number') return NaN;
    if (typeof v === 'string') {
      let s = v.trim().replace(/\s+/g, '');
      if (!s) return NaN;
      if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
      const n = Number(s);
      return isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  /* ============================================================
   * Lógica pura (testeable en node)
   * ============================================================ */
  function kindLabel(kind) { return KIND_LABEL[kind] || String(kind || ''); }

  function opLabel(op) { return OP_LABEL[op] || String(op || ''); }

  function formatValue(kind, value) {
    if (!isNum(value)) return '—';
    if (kind === 'change') return U.fmt.pct(value);
    if (kind === 'rsi') return U.fmt.num(value, 1);
    return U.fmt.price(value);
  }

  function conditionText(alert) {
    if (!alert) return '';
    return kindLabel(alert.kind) + ' ' + opLabel(alert.op) + ' ' + formatValue(alert.kind, toNum(alert.value));
  }

  function describeAlert(alert, label) {
    if (!alert) return '';
    const sym = label || alert.symbolId || '';
    return sym + ': ' + conditionText(alert);
  }

  function triggerText(alert, current, label) {
    if (!alert) return '';
    const sym = label || alert.symbolId || '';
    return sym + ': ' + conditionText(alert) +
      ' (valor actual: ' + formatValue(alert.kind, current) + ')';
  }

  /**
   * Evalúa una condición. `prev` es el valor anterior conocido (undefined en la
   * primera lectura). Devuelve {trigger, reason}.
   *  - above/below: umbral de estado; en la primera lectura dispara si ya se cumple.
   *  - crossUp/crossDown: exigen un valor previo y un cruce real.
   */
  function evaluateTick(op, cur, target, prev) {
    if (!isNum(cur) || !isNum(target)) return { trigger: false, reason: 'invalid' };
    const hasPrev = isNum(prev);
    switch (op) {
      case 'above':
        return {
          trigger: hasPrev ? (prev <= target && cur > target) : (cur > target),
          reason: hasPrev ? 'cross' : 'initial'
        };
      case 'below':
        return {
          trigger: hasPrev ? (prev >= target && cur < target) : (cur < target),
          reason: hasPrev ? 'cross' : 'initial'
        };
      case 'crossUp':
        return {
          trigger: hasPrev ? ((prev <= target && cur > target) || (prev < target && cur >= target)) : false,
          reason: hasPrev ? 'cross' : 'initial'
        };
      case 'crossDown':
        return {
          trigger: hasPrev ? ((prev >= target && cur < target) || (prev > target && cur <= target)) : false,
          reason: hasPrev ? 'cross' : 'initial'
        };
      default:
        return { trigger: false, reason: 'op' };
    }
  }

  /** Una alerta creada en esta sesión sí evalúa su estado en la primera lectura. */
  function shouldEvaluateFirst(alert, sessionStart) {
    if (!alert || !isNum(alert.createdAt) || !isNum(sessionStart)) return false;
    return alert.createdAt >= sessionStart;
  }

  function sanitizeAlert(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const symbolId = typeof raw.symbolId === 'string' ? raw.symbolId.trim() : '';
    if (!symbolId) return null;
    const kind = KINDS.indexOf(raw.kind) >= 0 ? raw.kind : null;
    const op = OPS.indexOf(raw.op) >= 0 ? raw.op : null;
    if (!kind || !op) return null;
    const value = toNum(raw.value);
    if (!isNum(value)) return null;
    if (kind === 'price' && value <= 0) return null;
    if (kind === 'rsi' && (value < 0 || value > 100)) return null;
    const triggerCount = isNum(raw.triggerCount) && raw.triggerCount >= 0
      ? Math.floor(raw.triggerCount) : 0;
    return {
      id: (typeof raw.id === 'string' && raw.id) ? raw.id : U.uid('al'),
      symbolId: symbolId,
      kind: kind,
      op: op,
      value: value,
      note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
      enabled: raw.enabled !== false,
      once: raw.once === true,
      createdAt: isNum(raw.createdAt) ? raw.createdAt : 0,
      lastTriggered: isNum(raw.lastTriggered) ? raw.lastTriggered : null,
      triggerCount: triggerCount
    };
  }

  function normalizeAlerts(raw) {
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
    const out = [];
    list.forEach(function (item) {
      const alert = sanitizeAlert(item);
      if (alert) out.push(alert);
    });
    return out;
  }

  function sanitizeHistoryEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const ts = toNum(raw.ts);
    if (!isNum(ts)) return null;
    const message = typeof raw.message === 'string' ? raw.message.trim() : '';
    if (!message) return null;
    const value = toNum(raw.value);
    const current = toNum(raw.current);
    return {
      id: (typeof raw.id === 'string' && raw.id) ? raw.id : U.uid('h'),
      alertId: typeof raw.alertId === 'string' ? raw.alertId : '',
      symbolId: typeof raw.symbolId === 'string' ? raw.symbolId : '',
      label: typeof raw.label === 'string' && raw.label ? raw.label
        : (typeof raw.symbolId === 'string' ? raw.symbolId : ''),
      kind: KINDS.indexOf(raw.kind) >= 0 ? raw.kind : 'price',
      op: OPS.indexOf(raw.op) >= 0 ? raw.op : 'above',
      value: isNum(value) ? value : null,
      current: isNum(current) ? current : null,
      message: message.slice(0, 300),
      note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
      ts: ts
    };
  }

  function normalizeHistory(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    list.forEach(function (item) {
      const entry = sanitizeHistoryEntry(item);
      if (entry) out.push(entry);
    });
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out.slice(0, HISTORY_LIMIT);
  }

  function trimHistory(list, max) {
    const limit = isNum(max) && max > 0 ? Math.floor(max) : HISTORY_LIMIT;
    return (Array.isArray(list) ? list.slice() : []).slice(0, limit);
  }

  function historyEntry(alert, current, label, ts) {
    return {
      id: U.uid('h'),
      alertId: alert && alert.id ? alert.id : '',
      symbolId: alert && alert.symbolId ? alert.symbolId : '',
      label: label || (alert && alert.symbolId) || '',
      kind: alert && KIND_LABEL[alert.kind] ? alert.kind : 'price',
      op: alert && OPS.indexOf(alert.op) >= 0 ? alert.op : 'above',
      value: alert && isNum(toNum(alert.value)) ? toNum(alert.value) : null,
      current: isNum(current) ? current : null,
      message: triggerText(alert, current, label),
      note: alert && alert.note ? alert.note.slice(0, 200) : '',
      ts: isNum(ts) ? ts : Date.now()
    };
  }

  function validateAlert(draft) {
    const errors = {};
    const d = draft && typeof draft === 'object' ? draft : {};
    if (!d.symbolId || !String(d.symbolId).trim()) errors.symbolId = 'Selecciona un símbolo.';
    if (KINDS.indexOf(d.kind) < 0) errors.kind = 'Tipo de aviso no válido.';
    if (OPS.indexOf(d.op) < 0) errors.op = 'Condición no válida.';
    const value = toNum(d.value);
    if (!isNum(value)) {
      errors.value = 'Escribe un número válido.';
    } else if (d.kind === 'price' && value <= 0) {
      errors.value = 'El precio debe ser mayor que 0.';
    } else if (d.kind === 'rsi' && (value < 0 || value > 100)) {
      errors.value = 'El RSI debe estar entre 0 y 100.';
    }
    if (d.note && String(d.note).length > 200) errors.note = 'La nota no puede superar 200 caracteres.';
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  /** Líneas horizontales para IV.Chart.setPriceLines(). */
  function buildLines(alerts, symbolId) {
    const out = [];
    (Array.isArray(alerts) ? alerts : []).forEach(function (alert) {
      if (!alert || !alert.enabled || alert.kind !== 'price' || alert.symbolId !== symbolId) return;
      const price = toNum(alert.value);
      if (!isNum(price)) return;
      const down = alert.op === 'below' || alert.op === 'crossDown';
      out.push({
        price: price,
        color: down ? DOWN_COLOR : UP_COLOR,
        label: (down ? 'Aviso ≤ ' : 'Aviso ≥ ') + U.fmt.price(price),
        style: 'dashed'
      });
    });
    return out;
  }

  /* ============================================================
   * Persistencia
   * ============================================================ */
  function loadAlerts() {
    let raw = null;
    try { raw = U.storage.get(STORE_KEY, null); } catch (_) { raw = null; }
    return normalizeAlerts(raw);
  }

  function saveAlerts() {
    try { return !!U.storage.set(STORE_KEY, state.alerts); } catch (_) { return false; }
  }

  function loadHistory() {
    let raw = null;
    try { raw = U.storage.get(HISTORY_KEY, null); } catch (_) { raw = null; }
    return normalizeHistory(raw);
  }

  function saveHistory() {
    try { return !!U.storage.set(HISTORY_KEY, state.history); } catch (_) { return false; }
  }

  function loadPrefs() {
    try {
      const raw = U.storage.get(PREFS_KEY, null);
      if (raw && typeof raw === 'object') {
        return { sound: raw.sound !== false, notify: raw.notify !== false };
      }
    } catch (_) { /* ignora */ }
    return { sound: true, notify: true };
  }

  function getPrefs() {
    try {
      const c = ctxApi();
      if (typeof c.getSettings === 'function') {
        const settings = c.getSettings();
        const alerts = settings && settings.alerts;
        if (alerts && typeof alerts === 'object') {
          return { sound: alerts.sound !== false, notify: alerts.notify !== false };
        }
      }
    } catch (_) { /* ignora */ }
    return state.prefs;
  }

  function setPref(key, value) {
    const next = Object.assign({}, getPrefs());
    next[key] = !!value;
    state.prefs = next;
    try { U.storage.set(PREFS_KEY, next); } catch (_) { /* ignora */ }
    try {
      const c = ctxApi();
      if (typeof c.updateSettings === 'function') c.updateSettings({ alerts: next });
    } catch (_) { /* ignora */ }
    renderTools();
  }

  /* ============================================================
   * Cotizaciones en vivo
   * ============================================================ */
  function alertSymbolIds() {
    const ids = [];
    state.alerts.forEach(function (a) {
      if (a && a.enabled && ids.indexOf(a.symbolId) < 0) ids.push(a.symbolId);
    });
    return ids;
  }

  function normalQuote(id, quote) {
    const out = Object.assign({}, quote);
    if (!out.id) out.id = id;
    return out;
  }

  function mergeQuotes(map) {
    if (!map || typeof map !== 'object') return false;
    let hit = false;
    const ids = alertSymbolIds();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const quote = map[id];
      if (quote && typeof quote === 'object' && isNum(quote.price)) {
        state.quotes[id] = normalQuote(id, quote);
        hit = true;
      }
    }
    return hit;
  }

  function fetchQuotes(ids) {
    const M = market();
    if (!M || typeof M.quote !== 'function') return;
    const now = Date.now();
    ids.forEach(function (id) {
      if (state.quotes[id] && now - (state.lastFetch[id] || 0) < 30000) return;
      state.lastFetch[id] = now;
      try {
        const result = M.quote(specFor(id));
        if (result && typeof result.then === 'function') {
          result.then(function (quote) {
            if (quote && typeof quote === 'object' && isNum(quote.price)) {
              state.quotes[id] = normalQuote(id, quote);
              evaluateAll();
            }
          }, function () { /* ignorado a propósito */ });
        }
      } catch (_) { /* proveedor no disponible */ }
    });
  }

  function syncQuotes() {
    const ids = alertSymbolIds();
    const key = ids.join('|');
    if (key === state.quoteIds && (state.unsub || !ids.length)) return;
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
          try {
            if (mergeQuotes(quotesById)) evaluateAll();
          } catch (_) { /* ignora */ }
        });
      } catch (e) {
        U.log('alerts.subscribeQuotes', e);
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
      const ids = alertSymbolIds();
      if (Array.isArray(quotes)) {
        quotes.forEach(function (quote) {
          if (quote && quote.id && ids.indexOf(quote.id) >= 0 && isNum(quote.price)) {
            state.quotes[quote.id] = normalQuote(quote.id, quote);
            hit = true;
          }
        });
      } else if (typeof quotes === 'object') {
        hit = mergeQuotes(quotes);
      }
      if (hit) evaluateAll();
    } catch (_) { /* ignora */ }
  }

  /* ============================================================
   * RSI del símbolo activo
   * ============================================================ */
  function rsiForSymbol(symbolId, cache) {
    const activeId = getActiveSymbolId();
    if (!activeId || symbolId !== activeId) return null;
    if (cache && cache.symbolId === symbolId) return cache.value;
    let value = null;
    try {
      const candles = candlesSafe();
      if (candles.length >= 20) {
        const Ind = IV.Indicators;
        if (Ind && typeof Ind.rsi === 'function') {
          const series = Ind.rsi(candles, 14);
          if (Array.isArray(series) && series.length) {
            const last = series[series.length - 1];
            if (last && isNum(last.v)) value = last.v;
          }
        }
      }
    } catch (e) {
      U.log('alerts.rsi', e);
    }
    if (cache) { cache.symbolId = symbolId; cache.value = value; }
    return value;
  }

  function currentValue(alert, cache) {
    if (!alert) return null;
    if (alert.kind === 'price' || alert.kind === 'change') {
      const quote = state.quotes[alert.symbolId];
      if (!quote) return null;
      if (alert.kind === 'price') return isNum(quote.price) ? quote.price : null;
      return isNum(quote.changePct) ? quote.changePct : null;
    }
    if (alert.kind === 'rsi') return rsiForSymbol(alert.symbolId, cache);
    return null;
  }

  /* ============================================================
   * Evaluación y disparo
   * ============================================================ */
  const throttledEvaluate = U.throttle(function () {
    try { evaluateAll(); } catch (_) { /* ignora */ }
  }, 800);

  function notifyPermission() {
    try {
      if (!global.Notification) return 'unsupported';
      return global.Notification.permission || 'default';
    } catch (_) {
      return 'unsupported';
    }
  }

  function fire(alert, current, now) {
    try {
      alert.lastTriggered = now;
      alert.triggerCount = (alert.triggerCount || 0) + 1;
      if (alert.once) alert.enabled = false;
      const label = symbolLabel(alert.symbolId);
      const message = triggerText(alert, current, label);
      state.history = trimHistory([historyEntry(alert, current, label, now)].concat(state.history), HISTORY_LIMIT);
      saveAlerts();
      saveHistory();
      toast(message, 'success', 6500);
      const prefs = getPrefs();
      if (prefs.sound) {
        try { U.sound('alert'); } catch (_) { /* audio bloqueado */ }
      }
      if (prefs.notify && notifyPermission() === 'granted') {
        try { U.notify('InverTrack · Aviso', message); } catch (_) { /* ignora */ }
      }
      emit('alerts:triggered', U.deepClone(alert));
      emit('alerts:changed', { reason: 'triggered', alert: U.deepClone(alert) });
    } catch (e) {
      U.log('alerts.fire', e);
    }
  }

  function evaluateAll() {
    try {
      if (!state.alerts.length) return;
      const now = Date.now();
      const cache = { symbolId: null, value: null };
      let changed = false;
      state.alerts.forEach(function (alert) {
        try {
          if (!alert || !alert.enabled) return;
          const current = currentValue(alert, cache);
          if (!isNum(current)) return;
          const target = toNum(alert.value);
          const prev = state.prev[alert.id];
          if (!isNum(prev)) {
            if (shouldEvaluateFirst(alert, state.sessionStart)) {
              const first = evaluateTick(alert.op, current, target, undefined);
              state.prev[alert.id] = current;
              if (first.trigger) {
                fire(alert, current, now);
                changed = true;
              }
            } else {
              state.prev[alert.id] = current;
            }
            return;
          }
          const tick = evaluateTick(alert.op, current, target, prev);
          state.prev[alert.id] = current;
          if (tick.trigger) {
            fire(alert, current, now);
            changed = true;
          }
        } catch (e) {
          U.log('alerts.evaluateAll.item', e);
        }
      });
      if (changed) {
        saveAlerts();
        renderAll();
        emit('alerts:changed', { reason: 'triggered' });
      }
    } catch (e) {
      U.log('alerts.evaluateAll', e);
    }
  }

  function onAppSymbol() {
    try {
      state.alerts.forEach(function (alert) {
        if (alert && alert.kind === 'rsi') delete state.prev[alert.id];
      });
      syncQuotes();
      syncWatch();
      evaluateAll();
      renderAll();
    } catch (e) {
      U.log('alerts.onAppSymbol', e);
    }
  }

  /** Mantiene los toggles sincronizados con la pestaña Ajustes (app.js). */
  function onAppSettings() {
    try {
      renderTools();
    } catch (e) {
      U.log('alerts.onAppSettings', e);
    }
  }

  function syncWatch() {
    const activeId = getActiveSymbolId();
    const interval = getIntervalSafe();
    const needed = !!activeId && state.alerts.some(function (alert) {
      return alert && alert.enabled && alert.kind === 'rsi' && alert.symbolId === activeId;
    });
    const key = needed ? activeId + '|' + interval : '';
    if (key === state.watchKey) return;
    if (state.watch) {
      try { state.watch(); } catch (_) { /* ignora */ }
      state.watch = null;
    }
    state.watchKey = key;
    if (!needed) return;
    const M = market();
    if (!M || typeof M.watchCandles !== 'function') return;
    try {
      state.watch = M.watchCandles(specFor(activeId), interval, function () {
        throttledEvaluate();
      });
    } catch (e) {
      U.log('alerts.watchCandles', e);
      state.watch = null;
    }
  }

  /* ============================================================
   * Estilos (inyectados una única vez)
   * ============================================================ */
  const CSS = [
    '#tab-alerts .al-root{display:flex;flex-direction:column;gap:10px;padding:10px 12px 22px}',
    '.al-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.al-title{font-size:15px;font-weight:650;color:var(--text,#e6e9f0)}',
    '.al-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.al-switch{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border,#2a3140);background:var(--bg-2,#171b26);color:var(--text-2,#a7b0c0);border-radius:999px;padding:3px 9px 3px 4px;cursor:pointer;font:inherit;font-size:11.5px;line-height:1.2}',
    '.al-switch .al-switch-track{position:relative;width:26px;height:15px;border-radius:999px;background:var(--bg-4,#2b3242);flex:0 0 auto;transition:background .15s}',
    '.al-switch .al-switch-knob{position:absolute;top:2px;left:2px;width:11px;height:11px;border-radius:50%;background:var(--text-3,#8a93a6);transition:transform .15s,background .15s}',
    '.al-switch.on{color:var(--text,#e6e9f0);border-color:var(--accent,#2962ff)}',
    '.al-switch.on .al-switch-track{background:var(--accent,#2962ff)}',
    '.al-switch.on .al-switch-knob{transform:translateX(11px);background:#fff}',
    '.al-switch:focus-visible{outline:2px solid var(--accent,#2962ff);outline-offset:2px}',
    '.al-switch-label{white-space:nowrap}',
    '.al-note-box{padding:8px 10px;border:1px dashed var(--border-2,#333c4e);border-radius:var(--radius-sm,8px);background:var(--bg-2,#171b26);line-height:1.45}',
    '.al-card{margin:0;overflow:hidden}',
    '.al-card .card-body{padding:0}',
    '.al-card-body{padding:0}',
    '.al-list{display:flex;flex-direction:column}',
    '.al-item{display:flex;align-items:flex-start;gap:8px;padding:10px 11px;border-bottom:1px solid var(--border,#2a3140)}',
    '.al-item:last-child{border-bottom:0}',
    '.al-item:hover{background:var(--bg-3,rgba(255,255,255,.03))}',
    '.al-item-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}',
    '.al-item-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.al-sym{font-weight:650;color:var(--text,#e6e9f0);font-size:12.5px}',
    '.al-kind{font-size:10px}',
    '.al-cond{font-size:12px;color:var(--text-2,#a7b0c0);line-height:1.35}',
    '.al-note{line-height:1.35;overflow:hidden;text-overflow:ellipsis}',
    '.al-meta{line-height:1.35;font-size:10.5px}',
    '.al-item-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto;padding-top:2px}',
    '.al-item-actions .btn{width:24px;height:24px;min-width:0;padding:0;line-height:1;font-size:12px;display:inline-flex;align-items:center;justify-content:center}',
    '.al-off{opacity:.62}',
    '.al-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:22px 12px;text-align:center}',
    '.al-empty-title{font-weight:600;color:var(--text,#e6e9f0)}',
    '.al-hist-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.al-history{display:flex;flex-direction:column;max-height:260px;overflow:auto}',
    '.al-hist{display:flex;flex-direction:column;gap:2px;padding:8px 11px;border-bottom:1px solid var(--border,#2a3140)}',
    '.al-hist:last-child{border-bottom:0}',
    '.al-hist-top{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.al-hist-tags{display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}',
    '.al-hist-time{font-size:10.5px}',
    '.al-hist-msg{font-size:12px;color:var(--text,#e6e9f0);line-height:1.35;word-break:break-word}',
    '.al-hist-note{line-height:1.3}',
    '.al-hist-more{padding:8px 11px}',
    '.al-form{display:flex;flex-direction:column;gap:10px}',
    '.al-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}',
    '.al-picker{position:relative}',
    '.al-suggest{position:absolute;top:100%;left:0;right:0;z-index:40;margin-top:2px;background:var(--bg-2,#171b26);border:1px solid var(--border-2,#333c4e);border-radius:var(--radius-sm,8px);box-shadow:var(--shadow,0 12px 30px rgba(0,0,0,.45));max-height:230px;overflow:auto;padding:3px}',
    '.al-suggest-item{display:flex;flex-direction:column;gap:1px;width:100%;text-align:left;border:0;background:transparent;color:var(--text,#e6e9f0);padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit}',
    '.al-suggest-item:hover,.al-suggest-item:focus-visible{background:var(--accent-soft,rgba(41,98,255,.16))}',
    '.al-suggest-label{font-weight:600;font-size:12.5px}',
    '.al-suggest-name{font-size:11px;color:var(--text-3,#8a93a6)}',
    '.al-picked{margin-top:4px;min-height:14px;font-size:11px}',
    '.al-err{color:var(--down,#ef5350);font-size:11px;margin-top:3px;display:block}',
    '.al-invalid{border-color:var(--down,#ef5350)!important}',
    '.al-kind-hint{line-height:1.4}',
    '.al-check{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--text,#e6e9f0);cursor:pointer}',
    '.al-check input{width:15px;height:15px;accent-color:var(--accent,#2962ff);cursor:pointer}',
    '@media (max-width:420px){.al-form-grid{grid-template-columns:1fr}}'
  ].join('\n');

  function injectStyles() {
    try {
      if (document.getElementById('alerts-css')) return;
      const style = document.createElement('style');
      style.id = 'alerts-css';
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {
      U.log('alerts.injectStyles', e);
    }
  }

  /* ============================================================
   * Render
   * ============================================================ */
  function buildShell(el) {
    U.clear(el);
    const refs = (state.refs = {});
    const root = U.el('div', { class: 'al-root' });

    refs.tools = U.el('div', { class: 'al-tools' });
    refs.list = U.el('div', { class: 'al-list' });
    refs.history = U.el('div', { class: 'al-history' });
    refs.histCount = U.el('span', { class: 'muted small' });

    const head = U.el('div', { class: 'al-head' },
      U.el('div', { class: 'al-title' }, 'Avisos'),
      U.el('button', {
        class: 'btn primary sm', type: 'button', title: 'Crear un aviso',
        on: { click: function () { openCreate(); } }
      }, '＋ Nueva alerta')
    );

    const note = U.el('div', { class: 'al-note-box small muted' },
      'Las alertas se evalúan mientras InverTrack esté abierto en el navegador. ',
      'El RSI(14) solo se evalúa para el símbolo activo del gráfico, al recibir velas.');

    const listCard = U.el('div', { class: 'card al-card' },
      U.el('div', { class: 'card-body al-card-body' }, refs.list));

    const histCard = U.el('div', { class: 'card al-card' },
      U.el('div', { class: 'card-head al-hist-head' },
        U.el('div', { class: 'card-title' }, 'Historial ', refs.histCount),
        U.el('button', {
          class: 'btn ghost sm', type: 'button', title: 'Borrar el historial de disparos',
          on: { click: clearHistory }
        }, 'Limpiar historial')
      ),
      U.el('div', { class: 'card-body al-card-body' }, refs.history)
    );

    root.appendChild(head);
    root.appendChild(refs.tools);
    root.appendChild(note);
    root.appendChild(listCard);
    root.appendChild(histCard);
    el.appendChild(root);
    state.root = root;
  }

  function switchControl(label, key, on) {
    return U.el('button', {
      class: 'al-switch' + (on ? ' on' : ''),
      type: 'button',
      attrs: { role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': label },
      on: { click: function () { setPref(key, !getPrefs()[key]); } }
    },
      U.el('span', { class: 'al-switch-track', attrs: { 'aria-hidden': 'true' } },
        U.el('span', { class: 'al-switch-knob' })),
      U.el('span', { class: 'al-switch-label' }, label));
  }

  function renderTools() {
    const wrap = state.refs.tools;
    if (!wrap) return;
    try {
      U.clear(wrap);
      const prefs = getPrefs();
      wrap.appendChild(switchControl('Sonido', 'sound', prefs.sound));
      wrap.appendChild(switchControl('Notificaciones', 'notify', prefs.notify));
      const permission = notifyPermission();
      if (permission === 'unsupported') {
        wrap.appendChild(U.el('span', {
          class: 'badge muted',
          title: 'Este navegador no soporta notificaciones del sistema'
        }, 'Sin notificaciones'));
      } else if (permission === 'granted') {
        wrap.appendChild(U.el('span', {
          class: 'badge up',
          title: 'El navegador permite las notificaciones de InverTrack'
        }, 'Permiso concedido'));
      } else if (permission === 'denied') {
        wrap.appendChild(U.el('span', {
          class: 'badge down',
          title: 'Notificaciones bloqueadas: actívalas para este sitio en los ajustes del navegador'
        }, 'Notificaciones bloqueadas'));
      } else {
        wrap.appendChild(U.el('button', {
          class: 'btn ghost sm', type: 'button',
          on: { click: askPermission }
        }, 'Permitir notificaciones'));
      }
      wrap.appendChild(U.el('button', {
        class: 'btn ghost sm', type: 'button', title: 'Reproducir el sonido de aviso',
        on: { click: function () { try { U.sound('alert'); } catch (_) { /* ignora */ } } }
      }, 'Probar sonido'));
    } catch (e) {
      U.log('alerts.renderTools', e);
    }
  }

  function alertRow(alert) {
    const label = symbolLabel(alert.symbolId);
    const meta = alert.lastTriggered
      ? 'Último: ' + U.fmt.dateTime(alert.lastTriggered) + ' · ' +
        alert.triggerCount + (alert.triggerCount === 1 ? ' disparo' : ' disparos')
      : 'Sin disparos todavía' + (alert.once ? ' · solo una vez' : '');

    const main = U.el('div', { class: 'al-item-main' },
      U.el('div', { class: 'al-item-top' },
        U.el('span', { class: 'al-sym' }, label),
        U.el('span', { class: 'badge muted al-kind' }, kindLabel(alert.kind)),
        alert.once ? U.el('span', { class: 'badge info al-kind' }, 'una vez') : null
      ),
      U.el('div', { class: 'al-cond' }, conditionText(alert)),
      alert.note ? U.el('div', { class: 'al-note small muted' }, alert.note) : null,
      U.el('div', { class: 'al-meta small muted' }, meta + (alert.enabled ? '' : ' · desactivado'))
    );

    const actions = U.el('div', { class: 'al-item-actions' },
      U.el('button', {
        class: 'al-switch' + (alert.enabled ? ' on' : ''),
        type: 'button',
        title: alert.enabled ? 'Desactivar aviso' : 'Activar aviso',
        attrs: { role: 'switch', 'aria-checked': alert.enabled ? 'true' : 'false', 'aria-label': 'Activar o desactivar aviso' },
        on: { click: function () { toggleAlert(alert.id); } }
      }, U.el('span', { class: 'al-switch-track', attrs: { 'aria-hidden': 'true' } },
        U.el('span', { class: 'al-switch-knob' }))),
      U.el('button', {
        class: 'btn ghost sm', type: 'button', title: 'Eliminar aviso',
        attrs: { 'aria-label': 'Eliminar aviso de ' + label },
        on: { click: function () { removeAlert(alert.id); } }
      }, '✕')
    );

    return U.el('div', { class: 'al-item' + (alert.enabled ? '' : ' al-off') }, main, actions);
  }

  function renderList() {
    const wrap = state.refs.list;
    if (!wrap) return;
    U.clear(wrap);
    if (!state.alerts.length) {
      wrap.appendChild(U.el('div', { class: 'al-empty' },
        U.el('div', { class: 'al-empty-title' }, 'No hay avisos todavía'),
        U.el('div', { class: 'small muted' },
          'Crea un aviso de precio, variación 24 h o RSI y te avisaremos aunque estés mirando otro símbolo.'),
        U.el('button', {
          class: 'btn primary sm', type: 'button',
          on: { click: function () { openCreate(); } }
        }, '＋ Crear el primer aviso')
      ));
      return;
    }
    state.alerts.forEach(function (alert) {
      try { wrap.appendChild(alertRow(alert)); } catch (e) { U.log('alerts.renderList.item', e); }
    });
  }

  function renderHistory() {
    const wrap = state.refs.history;
    if (!wrap) return;
    U.clear(wrap);
    if (state.refs.histCount) {
      state.refs.histCount.textContent = state.history.length
        ? '· ' + state.history.length + (state.history.length === 1 ? ' disparo' : ' disparos')
        : '';
    }
    const list = state.history.slice(0, UI_HISTORY_LIMIT);
    if (!list.length) {
      wrap.appendChild(U.el('div', { class: 'empty small' }, 'Todavía no se ha disparado ningún aviso.'));
      return;
    }
    list.forEach(function (entry) {
      wrap.appendChild(U.el('div', { class: 'al-hist' },
        U.el('div', { class: 'al-hist-top' },
          U.el('span', { class: 'al-hist-time mono small muted' }, U.fmt.dateTime(entry.ts)),
          U.el('span', { class: 'al-hist-tags' },
            isNum(entry.current)
              ? U.el('span', { class: 'badge muted', title: 'Valor en el momento del disparo' },
                formatValue(entry.kind, entry.current))
              : null,
            U.el('span', {
              class: 'badge ' + (entry.kind === 'rsi' ? 'info' : (entry.kind === 'change' ? 'warn' : 'muted'))
            }, kindLabel(entry.kind)))
        ),
        U.el('div', { class: 'al-hist-msg' }, entry.message),
        entry.note ? U.el('div', { class: 'al-hist-note small muted' }, entry.note) : null
      ));
    });
    if (state.history.length > UI_HISTORY_LIMIT) {
      wrap.appendChild(U.el('div', { class: 'al-hist-more small muted' },
        'y ' + (state.history.length - UI_HISTORY_LIMIT) + ' disparos más guardados'));
    }
  }

  function updateBadge() {
    try {
      const badge = document.getElementById('alertsBadge');
      if (!badge) return;
      const count = state.alerts.filter(function (alert) { return alert.enabled; }).length;
      badge.textContent = String(count);
      badge.classList.toggle('hidden', count === 0);
      badge.title = count === 0 ? 'Sin avisos activos'
        : count + (count === 1 ? ' aviso activo' : ' avisos activos');
    } catch (e) {
      U.log('alerts.updateBadge', e);
    }
  }

  function renderAll() {
    if (!state.mounted) return;
    try {
      renderTools();
      renderList();
      renderHistory();
      updateBadge();
    } catch (e) {
      U.log('alerts.renderAll', e);
    }
  }

  /* ============================================================
   * Selector de símbolo (sin dependencias)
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
    const picked = U.el('div', { class: 'al-picked small muted' });
    const list = U.el('div', { class: 'al-suggest hidden', attrs: { role: 'listbox' } });
    const wrap = U.el('div', { class: 'al-picker' }, input, list, picked);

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
        list.appendChild(U.el('button', {
          class: 'al-suggest-item',
          type: 'button',
          attrs: { role: 'option' },
          on: { click: function () { choose(spec); } }
        },
          U.el('span', { class: 'al-suggest-label' }, spec.label || spec.id || ''),
          U.el('span', { class: 'al-suggest-name' },
            [spec.id, spec.exchange, spec.name].filter(Boolean).join(' · '))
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
      return { id: raw, label: raw, name: raw, exchange: '', type: 'custom', basePrice: 1 };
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
          const first = list.querySelector('.al-suggest-item');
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

  function setFieldError(input, span, msg) {
    if (!input || !span) return;
    try {
      if (msg) {
        input.classList.add('al-invalid');
        span.textContent = msg;
        span.classList.remove('hidden');
      } else {
        input.classList.remove('al-invalid');
        span.textContent = '';
        span.classList.add('hidden');
      }
    } catch (_) { /* ignora */ }
  }

  /* ============================================================
   * Valores sugeridos y formulario
   * ============================================================ */
  function defaultOp(kind) {
    return kind === 'change' ? 'crossUp' : 'above';
  }

  function kindHint(kind) {
    if (kind === 'change') return 'Variación porcentual 24 h. Puede ser negativa (ej. -5).';
    if (kind === 'rsi') return 'RSI(14), entre 0 y 100. Solo se evalúa para el símbolo activo del gráfico, al recibir velas.';
    return 'Precio objetivo en la moneda del símbolo.';
  }

  function suggestedValue(symbolId, kind) {
    try {
      if (kind === 'price') {
        const quote = state.quotes[symbolId];
        if (quote && isNum(quote.price)) return quote.price;
        if (symbolId && symbolId === getActiveSymbolId()) {
          const candles = candlesSafe();
          if (candles.length) {
            const last = candles[candles.length - 1];
            if (last && isNum(last.c)) return last.c;
          }
        }
        const spec = specFor(symbolId);
        if (spec && isNum(spec.basePrice)) return spec.basePrice;
        return '';
      }
      if (kind === 'change') {
        const quote = state.quotes[symbolId];
        return quote && isNum(quote.changePct) ? quote.changePct : '';
      }
      if (kind === 'rsi') {
        const rsi = rsiForSymbol(symbolId, null);
        return isNum(rsi) ? Math.round(rsi * 10) / 10 : 70;
      }
    } catch (e) {
      U.log('alerts.suggestedValue', e);
    }
    return '';
  }

  function openCreate(prefill) {
    try {
      let p = prefill;
      if (typeof p === 'string') p = { symbolId: p };
      if (!p || typeof p !== 'object') p = {};
      let symbolId = p.symbolId;
      if (!symbolId && p.spec && typeof p.spec === 'object') symbolId = p.spec.id || p.spec.symbolId;
      if (!symbolId && p.id && !p.kind) symbolId = p.id; // acepta un spec de símbolo
      symbolId = symbolId || getActiveSymbolId() || '';
      const kind = KINDS.indexOf(p.kind) >= 0 ? p.kind : 'price';
      const op = OPS.indexOf(p.op) >= 0 ? p.op : defaultOp(kind);
      let value = p.value;
      if (value === undefined || value === null) value = p.price;
      openForm({
        symbolId: symbolId,
        kind: kind,
        op: op,
        value: value,
        note: typeof p.note === 'string' ? p.note : '',
        once: p.once === true
      });
    } catch (e) {
      U.log('alerts.openCreate', e);
      toast('No se pudo abrir el formulario de aviso.', 'error');
    }
  }

  function openForm(defaults) {
    try {
      const d = defaults || {};
      const initialSymbol = d.symbolId || getActiveSymbolId() || '';
      let kind = KINDS.indexOf(d.kind) >= 0 ? d.kind : 'price';
      let op = OPS.indexOf(d.op) >= 0 ? d.op : defaultOp(kind);

      const picker = symbolPicker({ value: initialSymbol });
      const symbolErr = U.el('span', { class: 'al-err small hidden' });
      const valueErr = U.el('span', { class: 'al-err small hidden' });
      const noteErr = U.el('span', { class: 'al-err small hidden' });

      const kindSel = U.el('select', { class: 'select' },
        KINDS.map(function (k) {
          return U.el('option', { value: k }, KIND_LABEL[k]);
        }));
      kindSel.value = kind;

      const opSel = U.el('select', { class: 'select' },
        OPS.map(function (o) {
          return U.el('option', { value: o }, OP_OPTION[o]);
        }));
      opSel.value = op;

      const hint = U.el('div', { class: 'hint al-kind-hint' }, kindHint(kind));

      const valueInput = U.el('input', {
        class: 'input', type: 'text', inputmode: 'decimal', placeholder: 'Valor'
      });
      let hasInitialValue = d.value !== undefined && d.value !== null && d.value !== '';
      if (hasInitialValue) {
        valueInput.value = String(d.value);
      } else {
        const suggested = suggestedValue(initialSymbol, kind);
        if (suggested !== '' && suggested !== null && suggested !== undefined) {
          valueInput.value = String(suggested);
        }
      }

      const noteInput = U.el('input', {
        class: 'input', type: 'text', placeholder: 'Opcional: motivo del aviso…'
      });
      if (d.note) noteInput.value = String(d.note);

      const onceInput = U.el('input', { type: 'checkbox', attrs: { 'aria-label': 'Solo una vez' } });
      onceInput.checked = d.once === true;
      const onceWrap = U.el('label', { class: 'al-check' }, onceInput,
        U.el('span', {}, 'Solo una vez (se desactiva tras el primer disparo)'));

      let valueTouched = !!hasInitialValue;
      let opTouched = false;
      valueInput.addEventListener('input', function () { valueTouched = true; });
      opSel.addEventListener('change', function () { opTouched = true; });
      kindSel.addEventListener('change', function () {
        kind = kindSel.value;
        hint.textContent = kindHint(kind);
        if (!opTouched) {
          op = defaultOp(kind);
          opSel.value = op;
        }
        if (!valueTouched) {
          const spec = picker.resolve();
          const suggested = suggestedValue(spec && spec.id, kind);
          valueInput.value = (suggested === '' || suggested === null || suggested === undefined)
            ? '' : String(suggested);
        }
      });
      picker.input.addEventListener('change', function () {
        if (valueTouched) return;
        const spec = picker.resolve();
        const suggested = suggestedValue(spec && spec.id, kindSel.value);
        if (suggested !== '' && suggested !== null && suggested !== undefined) {
          valueInput.value = String(suggested);
        }
      });

      const body = U.el('div', { class: 'al-form' },
        U.el('div', { class: 'field' },
          U.el('label', {}, 'Símbolo *'),
          picker.wrap,
          U.el('span', { class: 'hint' }, 'Busca por nombre o identificador.'),
          symbolErr),
        U.el('div', { class: 'al-form-grid' },
          U.el('div', { class: 'field' },
            U.el('label', {}, 'Tipo de aviso'),
            kindSel),
          U.el('div', { class: 'field' },
            U.el('label', {}, 'Condición'),
            opSel)),
        U.el('div', { class: 'field' },
          U.el('label', {}, 'Valor *'),
          valueInput,
          valueErr,
          hint),
        U.el('div', { class: 'field' },
          U.el('label', {}, 'Nota'),
          noteInput,
          noteErr),
        onceWrap
      );

      function save() {
        const spec = picker.resolve();
        const draft = {
          symbolId: spec ? spec.id : '',
          kind: kindSel.value,
          op: opSel.value,
          value: valueInput.value,
          note: noteInput.value.trim(),
          once: onceInput.checked
        };
        const result = validateAlert(draft);
        setFieldError(picker.input, symbolErr, result.errors.symbolId);
        setFieldError(valueInput, valueErr, result.errors.value);
        setFieldError(noteInput, noteErr, result.errors.note);
        if (!result.ok) {
          if (result.errors.symbolId) picker.input.focus();
          else if (result.errors.value) valueInput.focus();
          return false;
        }
        const alert = {
          id: U.uid('al'),
          symbolId: spec.id,
          kind: draft.kind,
          op: draft.op,
          value: toNum(draft.value),
          note: draft.note.slice(0, 200),
          enabled: true,
          once: !!draft.once,
          createdAt: Date.now(),
          lastTriggered: null,
          triggerCount: 0
        };
        state.alerts.unshift(alert);
        delete state.prev[alert.id];
        saveAlerts();
        syncQuotes();
        syncWatch();
        renderAll();
        emit('alerts:changed', { reason: 'created', alert: U.deepClone(alert) });
        toast('Aviso creado para ' + symbolLabel(alert.symbolId) + '.', 'success');
        evaluateAll();
        return true;
      }

      const modalFn = typeof ctxApi().modal === 'function' ? ctxApi().modal : U.modal;
      modalFn({
        title: 'Nuevo aviso',
        body: body,
        width: '470px',
        actions: [
          { label: 'Cancelar', kind: 'ghost' },
          { label: 'Crear aviso', kind: 'primary', onClick: save }
        ],
        onClose: function () { picker.destroy(); }
      });

      setTimeout(function () {
        try { picker.input.focus(); } catch (_) { /* ignora */ }
      }, 60);
    } catch (e) {
      U.log('alerts.openForm', e);
      toast('No se pudo abrir el formulario de aviso.', 'error');
    }
  }

  /* ============================================================
   * Acciones
   * ============================================================ */
  function toggleAlert(id) {
    try {
      const alert = state.alerts.filter(function (a) { return a.id === id; })[0];
      if (!alert) return;
      alert.enabled = !alert.enabled;
      if (alert.enabled) {
        const current = currentValue(alert, null);
        if (isNum(current)) state.prev[alert.id] = current;
        else delete state.prev[alert.id];
      } else {
        delete state.prev[alert.id];
      }
      saveAlerts();
      syncQuotes();
      syncWatch();
      renderAll();
      emit('alerts:changed', { reason: 'toggled', alert: U.deepClone(alert) });
      toast(alert.enabled ? 'Aviso activado.' : 'Aviso desactivado.', 'info');
      evaluateAll();
    } catch (e) {
      U.log('alerts.toggleAlert', e);
    }
  }

  function removeAlert(id) {
    try {
      const alert = state.alerts.filter(function (a) { return a.id === id; })[0];
      if (!alert) return;
      confirmDialog('¿Eliminar el aviso de ' + symbolLabel(alert.symbolId) + '?', {
        title: 'Eliminar aviso', okLabel: 'Eliminar', danger: true
      }).then(function (ok) {
        if (!ok) return;
        state.alerts = state.alerts.filter(function (a) { return a.id !== id; });
        delete state.prev[id];
        saveAlerts();
        syncQuotes();
        syncWatch();
        renderAll();
        emit('alerts:changed', { reason: 'removed', id: id });
        toast('Aviso eliminado.', 'info');
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('alerts.removeAlert', e);
    }
  }

  function clearHistory() {
    try {
      if (!state.history.length) {
        toast('El historial ya está vacío.', 'info');
        return;
      }
      confirmDialog('¿Borrar todo el historial de avisos disparados?', {
        title: 'Limpiar historial', okLabel: 'Borrar', danger: true
      }).then(function (ok) {
        if (!ok) return;
        state.history = [];
        saveHistory();
        renderHistory();
        toast('Historial borrado.', 'info');
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('alerts.clearHistory', e);
    }
  }

  function askPermission() {
    try {
      const promise = U.requestNotifyPermission();
      if (promise && typeof promise.then === 'function') {
        promise.then(function (result) {
          if (result === 'granted') {
            setPref('notify', true);
            toast('Notificaciones activadas.', 'success');
          } else if (result === 'denied') {
            toast('Permiso denegado. Activa las notificaciones para este sitio en tu navegador.', 'warn', 6500);
          } else {
            toast('No se concedió permiso; los avisos seguirán apareciendo como toast.', 'warn', 6000);
          }
          renderTools();
        }, function () {
          toast('No se pudo solicitar el permiso de notificaciones.', 'error');
          renderTools();
        });
        return;
      }
    } catch (e) {
      U.log('alerts.askPermission', e);
    }
    toast('Este navegador no permite solicitar notificaciones.', 'warn');
  }

  /* ============================================================
   * Ciclo de vida / API pública
   * ============================================================ */
  function cleanup() {
    if (state.unsub) {
      try { state.unsub(); } catch (_) { /* ignora */ }
      state.unsub = null;
    }
    if (state.watch) {
      try { state.watch(); } catch (_) { /* ignora */ }
      state.watch = null;
    }
    state.watchKey = '';
    state.offBus.forEach(function (off) {
      try { off(); } catch (_) { /* ignora */ }
    });
    state.offBus = [];
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    if (state.renderTimer) {
      clearTimeout(state.renderTimer);
      state.renderTimer = null;
    }
    state.mounted = false;
  }

  function mount(el, ctx) {
    if (!el || typeof el.appendChild !== 'function') {
      U.log('alerts.mount: contenedor inválido');
      return;
    }
    try {
      cleanup();
      state.ctx = ctx && typeof ctx === 'object' ? ctx : {};
      state.el = el;
      state.alerts = loadAlerts();
      state.history = loadHistory();
      state.prefs = loadPrefs();
      state.quotes = Object.create(null);
      state.prev = Object.create(null);
      state.lastFetch = Object.create(null);
      state.quoteIds = '';
      state.watchKey = '';
      state.sessionStart = Date.now();
      injectStyles();
      buildShell(el);
      state.mounted = true;
      const bus = ctxApi().bus || U.bus;
      if (bus && typeof bus.on === 'function') {
        state.offBus.push(bus.on('app:quotes', onAppQuotes));
        state.offBus.push(bus.on('app:symbol', onAppSymbol));
        state.offBus.push(bus.on('app:settings', onAppSettings));
      }
      renderAll();
      syncQuotes();
      syncWatch();
      evaluateAll();
      state.timer = setInterval(function () {
        try {
          syncQuotes();
          syncWatch();
          evaluateAll();
        } catch (_) { /* nunca romper la app */ }
      }, 10000);
    } catch (e) {
      U.log('alerts.mount', e);
      toast('No se pudieron iniciar los avisos.', 'error');
    }
  }

  function items() {
    try { return U.deepClone(state.alerts); } catch (_) { return []; }
  }

  function linesFor(symbolId) {
    try { return buildLines(state.alerts, symbolId); } catch (_) { return []; }
  }

  function refresh() {
    try {
      if (!state.mounted) return;
      state.alerts = loadAlerts();
      state.history = loadHistory();
      state.prev = Object.create(null);
      state.quoteIds = '';
      state.watchKey = '';
      syncQuotes();
      syncWatch();
      renderAll();
      evaluateAll();
    } catch (e) {
      U.log('alerts.refresh', e);
    }
  }

  IV.Alerts = {
    mount: mount,
    items: items,
    linesFor: linesFor,
    openCreate: openCreate,
    refresh: refresh,
    /* Ampliación: lógica pura expuesta para pruebas y reutilización. */
    calc: {
      KINDS: KINDS.slice(),
      OPS: OPS.slice(),
      HISTORY_LIMIT: HISTORY_LIMIT,
      kindLabel: kindLabel,
      opLabel: opLabel,
      formatValue: formatValue,
      conditionText: conditionText,
      describeAlert: describeAlert,
      triggerText: triggerText,
      evaluateTick: evaluateTick,
      shouldEvaluateFirst: shouldEvaluateFirst,
      sanitizeAlert: sanitizeAlert,
      normalizeAlerts: normalizeAlerts,
      sanitizeHistoryEntry: sanitizeHistoryEntry,
      normalizeHistory: normalizeHistory,
      trimHistory: trimHistory,
      historyEntry: historyEntry,
      validateAlert: validateAlert,
      buildLines: buildLines
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
