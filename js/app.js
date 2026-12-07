/*!
 * InverTrack · js/app.js
 * Integración general: estado, layout, watchlist, búsqueda de símbolos,
 * marcos temporales, indicadores, herramientas, ajustes y atajos.
 * Depende de todos los módulos anteriores (ver SPEC.md §2).
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;
  const el = U.el;

  const STATE_KEY = 'state.v1';
  const DEFAULT_WATCHLIST = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOTUSDT'];

  const TF_LABEL = { '1m': '1 min', '5m': '5 min', '15m': '15 min', '30m': '30 min', '1h': '1 h', '4h': '4 h', '1d': '1 día', '1w': '1 sem' };
  const TYPE_LABEL = { crypto: 'Cripto', stock: 'Acción', index: 'Índice', fx: 'Divisa', commodity: 'Materia prima', etf: 'ETF' };
  const TYPE_ORDER = ['crypto', 'stock', 'index', 'fx', 'commodity', 'etf'];

  const IND_DEFS = [
    { id: 'ema20', type: 'ema', period: 20, color: '#f5a623', label: 'EMA 20' },
    { id: 'ema50', type: 'ema', period: 50, color: '#4caf50', label: 'EMA 50' },
    { id: 'ema200', type: 'ema', period: 200, color: '#e91e63', label: 'EMA 200' },
    { id: 'sma20', type: 'sma', period: 20, color: '#42a5f5', label: 'SMA 20' },
    { id: 'sma50', type: 'sma', period: 50, color: '#ab47bc', label: 'SMA 50' },
    { id: 'sma200', type: 'sma', period: 200, color: '#ff7043', label: 'SMA 200' },
    { id: 'bb20', type: 'bb', period: 20, mult: 2, color: '#7e57c2', label: 'Bollinger 20' },
    { id: 'vwap', type: 'vwap', color: '#00acc1', label: 'VWAP' }
  ];

  const PANES = [
    { id: '', label: 'Ninguno' },
    { id: 'rsi', label: 'RSI (14)' },
    { id: 'macd', label: 'MACD (12, 26, 9)' },
    { id: 'stoch', label: 'Estocástico (14, 3)' }
  ];

  /* Catálogo de respaldo de proveedores de IA. IV.AI.PROVIDERS (js/ai.js) tiene prioridad. */
  const FALLBACK_AI_PROVIDERS = [
    { id: 'none', label: 'Motor local (sin clave)', kind: 'none', tier: 'local', rank: 0, baseUrl: '', model: '', models: [], priceLabel: 'Gratis', noKey: true, note: 'Análisis técnico y fundamental calculado en tu navegador, sin internet ni claves.' },
    { id: 'pollinations', label: 'Pollinations (gratis, sin clave)', kind: 'pollinations', tier: 'free', rank: 1, baseUrl: 'https://text.pollinations.ai/openai', model: 'openai', models: ['openai'], priceLabel: 'Gratis', noKey: true, note: 'Servicio público gratuito: funciona sin clave ni configuración (con límites de uso).' },
    { id: 'openrouter', label: 'OpenRouter', kind: 'openai', tier: 'free', rank: 2, baseUrl: 'https://openrouter.ai/api/v1', model: 'baidu/ernie-5.5-flash-preview:free', models: ['baidu/ernie-5.5-flash-preview:free', 'recursive/flint-v1.1:free', 'liquid/lfm-3-1.7b:free'], priceLabel: 'Gratis', keyUrl: 'https://openrouter.ai/keys', note: 'Muchos modelos gratuitos con límite diario. El catálogo cambia: usa «Buscar modelos».' },
    { id: 'gemini', label: 'Google Gemini', kind: 'gemini', tier: 'free', rank: 2, baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash', models: ['gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'], priceLabel: 'Gratis (nivel)', keyUrl: 'https://aistudio.google.com/apikey', note: 'Nivel gratuito con límite por minuto; CORS permitido.' },
    { id: 'groq', label: 'Groq', kind: 'openai', tier: 'free', rank: 3, baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'], priceLabel: 'Gratis (nivel)', keyUrl: 'https://console.groq.com/keys', note: 'Nivel gratuito generoso y respuestas muy rápidas.' },
    { id: 'github', label: 'GitHub Models', kind: 'openai', tier: 'free', rank: 4, baseUrl: 'https://models.inference.ai.azure.com', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o', 'Llama-3.3-70B-Instruct'], priceLabel: 'Gratis (cuota)', keyUrl: 'https://github.com/settings/tokens', note: 'Usa un token de GitHub con permiso models:read; cuota gratuita limitada.' },
    { id: 'mistral', label: 'Mistral AI', kind: 'openai', tier: 'free', rank: 5, baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', models: ['mistral-small-latest', 'mistral-large-latest'], priceLabel: 'Gratis (experiment)', keyUrl: 'https://console.mistral.ai/api-keys', note: 'Nivel gratuito para pruebas.' },
    { id: 'cerebras', label: 'Cerebras', kind: 'openai', tier: 'free', rank: 6, baseUrl: 'https://api.cerebras.ai/v1', model: 'llama-3.3-70b', models: ['llama-3.3-70b'], priceLabel: 'Gratis (nivel)', keyUrl: 'https://cloud.cerebras.ai/', note: 'Nivel gratuito con límites; verifica CORS en tu región.' },
    { id: 'ollama', label: 'Ollama (local, sin clave)', kind: 'openai', tier: 'free', rank: 7, baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', models: ['llama3.2', 'qwen2.5', 'mistral'], priceLabel: 'Gratis', noKey: true, note: '100% local y privado. Requiere Ollama instalado y OLLAMA_ORIGINS=* para permitir CORS.' },
    { id: 'deepseek', label: 'DeepSeek', kind: 'openai', tier: 'cheap', rank: 1, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner'], priceLabel: '~$0,28 / 1M', keyUrl: 'https://platform.deepseek.com/api_keys', note: 'De los modelos de pago más económicos para análisis de calidad.' },
    { id: 'openai', label: 'OpenAI / ChatGPT', kind: 'openai', tier: 'cheap', rank: 2, baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o', 'o1-mini'], priceLabel: '~$0,15–2,50 / 1M', keyUrl: 'https://platform.openai.com/api-keys', note: 'Usa gpt-4o-mini para el menor coste; los modelos grandes cuestan más.' },
    { id: 'xai', label: 'xAI Grok', kind: 'openai', tier: 'cheap', rank: 3, baseUrl: 'https://api.x.ai/v1', model: 'grok-3-mini', models: ['grok-3-mini', 'grok-3'], priceLabel: '~$0,30 / 1M', keyUrl: 'https://console.x.ai/', note: 'grok-3-mini es la opción más económica de Grok.' },
    { id: 'anthropic', label: 'Anthropic Claude', kind: 'anthropic', tier: 'cheap', rank: 4, baseUrl: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', models: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest'], priceLabel: '~$0,80–3 / 1M', keyUrl: 'https://console.anthropic.com/settings/keys', note: 'Empieza por Haiku (el más económico). Requiere clave de Anthropic.' },
    { id: 'custom', label: 'Otro (compatible OpenAI)', kind: 'openai', tier: 'custom', rank: 1, baseUrl: 'https://mi-proxy.example.com/v1', model: '', models: [], priceLabel: 'Variable', note: 'Cualquier endpoint compatible con OpenAI, incluido un proxy propio para evitar CORS.' }
  ];
  const AI_TIER_ORDER = { local: 0, free: 1, cheap: 2, paid: 3, custom: 4 };

  function aiProviders() {
    var list = (IV.AI && Array.isArray(IV.AI.PROVIDERS) && IV.AI.PROVIDERS.length) ? IV.AI.PROVIDERS.slice() : FALLBACK_AI_PROVIDERS.slice();
    list.sort(function (a, b) {
      var ta = AI_TIER_ORDER[a.tier] == null ? 9 : AI_TIER_ORDER[a.tier];
      var tb = AI_TIER_ORDER[b.tier] == null ? 9 : AI_TIER_ORDER[b.tier];
      if (ta !== tb) return ta - tb;
      return (a.rank || 0) - (b.rank || 0);
    });
    return list;
  }

  function aiProviderById(id) {
    var list = aiProviders();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  }

  function isFreeProvider(p) { return p.tier === 'free' || p.tier === 'local'; }

  /* ============================================================
   * Estado
   * ============================================================ */
  let state = null;
  let chart = null;
  let ctx = null;
  let ivBooted = false;

  let quotes = Object.create(null);
  let quotesUnsub = null;
  const EXTENDED_TTL_MS = 45000;
  const extendedQuotes = Object.create(null);
  const extendedInFlight = Object.create(null);
  let candlesUnsub = null;
  let loadToken = 0;
  let clockTimer = null;
  let saveTimer = null;
  let lastDataInfo = { source: '—', demo: false, updatedAt: 0, count: 0, error: '' };
  let settingsRendered = false;
  let pickerOpen = false;
  let modelBrowserOpen = false;
  let lastErrToast = 0;
  let appliedViewMode = null;
  const SESSION_AI_KEY = 'invertrack.aiKey.session';

  function defaults() {
    return {
      symbolId: 'BTCUSDT',
      interval: '1h',
      range: 'auto',
      watchlist: DEFAULT_WATCHLIST.slice(),
      indicators: ['ema20', 'ema50'],
      pane: 'rsi',
      tab: 'ai',
      leftTab: 'watch',
      collapsed: { left: false, right: false },
      collapsedTouched: false,
      layout: { left: null, right: null, paneRatio: null },
      settings: {
        theme: 'dark',
        viewMode: 'auto',
        market: {
          cryptoHost: 'api.binance.com',
          cryptoSource: 'auto',
          stockProvider: 'auto',
          twelveKey: '',
          finnhubKey: '',
          alphaVantageKey: '',
          coingeckoKey: '',
          corsProxies: ['https://api.allorigins.win/raw?url={url}'],
          demo: true,
          pollSec: 20
        },
        ai: {
          provider: 'none',
          baseUrl: '',
          apiKey: '',
          model: '',
          temperature: 0.4,
          maxTokens: 900,
          rememberKey: true
        },
        alerts: { sound: true, notify: true }
      }
    };
  }

  const RANGE_DEFS = [
    { id: '1A', label: '1A', tf: '1d', limit: 400, title: 'Ver 1 año (velas diarias)' },
    { id: '3A', label: '3A', tf: '1d', limit: 1200, title: 'Ver 3 años (velas diarias)' },
    { id: '5A', label: '5A', tf: '1d', limit: 1900, title: 'Ver 5 años (velas diarias)' },
    { id: 'all', label: 'Todo', tf: '1d', limit: 12000, title: 'Ver todo el histórico disponible (velas diarias)' }
  ];

  function rangeDef(id) {
    for (let i = 0; i < RANGE_DEFS.length; i++) if (RANGE_DEFS[i].id === id) return RANGE_DEFS[i];
    return null;
  }

  function loadState() {
    const saved = U.storage.get(STATE_KEY, null);
    state = defaults();
    if (saved && typeof saved === 'object') {
      state = deepMerge(state, saved);
    }
    if (!Array.isArray(state.watchlist) || !state.watchlist.length) state.watchlist = DEFAULT_WATCHLIST.slice();
    state.watchlist = U.uniq(state.watchlist.map(String));
    if (state.watchlist.indexOf(state.symbolId) < 0) state.watchlist.unshift(state.symbolId);
    if (!U.TF[state.interval]) state.interval = '1h';
    if (!Array.isArray(state.indicators)) state.indicators = ['ema20', 'ema50'];
    if (state.leftTab !== 'draw' && state.leftTab !== 'watch') state.leftTab = 'watch';
    if (!state.settings || typeof state.settings !== 'object') state.settings = defaults().settings;
    state.settings = deepMerge(defaults().settings, state.settings);
    if (!state.layout || typeof state.layout !== 'object') state.layout = { left: null, right: null, paneRatio: null };
    if (state.range && state.range !== 'auto') {
      const def = rangeDef(state.range);
      if (def) state.interval = def.tf;
      else state.range = 'auto';
    } else {
      state.range = 'auto';
    }
    /* Clave de IA solo en la pestaña cuando el usuario no quiere guardarla */
    if (state.settings.ai.rememberKey === false) {
      try {
        state.settings.ai.apiKey = sessionStorage.getItem(SESSION_AI_KEY) || '';
      } catch (_) { state.settings.ai.apiKey = ''; }
    }
  }

  function saveState() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      const ai = state.settings && state.settings.ai;
      const hiddenKey = ai && ai.rememberKey === false ? ai.apiKey : null;
      if (hiddenKey != null && ai) ai.apiKey = '';
      try { U.storage.set(STATE_KEY, state); } catch (_) { /* ignore */ }
      if (hiddenKey != null && ai) {
        ai.apiKey = hiddenKey;
        try { sessionStorage.setItem(SESSION_AI_KEY, hiddenKey); } catch (_) { /* ignore */ }
      }
    }, 250);
  }

  function deepMerge(base, extra) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!extra || typeof extra !== 'object') return out;
    Object.keys(extra).forEach(function (k) {
      const v = extra[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        out[k] = deepMerge(base[k], v);
      } else if (v !== undefined) {
        out[k] = v;
      }
    });
    return out;
  }

  function settings() { return state.settings; }

  function updateSettings(patch) {
    state.settings = deepMerge(state.settings, patch || {});
    saveState();
    U.bus.emit('app:settings', { settings: state.settings });
    return state.settings;
  }

  /* ============================================================
   * Tema
   * ============================================================ */
  function applyTheme() {
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    const btn = U.$('#btnTheme');
    if (btn) {
      btn.textContent = theme === 'dark' ? '◐' : '☀';
      btn.setAttribute('title', theme === 'dark' ? 'Tema claro' : 'Tema oscuro');
    }
    if (chart && chart.setTheme) {
      try { chart.setTheme(theme); } catch (_) { /* ignore */ }
    }
  }

  function toggleTheme() {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  }

  /* ============================================================
   * Modo de vista: automático / escritorio / tableta / móvil
   * ============================================================ */
  function computeViewMode() {
    const pref = state.settings.viewMode;
    if (pref === 'desktop' || pref === 'tablet' || pref === 'mobile') return pref;
    const w = (typeof window !== 'undefined' && window.innerWidth) ||
      (document.documentElement && document.documentElement.clientWidth) || 1200;
    if (w >= 1100) return 'desktop';
    if (w >= 760) return 'tablet';
    return 'mobile';
  }

  function applyViewMode() {
    const mode = computeViewMode();
    document.documentElement.setAttribute('data-view', mode);
    const changed = appliedViewMode !== mode;
    appliedViewMode = mode;
    if (changed && !state.collapsedTouched) {
      const mobile = mode === 'mobile';
      state.collapsed.left = mobile;
      state.collapsed.right = mobile;
      saveState();
    }
    applyCollapsed();
    setTimeout(function () { if (chart && chart.resize) chart.resize(); }, 60);
  }

  function setViewMode(mode) {
    const allowed = ['auto', 'desktop', 'tablet', 'mobile'];
    state.settings.viewMode = allowed.indexOf(mode) >= 0 ? mode : 'auto';
    saveState();
    applyViewMode();
    if (settingsRendered) renderSettings();
    U.toast('Vista: ' + viewModeLabel(state.settings.viewMode) + '.', 'info', 2000);
  }

  function viewModeLabel(mode) {
    if (mode === 'desktop') return 'Escritorio';
    if (mode === 'tablet') return 'Tableta';
    if (mode === 'mobile') return 'Móvil';
    return 'Automático (' + computeViewMode() + ')';
  }

  /* ============================================================
   * Arranque
   * ============================================================ */
  function init() {
    try {
      loadState();
      applyTheme();

      if (!IV.Market) throw new Error('No se cargó IV.Market (js/market.js).');
      if (!IV.Chart) throw new Error('No se cargó IV.Chart (js/chart.js).');

      IV.Market.init(state.settings.market);

      buildIntervals();
      buildRangeBar();
      buildDrawToolbar();
      buildIndicatorsMenu();
      buildPaneMenu();

      const host = U.$('#chartHost');
      chart = new IV.Chart(host, { theme: state.settings.theme, showVolume: true });

      if (IV.Drawings && IV.Drawings.init) {
        try { IV.Drawings.init({ chart: chart, container: host }); } catch (e) { console.error('[Drawings]', e); }
      }

      ctx = makeContext();
      mountPanels();
      bindUI();
      renderWatchlist();
      bindChartEvents();
      applyViewMode();
      reapplyLayout();
      openLeftTab(state.leftTab);

      U.bus.on('chart:paneRatio', function (p) {
        if (!p || !isFinite(p.ratio)) return;
        state.layout.paneRatio = Math.max(0.12, Math.min(0.5, p.ratio));
        saveState();
      });
      U.bus.on('portfolio:changed', syncPositionRays);

      loadSymbol({ initial: true, force: true });
      startClock();
      setChartMessage('Cargando velas…');

      U.bus.on('market:status', updateConnection);
      U.bus.on('alerts:changed', refreshAlertLines);
      U.bus.on('or:refresh-watchlist', renderWatchlist);

      ivBooted = true;
      U.bus.emit('app:ready', {});
    } catch (e) {
      showBootError(e);
    }
  }

  function showBootError(e) {
    console.error('[InverTrack] Error de arranque', e);
    const box = U.$('#bootError');
    if (box) {
      box.classList.remove('hidden');
      box.textContent = 'InverTrack no pudo iniciarse: ' + (e && e.message ? e.message : String(e)) + ' — Revisa la consola del navegador.';
    }
  }

  function startClock() {
    clockTimer = setInterval(function () {
      const now = new Date();
      const clock = U.$('#sbClock');
      if (clock) clock.textContent = now.toLocaleTimeString(U.LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const lu = U.$('#leftUpdated');
      if (lu) lu.textContent = lastDataInfo.updatedAt ? U.fmt.ago(lastDataInfo.updatedAt) : '—';
      const st = U.$('#stUpdated');
      if (st && lastDataInfo.updatedAt) st.textContent = 'actualizado ' + U.fmt.ago(lastDataInfo.updatedAt);
    }, 1000);
  }

  /* ============================================================
   * Context para los paneles
   * ============================================================ */
  function makeContext() {
    return {
      getSymbol: function () { return specFor(state.symbolId); },
      getSymbolId: function () { return state.symbolId; },
      getInterval: function () { return state.interval; },
      getCandles: function () {
        try {
          if (!chart) return [];
          if (typeof chart.candles === 'function') return chart.candles();
          return chart._candles || [];
        } catch (_) { return []; }
      },
      getChart: function () { return chart; },
      chart: chart,
      getSettings: function () { return state.settings; },
      updateSettings: updateSettings,
      searchSymbols: function (q, n) { return searchSymbols(q, n); },
      requestSymbol: function (id) { return setSymbol(id); },
      requestInterval: function (tf) { return setInterval_(tf); },
      openTab: openTab,
      toast: U.toast,
      modal: U.modal,
      confirm: U.confirm,
      util: U,
      bus: U.bus,
      market: IV.Market
    };
  }

  function specFor(id) {
    try {
      if (IV.Market && IV.Market.byId) return IV.Market.byId(id);
    } catch (_) { /* ignore */ }
    return {
      id: id, label: id, name: id, type: 'crypto', currency: 'USD', exchange: 'Personalizado', basePrice: 100,
      sources: {}
    };
  }

  function searchSymbols(q, n) {
    try {
      if (IV.Market && IV.Market.search) return IV.Market.search(q, n || 12);
    } catch (_) { /* ignore */ }
    return [];
  }

  function mountPanels() {
    mountPanel('ai', 'IV.AI', '#tab-ai');
    mountPanel('portfolio', 'IV.Portfolio', '#tab-portfolio');
    mountPanel('alerts', 'IV.Alerts', '#tab-alerts');
    mountPanel('notes', 'IV.Notes', '#tab-notes');
    renderSettings();
  }

  function mountPanel(name, apiName, sel) {
    const host = U.$(sel);
    if (!host) return;
    const mod = IV[apiName.replace('IV.', '')];
    if (!mod || typeof mod.mount !== 'function') {
      U.clear(host).appendChild(el('div', { class: 'empty' },
        el('div', { class: 'empty-icon', text: '⚠' }),
        el('b', { text: 'Módulo no disponible' }),
        el('div', { text: 'No se pudo cargar ' + apiName + '. Revisa que el archivo js/' + name + '.js exista.' })
      ));
      return;
    }
    try {
      mod.mount(host, ctx);
    } catch (e) {
      console.error('[InverTrack] mount ' + name, e);
      U.clear(host).appendChild(el('div', { class: 'empty' },
        el('div', { class: 'empty-icon', text: '⚠' }),
        el('b', { text: 'Error al cargar la pestaña' }),
        el('div', { text: String(e && e.message ? e.message : e) })
      ));
    }
  }

  /* ============================================================
   * Marcos temporales / indicadores / oscilador
   * ============================================================ */
  function buildIntervals() {
    const bar = U.$('#intervalBar');
    if (!bar) return;
    U.clear(bar);
    U.TF_LIST.forEach(function (tf) {
      bar.appendChild(el('button', {
        class: 'tf-btn' + (tf === state.interval ? ' active' : ''),
        dataset: { tf: tf },
        title: TF_LABEL[tf] || tf,
        onclick: function () { setInterval_(tf); }
      }, tf));
    });
  }

  function updateIntervalButtons() {
    U.$$('#intervalBar .tf-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tf === state.interval);
    });
    const sbTf = U.$('#sbTf');
    if (sbTf) sbTf.textContent = TF_LABEL[state.interval] || state.interval;
  }

  /* ---------- Rangos históricos: 1A / 3A / 5A / Todo ---------- */
  function buildRangeBar() {
    const bar = U.$('#rangeBar');
    if (!bar) return;
    U.clear(bar);
    RANGE_DEFS.forEach(function (def) {
      bar.appendChild(el('button', {
        class: 'range-btn' + (state.range === def.id ? ' active' : ''),
        dataset: { range: def.id },
        title: def.title,
        onclick: function () { setRange(def.id); }
      }, def.label));
    });
  }

  function updateRangeButtons() {
    U.$$('#rangeBar .range-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.range === state.range);
    });
  }

  function setRange(id) {
    const def = rangeDef(id);
    if (!def) return;
    if (state.range === id) {
      /* Volver a la vista automática */
      state.range = 'auto';
      saveState();
      updateRangeButtons();
      U.toast('Vista automática (últimas velas).', 'info', 2000);
      loadSymbol({ force: true });
      return;
    }
    state.range = id;
    state.interval = def.tf;
    saveState();
    updateIntervalButtons();
    updateRangeButtons();
    U.toast('Rango: ' + (id === 'all' ? 'todo el histórico' : def.label) + ' · velas diarias', 'info', 2400);
    loadSymbol({ force: true, rangeFit: true });
  }

  function clearRange() {
    if (state.range === 'auto') return;
    state.range = 'auto';
    saveState();
    updateRangeButtons();
  }

  function reapplyLayout() {
    const left = U.$('#leftPanel');
    const right = U.$('#rightPanel');
    if (left && state.layout.left) left.style.width = state.layout.left + 'px';
    if (right && state.layout.right) right.style.width = state.layout.right + 'px';
    if (chart && chart.setPaneRatio && state.layout.paneRatio) {
      try { chart.setPaneRatio(state.layout.paneRatio); } catch (_) { /* ignore */ }
    }
    setTimeout(function () { if (chart && chart.resize) chart.resize(); }, 40);
  }

  /* ---------- Divisores para redimensionar paneles (horizontal) ---------- */
  function bindResizers() {
    bindResizer('#resizerLeft', 'left', '#leftPanel', 180, 420);
    bindResizer('#resizerRight', 'right', '#rightPanel', 260, 560);
  }

  function bindResizer(handleSel, side, panelSel, min, max) {
    const handle = U.$(handleSel);
    const panel = U.$(panelSel);
    if (!handle || !panel) return;
    let dragging = false;
    let startX = 0;
    let startW = 0;

    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (document.documentElement.getAttribute('data-view') === 'mobile') return;
      if (U.$('#app').classList.contains(side + '-collapsed')) return;
      dragging = true;
      startX = e.clientX;
      startW = panel.getBoundingClientRect().width;
      handle.classList.add('dragging');
      try { handle.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      e.preventDefault();
      e.stopPropagation();
    });

    handle.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      const delta = side === 'left' ? (e.clientX - startX) : (startX - e.clientX);
      const otherSel = side === 'left' ? '#rightPanel' : '#leftPanel';
      const other = U.$(otherSel);
      const otherW = other && other.offsetParent !== null ? other.getBoundingClientRect().width : 0;
      const vw = window.innerWidth || 1600;
      const available = Math.max(min, vw - otherW - 330);
      const w = Math.round(Math.max(min, Math.min(max, Math.min(available, startW + delta))));
      panel.style.width = w + 'px';
      state.layout[side] = w;
      if (chart && chart.resize) chart.resize();
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      saveState();
      if (chart && chart.resize) chart.resize();
    }
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);

    handle.addEventListener('dblclick', function () {
      state.layout[side] = null;
      panel.style.width = '';
      saveState();
      if (chart && chart.resize) chart.resize();
      U.toast('Ancho del panel restablecido.', 'info', 1800);
    });
  }

  function buildIndicatorsMenu() {
    const menu = U.$('#indMenu');
    if (!menu) return;
    U.clear(menu);
    menu.appendChild(el('div', { class: 'dd-title', text: 'Indicadores superpuestos' }));
    IND_DEFS.forEach(function (def) {
      const on = state.indicators.indexOf(def.id) >= 0;
      menu.appendChild(makeCheckItem(def.label, on, def.color, function () {
        toggleIndicator(def.id);
      }));
    });
    menu.appendChild(el('div', { class: 'dd-sep' }));
    menu.appendChild(el('button', {
      class: 'dd-item',
      onclick: function () { closeDropdowns(); state.indicators = []; saveState(); applyIndicators(); buildIndicatorsMenu(); }
    }, el('span', { class: 'dd-check' }, ''), 'Quitar todos'));
  }

  function makeCheckItem(label, on, color, onClick) {
    return el('button', {
      class: 'dd-item' + (on ? ' on' : ''),
      onclick: function () { onClick(); }
    },
      el('span', { class: 'dd-check', text: on ? '✓' : '' }),
      color ? el('span', { class: 'dd-swatch', style: { background: color } }) : null,
      el('span', { text: label })
    );
  }

  function toggleIndicator(id) {
    const i = state.indicators.indexOf(id);
    if (i >= 0) state.indicators.splice(i, 1);
    else state.indicators.push(id);
    saveState();
    applyIndicators();
    buildIndicatorsMenu();
  }

  function applyIndicators() {
    if (!chart || !chart.setIndicators) return;
    const list = [];
    state.indicators.forEach(function (id) {
      const def = IND_DEFS.filter(function (d) { return d.id === id; })[0];
      if (def) list.push({ type: def.type, period: def.period, mult: def.mult, color: def.color, label: def.label });
    });
    try { chart.setIndicators(list); } catch (e) { console.error('[indicators]', e); }
  }

  function buildPaneMenu() {
    const menu = U.$('#paneMenu');
    if (!menu) return;
    U.clear(menu);
    menu.appendChild(el('div', { class: 'dd-title', text: 'Oscilador inferior' }));
    PANES.forEach(function (p) {
      menu.appendChild(makeCheckItem(p.label, state.pane === p.id, null, function () {
        state.pane = p.id;
        saveState();
        applyPane();
        buildPaneMenu();
        closeDropdowns();
      }));
    });
  }

  function applyPane() {
    if (!chart || !chart.setPane) return;
    let pane = null;
    if (state.pane === 'rsi') pane = { type: 'rsi', period: 14 };
    else if (state.pane === 'macd') pane = { type: 'macd', fast: 12, slow: 26, signal: 9 };
    else if (state.pane === 'stoch') pane = { type: 'stoch', k: 14, d: 3 };
    try { chart.setPane(pane); } catch (e) { console.error('[pane]', e); }
    if (pane && chart.setPaneRatio && state.layout.paneRatio) {
      try { chart.setPaneRatio(state.layout.paneRatio); } catch (_) { /* ignore */ }
    }
  }

  /* ============================================================
   * Rayos de entrada de posiciones en el gráfico
   * ============================================================ */
  function shortTouchDate(tSec) {
    try {
      const d = new Date(tSec * 1000);
      if (!isFinite(d.getTime())) return '';
      return d.toLocaleDateString('es', { day: '2-digit', month: 'short' }).replace(/\.$/, '');
    } catch (_) {
      try { return U.fmt.date(tSec); } catch (e) { return ''; }
    }
  }

  /**
   * Añade a cada línea de entrada el último toque del precio de compra:
   * la vela más reciente (desde la compra) cuyo rango [low, high] lo contiene.
   * Puro y tolerante con velas en segundos o milisegundos.
   */
  function computeLastTouches(lines, candles) {
    const list = Array.isArray(lines) ? lines : [];
    const bars = Array.isArray(candles) ? candles : [];
    if (!list.length || !bars.length) return list;
    return list.map(function (line) {
      if (!line || !isFinite(Number(line.price)) || !isFinite(Number(line.t))) return line;
      const price = Number(line.price);
      let startS = Number(line.t);
      if (startS > 1e12) startS = startS / 1000;
      let lastT = null;
      for (let i = bars.length - 1; i >= 0; i--) {
        const c = bars[i];
        if (!c || !isFinite(Number(c.t)) || !isFinite(Number(c.h)) || !isFinite(Number(c.l))) continue;
        let ct = Number(c.t);
        if (ct > 1e12) ct = ct / 1000;
        if (ct < startS) break;
        if (price >= Number(c.l) - 1e-9 && price <= Number(c.h) + 1e-9) {
          lastT = ct;
          break;
        }
      }
      if (lastT == null) return line;
      return Object.assign({}, line, {
        lastTouchT: lastT,
        lastTouchLabel: shortTouchDate(lastT)
      });
    });
  }

  function syncPositionRays() {
    if (!IV.Drawings || typeof IV.Drawings.syncPositionRays !== 'function') return;
    if (!IV.Portfolio || typeof IV.Portfolio.entryLines !== 'function') return;
    let lines = [];
    try { lines = IV.Portfolio.entryLines(state.symbolId) || []; } catch (_) { lines = []; }
    try {
      const candles = chart && typeof chart.candles === 'function' ? chart.candles() : [];
      lines = computeLastTouches(lines, candles);
    } catch (e) { U.log('computeLastTouches', e); }
    try { IV.Drawings.syncPositionRays(lines); } catch (e) { U.log('syncPositionRays', e); }
  }

  /* ============================================================
   * Carga de datos
   * ============================================================ */
  function setSymbol(id) {
    return loadSymbol({ id: id });
  }

  function setInterval_(tf) {
    if (!U.TF[tf] || tf === state.interval) return Promise.resolve();
    state.interval = tf;
    clearRange();
    saveState();
    updateIntervalButtons();
    return loadSymbol({ force: true });
  }

  function loadSymbol(opts) {
    opts = opts || {};
    const id = opts.id || state.symbolId;
    const tf = state.interval;
    const token = ++loadToken;

    state.symbolId = id;
    hideTopExtended();
    if (state.watchlist.indexOf(id) < 0) {
      state.watchlist.push(id);
      renderWatchlist();
    }
    saveState();
    updateIntervalButtons();
    updateActiveWatchRow(id);
    setChartMessage('Cargando velas…');
    updateSymbolHeader(specFor(id));

    const spec = specFor(id);
    const rd = state.range !== 'auto' ? rangeDef(state.range) : null;
    const reqLimit = rd ? rd.limit : 900;
    const req = IV.Market.candles(spec, tf, { limit: reqLimit, force: !!opts.force });

    return Promise.resolve(req).then(function (res) {
      if (token !== loadToken) return;
      res = res || { candles: [], source: '—', demo: false, error: 'Sin datos' };
      lastDataInfo = {
        source: res.source || '—',
        demo: !!res.demo,
        updatedAt: Date.now(),
        count: (res.candles || []).length,
        error: res.error || ''
      };

      try { chart.setTimeframe(tf); } catch (_) { /* ignore */ }
      try { chart.setData(res.candles || [], { resetView: !opts.keepView }); } catch (e) { console.error('[chart.setData]', e); }
      applyIndicators();
      applyPane();
      if (rd) {
        try {
          if (typeof chart.fitAll === 'function') chart.fitAll();
          else if (typeof chart.fitContent === 'function') chart.fitContent();
        } catch (e) { U.log('fitAll', e); }
      }

      if (IV.Drawings && IV.Drawings.setSymbol) {
        try { IV.Drawings.setSymbol(id); } catch (e) { console.error('[drawings.setSymbol]', e); }
      }
      refreshAlertLines();
      syncPositionRays();

      if (!res.candles || !res.candles.length) {
        setChartMessage(res.error ? 'Sin datos: ' + res.error : 'Sin datos para este símbolo y marco temporal.');
      } else if (res.demo) {
        setChartMessage('Datos demo — configura un proveedor real en Ajustes', 'demo');
      } else {
        setChartMessage('');
      }

      updateStatusBar();
      updateConnection();
      subscribeQuotes();
      subscribeCandles(spec, tf);
      updateSymbolHeader(spec);
      refreshAlertLines();
      U.bus.emit('app:symbol', { spec: spec, interval: tf });
    }).catch(function (e) {
      if (token !== loadToken) return;
      console.error('[InverTrack] loadSymbol', e);
      lastDataInfo.error = String(e && e.message ? e.message : e);
      setChartMessage('Error al cargar datos: ' + lastDataInfo.error);
      try { chart.setData([], { resetView: true }); } catch (_) { /* ignore */ }
      updateStatusBar();
      U.toast('No se pudieron cargar las velas de ' + specFor(id).label, 'error');
    });
  }

  function subscribeCandles(spec, tf) {
    if (candlesUnsub) { try { candlesUnsub(); } catch (_) { /* ignore */ } candlesUnsub = null; }
    if (!IV.Market.watchCandles) return;
    try {
      candlesUnsub = IV.Market.watchCandles(spec, tf, function (candle) {
        if (!candle || state.symbolId !== spec.id || state.interval !== tf) return;
        try { chart.updateLast(candle); } catch (_) { /* ignore */ }
      });
    } catch (e) {
      U.log('watchCandles error', e);
    }
  }

  function subscribeQuotes() {
    if (quotesUnsub) { try { quotesUnsub(); } catch (_) { /* ignore */ } quotesUnsub = null; }
    if (!IV.Market.subscribeQuotes) return;
    const ids = U.uniq(state.watchlist.concat([state.symbolId]));
    const specs = ids.map(specFor).filter(Boolean);
    try {
      quotesUnsub = IV.Market.subscribeQuotes(specs, function (map) {
        if (!map) return;
        Object.keys(map).forEach(function (k) { quotes[k] = map[k]; });
        updateQuoteUI(map);
      });
    } catch (e) {
      U.log('subscribeQuotes error', e);
    }
  }

  function updateQuoteUI(map) {
    Object.keys(map).forEach(function (id) {
      const q = map[id];
      if (!q) return;
      const row = document.getElementById('wrow-' + cssId(id));
      if (row) {
        const p = row.querySelector('.watch-price');
        const c = row.querySelector('.watch-chg');
        if (p) p.textContent = U.fmt.price(q.price);
        if (c) {
          const up = (q.changePct || 0) > 0;
          const down = (q.changePct || 0) < 0;
          c.textContent = U.isNum(q.changePct) ? U.fmt.pct(q.changePct) : '—';
          c.className = 'watch-chg ' + (up ? 'up' : down ? 'down' : 'flat');
        }
      }
      if (id === state.symbolId) {
        paintTopPrice(q);
      }
    });
    loadExtendedQuotes(map);
    const lu = U.$('#leftUpdated');
    if (lu) lu.textContent = 'ahora';
    const ls = U.$('#leftSource');
    if (ls) {
      const any = Object.keys(map)[0];
      if (any) ls.textContent = (map[any].source || '—') + (map[any].demo ? ' · demo' : '');
    }
  }

  function cssId(id) {
    return String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function paintTopPrice(q) {
    const priceEl = U.$('#topPrice');
    const chgEl = U.$('#topChange');
    if (!priceEl || !q) return;
    priceEl.textContent = U.fmt.price(q.price);
    if (chgEl) {
      const up = (q.changePct || 0) > 0;
      const down = (q.changePct || 0) < 0;
      chgEl.textContent = U.isNum(q.changePct) ? U.fmt.pct(q.changePct) : '—';
      chgEl.className = 'sym-chg ' + (up ? 'up' : down ? 'down' : '');
    }
  }

  /* ============================================================
   * Precio extendido: pre-mercado / post-mercado (acciones/ETF)
   * ============================================================ */
  function isStockLikeSpec(spec) {
    return !!spec && (spec.type === 'stock' || spec.type === 'etf' || spec.type === 'index');
  }

  function extendedPick(ext) {
    if (!ext || ext.ok === false) return null;
    const pre = ext.pre && isFinite(ext.pre.price) ? ext.pre : null;
    const post = ext.post && isFinite(ext.post.price) ? ext.post : null;
    if (!pre && !post) return null;
    const st = String(ext.marketState || '').toLowerCase();
    if (st === 'pre' && pre) return { kind: 'pre', label: 'Pre', item: pre };
    if (st === 'post' && post) return { kind: 'post', label: 'Post', item: post };
    if (post) return { kind: 'post', label: 'Post', item: post };
    return pre ? { kind: 'pre', label: 'Pre', item: pre } : null;
  }

  function extendedTitle(ext) {
    const parts = [];
    if (ext && ext.pre && isFinite(ext.pre.price)) {
      parts.push('Pre ' + U.fmt.price(ext.pre.price) + ' ' + U.fmt.pct(ext.pre.changePct));
    }
    if (ext && ext.post && isFinite(ext.post.price)) {
      parts.push('Post ' + U.fmt.price(ext.post.price) + ' ' + U.fmt.pct(ext.post.changePct));
    }
    let st = ext && ext.marketState ? ' · mercado: ' + ext.marketState : '';
    return (parts.length ? parts.join(' · ') : 'Precio extendido') + st + ' · Yahoo Finance';
  }

  function paintTopExtended(ext) {
    const node = U.$('#topExtended');
    if (!node) return;
    const pick = extendedPick(ext);
    node.classList.remove('pre', 'post');
    if (!pick) {
      node.classList.add('hidden');
      node.textContent = '';
      node.title = 'Precio de pre/post mercado (Yahoo)';
      return;
    }
    node.classList.remove('hidden');
    node.classList.add(pick.kind);
    U.clear(node);
    node.appendChild(document.createTextNode(pick.label + ' '));
    node.appendChild(document.createTextNode(U.fmt.price(pick.item.price) + ' '));
    const pct = el('span', {
      class: pick.item.changePct > 0 ? 'ext-up' : (pick.item.changePct < 0 ? 'ext-down' : ''),
      text: U.isNum(pick.item.changePct) ? U.fmt.pct(pick.item.changePct) : '—'
    });
    node.appendChild(pct);
    node.title = extendedTitle(ext);
  }

  function paintWatchExtended(id, ext) {
    const row = document.getElementById('wrow-' + cssId(id));
    if (!row) return;
    const line = row.querySelector('.watch-ext');
    if (!line) return;
    const pick = extendedPick(ext);
    U.clear(line);
    line.classList.remove('pre', 'post');
    if (!pick) {
      line.classList.add('hidden');
      line.textContent = '';
      line.title = '';
      return;
    }
    line.classList.remove('hidden');
    line.classList.add(pick.kind);
    line.appendChild(el('span', { class: 'ext-label', text: pick.label + ' ' }));
    line.appendChild(document.createTextNode(U.fmt.price(pick.item.price) + ' '));
    line.appendChild(el('span', {
      class: pick.item.changePct > 0 ? 'ext-up' : (pick.item.changePct < 0 ? 'ext-down' : ''),
      text: U.isNum(pick.item.changePct) ? U.fmt.pct(pick.item.changePct) : '—'
    }));
    line.title = extendedTitle(ext);
  }

  /** Pinta un dato extendido ya obtenido (también usado por pruebas). */
  function applyExtendedQuote(id, ext) {
    if (ext && ext.ok === false) ext = null;
    paintWatchExtended(id, ext);
    if (id === state.symbolId) paintTopExtended(ext);
    return ext;
  }

  function hideTopExtended() {
    paintTopExtended(null);
  }

  function loadExtendedQuotes(map) {
    if (!IV.Market || typeof IV.Market.extendedQuote !== 'function') return;
    Object.keys(map || {}).forEach(function (id) {
      const spec = specFor(id);
      if (!isStockLikeSpec(spec)) return;
      const q = map[id];
      if (q && q.demo) { applyExtendedQuote(id, null); return; }
      const cached = extendedQuotes[id];
      if (cached && Date.now() - cached.at < EXTENDED_TTL_MS) {
        applyExtendedQuote(id, cached.ext);
        return;
      }
      if (extendedInFlight[id]) return;
      extendedInFlight[id] = true;
      Promise.resolve(IV.Market.extendedQuote(spec)).then(function (ext) {
        delete extendedInFlight[id];
        if (!ext || !ext.ok) { applyExtendedQuote(id, null); return; }
        extendedQuotes[id] = { ext: ext, at: Date.now() };
        applyExtendedQuote(id, ext);
      }, function () {
        delete extendedInFlight[id];
        applyExtendedQuote(id, null);
      });
    });
  }

  function updateSymbolHeader(spec) {
    const lbl = U.$('#topSymLabel');
    const nm = U.$('#topSymName');
    if (lbl) lbl.textContent = spec.label || spec.id;
    if (nm) nm.textContent = spec.name || spec.id;
    document.title = (spec.label || spec.id) + ' · InverTrack';
    const sb = U.$('#sbSymbol');
    if (sb) sb.textContent = (spec.label || spec.id) + ' · ' + (TYPE_LABEL[spec.type] || '');
    const st = U.$('#stSym');
    if (st) st.textContent = (spec.label || spec.id) + ' · ' + (TF_LABEL[state.interval] || state.interval);
  }

  function updateStatusBar() {
    const spec = specFor(state.symbolId);
    const bars = lastDataInfo.count || 0;
    const range = U.$('#stRange');
    if (range) range.textContent = '—';
    const c = U.$('#stCandles');
    if (c) c.textContent = bars + ' velas';
    const st = U.$('#stUpdated');
    if (st) st.textContent = lastDataInfo.updatedAt ? 'actualizado ' + U.fmt.ago(lastDataInfo.updatedAt) : '—';
    const lat = U.$('#stLatency');
    if (lat) lat.textContent = 'fuente: ' + lastDataInfo.source;
    const demo = U.$('#stDemo');
    if (demo) demo.classList.toggle('hidden', !lastDataInfo.demo);

    const sbSource = U.$('#sbSource');
    if (sbSource) sbSource.textContent = 'Fuente: ' + lastDataInfo.source;
    const sbDemo = U.$('#sbDemoNotice');
    if (sbDemo) sbDemo.textContent = lastDataInfo.demo ? 'Datos demo · configura un proveedor real en Ajustes' : '';
    updateSymbolHeader(spec);

    const src = U.$('#leftSource');
    if (src) src.textContent = lastDataInfo.source;
  }

  function setChartMessage(text, kind) {
    const box = U.$('#chartMsg');
    if (!box) return;
    box.classList.remove('msg-demo');
    if (!text) {
      box.classList.add('hidden');
      box.textContent = '';
    } else {
      box.classList.remove('hidden');
      box.textContent = text;
      if (kind === 'demo') box.classList.add('msg-demo');
    }
  }

  function updateConnection() {
    const box = U.$('#connStatus');
    const label = U.$('#connLabel');
    if (!box || !IV.Market || !IV.Market.getStatus) return;
    let st;
    try { st = IV.Market.getStatus() || {}; } catch (_) { st = {}; }
    const demo = !!(st.demo || lastDataInfo.demo);
    box.classList.remove('online', 'offline', 'demo');
    if (demo) {
      box.classList.add('demo');
      if (label) label.textContent = 'demo';
      box.setAttribute('title', 'Datos de demostración. Configura un proveedor real en Ajustes.');
    } else if (st.online) {
      box.classList.add('online');
      if (label) label.textContent = 'en vivo';
      box.setAttribute('title', 'Datos en tiempo real · ' + (st.provider || lastDataInfo.source));
    } else {
      box.classList.add('offline');
      if (label) label.textContent = 'sin conexión';
      box.setAttribute('title', st.lastError || 'Sin conexión con el proveedor de datos');
    }
  }

  /* ============================================================
   * Watchlist
   * ============================================================ */
  function renderWatchlist() {
    const box = U.$('#watchlist');
    if (!box) return;
    U.clear(box);
    if (!state.watchlist.length) {
      box.appendChild(el('div', { class: 'empty' },
        el('div', { class: 'empty-icon', text: '☆' }),
        el('b', { text: 'Lista vacía' }),
        el('div', { text: 'Añade un símbolo con el botón ＋.' })
      ));
      return;
    }
    state.watchlist.forEach(function (id) {
      const spec = specFor(id);
      const q = quotes[id];
      const up = q && q.changePct > 0;
      const down = q && q.changePct < 0;
      const row = el('div', {
        class: 'watch-row' + (id === state.symbolId ? ' active' : ''),
        id: 'wrow-' + cssId(id),
        role: 'listitem',
        dataset: { id: id },
        title: (spec.name || id) + ' · ' + (TYPE_LABEL[spec.type] || ''),
        onclick: function () { setSymbol(id); }
      },
        el('div', { class: 'watch-id' },
          el('div', { class: 'watch-sym', text: spec.label || id }),
          el('div', { class: 'watch-name', text: spec.name || id })
        ),
        el('span', { class: 'watch-price', text: q ? U.fmt.price(q.price) : '—' }),
        el('span', {
          class: 'watch-chg ' + (up ? 'up' : down ? 'down' : 'flat'),
          text: q && U.isNum(q.changePct) ? U.fmt.pct(q.changePct) : '—'
        })
      );
      row.appendChild(el('button', {
        class: 'watch-del', title: 'Quitar de la lista', attrs: { 'aria-label': 'Quitar ' + (spec.label || id) },
        onclick: function (e) { e.stopPropagation(); removeWatch(id); }
      }, '✕'));
      row.appendChild(el('span', { class: 'watch-ext hidden' }));
      if (extendedQuotes[id]) paintWatchExtended(id, extendedQuotes[id].ext);
      box.appendChild(row);
    });
  }

  function updateActiveWatchRow(id) {
    U.$$('#watchlist .watch-row').forEach(function (row) {
      row.classList.toggle('active', row.dataset.id === id);
    });
  }

  function addWatch(id) {
    if (state.watchlist.indexOf(id) >= 0) return false;
    state.watchlist.push(id);
    saveState();
    renderWatchlist();
    subscribeQuotes();
    return true;
  }

  function removeWatch(id) {
    if (state.watchlist.length <= 1) {
      U.toast('Debes mantener al menos un símbolo en la lista.', 'warn');
      return;
    }
    const i = state.watchlist.indexOf(id);
    if (i < 0) return;
    state.watchlist.splice(i, 1);
    saveState();
    renderWatchlist();
    subscribeQuotes();
  }

  /* ============================================================
   * Chart events / herramientas
   * ============================================================ */
  function bindChartEvents() {
    U.bus.on('chart:visible', function () { updateChartStatus(); });
  }

  function updateChartStatus() {
    const bars = lastDataInfo.count || 0;
    const c = U.$('#stCandles');
    if (c) c.textContent = bars + ' velas';
    const rng = U.$('#stRange');
    if (rng) {
      let vis = null;
      try { vis = chart && chart.getVisible ? chart.getVisible() : null; } catch (_) { vis = null; }
      if (vis && bars) rng.textContent = 'vista: ' + vis.from + '–' + vis.to;
      else rng.textContent = '—';
    }
  }

  function buildDrawToolbar() {
    const bar = U.$('#drawToolbar');
    if (!bar) return;
    U.clear(bar);
    const tools = (IV.Drawings && Array.isArray(IV.Drawings.tools)) ? IV.Drawings.tools : [];
    if (!tools.length) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    tools.forEach(function (t) {
      const btn = el('button', {
        class: 'draw-btn' + (t.id === 'cursor' ? ' active' : ''),
        dataset: { tool: t.id },
        title: t.name + (t.key ? '  (' + t.key + ')' : ''),
        attrs: { 'aria-label': t.name },
        onclick: function () { selectTool(t.id); }
      });
      btn.innerHTML = t.icon || U.esc(t.name.slice(0, 2));
      btn.appendChild(el('span', { class: 'draw-btn-label', text: t.name }));
      if (t.key) btn.appendChild(el('span', { class: 'draw-key', text: t.key }));
      bar.appendChild(btn);
      if (t.id === 'cursor') bar.appendChild(el('div', { class: 'draw-sep' }));
    });
    if (IV.Drawings && IV.Drawings.onToolChange) {
      IV.Drawings.onToolChange(function (tool) { markTool(tool && tool.id ? tool.id : tool); });
    }
    if (IV.Drawings && IV.Drawings.onSelectionChange) {
      IV.Drawings.onSelectionChange(function (sel) { renderStylebar(sel); });
    }
    if (IV.Drawings && IV.Drawings.onChange) {
      IV.Drawings.onChange(function () { renderStylebar(IV.Drawings.getSelected ? IV.Drawings.getSelected() : null); });
    }
    renderStylebar(IV.Drawings && IV.Drawings.getSelected ? IV.Drawings.getSelected() : null);
  }

  function selectTool(id) {
    if (!IV.Drawings || !IV.Drawings.setTool) return;
    try { IV.Drawings.setTool(id); } catch (e) { console.error('[drawings]', e); }
    markTool(id);
  }

  function markTool(id) {
    U.$$('#drawToolbar .draw-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === id);
    });
    const hint = U.$('#stHint');
    if (hint) {
      const tools = (IV.Drawings && IV.Drawings.tools) || [];
      const t = tools.filter(function (x) { return x.id === id; })[0];
      hint.textContent = t && t.hint ? t.hint : 'Rueda: zoom · Arrastrar: desplazar · Doble clic: reiniciar';
    }
  }

  function openLeftTab(tab) {
    const id = tab === 'draw' ? 'draw' : 'watch';
    state.leftTab = id;
    saveState();
    U.$$('#leftTabs .tab').forEach(function (b) {
      const on = b.dataset.leftTab === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    U.$$('.left-pane').forEach(function (p) {
      p.classList.toggle('active', p.dataset.pane === id);
    });
    const addBtn = U.$('#btnAddSymbol');
    if (addBtn) addBtn.classList.remove('hidden');
  }

  function renderStylebar(sel) {
    const bar = U.$('#drawStylebar');
    if (!bar) return;
    if (!sel) {
      bar.classList.add('hidden');
      U.clear(bar);
      return;
    }
    bar.classList.remove('hidden');
    U.clear(bar);
    const isComment = sel.type === 'comment';

    const colors = ['#2962ff', '#26a69a', '#ef5350', '#f5a623', '#e040fb', '#ffffff'];
    const cGroup = el('div', { class: 'ds-group' }, el('span', { class: 'ds-label', text: 'Color' }));
    colors.forEach(function (c) {
      cGroup.appendChild(el('button', {
        class: 'ds-color' + (sel.color === c ? ' active' : ''),
        style: { background: c },
        title: c,
        onclick: function () { setDrawStyle({ color: c }); }
      }));
    });
    bar.appendChild(cGroup);

    /* Ubicación exacta del dibujo (coordenadas editables) */
    if (Array.isArray(sel.points) && sel.points.length) {
      bar.appendChild(el('div', { class: 'ds-group' },
        el('span', { class: 'ds-label', text: 'Ubicación' }),
        el('button', {
          class: 'btn ghost sm',
          title: 'Editar fecha, hora y precio exactos de este dibujo',
          onclick: function () { openCoordinatesEditor(sel); }
        }, 'Coordenadas')
      ));
    }

    /* Nota/comentario asociado a cualquier dibujo (los comentarios ya tienen su texto) */
    if (!isComment) {
      const hasNote = !!(sel.note && sel.note.text);
      bar.appendChild(el('div', { class: 'ds-group' },
        el('span', { class: 'ds-label', text: 'Nota' }),
        el('button', {
          class: 'btn ghost sm' + (hasNote ? ' active' : ''),
          title: hasNote ? 'Editar la nota de este dibujo' : 'Añadir una nota/comentario a este dibujo',
          onclick: function () { openDrawingNoteEditor(sel); }
        }, hasNote ? 'Nota ✓' : 'Comentar')
      ));
    }

    if (isComment) {
      bar.appendChild(el('div', { class: 'ds-group' },
        el('span', { class: 'ds-label', text: 'Comentario' }),
        el('button', {
          class: 'btn ghost sm', title: 'Editar el texto del comentario',
          onclick: function () {
            if (!IV.Drawings || !IV.Drawings.getSelected) return;
            const cur = IV.Drawings.getSelected();
            if (!cur) return;
            U.prompt('Editar comentario', cur.text || '', { multiline: true, hint: 'Se conserva el autor y la fecha originales.' }).then(function (txt) {
              if (txt == null) return;
              try { IV.Drawings.updateComment(cur.id, { text: txt }); U.toast('Comentario actualizado.', 'success', 2000); } catch (e) { console.error(e); }
            });
          }
        }, '✎ Editar texto')
      ));
    } else {
      const wGroup = el('div', { class: 'ds-group' }, el('span', { class: 'ds-label', text: 'Grosor' }));
      [1, 2, 3].forEach(function (w) {
        const b = el('button', {
          class: 'ds-w' + (sel.width === w ? ' active' : ''),
          title: 'Grosor ' + w,
          onclick: function () { setDrawStyle({ width: w }); }
        }, el('i', { style: { height: w + 'px', width: (10 + w * 2) + 'px' } }));
        wGroup.appendChild(b);
      });

      const sGroup = el('div', { class: 'ds-group' }, el('span', { class: 'ds-label', text: 'Estilo' }));
      [['solid', '━━'], ['dashed', '┅┅'], ['dotted', '┈┈']].forEach(function (s) {
        sGroup.appendChild(el('button', {
          class: 'ds-style' + (sel.style === s[0] ? ' active' : ''),
          title: s[0],
          onclick: function () { setDrawStyle({ style: s[0] }); }
        }, s[1]));
      });

      bar.appendChild(wGroup);
      bar.appendChild(sGroup);
    }

    const actions = el('div', { class: 'ds-group' },
      el('button', { class: 'btn ghost sm', title: 'Eliminar (Supr)', onclick: function () { if (IV.Drawings) IV.Drawings.deleteSelected(); } }, 'Eliminar'),
      el('button', { class: 'btn ghost sm', title: 'Deseleccionar (Esc)', onclick: function () { if (IV.Drawings && IV.Drawings.select) IV.Drawings.select(null); } }, 'Cerrar')
    );
    bar.appendChild(actions);
  }

  function setDrawStyle(patch) {
    if (!IV.Drawings || !IV.Drawings.setStyle) return;
    try {
      IV.Drawings.setStyle(patch);
      renderStylebar(IV.Drawings.getSelected ? IV.Drawings.getSelected() : null);
    } catch (e) { console.error('[drawings.setStyle]', e); }
  }

  /* ============================================================
   * Coordenadas exactas y notas de dibujos
   * ============================================================ */
  function isFiniteNum(v) { return typeof v === 'number' && isFinite(v); }

  function toNumberSafe(raw) {
    let s = String(raw == null ? '' : raw).trim().replace(/\s+/g, '');
    if (!s) return NaN;
    if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.indexOf(',') >= 0) s = s.replace(',', '.');
    const n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function localDateParts(tSec) {
    const d = new Date(tSec * 1000);
    if (!isFinite(d.getTime())) return { date: '', time: '' };
    return {
      date: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()),
      time: pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    };
  }

  function localDateTimeToSecs(dateStr, timeStr) {
    if (!dateStr) return NaN;
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
    if (!dm) return NaN;
    const tm = /^(\d{1,2}):(\d{2})/.exec(String(timeStr || '00:00'));
    const hh = tm ? Math.min(23, parseInt(tm[1], 10)) : 0;
    const mm = tm ? Math.min(59, parseInt(tm[2], 10)) : 0;
    const d = new Date(parseInt(dm[1], 10), parseInt(dm[2], 10) - 1, parseInt(dm[3], 10), hh, mm, 0, 0);
    const ms = d.getTime();
    return isFinite(ms) ? Math.floor(ms / 1000) : NaN;
  }

  function drawingTypeLabel(type) {
    const tools = (IV.Drawings && IV.Drawings.tools) || [];
    const t = tools.filter(function (x) { return x.id === type; })[0];
    return t ? t.name : (type === 'comment' ? 'Comentario' : type);
  }

  function coordinateHint(type) {
    if (type === 'hline') return 'Escribe el precio exacto de la línea horizontal.';
    if (type === 'vline') return 'Escribe la fecha y hora exactas de la línea vertical.';
    if (type === 'ray') return 'Escribe la fecha/hora y el precio exactos del origen y del segundo punto.';
    return 'Escribe la fecha/hora y el precio exactos de cada punto.';
  }

  function openCoordinatesEditor(sel) {
    if (!sel || !Array.isArray(sel.points) || !sel.points.length) {
      U.toast('Este dibujo no tiene coordenadas editables.', 'warn');
      return;
    }
    if (!IV.Drawings || typeof IV.Drawings.updatePoints !== 'function') {
      U.toast('El editor exacto de coordenadas se activará en la próxima recarga (módulo de dibujos).', 'warn', 4200);
      return;
    }
    const type = sel.type;
    const isH = type === 'hline';
    const isV = type === 'vline';
    const entries = [];
    const rows = sel.points.map(function (p, idx) {
      const parts = localDateParts(p.t);
      const dateInput = el('input', { class: 'input', type: 'date', value: parts.date, attrs: { 'aria-label': 'Fecha del punto ' + (idx + 1) } });
      const timeInput = el('input', { class: 'input', type: 'time', value: parts.time, attrs: { 'aria-label': 'Hora del punto ' + (idx + 1) } });
      const priceInput = el('input', { class: 'input', type: 'number', step: 'any', value: isFiniteNum(p.price) ? String(p.price) : '', attrs: { 'aria-label': 'Precio del punto ' + (idx + 1) } });
      entries[idx] = { dateInput: dateInput, timeInput: timeInput, priceInput: priceInput, original: p };
      const label = type === 'ray' ? (idx === 0 ? 'Origen del rayo' : 'Dirección (punto 2)') : ('Punto ' + (idx + 1));
      return el('div', { class: 'coord-row' },
        el('div', { class: 'coord-label', text: label }),
        el('div', { class: 'grid3' },
          isH ? null : el('div', { class: 'field' }, el('label', { text: 'Fecha' }), dateInput),
          isH ? null : el('div', { class: 'field' }, el('label', { text: 'Hora' }), timeInput),
          isV ? null : el('div', { class: 'field' }, el('label', { text: 'Precio' }), priceInput)
        )
      );
    });

    function collect() {
      const pts = [];
      let error = null;
      entries.forEach(function (e, i) {
        const t = isH ? e.original.t : localDateTimeToSecs(e.dateInput.value, e.timeInput.value);
        const price = isV ? e.original.price : toNumberSafe(e.priceInput.value);
        if (!isH && !isFinite(t)) error = error || ('Fecha u hora inválida en el punto ' + (i + 1) + '.');
        if (!isV && !isFinite(price)) error = error || ('Precio inválido en el punto ' + (i + 1) + '.');
        pts.push({ t: t, price: price });
      });
      if (!error && type === 'ray' && pts.length >= 2 &&
        pts[0].t === pts[1].t && pts[0].price === pts[1].price) {
        error = 'El origen y el segundo punto no pueden ser iguales: define una dirección.';
      }
      return { pts: pts, error: error };
    }

    const body = el('div', {},
      el('div', { class: 'hint', style: { marginBottom: '10px' }, text: coordinateHint(type) }),
      rows,
      type === 'ray' ? el('div', {
        class: 'hint',
        style: { marginTop: '10px' },
        text: 'El rayo se extiende hacia la derecha desde el origen; el segundo punto define la dirección y la pendiente. Puedes escribir coordenadas fuera de la vista actual.'
      }) : null
    );

    U.modal({
      title: 'Coordenadas exactas · ' + drawingTypeLabel(type),
      body: body,
      width: '660px',
      actions: [
        { label: 'Cancelar', kind: 'ghost' },
        {
          label: 'Ir al punto', kind: 'ghost', onClick: function () {
            const r = collect();
            if (r.error) { U.toast(r.error, 'warn'); return false; }
            try { if (chart && chart.centerOn) chart.centerOn(r.pts[0].t); } catch (_) { /* ignore */ }
            U.toast('Centrado en el punto del dibujo.', 'info', 1800);
            return false;
          }
        },
        {
          label: 'Guardar', kind: 'primary', onClick: function () {
            const r = collect();
            if (r.error) { U.toast(r.error, 'error'); return false; }
            try {
              const ok = IV.Drawings.updatePoints(sel.id, r.pts);
              if (!ok) { U.toast('No se pudieron guardar las coordenadas.', 'error'); return false; }
            } catch (e) {
              console.error('[coords]', e);
              U.toast('Error al guardar las coordenadas.', 'error');
              return false;
            }
            U.toast('Coordenadas actualizadas.', 'success', 2200);
            renderStylebar(IV.Drawings.getSelected ? IV.Drawings.getSelected() : null);
            return true;
          }
        }
      ]
    });
  }

  function openDrawingNoteEditor(sel) {
    if (!sel || !sel.id) return;
    if (!IV.Drawings || typeof IV.Drawings.setNote !== 'function') {
      U.toast('Las notas asociadas se activarán en la próxima recarga (módulo de dibujos).', 'warn', 4200);
      return;
    }
    let current = (sel.note && sel.note.text) ? sel.note.text : '';
    if (!current && IV.Drawings.getNotes) {
      try {
        const hit = (IV.Drawings.getNotes() || []).filter(function (n) { return n.drawingId === sel.id; })[0];
        if (hit) current = hit.text;
      } catch (_) { /* ignore */ }
    }
    U.prompt(current ? 'Editar nota del dibujo' : 'Añadir nota al dibujo', current, {
      multiline: true,
      required: false,
      hint: 'La nota queda firmada con tu perfil y aparece en la pestaña Notas. Déjala vacía para quitarla.'
    }).then(function (txt) {
      if (txt == null) return;
      try {
        const ok = IV.Drawings.setNote(sel.id, txt);
        if (!ok) { U.toast('No se pudo guardar la nota.', 'error'); return; }
        U.toast(txt.trim() ? 'Nota guardada.' : 'Nota eliminada.', 'success', 2200);
        renderStylebar(IV.Drawings.getSelected ? IV.Drawings.getSelected() : null);
      } catch (e) {
        console.error('[note]', e);
        U.toast('Error al guardar la nota.', 'error');
      }
    });
  }

  function refreshAlertLines() {
    if (!chart || !chart.setPriceLines) return;
    let lines = [];
    try {
      if (IV.Alerts && IV.Alerts.linesFor) lines = IV.Alerts.linesFor(state.symbolId) || [];
    } catch (_) { lines = []; }
    try { chart.setPriceLines(lines); } catch (_) { /* ignore */ }
  }

  /* ============================================================
   * Selector de símbolos
   * ============================================================ */
  function openSymbolPicker() {
    if (pickerOpen) return;
    pickerOpen = true;

    const input = el('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Busca por símbolo o nombre: BTC, Apple, S&P 500, EUR/USD…',
      attrs: { autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Buscar símbolo' }
    });
    const cats = el('div', { class: 'sym-cats' });
    const results = el('div', { class: 'sym-results', attrs: { role: 'listbox' } });
    const footer = el('div', { class: 'hint', style: { marginTop: '10px' } },
      'Enter para abrir · ↑↓ para moverse · Esc para cerrar. Los símbolos cripto se obtienen de Binance; acciones e índices requieren proveedor configurado (o datos demo).'
    );
    const body = el('div', {}, el('div', { class: 'sym-search-box' }, input, cats), results, footer);

    const api = U.modal({
      title: 'Buscar símbolo',
      body: body,
      width: '640px',
      onClose: function () { pickerOpen = false; }
    });
    const catsList = [{ id: 'all', label: 'Todo' }].concat(TYPE_ORDER.map(function (t) { return { id: t, label: TYPE_LABEL[t] }; }));
    let activeCat = 'all';
    let items = [];
    let focusIdx = -1;

    function renderCats() {
      U.clear(cats);
      catsList.forEach(function (c) {
        cats.appendChild(el('button', {
          class: 'sym-cat' + (activeCat === c.id ? ' active' : ''),
          onclick: function () { activeCat = c.id; renderCats(); update(); input.focus(); }
        }, c.label));
      });
    }

    function update() {
      const q = input.value.trim();
      let list = [];
      try {
        list = searchSymbols(q, 60) || [];
      } catch (_) { list = []; }
      if (activeCat !== 'all') list = list.filter(function (s) { return s.type === activeCat; });
      list = list.slice(0, 40);

      U.clear(results);
      items = [];

      if (q && !list.length) {
        const customId = q.toUpperCase().replace(/\s+/g, '');
        const custom = el('div', { class: 'sym-item', role: 'option', tabindex: 0 },
          el('div', {},
            el('div', { class: 'si-id', text: 'Usar «' + customId + '»' }),
            el('div', { class: 'si-name', text: 'Símbolo personalizado (se buscará como par de Binance)' })
          ),
          el('div', { class: 'si-meta' }, el('span', { class: 'badge info', text: 'Crear' }))
        );
        custom.addEventListener('click', function () { choose(customId); });
        results.appendChild(custom);
        items.push(custom);
      }

      list.forEach(function (spec) {
        const item = el('div', { class: 'sym-item', role: 'option', tabindex: 0, dataset: { id: spec.id } },
          el('div', { style: { minWidth: 0 } },
            el('div', { class: 'si-id', html: highlight(spec.label || spec.id, q) }),
            el('div', { class: 'si-name', html: highlight((spec.name || '') + ' · ' + (spec.exchange || ''), q) })
          ),
          el('div', { class: 'si-meta' },
            el('span', { class: 'badge muted', text: TYPE_LABEL[spec.type] || spec.type || '' }),
            el('span', { class: 'si-price', text: quotes[spec.id] ? U.fmt.price(quotes[spec.id].price) : '' })
          )
        );
        item.addEventListener('click', function () { choose(spec.id); });
        results.appendChild(item);
        items.push(item);
      });

      if (!items.length) {
        results.appendChild(el('div', { class: 'sym-empty' },
          el('b', { text: 'Sin resultados' }),
          el('div', { text: 'Prueba con otro nombre o escribe un par de Binance, por ejemplo PEPEUSDT.' })
        ));
      }
      focusIdx = -1;
    }

    function moveFocus(delta) {
      if (!items.length) return;
      focusIdx = (focusIdx + delta + items.length) % items.length;
      items.forEach(function (it, i) { it.classList.toggle('focused', i === focusIdx); });
      const target = items[focusIdx];
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
    }

    function choose(id) {
      if (!id) return;
      addWatch(id);
      setSymbol(id);
      pickerOpen = false;
      api.close();
      U.toast('Símbolo cambiado a ' + (specFor(id).label || id), 'success', 2200);
    }

    input.addEventListener('input', U.debounce(update, 120));
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(-1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (focusIdx >= 0 && items[focusIdx]) {
          const id = items[focusIdx].dataset.id;
          if (id) choose(id);
          else items[focusIdx].click();
        } else if (items.length) {
          const first = items[0];
          const id = first.dataset.id;
          if (id) choose(id); else first.click();
        }
      }
    });

    renderCats();
    update();
    setTimeout(function () { input.focus(); }, 60);
  }

  function highlight(text, q) {
    const safe = U.esc(text || '');
    if (!q) return safe;
    try {
      return safe.replace(new RegExp('(' + U.escapeRegex(U.esc(q)) + ')', 'ig'), '<mark>$1</mark>');
    } catch (_) { return safe; }
  }

  /* ============================================================
   * Pestañas / paneles
   * ============================================================ */
  function openTab(tabId) {
    state.tab = tabId;
    saveState();
    U.$$('#rightTabs .tab').forEach(function (t) {
      const on = t.dataset.tab === tabId;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    U.$$('#tabBody .tab-pane').forEach(function (p) {
      p.classList.toggle('active', p.dataset.pane === tabId);
    });
    if (tabId === 'settings' && !settingsRendered) {
      renderSettings();
      settingsRendered = true;
    }
    if (tabId === 'ai' && IV.AI && IV.AI.refresh) {
      try { IV.AI.refresh(); } catch (_) { /* ignore */ }
    }
    if (tabId === 'alerts' && IV.Alerts && IV.Alerts.refresh) {
      try { IV.Alerts.refresh(); } catch (_) { /* ignore */ }
    }
    if (tabId === 'portfolio' && IV.Portfolio && IV.Portfolio.refresh) {
      try { IV.Portfolio.refresh(); } catch (_) { /* ignore */ }
    }
    if (tabId === 'notes' && IV.Notes && IV.Notes.refresh) {
      try { IV.Notes.refresh(); } catch (_) { /* ignore */ }
    }
  }

  function applyCollapsed() {
    const app = U.$('#app');
    if (!app) return;
    app.classList.toggle('left-collapsed', !!state.collapsed.left);
    app.classList.toggle('right-collapsed', !!state.collapsed.right);
    setTimeout(function () { if (chart && chart.resize) chart.resize(); }, 30);
  }

  function toggleCollapse(side) {
    state.collapsed[side] = !state.collapsed[side];
    state.collapsedTouched = true;
    saveState();
    applyCollapsed();
  }

  /* ============================================================
   * Perfiles de usuario y archivos .json
   * ============================================================ */
  function updateProfileChip() {
    const prof = U.profiles.active();
    const initials = U.$('#profileInitials');
    const name = U.$('#profileName');
    const chip = U.$('#btnProfile');
    if (initials) {
      initials.textContent = U.profiles.initials(prof.name);
      initials.style.background = prof.color || 'var(--accent)';
    }
    if (name) name.textContent = prof.name;
    if (chip) {
      chip.title = 'Perfil: ' + prof.name + ' · cambiar, guardar o abrir .json';
      chip.dataset.profile = prof.id;
    }
  }

  function activateProfile(prof) {
    if (!prof || prof.id === U.profiles.activeId()) return;
    if (U.profiles.switchTo(prof.id)) {
      U.toast('Cargando perfil «' + prof.name + '»…', 'info', 1500);
      setTimeout(function () { location.reload(); }, 300);
    }
  }

  function openProfiles() {
    const body = el('div', {});
    let includeSecrets = false;

    function build() {
      U.clear(body);
      body.appendChild(el('p', {
        class: 'hint',
        style: { margin: '0 0 10px' },
        text: 'Cada perfil guarda sus propios dibujos, comentarios, cartera, alertas y ajustes en este navegador. Ningún dato se sube a internet ni se comparte entre usuarios.'
      }));

      const activeId = U.profiles.activeId();
      const list = el('div', { class: 'prof-list' });
      U.profiles.list().forEach(function (p) {
        const isActive = p.id === activeId;
        list.appendChild(el('div', { class: 'prof-row' + (isActive ? ' active' : '') },
          el('span', {
            class: 'prof-avatar',
            style: { background: p.color || 'var(--accent)' },
            text: U.profiles.initials(p.name)
          }),
          el('div', { class: 'prof-main' },
            el('div', { class: 'prof-name', text: p.name }),
            el('div', { class: 'prof-sub', text: isActive ? 'Perfil activo' : 'Guardado en este navegador' })
          ),
          el('div', { class: 'prof-actions' },
            isActive ? el('span', { class: 'badge up', text: 'Activo' }) : el('button', {
              class: 'btn ghost sm',
              onclick: function () { activateProfile(p); }
            }, 'Usar'),
            el('button', {
              class: 'btn ghost sm', title: 'Renombrar perfil',
              onclick: function () {
                U.prompt('Nombre del perfil', p.name, { hint: 'Se usa para firmar tus comentarios en el gráfico.' }).then(function (v) {
                  if (v == null) return;
                  if (U.profiles.rename(p.id, v)) {
                    updateProfileChip();
                    build();
                    U.toast('Perfil renombrado.', 'success');
                  }
                });
              }
            }, 'Renombrar'),
            U.profiles.list().length > 1 ? el('button', {
              class: 'btn ghost sm', title: 'Eliminar perfil',
              onclick: function () {
                const wasActive = p.id === U.profiles.activeId();
                U.confirm('Se borrarán los dibujos, comentarios, cartera y alertas del perfil «' + p.name + '». Esta acción no se puede deshacer.', {
                  title: 'Eliminar perfil', okLabel: 'Eliminar', danger: true
                }).then(function (ok) {
                  if (!ok) return;
                  if (!U.profiles.remove(p.id)) return;
                  if (wasActive) { location.reload(); return; }
                  updateProfileChip();
                  build();
                  U.toast('Perfil eliminado.', 'success');
                });
              }
            }, 'Eliminar') : null
          )
        ));
      });
      body.appendChild(list);

      const nameInput = el('input', {
        class: 'input', type: 'text', placeholder: 'Nombre del nuevo perfil (p. ej. Ana)',
        onkeydown: function (e) { if (e.key === 'Enter') createProfile(); }
      });
      function createProfile() {
        const v = nameInput.value.trim();
        if (!v) { U.toast('Escribe un nombre para el perfil.', 'warn'); return; }
        const created = U.profiles.create(v);
        if (!created) { U.toast('No se pudo crear el perfil.', 'error'); return; }
        U.profiles.switchTo(created.id);
        U.toast('Perfil «' + created.name + '» creado.', 'success', 1500);
        setTimeout(function () { location.reload(); }, 350);
      }
      body.appendChild(el('div', { class: 'prof-new' },
        nameInput,
        el('button', { class: 'btn primary sm', onclick: createProfile }, 'Crear perfil')
      ));

      body.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Copia de seguridad en .json'));
      body.appendChild(el('p', {
        class: 'hint',
        style: { margin: '0 0 8px' },
        text: 'Guarda tu perfil en un archivo para cambiar de navegador/equipo, o ábrelo para restaurar tus marcas y comentarios.'
      }));
      const secretSwitch = el('label', { class: 'switch', style: { marginBottom: '10px' } },
        el('input', {
          type: 'checkbox',
          onchange: function (e) { includeSecrets = e.target.checked; }
        }),
        el('span', { class: 'track' }),
        el('span', { text: 'Incluir claves de API en el archivo (no recomendado)' })
      );
      body.appendChild(secretSwitch);
      body.appendChild(el('div', { class: 'row wrap' },
        el('button', { class: 'btn ghost sm', onclick: function () { saveProfileJson(includeSecrets); } }, 'Guardar mi perfil (.json)'),
        el('button', { class: 'btn ghost sm', onclick: openImportJson }, 'Abrir un .json…')
      ));
      body.appendChild(el('p', {
        class: 'hint',
        style: { marginTop: '10px' },
        text: 'Consejo: en otro navegador, crea un perfil y usa «Abrir un .json…» para traer tus datos. Los dibujos se firman con el nombre del perfil.'
      }));
    }

    build();
    return U.modal({ title: 'Perfiles de usuario', body: body, width: '580px' });
  }

  function saveProfileJson(includeSecrets) {
    let payload;
    try {
      payload = U.profiles.exportData({ includeSecrets: !!includeSecrets });
    } catch (e) {
      U.toast('No se pudo preparar el archivo.', 'error');
      return false;
    }
    const info = U.profiles.summarize(payload);
    const slug = (payload.profile.name || 'perfil').toLowerCase()
      .normalize ? (payload.profile.name || 'perfil').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') : 'perfil';
    const stamp = new Date().toISOString().slice(0, 10);
    U.download('invertrack_' + (slug || 'perfil') + '_' + stamp + '.json', JSON.stringify(payload, null, 2));
    if (info) {
      U.toast('Guardado: ' + info.summary.symbols + ' símbolos con dibujos · ' +
        info.summary.comments + ' comentarios · ' + info.summary.positions + ' posiciones · ' +
        info.summary.alerts + ' alertas.', 'success', 6000);
    }
    return true;
  }

  function openImportJson() {
    U.pickFile('.json,application/json').then(function (file) {
      if (!file) return;
      const payload = U.safeJson(file.text, null);
      if (!payload) { U.toast('El archivo no es un JSON válido.', 'error'); return; }
      showImportPreview(payload, file.name);
    });
  }

  function showImportPreview(payload, filename) {
    const info = U.profiles.summarize(payload);
    if (!info) { U.toast('El archivo no es un perfil de InverTrack válido.', 'error'); return null; }
    const active = U.profiles.active();
    let mode = 'new';
    const nameInput = el('input', { class: 'input', type: 'text', value: info.name });

    function choice(value, title, desc) {
      const radio = el('input', {
        type: 'radio', name: 'importMode', checked: value === mode,
        onchange: function () { mode = value; }
      });
      return el('label', { class: 'choice' }, radio,
        el('span', { class: 'choice-text' },
          el('b', { text: title }),
          el('small', { text: desc })
        )
      );
    }

    const body = el('div', {},
      el('div', { class: 'kv' }, el('span', { text: 'Archivo' }), el('b', { text: filename || '—' })),
      el('div', { class: 'kv' }, el('span', { text: 'Perfil del archivo' }), el('b', { text: info.name })),
      el('div', { class: 'kv' }, el('span', { text: 'Contenido' }),
        el('b', {
          text: info.summary.symbols + ' símbolos · ' + info.summary.comments + ' comentarios · ' +
            info.summary.positions + ' posiciones · ' + info.summary.alerts + ' alertas'
        })
      ),
      el('div', { class: 'divider' }),
      el('div', { class: 'field' },
        el('label', { text: '¿Qué hago con estos datos?' }),
        el('div', { class: 'choice-list' },
          choice('new', 'Crear un perfil nuevo', 'Recomendado. No toca tu perfil actual («' + active.name + '»).'),
          choice('replace', 'Reemplazar este perfil', 'Borra los dibujos, comentarios, cartera y alertas actuales de «' + active.name + '».')
        )
      ),
      el('div', { class: 'field' },
        el('label', { text: 'Nombre del perfil' }),
        nameInput
      )
    );

    let importing = false;
    U.modal({
      title: 'Abrir perfil desde .json',
      body: body,
      width: '580px',
      actions: [
        { label: 'Cancelar', kind: 'ghost' },
        {
          label: 'Importar', kind: 'primary', onClick: function () {
            if (importing) return false;
            const name = nameInput.value.trim() || info.name;
            if (mode === 'replace') {
              importing = true;
              U.confirm('Se reemplazarán los datos actuales de «' + active.name + '». ¿Continuar?', {
                title: 'Confirmar reemplazo', okLabel: 'Reemplazar', danger: true
              }).then(function (ok) {
                if (!ok) { importing = false; return; }
                const res = U.profiles.importData(payload, { mode: 'replace' });
                if (!res.ok) { importing = false; U.toast(res.error || 'No se pudo importar.', 'error'); return; }
                U.toast('Datos importados (' + res.count + '). Recargando…', 'success', 2500);
                setTimeout(function () { location.reload(); }, 800);
              });
              return false;
            }
            const res = U.profiles.importData(payload, { mode: 'new', name: name });
            if (!res.ok) { U.toast(res.error || 'No se pudo importar.', 'error'); return false; }
            U.toast('Perfil «' + res.name + '» creado con ' + res.count + ' bloques de datos. Recargando…', 'success', 2500);
            setTimeout(function () { location.reload(); }, 800);
            return false;
          }
        }
      ]
    });
    return info;
  }

  /* ============================================================
   * Ajustes
   * ============================================================ */
  function renderSettings() {
    const host = U.$('#tab-settings');
    if (!host) return;
    U.clear(host);
    settingsRendered = true;

    const mk = state.settings.market;
    const ai = state.settings.ai;

    /* Apariencia */
    const themeField = field('Tema de la interfaz', el('select', {
      class: 'select',
      onchange: function (e) { state.settings.theme = e.target.value; saveState(); applyTheme(); }
    },
      el('option', { value: 'dark', selected: state.settings.theme === 'dark' }, 'Oscuro (tipo TradingView)'),
      el('option', { value: 'light', selected: state.settings.theme === 'light' }, 'Claro')
    ));

    const viewModeField = field('Modo de vista', el('select', {
      class: 'select',
      onchange: function (e) { setViewMode(e.target.value); }
    },
      opt('auto', state.settings.viewMode, 'Automático (según el tamaño de la pantalla)'),
      opt('desktop', state.settings.viewMode, 'Escritorio'),
      opt('tablet', state.settings.viewMode, 'Tableta'),
      opt('mobile', state.settings.viewMode, 'Móvil')
    ), 'Automático detecta el tamaño; también puedes forzar un modo. Se guarda en tu perfil.');

    /* Mercado */
    const cryptoHostField = field('Servidor de Binance', el('select', {
      class: 'select',
      onchange: function (e) { updateMarket({ cryptoHost: e.target.value }); }
    },
      opt('api.binance.com', mk.cryptoHost, 'api.binance.com (global)'),
      opt('data-api.binance.vision', mk.cryptoHost, 'data-api.binance.vision (solo datos)'),
      opt('api.binance.us', mk.cryptoHost, 'api.binance.us (EE. UU.)')
    ), 'Si Binance no responde en tu país, prueba otro servidor.');

    const cryptoSourceField = field('Proveedor de criptomonedas', el('select', {
      class: 'select',
      attrs: { id: 'cryptoSel' },
      onchange: function (e) { updateMarket({ cryptoSource: e.target.value }); }
    },
      opt('auto', mk.cryptoSource, 'Automático (Binance y, si falla, Coinbase)'),
      opt('binance', mk.cryptoSource, 'Binance (WebSocket en tiempo real)'),
      opt('coinbase', mk.cryptoSource, 'Coinbase Exchange (sin clave; datos públicos)')
    ), 'Coinbase es gratis y sin clave; también ofrece acciones, pero su API pública de acciones depende de tu región/cuenta.');

    const providerField = field('Proveedor para acciones, índices y divisas', el('select', {
      class: 'select',
      onchange: function (e) { updateMarket({ stockProvider: e.target.value }); }
    },
      opt('auto', mk.stockProvider, 'Automático (Twelve Data → Finnhub → Alpha Vantage → Yahoo → Coinbase → demo)'),
      opt('twelvedata', mk.stockProvider, 'Twelve Data (clave gratuita · 800/día)'),
      opt('finnhub', mk.stockProvider, 'Finnhub (clave gratuita · 60/min)'),
      opt('alphavantage', mk.stockProvider, 'Alpha Vantage (clave gratuita · 25/día)'),
      opt('coinbase', mk.stockProvider, 'Coinbase (acciones; según región/cuenta, vía proxy)'),
      opt('yahoo', mk.stockProvider, 'Yahoo Finance (vía proxy CORS, sin clave)'),
      opt('demo', mk.stockProvider, 'Solo datos demo')
    ), 'Las criptomonedas usan Binance/Coinbase y no necesitan clave. Puedes configurar varias claves gratuitas: Auto usará la primera disponible.');

    const twelveField = field('Clave de Twelve Data (gratis)', el('input', {
      class: 'input', type: 'text', placeholder: 'API key de twelvedata.com', value: mk.twelveKey || '',
      onchange: function (e) { updateMarket({ twelveKey: e.target.value.trim() }); }
    }), 'twelvedata.com · 800 peticiones/día gratis · acciones, índices, divisas y fundamentales.');

    const finnhubField = field('Clave de Finnhub (gratis)', el('input', {
      class: 'input', type: 'text', placeholder: 'API key de finnhub.io', value: mk.finnhubKey || '',
      onchange: function (e) { updateMarket({ finnhubKey: e.target.value.trim() }); }
    }), 'finnhub.io · plan gratuito (~60 peticiones/min) · cotizaciones, velas, perfil y métricas fundamentales de acciones.');

    const alphaField = field('Clave de Alpha Vantage (gratis)', el('input', {
      class: 'input', type: 'text', placeholder: 'API key de alphavantage.co', value: mk.alphaVantageKey || '',
      onchange: function (e) { updateMarket({ alphaVantageKey: e.target.value.trim() }); }
    }), 'alphavantage.co · 25 peticiones/día gratis · cotizaciones, series diarias y resumen fundamental (OVERVIEW).');

    const cgField = field('Clave demo de CoinGecko (opcional)', el('input', {
      class: 'input', type: 'text', placeholder: 'Opcional, evita límites de peticiones', value: mk.coingeckoKey || '',
      onchange: function (e) { updateMarket({ coingeckoKey: e.target.value.trim() }); }
    }));

    const proxyField = field('Proxies CORS para Yahoo (uno por línea)', el('textarea', {
      class: 'textarea', rows: 2,
      onchange: function (e) {
        const list = e.target.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        updateMarket({ corsProxies: list });
      }
    }, (mk.corsProxies || []).join('\n')), 'Usa {url} como marcador de la URL codificada. Solo necesario para Yahoo.');

    const demoField = el('label', { class: 'switch' },
      el('input', {
        type: 'checkbox', checked: !!mk.demo,
        onchange: function (e) { updateMarket({ demo: e.target.checked }); }
      }),
      el('span', { class: 'track' }),
      el('span', { text: 'Usar datos demo si un proveedor falla (recomendado)' })
    );

    const pollField = field('Frecuencia de actualización (segundos)', el('input', {
      class: 'input', type: 'number', min: 5, max: 300, value: mk.pollSec || 20,
      onchange: function (e) { updateMarket({ pollSec: Math.max(5, Math.min(300, parseInt(e.target.value, 10) || 20)) }); }
    }), 'Aplica a acciones e índices (las cripto usan WebSocket).');

    const testRow = el('div', { class: 'row' },
      el('button', { class: 'btn ghost sm', onclick: testData }, 'Probar datos de cripto'),
      el('button', { class: 'btn ghost sm', onclick: testStocks }, 'Probar acciones/índices')
    );

    /* IA: catálogo de proveedores, gratis primero */
    const aiNodes = buildAiSettings(ai);

    /* Notificaciones */
    const alertCfg = state.settings.alerts || { sound: true, notify: true };
    const soundField = el('label', { class: 'switch' },
      el('input', {
        type: 'checkbox', checked: !!alertCfg.sound,
        onchange: function (e) {
          updateSettings({ alerts: { sound: e.target.checked } });
          if (e.target.checked) U.sound('ok');
        }
      }),
      el('span', { class: 'track' }),
      el('span', { text: 'Sonido al dispararse una alerta' })
    );
    const notifyField = el('label', { class: 'switch' },
      el('input', {
        type: 'checkbox', checked: !!alertCfg.notify,
        onchange: function (e) {
          updateSettings({ alerts: { notify: e.target.checked } });
          if (e.target.checked) U.requestNotifyPermission();
        }
      }),
      el('span', { class: 'track' }),
      el('span', { text: 'Notificaciones del navegador' })
    );

    /* Datos */
    const activeProfile = U.profiles.active();
    const dataSection = el('div', { class: 'col' },
      el('div', { class: 'row wrap' },
        el('button', { class: 'btn ghost sm', onclick: function () { saveProfileJson(false); } }, 'Guardar mi perfil (.json)'),
        el('button', { class: 'btn ghost sm', onclick: openImportJson }, 'Abrir un .json…'),
        el('button', { class: 'btn ghost sm', onclick: openProfiles }, 'Gestionar perfiles'),
        el('button', { class: 'btn ghost sm', onclick: clearDrawings }, 'Borrar dibujos'),
        el('button', { class: 'btn danger sm', onclick: resetApp }, 'Borrar datos de este perfil')
      ),
      el('div', { class: 'hint', text: 'Perfil activo: «' + activeProfile.name + '». Cada perfil guarda sus propios dibujos, comentarios, cartera y alertas en este navegador; guarda un .json para llevarlos a otro navegador o equipo.' })
    );

    host.appendChild(el('div', { class: 'section-title' }, 'Apariencia'));
    host.appendChild(themeField);
    host.appendChild(viewModeField);

    host.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Datos de mercado'));
    host.appendChild(cryptoHostField);
    host.appendChild(cryptoSourceField);
    host.appendChild(providerField);
    host.appendChild(twelveField);
    host.appendChild(finnhubField);
    host.appendChild(alphaField);
    host.appendChild(cgField);
    host.appendChild(proxyField);
    host.appendChild(pollField);
    host.appendChild(el('div', { class: 'field' }, demoField));
    host.appendChild(testRow);

    host.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Inteligencia artificial'));
    aiNodes.forEach(function (node) { host.appendChild(node); });

    host.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Alertas y notificaciones'));
    host.appendChild(el('div', { class: 'col' }, soundField, notifyField));

    host.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Mis datos'));
    host.appendChild(dataSection);

    host.appendChild(el('div', { class: 'section-title', style: { marginTop: '16px' } }, 'Acerca de'));
    host.appendChild(el('div', { class: 'card' }, el('div', { class: 'card-body' },
      el('div', { class: 'kv' }, el('span', { text: 'Versión' }), el('b', { text: 'InverTrack ' + (IV.VERSION || '1.0.0') })),
      el('div', { class: 'kv' }, el('span', { text: 'Cripto' }), el('b', { text: 'Binance REST + WebSocket' })),
      el('div', { class: 'kv' }, el('span', { text: 'Acciones e índices' }), el('b', { text: 'Twelve Data / Yahoo / demo' })),
      el('div', { class: 'kv' }, el('span', { text: 'Fundamentales cripto' }), el('b', { text: 'CoinGecko' })),
      el('div', { class: 'kv' }, el('span', { text: 'Datos y ajustes' }), el('b', { text: 'Solo en tu navegador' })),
      el('div', { class: 'hint', style: { marginTop: '8px' } },
        'InverTrack es una herramienta educativa de análisis. No constituye asesoría financiera ni recomendación de inversión. '
      )
    )));
  }

  function opt(value, current, label) {
    return el('option', { value: value, selected: current === value }, label);
  }

  function field(label, control, hint) {
    const f = el('div', { class: 'field' }, el('label', { text: label }), control);
    if (hint) f.appendChild(el('div', { class: 'hint', text: hint }));
    return f;
  }

  function setAiProvider(providerId) {
    const preset = aiProviderById(providerId);
    state.settings.ai.provider = preset.id;
    if (preset.baseUrl) state.settings.ai.baseUrl = preset.baseUrl;
    if (preset.model) state.settings.ai.model = preset.model;
    if (preset.id === 'none') {
      state.settings.ai.baseUrl = '';
      state.settings.ai.model = '';
    }
    saveState();
    U.bus.emit('app:settings', { settings: state.settings });
    renderSettings();
    U.toast(preset.id === 'none' ? 'IA local activada.' : 'Proveedor IA: ' + preset.label + ' (' + (preset.priceLabel || '') + ')', 'info', 2600);
  }

  function buildAiSettings(ai) {
    const nodes = [];
    const list = aiProviders();
    const selected = aiProviderById(ai.provider);
    const recOrder = ['pollinations', 'openrouter', 'gemini', 'groq', 'github', 'mistral', 'cerebras', 'ollama'];
    const freeList = list.filter(function (p) { return p.tier === 'free'; })
      .sort(function (a, b) {
        const ia = recOrder.indexOf(a.id); const ib = recOrder.indexOf(b.id);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      })
      .slice(0, 5);
    if (!freeList.length) freeList.push.apply(freeList, list.filter(isFreeProvider).filter(function (p) { return p.id !== 'none'; }).slice(0, 4));

    /* Recomendación: gratis primero */
    const recItems = freeList.map(function (p) {
      return el('div', { class: 'ai-rec-item' },
        el('span', { class: 'rec-name', text: p.label }),
        el('span', { class: 'rec-price', text: p.priceLabel || 'Gratis' }),
        el('button', {
          class: 'btn ghost sm', title: 'Usar ' + p.label,
          onclick: function () { setAiProvider(p.id); }
        }, 'Usar')
      );
    });
    nodes.push(el('div', { class: 'ai-rec' },
      el('div', { class: 'ai-rec-title', text: 'Empieza gratis (recomendado)' }),
      el('div', { class: 'ai-rec-sub', text: 'Pollinations funciona sin clave ni configuración. El resto de opciones gratuitas requieren una clave gratuita; las de pago están ordenadas de la más económica a la más cara.' }),
      el('div', { class: 'ai-rec-list' }, recItems),
      el('div', { class: 'row', style: { marginTop: '8px', flexWrap: 'wrap' } },
        el('button', {
          class: 'btn sm', attrs: { id: 'btnFreeAi' },
          title: 'Configurar Pollinations (gratis, sin clave)',
          onclick: activateFreeAi
        }, 'Activar IA gratis (sin clave)'),
        el('button', {
          class: 'btn ghost sm', attrs: { id: 'btnModelBrowserRec' },
          title: 'Buscar modelos gratuitos y los más económicos',
          onclick: function () { openModelBrowser(ai.provider); }
        }, 'Buscar modelos gratis / económicos')
      )
    ));

    /* Selector agrupado por tier */
    const select = el('select', {
      class: 'select',
      onchange: function (e) { setAiProvider(e.target.value); }
    });
    function addGroup(label, tiers) {
      const arr = list.filter(function (p) { return tiers.indexOf(p.tier) >= 0; });
      if (!arr.length) return;
      select.appendChild(el('optgroup', { label: label }, arr.map(function (p) {
        const suffix = p.id === 'none' ? ' · gratis' : (p.priceLabel ? ' · ' + p.priceLabel : '');
        return el('option', { value: p.id, selected: p.id === ai.provider }, p.label + suffix);
      })));
    }
    addGroup('Gratis o local (recomendado)', ['local', 'free']);
    addGroup('Pago: de más económico a más caro', ['cheap', 'paid']);
    addGroup('Personalizado', ['custom']);
    nodes.push(field('Proveedor de IA', select, 'El catálogo prioriza opciones gratuitas. Los precios son orientativos; verifícalos en cada proveedor.'));

    /* Detalle del proveedor */
    const detailChildren = [];
    if (selected.note) detailChildren.push(el('div', { class: 'hint', text: selected.note }));
    if (selected.priceLabel) {
      detailChildren.push(el('div', { class: 'hint', text: 'Coste orientativo: ' + selected.priceLabel + '.' }));
    }
    if (selected.corsHint) detailChildren.push(el('div', { class: 'hint', text: selected.corsHint }));
    if (selected.keyUrl) {
      detailChildren.push(el('div', { class: 'ai-provider-links' },
        'Obtener clave: ',
        el('a', { href: selected.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, selected.keyUrl)
      ));
    }
    if (!detailChildren.length) detailChildren.push(el('div', { class: 'hint', text: 'Sin configuración adicional.' }));
    nodes.push(el('div', { class: 'ai-provider-card' }, detailChildren));

    /* URL base */
    nodes.push(field('URL base de la API', el('input', {
      class: 'input', type: 'text', placeholder: 'https://…', value: ai.baseUrl || '',
      onchange: function (e) { updateSettings({ ai: { baseUrl: e.target.value.trim() } }); }
    }), 'Se rellena sola al elegir proveedor. Cámbiala solo para proxies o endpoints personalizados.'));

    /* Modelo + sugerencias */
    const datalist = el('datalist', { id: 'aiModelsDatalist' },
      (selected.models || []).map(function (m) { return el('option', { value: m }); })
    );
    const modelInput = el('input', {
      class: 'input', type: 'text', list: 'aiModelsDatalist', placeholder: 'Modelo (ej. gpt-4o-mini)',
      value: ai.model || '',
      onchange: function (e) { updateSettings({ ai: { model: e.target.value.trim() } }); }
    });
    nodes.push(field('Modelo', el('div', {}, modelInput, datalist), 'Elige un modelo del proveedor. En los gratuitos suele haber el sufijo «:free».'));
    nodes.push(el('div', { class: 'row', style: { marginTop: '6px', flexWrap: 'wrap' } },
      el('button', {
        class: 'btn ghost sm', attrs: { id: 'btnModelBrowser' },
        title: 'Consulta el catálogo actual: modelos gratis y los más baratos',
        onclick: function () { openModelBrowser(selected.id); }
      }, 'Buscar modelos disponibles (gratis / más baratos)'),
      el('span', { class: 'hint', text: 'El catálogo se consulta en vivo; los modelos gratuitos cambian con el tiempo.' })
    ));
    if ((selected.models || []).length) {
      nodes.push(el('div', { class: 'model-chips' }, selected.models.map(function (m) {
        return el('button', {
          class: 'model-chip', title: m,
          onclick: function () {
            state.settings.ai.model = m;
            saveState();
            renderSettings();
            U.toast('Modelo: ' + m, 'success', 2200);
          }
        }, m);
      })));
    }

    /* Clave + recordar */
    if (selected.noKey || selected.id === 'none') {
      nodes.push(el('div', { class: 'hint', text: selected.noKey ? 'Este proveedor no necesita clave de API.' : 'El motor local no usa claves ni internet.' }));
    } else {
      const keyInput = el('input', {
        class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false',
        placeholder: 'Pega aquí tu clave de API', value: ai.apiKey || '',
        onchange: function (e) {
          state.settings.ai.apiKey = e.target.value.trim();
          if (state.settings.ai.rememberKey === false) {
            try { sessionStorage.setItem(SESSION_AI_KEY, state.settings.ai.apiKey); } catch (_) { /* ignore */ }
          }
          saveState();
        }
      });
      nodes.push(field('Clave de API', keyInput, 'La clave se queda en este navegador y perfil: no se envía a ningún servidor de InverTrack.'));

      const remember = ai.rememberKey !== false;
      nodes.push(el('label', { class: 'switch' },
        el('input', {
          type: 'checkbox', checked: remember,
          onchange: function (e) {
            state.settings.ai.rememberKey = e.target.checked;
            try {
              if (e.target.checked) sessionStorage.removeItem(SESSION_AI_KEY);
              else sessionStorage.setItem(SESSION_AI_KEY, state.settings.ai.apiKey || '');
            } catch (_) { /* ignore */ }
            saveState();
            renderSettings();
            U.toast(e.target.checked ? 'La clave se guardará en este navegador.' : 'La clave se mantendrá solo en esta pestaña.', 'info', 3200);
          }
        }),
        el('span', { class: 'track' }),
        el('span', { text: 'Guardar la clave en este navegador' })
      ));
      nodes.push(el('div', { class: 'hint', text: remember
        ? 'Se guarda en el almacenamiento local de este perfil. Si desactivas la opción, se mantiene solo en esta pestaña (se olvida al cerrar el navegador).'
        : 'Modo privado: la clave vive solo en esta pestaña y se olvida al cerrarla.' }));

      nodes.push(el('div', { class: 'row', style: { marginTop: '8px' } },
        el('button', { class: 'btn ghost sm', onclick: testAi }, 'Probar la conexión de IA'),
        el('button', { class: 'btn ghost sm', onclick: function () { openTab('ai'); } }, 'Ir a la pestaña IA')
      ));
    }

    /* Temperatura */
    nodes.push(field('Creatividad (temperature)', el('input', {
      class: 'input', type: 'number', min: 0, max: 1, step: 0.1, value: ai.temperature,
      onchange: function (e) { updateSettings({ ai: { temperature: Math.max(0, Math.min(1, parseFloat(e.target.value) || 0.4)) } }); }
    }), 'Valores bajos (0,2–0,5) dan análisis más prudentes y repetibles.'));

    return nodes;
  }

  function testAi() {
    const ai = state.settings.ai;
    if (!IV.AI || typeof IV.AI.probeProvider !== 'function') {
      U.toast('La prueba de conexión requiere el módulo de IA actualizado.', 'warn', 4000);
      return;
    }
    const meta = aiProviderById(ai.provider);
    if (ai.provider && ai.provider !== 'none' && ai.provider !== 'custom' && meta && !meta.noKey && !ai.apiKey) {
      U.toast('Escribe primero la clave de API del proveedor.', 'warn');
      return;
    }
    U.toast('Probando ' + (aiProviderById(ai.provider).label) + '…', 'info', 2500);
    try {
      IV.AI.probeProvider(ai).then(function (res) {
        res = res || {};
        const rows = [
          el('div', { class: 'kv' }, el('span', { text: 'Proveedor' }), el('b', { text: (aiProviderById(ai.provider).label) })),
          el('div', { class: 'kv' }, el('span', { text: 'Modelo' }), el('b', { text: res.model || ai.model || '—' })),
          el('div', { class: 'kv' }, el('span', { text: 'Estado' }), el('b', { class: res.ok ? 'up' : 'down', text: res.ok ? 'Conexión correcta' : 'Falló' })),
          el('div', { class: 'kv' }, el('span', { text: 'Latencia' }), el('b', { text: res.ms != null ? res.ms + ' ms' : '—' })),
          el('div', { class: 'kv' }, el('span', { text: 'Detalle' }), el('b', { text: res.message || '—' }))
        ];
        if (!res.ok) {
          rows.push(el('div', { class: 'divider' }));
          rows.push(el('p', { class: 'hint', text: 'Si el detalle menciona CORS, prueba Pollinations (gratis, sin clave) u OpenRouter, un proxy propio o desactiva temporalmente el bloqueador del navegador. Revisa también que el modelo exista (usa «Buscar modelos») y que la clave tenga crédito.' }));
          rows.push(el('button', { class: 'btn ghost sm', onclick: function () { openModelBrowser(ai.provider); } }, 'Buscar modelos disponibles'));
        }
        U.modal({ title: 'Prueba de conexión de IA', body: el('div', { class: 'col' }, rows), actions: [{ label: 'Cerrar', kind: 'primary' }] });
      }, function (err) {
        U.toast('Error al probar: ' + (err && err.message ? err.message : err), 'error', 6000);
      });
    } catch (e) {
      U.toast('No se pudo probar la conexión: ' + e.message, 'error');
    }
  }

  /* ============================================================
   * IA gratis y buscador de modelos (SPEC §29)
   * ============================================================ */
  function activateFreeAi() {
    const meta = aiProviderById('pollinations');
    if (!meta || meta.id !== 'pollinations') {
      U.toast('El proveedor gratuito Pollinations no está disponible en este módulo de IA.', 'warn', 4500);
      return;
    }
    state.settings.ai.provider = 'pollinations';
    state.settings.ai.baseUrl = meta.baseUrl || 'https://text.pollinations.ai/openai';
    state.settings.ai.model = meta.model || 'openai';
    saveState();
    U.bus.emit('app:settings', { settings: state.settings });
    renderSettings();
    U.toast('IA gratuita activada: ' + meta.label + '. Pulsa «Probar la conexión de IA» o pregunta en la pestaña IA.', 'success', 5200);
  }

  function modelPriceLabel(m) {
    if (!m || m.pricePer1M == null || !isFinite(m.pricePer1M)) return 'según proveedor';
    const v = Number(m.pricePer1M);
    if (v <= 0) return 'Gratis';
    if (v < 0.01) return '$' + v.toFixed(4) + ' / 1M';
    if (v < 1) return '$' + v.toFixed(3) + ' / 1M';
    return '$' + v.toFixed(2) + ' / 1M';
  }

  function openModelBrowser(initialSource) {
    if (!IV.AI || typeof IV.AI.listModels !== 'function') {
      U.toast('El buscador de modelos se activará al recargar con el módulo de IA actualizado.', 'warn', 4500);
      return;
    }
    if (modelBrowserOpen) return;
    modelBrowserOpen = true;
    const ai = state.settings.ai;
    const sources = [
      { id: 'openrouter', label: 'OpenRouter · gratis y pago (público, sin clave)' },
      { id: 'pollinations', label: 'Pollinations · gratis sin clave' },
      { id: 'gemini', label: 'Google Gemini (requiere clave)' },
      { id: 'groq', label: 'Groq (requiere clave)' },
      { id: 'openai', label: 'OpenAI (requiere clave)' },
      { id: 'anthropic', label: 'Anthropic Claude (requiere clave)' },
      { id: 'mistral', label: 'Mistral (requiere clave)' },
      { id: 'cerebras', label: 'Cerebras (requiere clave)' }
    ];
    const start = sources.some(function (s) { return s.id === initialSource; }) ? initialSource : 'openrouter';
    let currentSource = start;
    let models = [];

    const sourceSelect = el('select', {
      class: 'select', attrs: { id: 'mbSource' },
      onchange: function (e) { load(e.target.value, false); }
    }, sources.map(function (s) { return el('option', { value: s.id, selected: s.id === start }, s.label); }));

    const searchInput = el('input', {
      class: 'input', type: 'search', placeholder: 'Filtrar por nombre o id (ej. free, llama, gpt)…',
      attrs: { id: 'mbSearch' }
    });
    const onlyFree = el('input', { type: 'checkbox', checked: start === 'pollinations' });
    const statusNode = el('div', { class: 'hint', attrs: { id: 'mbStatus' }, text: 'Consultando catálogo…' });
    const listNode = el('div', { class: 'mb-list', attrs: { id: 'mbList' } });
    const keyNode = el('div', { class: 'ai-provider-links' });

    function renderList() {
      U.clear(listNode);
      const q = String(searchInput.value || '').trim().toLowerCase();
      let filtered = models.filter(function (m) {
        if (!m || !m.id) return false;
        if (!q) return true;
        return (String(m.id) + ' ' + String(m.name || '') + ' ' + String(m.provider || '')).toLowerCase().indexOf(q) >= 0;
      });
      if (onlyFree.checked) filtered = filtered.filter(function (m) { return m.free; });
      if (!filtered.length) {
        listNode.appendChild(el('div', { class: 'hint', text: models.length ? 'Sin resultados con ese filtro.' : 'No hay modelos disponibles. Prueba otra fuente o cambia la red.' }));
        return;
      }
      const free = filtered.filter(function (m) { return m.free; });
      const paid = filtered.filter(function (m) { return !m.free; }).sort(function (a, b) {
        return (a.pricePer1M == null ? Infinity : a.pricePer1M) - (b.pricePer1M == null ? Infinity : b.pricePer1M);
      });
      function addSection(title, arr, limit) {
        if (!arr.length) return;
        listNode.appendChild(el('div', { class: 'mb-section-title', text: title + ' · ' + arr.length + (arr.length > limit ? ' (mostrando ' + limit + ')' : '') }));
        arr.slice(0, limit).forEach(function (m) {
          listNode.appendChild(el('div', { class: 'mb-row' },
            el('div', { class: 'mb-main' },
              el('div', { class: 'mb-name', text: m.name || m.id }),
              el('div', { class: 'mb-id', text: m.id }),
              el('div', { class: 'mb-meta', text: (m.context ? Math.round(m.context / 1000) + 'k contexto' : '') + (m.provider ? ' · ' + m.provider : '') })
            ),
            el('div', { class: 'mb-side' },
              el('span', { class: 'mb-price' + (m.free ? ' free' : ''), text: modelPriceLabel(m) }),
              el('button', {
                class: 'btn ghost sm', title: 'Usar este modelo',
                onclick: function () { useModel(currentSource, m); }
              }, 'Usar')
            )
          ));
        });
      }
      addSection('Gratis', free, onlyFree.checked ? 80 : 4);
      if (!onlyFree.checked) addSection('Más económicos (precio por 1M de tokens)', paid, 40);
    }

    function updateKeyNode(src) {
      U.clear(keyNode);
      const meta = aiProviderById(src);
      if (meta && meta.keyUrl) {
        keyNode.appendChild(el('span', { class: 'hint', text: 'Necesitas una clave gratuita de ' + meta.label + ': ' }));
        keyNode.appendChild(el('a', { href: meta.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, meta.keyUrl));
      }
    }

    function load(src, force) {
      currentSource = src;
      const meta = aiProviderById(src);
      updateKeyNode(src);
      if (!meta || meta.id === 'none') { statusNode.textContent = 'Fuente no válida.'; U.clear(listNode); return; }
      const needsKey = !meta.noKey && src !== 'openrouter' && src !== 'pollinations';
      if (needsKey && !ai.apiKey) {
        U.clear(listNode);
        statusNode.textContent = 'Falta la clave de ' + meta.label + '. Añádela en Ajustes → IA y vuelve a intentarlo.';
        return;
      }
      statusNode.textContent = 'Consultando modelos de ' + meta.label + '…';
      U.clear(listNode);
      Promise.resolve(IV.AI.listModels(src, ai, { force: !!force })).then(function (res) {
        res = res || {};
        if (!res.ok) {
          models = [];
          statusNode.textContent = 'No se pudo consultar el catálogo: ' + (res.error || 'error desconocido');
          return;
        }
        models = Array.isArray(res.models) ? res.models : [];
        statusNode.textContent = models.length + ' modelos · ' + (res.cached ? 'caché' : 'en vivo') + (res.note ? ' · ' + res.note : '');
        onlyFree.checked = src === 'pollinations';
        renderList();
      }).catch(function (err) {
        models = [];
        statusNode.textContent = 'Error al consultar: ' + (err && err.message ? err.message : err);
      });
    }

    function useModel(src, m) {
      const meta = aiProviderById(src);
      state.settings.ai.provider = src;
      if (meta && meta.baseUrl) state.settings.ai.baseUrl = meta.baseUrl;
      state.settings.ai.model = m.id;
      saveState();
      U.bus.emit('app:settings', { settings: state.settings });
      try { api.close(); } catch (_) { /* ignore */ }
      renderSettings();
      if (src === 'openrouter' && !state.settings.ai.apiKey) {
        U.toast('Modelo «' + m.id + '» seleccionado. Pega tu clave gratuita de OpenRouter en Ajustes → IA para usarlo.', 'warn', 5400);
      } else {
        U.toast('Modelo seleccionado: ' + m.id, 'success', 2600);
      }
    }

    searchInput.addEventListener('input', renderList);
    onlyFree.addEventListener('change', renderList);

    const body = el('div', {},
      el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', alignItems: 'flex-end' } },
        el('div', { class: 'grow' }, el('label', { class: 'field-label', text: 'Fuente' }), sourceSelect),
        el('label', { class: 'switch', style: { marginTop: '18px' } },
          onlyFree, el('span', { class: 'track' }), el('span', { text: 'Solo gratis' })
        )
      ),
      el('div', { style: { marginTop: '10px' } }, searchInput),
      statusNode,
      listNode,
      keyNode,
      el('p', { class: 'hint', style: { marginTop: '10px' }, text: 'OpenRouter publica qué modelos son gratuitos y su precio por millón de tokens; el catálogo cambia a menudo. Los modelos de pago se ordenan del más barato al más caro. Elegir un modelo no compra nada: solo lo configura.' })
    );
    const api = U.modal({
      title: 'Buscar modelos de IA · gratis y más económicos',
      body: body,
      width: '780px',
      onClose: function () { modelBrowserOpen = false; },
      actions: [
        { label: 'Actualizar', kind: 'ghost', onClick: function () { load(currentSource, true); return false; } },
        { label: 'Cerrar', kind: 'primary' }
      ]
    });
    load(start, false);
  }

  function updateMarket(patch) {
    updateSettings({ market: patch });
    try { IV.Market.init(state.settings.market); } catch (e) { console.error('[market.init]', e); }
    loadSymbol({ force: true, keepView: false });
  }

  function testData() {
    U.toast('Probando datos de cripto…', 'info');
    IV.Market.candles('BTCUSDT', '1h', { force: true, limit: 60 }).then(function (r) {
      if (r && r.candles && r.candles.length && !r.demo) U.toast('Binance OK: ' + r.candles.length + ' velas de BTC/USDT (' + r.source + ').', 'success', 5000);
      else if (r && r.candles && r.candles.length) U.toast('Sin conexión real: se están usando datos demo.' + (r.error ? ' (' + r.error + ')' : ''), 'warn', 6000);
      else U.toast('No se pudieron obtener velas. Revisa tu conexión o prueba otro servidor.', 'error', 6000);
    });
  }

  function testStocks() {
    U.toast('Probando acciones (AAPL)…', 'info');
    IV.Market.candles('AAPL', '1d', { force: true, limit: 60 }).then(function (r) {
      if (r && r.candles && r.candles.length && !r.demo) U.toast('Acciones OK: ' + r.source + ' · ' + r.candles.length + ' velas de AAPL.', 'success', 5000);
      else if (r && r.candles && r.candles.length) U.toast('Acciones en modo demo. Configura una clave de Twelve Data para datos reales.', 'warn', 6000);
      else U.toast('No se pudieron obtener datos de acciones.', 'error', 5000);
    });
  }

  function exportAll() {
    return saveProfileJson(false);
  }

  function importAll() {
    openImportJson();
  }

  function clearDrawings() {
    U.confirm('¿Eliminar todos los dibujos de todos los símbolos? Esta acción no se puede deshacer.', {
      title: 'Borrar dibujos', okLabel: 'Borrar', danger: true
    }).then(function (ok) {
      if (!ok) return;
      U.storage.rawKeys().forEach(function (k) {
        if (k.indexOf('drawings.') === 0) U.storage.remove(k);
      });
      if (IV.Drawings && IV.Drawings.setSymbol) {
        try { IV.Drawings.setSymbol(state.symbolId); } catch (_) { /* ignore */ }
      }
      U.toast('Dibujos eliminados.', 'success');
    });
  }

  function resetApp() {
    const prof = U.profiles.active();
    U.confirm('Se borrarán TODOS los datos del perfil «' + prof.name + '» (dibujos, comentarios, cartera, alertas y ajustes). Los demás perfiles no se tocan. ¿Continuar?', {
      title: 'Borrar datos del perfil', okLabel: 'Borrar datos', danger: true
    }).then(function (ok) {
      if (!ok) return;
      U.storage.clearAll();
      location.reload();
    });
  }

  /* ============================================================
   * Captura del gráfico / ayuda
   * ============================================================ */
  function snapshotChart() {
    if (!chart) return;
    try {
      let url = null;
      if (typeof chart.snapshot === 'function') url = chart.snapshot();
      else if (chart.layers && chart.layers.price) url = chart.layers.price.toDataURL('image/png');
      if (!url) { U.toast('No se pudo generar la captura.', 'error'); return; }
      const blob = dataURLtoBlob(url);
      const name = 'invertrack_' + state.symbolId.replace(/[^A-Za-z0-9]/g, '') + '_' + state.interval + '.png';
      if (blob) U.download(name, blob, 'image/png');
      else U.toast('No se pudo generar la captura.', 'error');
    } catch (e) {
      console.error('[snapshot]', e);
      U.toast('No se pudo generar la captura.', 'error');
    }
  }

  function dataURLtoBlob(dataurl) {
    try {
      const parts = String(dataurl).split(',');
      const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
      const bin = atob(parts[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    } catch (_) { return null; }
  }

  function showHelp() {
    const rows = [
      ['Ctrl + K', 'Buscar símbolo'],
      ['Ctrl + Alt + A', 'Crear alerta'],
      ['Ctrl + Shift + S', 'Guardar mi perfil en .json'],
      ['Ctrl + Shift + O', 'Abrir un perfil desde .json'],
      ['C', 'Comentario en el gráfico'],
      ['V / T / R / H / J', 'Cursor · Tendencia · Rayo · Horizontal · Vertical'],
      ['B / F / X / A / M / P', 'Rectángulo · Fibonacci · Texto · Flecha · Medir · Posición'],
      ['Selección', 'Coordenadas exactas (fecha/hora/precio) y nota del dibujo'],
      ['Supr', 'Eliminar el dibujo seleccionado'],
      ['Esc', 'Cancelar / cerrar menús'],
      ['Ejes', 'Arrastra el eje de precio (vertical) o de tiempo (horizontal); doble clic restablece'],
      ['Rueda', 'Zoom del gráfico'],
      ['Arrastrar', 'Desplazar el gráfico'],
      ['Doble clic', 'Reiniciar la vista']
    ];
    U.modal({
      title: 'Atajos de teclado',
      body: el('div', { class: 'col' }, rows.map(function (r) {
        return el('div', { class: 'row between' },
          el('span', { class: 'small muted', text: r[1] }),
          el('span', { class: 'kbd', text: r[0] })
        );
      }).concat([
        el('div', { class: 'divider' }),
        el('div', { class: 'hint', text: 'Consejo: los dibujos se guardan automáticamente por símbolo. Las alertas se pueden activar mientras navegas por otras pestañas del navegador.' })
      ])),
      actions: [{ label: 'Cerrar', kind: 'primary' }]
    });
  }

  /* ============================================================
   * Bind UI
   * ============================================================ */
  function bindUI() {
    const on = function (sel, evt, fn) {
      const node = U.$(sel);
      if (node) node.addEventListener(evt, fn);
      return node;
    };

    on('#btnSymbolPicker', 'click', function (e) { e.stopPropagation(); openSymbolPicker(); });
    on('#btnAddSymbol', 'click', function (e) { e.stopPropagation(); openLeftTab('watch'); openSymbolPicker(); });
    U.$$('#leftTabs .tab').forEach(function (t) {
      t.addEventListener('click', function () { openLeftTab(t.dataset.leftTab); });
    });
    on('#btnProfile', 'click', function (e) { e.stopPropagation(); openProfiles(); });
    on('#btnNewAlert', 'click', function () {
      openTab('alerts');
      if (IV.Alerts && IV.Alerts.openCreate) {
        try { IV.Alerts.openCreate({ symbolId: state.symbolId }); } catch (e) { console.error(e); }
      }
    });
    on('#btnAI', 'click', function () { openTab('ai'); });
    on('#btnTheme', 'click', toggleTheme);
    on('#btnHelp', 'click', showHelp);
    on('#btnFit', 'click', function () {
      if (!chart) return;
      if (state.range !== 'auto' && typeof chart.fitAll === 'function') chart.fitAll();
      else if (chart.fitContent) chart.fitContent();
    });
    on('#btnResetScales', 'click', function () {
      if (!chart) return;
      if (state.range !== 'auto') {
        state.range = 'auto';
        saveState();
        updateRangeButtons();
        loadSymbol({ force: true });
        U.toast('Vista y escalas restablecidas.', 'info', 2000);
        return;
      }
      if (typeof chart.resetScales === 'function') chart.resetScales();
      else if (chart.fitContent) chart.fitContent();
      U.toast('Escalas restablecidas.', 'info', 2000);
    });
    on('#btnSnapshot', 'click', snapshotChart);
    on('#btnCollapseLeft', 'click', function () { toggleCollapse('left'); });
    on('#btnCollapseRight', 'click', function () { toggleCollapse('right'); });
    on('#btnReopenLeft', 'click', function () { toggleCollapse('left'); });
    on('#btnReopenRight', 'click', function () { toggleCollapse('right'); });
    bindResizers();
    on('#btnIndicators', 'click', function (e) { e.stopPropagation(); toggleDropdown('#indDropdown'); });
    on('#btnPane', 'click', function (e) { e.stopPropagation(); toggleDropdown('#paneDropdown'); });

    U.$$('#rightTabs .tab').forEach(function (t) {
      t.addEventListener('click', function () { openTab(t.dataset.tab); });
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest || !e.target.closest('.dropdown')) closeDropdowns();
    });

    document.addEventListener('keydown', onGlobalKey);
    window.addEventListener('resize', U.debounce(function () {
      applyViewMode();
    }, 150));

    window.addEventListener('error', function (e) {
      if (!ivBooted) return;
      const msg = e && e.message ? String(e.message) : 'Error desconocido';
      if (Date.now() - lastErrToast < 4000) return;
      lastErrToast = Date.now();
      U.log('window error', msg);
    });
    window.addEventListener('unhandledrejection', function (e) {
      U.log('unhandled rejection', e && e.reason);
    });

    if (IV.Drawings && IV.Drawings.onChange) {
      IV.Drawings.onChange(function () {
        renderStylebar(IV.Drawings.getSelected ? IV.Drawings.getSelected() : null);
      });
    }

    // sincroniza estado de pestaña inicial
    updateProfileChip();
    openTab(state.tab || 'ai');
    updateIntervalButtons();
    updateConnection();
    U.$('#stHint') && (U.$('#stHint').textContent = 'Rueda: zoom · Arrastrar: desplazar · Doble clic: reiniciar');
  }

  function toggleDropdown(sel) {
    const dd = U.$(sel);
    if (!dd) return;
    const open = dd.classList.contains('open');
    closeDropdowns();
    if (!open) dd.classList.add('open');
  }

  function closeDropdowns() {
    U.$$('.dropdown.open').forEach(function (d) { d.classList.remove('open'); });
  }

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function onGlobalKey(e) {
    if (e.defaultPrevented) return;
    const typing = isTypingTarget(e.target);
    const key = e.key;

    if ((e.ctrlKey || e.metaKey) && (key === 'k' || key === 'K')) {
      e.preventDefault();
      openSymbolPicker();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 's' || key === 'S')) {
      e.preventDefault();
      saveProfileJson(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'o' || key === 'O')) {
      e.preventDefault();
      openImportJson();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.altKey && (key === 'a' || key === 'A')) {
      e.preventDefault();
      openTab('alerts');
      if (IV.Alerts && IV.Alerts.openCreate) {
        try { IV.Alerts.openCreate({ symbolId: state.symbolId }); } catch (_) { /* ignore */ }
      }
      return;
    }
    if (e.key === 'Escape') {
      closeDropdowns();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;

    const tools = (IV.Drawings && IV.Drawings.tools) || [];
    const tool = tools.filter(function (t) { return t.key && String(t.key).toLowerCase() === String(key).toLowerCase(); })[0];
    if (tool && IV.Drawings && IV.Drawings.setTool) {
      e.preventDefault();
      selectTool(tool.id);
      return;
    }
    if (key === 'Delete' || key === 'Backspace') {
      if (IV.Drawings && IV.Drawings.getSelected && IV.Drawings.getSelected()) {
        e.preventDefault();
        try { IV.Drawings.deleteSelected(); } catch (_) { /* ignore */ }
      }
    }
  }

  /* ============================================================
   * API pública
   * ============================================================ */
  IV.App = {
    init: function () { U.domReady(init); },
    initNow: init,
    state: function () { return state; },
    setSymbol: setSymbol,
    setInterval: setInterval_,
    openTab: openTab,
    openSymbolPicker: openSymbolPicker,
    getChart: function () { return chart; },
    getContext: function () { return ctx; },
    reload: function () { return loadSymbol({ force: true, keepView: true }); },
    /* Perfiles y archivos .json (también usado por el arnés de verificación) */
    openProfiles: openProfiles,
    updateProfileChip: updateProfileChip,
    saveProfileJson: saveProfileJson,
    openImportJson: openImportJson,
    showImportPreview: showImportPreview,
    refreshProfileChip: updateProfileChip,
    /* Dibujos: coordenadas exactas y notas (arnés/capturas) */
    openCoordinatesEditor: openCoordinatesEditor,
    openDrawingNoteEditor: openDrawingNoteEditor,
    renderStylebar: renderStylebar,
    /* Último toque del precio de compra (SPEC §28) */
    computeLastTouches: computeLastTouches,
    syncPositionRays: syncPositionRays,
    /* IA gratis y buscador de modelos (SPEC §29) */
    openModelBrowser: openModelBrowser,
    activateFreeAi: activateFreeAi,
    /* Precio extendido pre/post mercado (SPEC §34) */
    applyExtendedQuote: applyExtendedQuote
  };

  // Arranque automático
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
