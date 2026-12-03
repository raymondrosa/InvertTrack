/*!
 * InverTrack · js/util.js
 * Utilidades compartidas: DOM, formato numérico/fechas, almacenamiento local,
 * bus de eventos, modales, toasts, sonido, notificaciones y markdown mínimo.
 * Expone `IV.util`. Debe cargarse ANTES que el resto de módulos.
 * Sin dependencias externas. Compatible con file:// (scripts clásicos).
 */
(function (global) {
  'use strict';

  var IV = (global.IV = global.IV || {});
  IV.VERSION = IV.VERSION || '1.0.0';

  var U = {};

  /* ============================================================
   * DOM
   * ============================================================ */
  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function appendKids(node, kids, depth) {
    depth = depth || 0;
    if (depth > 12) return;
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (kid === null || kid === undefined || kid === false || kid === true) continue;
      if (Array.isArray(kid)) { appendKids(node, kid, depth + 1); continue; }
      if (typeof kid === 'string' || typeof kid === 'number') {
        node.appendChild(document.createTextNode(String(kid)));
      } else if (kid.nodeType) {
        node.appendChild(kid);
      }
    }
  }

  /**
   * Crea un elemento. Props especiales: class, text, html, style (obj|str),
   * dataset, attrs, on (mapa de eventos) u onXxx (función).
   * Hijos: nodos, strings, números o arrays anidados.
   */
  function el(tag, props) {
    var node = document.createElement(tag);
    if (props && typeof props === 'object') {
      for (var key in props) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
        var val = props[key];
        if (val === undefined || val === null || val === false) continue;

        if (key === 'class' || key === 'className') {
          node.className = val;
        } else if (key === 'text') {
          node.textContent = val;
        } else if (key === 'html') {
          node.innerHTML = val;
        } else if (key === 'style') {
          if (typeof val === 'string') node.setAttribute('style', val);
          else {
            for (var s in val) {
              try { node.style[s] = val[s]; } catch (_) { /* ignore */ }
            }
          }
        } else if (key === 'dataset') {
          for (var d in val) {
            try { node.dataset[d] = val[d]; } catch (_) { /* ignore */ }
          }
        } else if (key === 'attrs') {
          for (var a in val) {
            if (val[a] !== null && val[a] !== undefined) node.setAttribute(a, String(val[a]));
          }
        } else if (key === 'on' && typeof val === 'object') {
          for (var ev in val) {
            if (typeof val[ev] === 'function') node.addEventListener(ev, val[ev]);
          }
        } else if (key.length > 2 && key.slice(0, 2) === 'on' && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === 'for' || key.indexOf('-') > -1 || key.indexOf(':') > -1) {
          node.setAttribute(key, String(val));
        } else if (typeof val === 'boolean') {
          if (val) node.setAttribute(key, ''); else node.removeAttribute(key);
        } else {
          try { node[key] = val; } catch (_) { node.setAttribute(key, String(val)); }
        }
      }
    }
    var kids = Array.prototype.slice.call(arguments, 2);
    appendKids(node, kids);
    return node;
  }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function textNode(v) { return document.createTextNode(String(v)); }

  /* ============================================================
   * Números y fechas
   * ============================================================ */
  var LOCALE = 'es-BO';
  var nfCache = Object.create(null);
  var dtfCache = Object.create(null);

  function numFmt(opts) {
    var k = JSON.stringify(opts);
    if (!nfCache[k]) {
      try { nfCache[k] = new Intl.NumberFormat(LOCALE, opts); }
      catch (_) { nfCache[k] = new Intl.NumberFormat('en-US', opts); }
    }
    return nfCache[k];
  }

  function dateFmt(opts) {
    var k = JSON.stringify(opts);
    if (!dtfCache[k]) {
      try { dtfCache[k] = new Intl.DateTimeFormat(LOCALE, opts); }
      catch (_) { dtfCache[k] = new Intl.DateTimeFormat('en-US', opts); }
    }
    return dtfCache[k];
  }

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function num(v, dec) {
    if (!isNum(v)) return '—';
    var d = dec == null ? 2 : dec;
    return numFmt({ minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
  }

  function decimalsFor(v) {
    var a = Math.abs(v);
    if (!isFinite(a)) return 2;
    if (a >= 1000) return 2;
    if (a >= 100) return 2;
    if (a >= 1) return 2;
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 4;
    if (a >= 0.001) return 5;
    if (a >= 0.0001) return 6;
    if (a >= 0.00001) return 7;
    return 8;
  }

  function price(v) {
    if (!isNum(v)) return '—';
    var d = decimalsFor(v);
    return numFmt({ minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
  }

  function pct(v, dec, signed) {
    if (!isNum(v)) return '—';
    var s = num(v, dec == null ? 2 : dec);
    if (signed === false) return s + '%';
    return (v > 0 ? '+' : '') + s + '%';
  }

  function money(v, currency, dec) {
    if (!isNum(v)) return '—';
    try {
      return numFmt({
        style: 'currency',
        currency: currency || 'USD',
        minimumFractionDigits: dec == null ? 2 : dec,
        maximumFractionDigits: dec == null ? 2 : dec
      }).format(v);
    } catch (_) {
      return price(v) + ' ' + (currency || 'USD');
    }
  }

  function compact(v) {
    if (!isNum(v)) return '—';
    var a = Math.abs(v);
    var sign = v < 0 ? '-' : '';
    if (a >= 1e12) return sign + num(a / 1e12, 2) + ' T';
    if (a >= 1e9) return sign + num(a / 1e9, 2) + ' B';
    if (a >= 1e6) return sign + num(a / 1e6, 2) + ' M';
    if (a >= 1e3) return sign + num(a / 1e3, 1) + ' K';
    return a >= 1 ? num(v, 2) : num(v, 4);
  }

  function qty(v) {
    if (!isNum(v)) return '—';
    return numFmt({ minimumFractionDigits: 0, maximumFractionDigits: 8 }).format(v);
  }

  function time(tsSec, tf) {
    if (!isNum(tsSec)) return '—';
    var d = new Date(tsSec * 1000);
    if (!isFinite(d.getTime())) return '—';
    if (tf === '1d') return dateFmt({ day: '2-digit', month: 'short' }).format(d);
    if (tf === '1w') return dateFmt({ month: 'short', year: '2-digit' }).format(d);
    return dateFmt({ hour: '2-digit', minute: '2-digit' }).format(d);
  }

  function date(tsSec) {
    if (!isNum(tsSec)) return '—';
    return dateFmt({ day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(tsSec * 1000));
  }

  function dateTime(tsMs) {
    if (!isNum(tsMs)) return '—';
    return dateFmt({ day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(tsMs));
  }

  function timeOnly(tsMs) {
    if (!isNum(tsMs)) return '—';
    return dateFmt({ hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(tsMs));
  }

  function ago(tsMs) {
    if (!isNum(tsMs)) return '—';
    var diff = Date.now() - tsMs;
    if (diff < 0) diff = 0;
    if (diff < 1000) return 'ahora';
    if (diff < 60000) return 'hace ' + Math.floor(diff / 1000) + ' s';
    if (diff < 3600000) return 'hace ' + Math.floor(diff / 60000) + ' min';
    if (diff < 86400000) return 'hace ' + Math.floor(diff / 3600000) + ' h';
    return 'hace ' + Math.floor(diff / 86400000) + ' d';
  }

  function duration(ms) {
    if (!isNum(ms) || ms < 0) return '—';
    var s = Math.floor(ms / 1000);
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60);
    if (h < 24) return h + ' h ' + (m % 60) + ' min';
    return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
  }

  var TF = { '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };
  var TF_LIST = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

  function intervalMs(tf) { return TF[tf] || 3600000; }

  /* ============================================================
   * Matrices / números pequeños
   * ============================================================ */
  function clamp(v, min, max) { return v < min ? min : v > max ? max : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function roundTo(v, step) { if (!isNum(v) || !isNum(step) || step === 0) return v; return Math.round(v / step) * step; }
  function sum(arr, fn) {
    var t = 0;
    for (var i = 0; i < arr.length; i++) t += fn ? fn(arr[i], i) : arr[i];
    return t;
  }
  function mean(arr, fn) { return arr.length ? sum(arr, fn) / arr.length : NaN; }
  function median(arr) {
    if (!arr.length) return NaN;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function stdev(arr) {
    if (arr.length < 2) return 0;
    var m = mean(arr);
    return Math.sqrt(mean(arr, function (v) { return (v - m) * (v - m); }));
  }
  function groupBy(arr, fn) {
    var out = Object.create(null);
    for (var i = 0; i < arr.length; i++) {
      var k = fn(arr[i], i);
      (out[k] = out[k] || []).push(arr[i]);
    }
    return out;
  }
  function uniq(arr) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i < arr.length; i++) {
      var k = String(arr[i]);
      if (!seen[k]) { seen[k] = 1; out.push(arr[i]); }
    }
    return out;
  }
  function uniqBy(arr, fn) {
    var seen = Object.create(null), out = [];
    for (var i = 0; i < arr.length; i++) {
      var k = String(fn(arr[i], i));
      if (!seen[k]) { seen[k] = 1; out.push(arr[i]); }
    }
    return out;
  }
  function sortBy(arr, fn, dir) {
    var s = arr.slice();
    s.sort(function (a, b) {
      var x = fn(a), y = fn(b);
      if (x < y) return dir === 'desc' ? 1 : -1;
      if (x > y) return dir === 'desc' ? -1 : 1;
      return 0;
    });
    return s;
  }
  function hashCode(str) {
    var h = 2166136261, i;
    str = String(str);
    for (i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return h >>> 0;
  }
  function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function deepClone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; }
  }
  function safeJson(text, fallback) {
    try { return JSON.parse(text); } catch (_) { return fallback; }
  }
  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* ============================================================
   * Identificadores / temporizadores
   * ============================================================ */
  var uidSeq = 0;
  function uid(prefix) {
    uidSeq = (uidSeq + 1) % 1296;
    return (prefix || 'id') + '_' + Date.now().toString(36) + uidSeq.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function debounce(fn, ms) {
    var t = null;
    function debounced() {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms || 0);
    }
    debounced.cancel = function () { if (t) { clearTimeout(t); t = null; } };
    return debounced;
  }

  function throttle(fn, ms) {
    var last = 0, t = null, lastArgs = null, lastSelf = null;
    function throttled() {
      var now = Date.now();
      lastArgs = arguments; lastSelf = this;
      if (now - last >= ms) {
        last = now;
        fn.apply(lastSelf, lastArgs);
      } else if (!t) {
        t = setTimeout(function () {
          t = null; last = Date.now();
          fn.apply(lastSelf, lastArgs);
        }, ms - (now - last));
      }
    }
    throttled.cancel = function () { if (t) { clearTimeout(t); t = null; } };
    return throttled;
  }

  /* ============================================================
   * Almacenamiento local con perfiles independientes
   * ============================================================
   * Cada perfil guarda sus datos bajo `iv.p.<id>.<clave lógica>`, de modo que
   * varias personas (o varias carteras) en el mismo navegador no se mezclan.
   * El registro de perfiles vive en `iv.__profiles.v1` (global).
   */
  var PREFIX = 'iv.';
  var PROFILES_KEY = '__profiles.v1';
  var SCOPE_PREFIX = 'p.';
  var PROFILE_LIMIT = 40;
  var AVATAR_COLORS = ['#2962ff', '#26a69a', '#f5a623', '#e040fb', '#ef5350', '#00acc1', '#7e57c2', '#ff7043'];
  var profilesCache = null;

  function rawLocalGet(fullKey) {
    try { return localStorage.getItem(fullKey); } catch (_) { return null; }
  }
  function rawLocalSet(fullKey, value) {
    try { localStorage.setItem(fullKey, value); return true; } catch (_) { return false; }
  }
  function rawLocalRemove(fullKey) {
    try { localStorage.removeItem(fullKey); } catch (_) { /* ignore */ }
  }
  function rawLocalKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k) out.push(k);
      }
    } catch (_) { /* ignore */ }
    return out;
  }
  function cleanName(name) {
    var v = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, PROFILE_LIMIT);
    return v || 'Perfil';
  }
  function makeProfile(name, index) {
    return {
      id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: cleanName(name),
      createdAt: Date.now(),
      color: AVATAR_COLORS[(index || 0) % AVATAR_COLORS.length]
    };
  }
  function cloneProfile(p) {
    return { id: p.id, name: p.name, createdAt: p.createdAt, color: p.color };
  }
  function saveProfiles() {
    if (!profilesCache) return;
    rawLocalSet(PREFIX + PROFILES_KEY, JSON.stringify(profilesCache));
  }
  function ensureProfiles() {
    if (profilesCache) return profilesCache;
    var reg = null;
    try {
      var raw = rawLocalGet(PREFIX + PROFILES_KEY);
      if (raw) reg = JSON.parse(raw);
    } catch (_) { reg = null; }
    if (!reg || !Array.isArray(reg.list) || !reg.list.length) {
      var first = { id: 'p1', name: 'Mi perfil', createdAt: Date.now(), color: AVATAR_COLORS[0] };
      reg = { version: 1, activeId: first.id, list: [first] };
      rawLocalSet(PREFIX + PROFILES_KEY, JSON.stringify(reg));
      /* Migración: copia las claves antiguas (sin perfil) al primer perfil. */
      var keys = rawLocalKeys();
      for (var i = 0; i < keys.length; i++) {
        var full = keys[i];
        if (full.indexOf(PREFIX) !== 0) continue;
        var logical = full.slice(PREFIX.length);
        if (!logical || logical === PROFILES_KEY || logical.indexOf(SCOPE_PREFIX) === 0) continue;
        var val = rawLocalGet(full);
        if (val == null) continue;
        rawLocalSet(PREFIX + SCOPE_PREFIX + first.id + '.' + logical, val);
      }
    }
    if (!Array.isArray(reg.list) || !reg.list.length) {
      reg = { version: 1, activeId: 'p1', list: [{ id: 'p1', name: 'Mi perfil', createdAt: Date.now(), color: AVATAR_COLORS[0] }] };
    }
    var found = reg.list.filter(function (p) { return p.id === reg.activeId; })[0];
    if (!found) reg.activeId = reg.list[0].id;
    reg.list.forEach(function (p, idx) {
      if (!p.color) p.color = AVATAR_COLORS[idx % AVATAR_COLORS.length];
      p.name = cleanName(p.name);
    });
    profilesCache = reg;
    return reg;
  }
  function activeProfile() {
    var reg = ensureProfiles();
    var p = reg.list.filter(function (x) { return x.id === reg.activeId; })[0];
    return p || reg.list[0];
  }
  function scopedKey(logicalKey) {
    return SCOPE_PREFIX + activeProfile().id + '.' + logicalKey;
  }
  function emitProfilesChanged() {
    try {
      bus.emit('profiles:changed', { activeId: activeProfile().id, profiles: profiles.list() });
    } catch (_) { /* ignore */ }
  }

  var storage = {
    available: function () {
      try {
        localStorage.setItem(PREFIX + '__t', '1');
        localStorage.removeItem(PREFIX + '__t');
        return true;
      } catch (_) { return false; }
    },
    get: function (key, fallback) {
      try {
        ensureProfiles();
        var raw = localStorage.getItem(PREFIX + scopedKey(key));
        if (raw == null) return fallback;
        return JSON.parse(raw);
      } catch (_) { return fallback; }
    },
    set: function (key, value) {
      try {
        ensureProfiles();
        localStorage.setItem(PREFIX + scopedKey(key), JSON.stringify(value));
        return true;
      } catch (e) {
        toast('No se pudo guardar (almacenamiento lleno o bloqueado).', 'error');
        return false;
      }
    },
    remove: function (key) {
      try {
        ensureProfiles();
        localStorage.removeItem(PREFIX + scopedKey(key));
      } catch (_) { /* ignore */ }
    },
    rawKeys: function () {
      var out = [];
      try {
        ensureProfiles();
        var prefix = PREFIX + SCOPE_PREFIX + activeProfile().id + '.';
        var keys = rawLocalKeys();
        for (var i = 0; i < keys.length; i++) {
          if (keys[i].indexOf(prefix) === 0) out.push(keys[i].slice(prefix.length));
        }
      } catch (_) { /* ignore */ }
      return out;
    },
    exportAll: function () {
      var data = {};
      var keys = storage.rawKeys();
      for (var i = 0; i < keys.length; i++) data[keys[i]] = storage.get(keys[i], null);
      var prof = activeProfile();
      return {
        app: 'InverTrack',
        version: IV.VERSION,
        exportedAt: new Date().toISOString(),
        profile: { id: prof.id, name: prof.name },
        data: data
      };
    },
    importAll: function (payload) {
      if (!payload || typeof payload !== 'object') return 0;
      var data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      var count = 0;
      for (var k in data) {
        if (!Object.prototype.hasOwnProperty.call(data, k)) continue;
        if (storage.set(k, data[k])) count++;
      }
      return count;
    },
    clearAll: function () {
      var keys = storage.rawKeys();
      for (var i = 0; i < keys.length; i++) storage.remove(keys[i]);
    }
  };

  /* ============================================================
   * Perfiles de usuario
   * ============================================================ */
  var profiles = {
    palette: AVATAR_COLORS,
    list: function () {
      return ensureProfiles().list.map(cloneProfile);
    },
    active: function () { return cloneProfile(activeProfile()); },
    activeId: function () { return activeProfile().id; },
    currentName: function () { return activeProfile().name; },
    initials: function (name) {
      var parts = String(name == null ? '' : name).trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return 'US';
      var a = parts[0].charAt(0);
      var b = parts.length > 1 ? parts[1].charAt(0) : parts[0].charAt(1);
      return (a + (b || '')).toUpperCase().slice(0, 2);
    },
    create: function (name) {
      var reg = ensureProfiles();
      var p = makeProfile(cleanName(name), reg.list.length);
      reg.list.push(p);
      saveProfiles();
      emitProfilesChanged();
      return cloneProfile(p);
    },
    rename: function (id, name) {
      var reg = ensureProfiles();
      var p = reg.list.filter(function (x) { return x.id === id; })[0];
      if (!p) return false;
      p.name = cleanName(name);
      saveProfiles();
      emitProfilesChanged();
      return true;
    },
    remove: function (id) {
      var reg = ensureProfiles();
      if (reg.list.length <= 1) return false;
      var idx = -1;
      reg.list.forEach(function (p, i) { if (p.id === id) idx = i; });
      if (idx < 0) return false;
      var prefix = PREFIX + SCOPE_PREFIX + id + '.';
      rawLocalKeys().forEach(function (k) {
        if (k.indexOf(prefix) === 0) rawLocalRemove(k);
      });
      reg.list.splice(idx, 1);
      if (reg.activeId === id) reg.activeId = reg.list[0].id;
      saveProfiles();
      emitProfilesChanged();
      return true;
    },
    switchTo: function (id) {
      var reg = ensureProfiles();
      var exists = reg.list.some(function (p) { return p.id === id; });
      if (!exists) return false;
      if (reg.activeId === id) return true;
      reg.activeId = id;
      saveProfiles();
      profilesCache = reg;
      emitProfilesChanged();
      return true;
    }
  };

  function normalizeProfilePayload(payload) {
    if (!payload || typeof payload !== 'object') return null;
    var data = payload.data && typeof payload.data === 'object' ? payload.data : null;
    if (!data) {
      /* Copia antigua {app:'InverTrack', data:{...}} o mapa plano de claves. */
      if (payload.app && payload.data && typeof payload.data === 'object') data = payload.data;
      else if (!payload.format && !payload.data) data = payload;
    }
    if (!data || typeof data !== 'object') return null;
    var allowed = ['state.v1', 'portfolio.v1', 'alerts.v1', 'alerts.history.v1', 'alerts.prefs.v1'];
    var clean = {};
    Object.keys(data).forEach(function (k) {
      if (allowed.indexOf(k) < 0 && k.indexOf('drawings.') !== 0) return;
      if (data[k] === undefined || data[k] === null) return;
      clean[k] = data[k];
    });
    return {
      name: cleanName((payload.profile && payload.profile.name) || payload.name || 'Perfil importado'),
      data: clean,
      keys: Object.keys(clean)
    };
  }

  profiles.exportData = function (options) {
    options = options || {};
    var act = profiles.active();
    var data = {};
    storage.rawKeys().forEach(function (k) {
      var v = storage.get(k, null);
      if (v !== null) data[k] = v;
    });
    if (!options.includeSecrets) {
      var st = data['state.v1'];
      if (st && st.settings && st.settings.ai && st.settings.ai.apiKey) {
        delete st.settings.ai.apiKey;
      }
    }
    return {
      format: 'invertrack.profile',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile: { id: act.id, name: act.name },
      data: data
    };
  };

  profiles.importData = function (payload, options) {
    options = options || {};
    var norm = normalizeProfilePayload(payload);
    if (!norm) return { ok: false, error: 'El archivo no es un perfil de InverTrack válido.' };
    if (!norm.keys.length) return { ok: false, error: 'El archivo no contiene datos compatibles.' };
    ensureProfiles();
    var reg = ensureProfiles();
    var targetId = reg.activeId;
    var mode = options.mode === 'new' ? 'new' : 'replace';
    if (mode === 'new') {
      var created = profiles.create(options.name || norm.name);
      targetId = created.id;
      reg.activeId = targetId;
      saveProfiles();
      profilesCache = reg;
    } else {
      var prefix = PREFIX + SCOPE_PREFIX + targetId + '.';
      rawLocalKeys().forEach(function (k) {
        if (k.indexOf(prefix) === 0) rawLocalRemove(k);
      });
      if (options.name) profiles.rename(targetId, options.name);
    }
    var count = 0;
    norm.keys.forEach(function (k) {
      if (rawLocalSet(PREFIX + SCOPE_PREFIX + targetId + '.' + k, JSON.stringify(norm.data[k]))) count++;
    });
    profilesCache = null;
    emitProfilesChanged();
    return {
      ok: true,
      mode: mode,
      profileId: targetId,
      name: (options.name || (mode === 'new' ? norm.name : profiles.active().name)),
      count: count,
      summary: summarizeProfileData(norm.data)
    };
  };

  function summarizeProfileData(data) {
    var symbols = 0, comments = 0, positions = 0, alerts = 0;
    Object.keys(data).forEach(function (k) {
      if (k.indexOf('drawings.') === 0) {
        symbols++;
        var list = data[k];
        if (Array.isArray(list)) {
          comments += list.filter(function (d) { return d && d.type === 'comment'; }).length;
        }
      } else if (k === 'portfolio.v1' && data[k] && Array.isArray(data[k].positions)) {
        positions = data[k].positions.length;
      } else if (k === 'alerts.v1' && Array.isArray(data[k])) {
        alerts = data[k].length;
      }
    });
    return { symbols: symbols, comments: comments, positions: positions, alerts: alerts };
  }

  profiles.summarize = function (payload) {
    var norm = normalizeProfilePayload(payload);
    if (!norm) return null;
    return { name: norm.name, summary: summarizeProfileData(norm.data), keys: norm.keys.length };
  };

  profiles.exportedAt = function () {
    return new Date().toISOString();
  };


  /* ============================================================
   * Bus de eventos
   * ============================================================ */
  var listeners = Object.create(null);
  var bus = {
    on: function (evt, fn) {
      if (typeof fn !== 'function') return function () {};
      (listeners[evt] = listeners[evt] || []).push(fn);
      return function () { bus.off(evt, fn); };
    },
    once: function (evt, fn) {
      var off = bus.on(evt, function (payload) { off(); fn(payload); });
      return off;
    },
    off: function (evt, fn) {
      var arr = listeners[evt];
      if (!arr) return;
      var i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
      if (!arr.length) delete listeners[evt];
    },
    emit: function (evt, payload) {
      var arr = listeners[evt];
      if (!arr || !arr.length) return;
      arr.slice().forEach(function (fn) {
        try { fn(payload); } catch (e) { console.error('[IV bus] ' + evt, e); }
      });
    },
    count: function (evt) { return (listeners[evt] || []).length; }
  };

  /* ============================================================
   * Toasts / modales
   * ============================================================ */
  var TOAST_ICONS = { info: 'ℹ', success: '✓', error: '✕', warn: '⚠' };

  function toast(message, type, ms) {
    var root = $('#toasts');
    if (!root) {
      root = el('div', { id: 'toasts', class: 'toasts', attrs: { 'aria-live': 'polite' } });
      document.body.appendChild(root);
    }
    type = type || 'info';
    var node = el('div', { class: 'toast toast-' + type },
      el('span', { class: 'toast-icon', text: TOAST_ICONS[type] || 'ℹ' }),
      el('span', { class: 'toast-msg', text: message })
    );
    while (root.children.length >= 4) root.removeChild(root.firstChild);
    root.appendChild(node);
    requestAnimationFrame(function () { node.classList.add('in'); });
    setTimeout(function () {
      node.classList.remove('in');
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 250);
    }, ms || 3600);
    return node;
  }

  function modalRoot() {
    var root = $('#modalRoot');
    if (!root) {
      root = el('div', { id: 'modalRoot' });
      document.body.appendChild(root);
    }
    return root;
  }

  /**
   * modal({title, body, actions, width, dismissible})
   * body: string(html) o Node. actions: [{label, kind:'primary|danger|ghost', onClick(api)}]
   * Devuelve {close()}.
   */
  function modal(opts) {
    opts = opts || {};
    var root = modalRoot();
    var overlay = el('div', { class: 'modal-overlay' });
    var box = el('div', {
      class: 'modal',
      style: opts.width ? { maxWidth: opts.width } : null,
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Ventana' }
    });
    var head = el('div', { class: 'modal-head' }, el('h3', { text: opts.title || '' }));
    var closeBtn = el('button', { class: 'btn icon modal-x', title: 'Cerrar (Esc)', attrs: { 'aria-label': 'Cerrar' } }, '✕');
    head.appendChild(closeBtn);
    var bodyWrap = el('div', { class: 'modal-body' });
    if (opts.body && opts.body.nodeType) bodyWrap.appendChild(opts.body);
    else if (typeof opts.body === 'string') bodyWrap.innerHTML = opts.body;
    var foot = el('div', { class: 'modal-foot' });
    box.appendChild(head);
    box.appendChild(bodyWrap);
    if (opts.actions && opts.actions.length) box.appendChild(foot);
    overlay.appendChild(box);
    root.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add('in'); });

    var closed = false;
    function close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.classList.remove('in');
      setTimeout(function () { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }, 180);
      if (typeof opts.onClose === 'function') opts.onClose(result);
    }
    function onKey(e) {
      if (e.key === 'Escape' && opts.dismissible !== false) { e.stopPropagation(); close(null); }
    }
    document.addEventListener('keydown', onKey, true);
    closeBtn.addEventListener('click', function () { close(null); });
    if (opts.dismissible !== false) {
      overlay.addEventListener('pointerdown', function (e) {
        if (e.target === overlay) close(null);
      });
    }

    var api = { el: box, body: bodyWrap, close: close };
    (opts.actions || []).forEach(function (a) {
      var kind = a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'danger' : 'ghost';
      foot.appendChild(el('button', {
        class: 'btn ' + kind,
        onclick: function () {
          var res = a.onClick ? a.onClick(api) : undefined;
          if (res !== false) close(res);
        }
      }, a.label));
    });

    var focusable = bodyWrap.querySelector('input,select,textarea,button');
    setTimeout(function () { if (focusable) focusable.focus(); }, 30);
    return api;
  }

  function confirmDialog(message, options) {
    options = options || {};
    return new Promise(function (resolve) {
      modal({
        title: options.title || 'Confirmar',
        body: el('p', { class: 'modal-text', text: message }),
        actions: [
          { label: options.cancelLabel || 'Cancelar', kind: 'ghost', onClick: function () { resolve(false); } },
          {
            label: options.okLabel || 'Aceptar',
            kind: options.danger ? 'danger' : 'primary',
            onClick: function () { resolve(true); }
          }
        ],
        onClose: function (r) { if (r === null || r === undefined) resolve(false); }
      });
    });
  }

  function promptDialog(title, initial, options) {
    options = options || {};
    return new Promise(function (resolve) {
      var finished = false;
      function finish(v) { if (!finished) { finished = true; resolve(v); } }
      var input = options.multiline
        ? el('textarea', { class: 'input', rows: 4, placeholder: options.placeholder || '' })
        : el('input', { class: 'input', type: 'text', placeholder: options.placeholder || '' });
      input.value = initial == null ? '' : String(initial);
      var wrap = el('div', { class: 'field' },
        options.hint ? el('label', { class: 'hint', text: options.hint }) : null,
        input
      );
      var api = modal({
        title: title,
        body: wrap,
        actions: [
          { label: 'Cancelar', kind: 'ghost', onClick: function () { finish(null); } },
          {
            label: 'Aceptar', kind: 'primary', onClick: function () {
              var v = input.value.trim();
              if (!v && options.required !== false) { toast('Escribe un valor.', 'warn'); return false; }
              finish(v);
            }
          }
        ],
        onClose: function () { finish(null); }
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !options.multiline) {
          e.preventDefault();
          var v = input.value.trim();
          if (!v && options.required !== false) return;
          finish(v);
          api.close();
        }
      });
      setTimeout(function () { input.focus(); input.select && input.select(); }, 40);
    });
  }

  /* ============================================================
   * Sonido / notificaciones / archivos
   * ============================================================ */
  var audioCtx = null;

  function sound(kind) {
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t0 = audioCtx.currentTime;
      var beeps = kind === 'alert'
        ? [[880, 0, 0.14], [1174.66, 0.16, 0.16]]
        : kind === 'ok'
          ? [[659.25, 0, 0.09]]
          : [[523.25, 0, 0.05]];
      beeps.forEach(function (b) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = b[0];
        gain.gain.setValueAtTime(0.0001, t0 + b[1]);
        gain.gain.exponentialRampToValueAtTime(0.10, t0 + b[1] + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + b[1] + b[2]);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t0 + b[1]);
        osc.stop(t0 + b[1] + b[2] + 0.03);
      });
    } catch (_) { /* silencio */ }
  }

  function notify(title, body) {
    try {
      if (global.Notification && Notification.permission === 'granted') {
        new Notification(title, { body: body || '', tag: 'invertrack', silent: false });
        return true;
      }
    } catch (_) { /* ignore */ }
    toast(title + (body ? ' — ' + body : ''), 'warn', 5000);
    return false;
  }

  function requestNotifyPermission() {
    try {
      if (!global.Notification) return Promise.resolve('unsupported');
      if (Notification.permission === 'granted') return Promise.resolve('granted');
      return Notification.requestPermission();
    } catch (_) { return Promise.resolve('denied'); }
  }

  function download(filename, content, mime) {
    try {
      var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: filename, style: 'display:none' });
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 1200);
      return true;
    } catch (e) {
      toast('No se pudo descargar el archivo.', 'error');
      return false;
    }
  }

  function pickFile(accept) {
    return new Promise(function (resolve) {
      var input = el('input', { type: 'file', accept: accept || '.json,application/json', style: 'display:none' });
      input.addEventListener('change', function () {
        var f = input.files && input.files[0];
        if (!f) { resolve(null); cleanup(); return; }
        var reader = new FileReader();
        reader.onload = function () { resolve({ name: f.name, text: String(reader.result || '') }); cleanup(); };
        reader.onerror = function () { resolve(null); cleanup(); };
        reader.readAsText(f);
      });
      function cleanup() { setTimeout(function () { if (input.parentNode) input.parentNode.removeChild(input); }, 500); }
      document.body.appendChild(input);
      input.click();
    });
  }

  function copyText(text) {
    return new Promise(function (resolve) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { resolve(true); }, function () { resolve(false); });
          return;
        }
      } catch (_) { /* fallback */ }
      try {
        var ta = el('textarea', { style: 'position:fixed;opacity:0;left:-9999px' });
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        resolve(!!ok);
      } catch (_) { resolve(false); }
    });
  }

  /* ============================================================
   * Markdown mínimo y seguro
   * ============================================================ */
  function inlineMd(s) {
    return s
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  }

  function inl(s) { return inlineMd(esc(s)); }

  function md(text) {
    if (text === null || text === undefined || text === '') return '';
    var src = String(text).replace(/\r\n?/g, '\n').trim();
    if (!src) return '';
    var blocks = [];
    src = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, function (m, lang, code) {
      blocks.push({ lang: lang || '', code: code.replace(/\n$/, '') });
      return '\n\u0001C' + (blocks.length - 1) + '\u0001\n';
    });
    var lines = src.split('\n');
    var out = [];
    var i = 0;
    var para = [];

    function flush() {
      if (para.length) {
        out.push('<p>' + inl(para.join(' ')) + '</p>');
        para = [];
      }
    }
    function splitRow(row) {
      return row.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
    }

    while (i < lines.length) {
      var t = lines[i].trim();
      if (!t) { flush(); i++; continue; }

      var cm = t.match(/^\u0001C(\d+)\u0001$/);
      if (cm) {
        flush();
        var block = blocks[+cm[1]];
        out.push('<pre class="md-code"><code>' + esc(block.code) + '</code></pre>');
        i++; continue;
      }

      var hm = t.match(/^(#{1,6})\s+(.*)$/);
      if (hm) {
        flush();
        var lv = Math.min(5, Math.max(2, hm[1].length + 1));
        out.push('<h' + lv + '>' + inl(hm[2]) + '</h' + lv + '>');
        i++; continue;
      }

      if (/^(\*\s*){3,}$/.test(t) || /^(-\s*){3,}$/.test(t) || /^(_\s*){3,}$/.test(t)) {
        flush(); out.push('<hr>'); i++; continue;
      }

      if (t.charAt(0) === '>') {
        flush();
        var quote = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '>') {
          quote.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + inl(quote.join(' ')) + '</blockquote>');
        continue;
      }

      if (/^[-*+]\s+/.test(t)) {
        flush();
        var ul = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          ul.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i++;
        }
        out.push('<ul>' + ul.map(function (x) { return '<li>' + inl(x) + '</li>'; }).join('') + '</ul>');
        continue;
      }

      if (/^\d{1,3}[.)]\s+/.test(t)) {
        flush();
        var ol = [];
        while (i < lines.length && /^\d{1,3}[.)]\s+/.test(lines[i].trim())) {
          ol.push(lines[i].trim().replace(/^\d{1,3}[.)]\s+/, ''));
          i++;
        }
        out.push('<ol>' + ol.map(function (x) { return '<li>' + inl(x) + '</li>'; }).join('') + '</ol>');
        continue;
      }

      if (t.charAt(0) === '|' && lines[i + 1] && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())) {
        flush();
        var head = splitRow(t);
        var rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim().charAt(0) === '|') {
          rows.push(splitRow(lines[i].trim()));
          i++;
        }
        out.push('<div class="md-table"><table><thead><tr>' +
          head.map(function (h) { return '<th>' + inl(h) + '</th>'; }).join('') +
          '</tr></thead><tbody>' +
          rows.map(function (r) {
            return '<tr>' + head.map(function (_, k) { return '<td>' + inl(r[k] || '') + '</td>'; }).join('') + '</tr>';
          }).join('') +
          '</tbody></table></div>');
        continue;
      }

      para.push(t);
      i++;
    }
    flush();
    return out.join('\n');
  }

  /* ============================================================
   * Misc
   * ============================================================ */
  function domReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  function log() {
    if (IV.debug) console.log.apply(console, ['[InverTrack]'].concat(Array.prototype.slice.call(arguments)));
  }

  function csvEscape(v) {
    var s = String(v === null || v === undefined ? '' : v);
    if (/[",\n;]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(rows, headers) {
    var lines = [];
    if (headers) lines.push(headers.map(csvEscape).join(';'));
    rows.forEach(function (r) { lines.push(r.map(csvEscape).join(';')); });
    return lines.join('\r\n');
  }

  /* ============================================================
   * Exportación
   * ============================================================ */
  U.$ = $;
  U.$$ = $$;
  U.el = el;
  U.esc = esc;
  U.text = textNode;
  U.append = function (parent) {
    appendKids(parent, Array.prototype.slice.call(arguments, 1));
    return parent;
  };
  U.clear = function (node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
    return node;
  };

  U.fmt = {
    num: num,
    price: price,
    pct: pct,
    money: money,
    compact: compact,
    qty: qty,
    time: time,
    date: date,
    dateTime: dateTime,
    timeOnly: timeOnly,
    ago: ago,
    duration: duration,
    decimalsFor: decimalsFor
  };

  U.clamp = clamp;
  U.lerp = lerp;
  U.roundTo = roundTo;
  U.sum = sum;
  U.mean = mean;
  U.median = median;
  U.stdev = stdev;
  U.groupBy = groupBy;
  U.uniq = uniq;
  U.uniqBy = uniqBy;
  U.sortBy = sortBy;
  U.hashCode = hashCode;
  U.escapeRegex = escapeRegex;
  U.deepClone = deepClone;
  U.safeJson = safeJson;
  U.sleep = sleep;
  U.isNum = isNum;
  U.uid = uid;
  U.debounce = debounce;
  U.throttle = throttle;
  U.storage = storage;
  U.profiles = profiles;
  U.bus = bus;
  U.toast = toast;
  U.modal = modal;
  U.confirm = confirmDialog;
  U.prompt = promptDialog;
  U.sound = sound;
  U.notify = notify;
  U.requestNotifyPermission = requestNotifyPermission;
  U.download = download;
  U.pickFile = pickFile;
  U.copyText = copyText;
  U.md = md;
  U.escMd = esc;
  U.domReady = domReady;
  U.log = log;
  U.toCSV = toCSV;
  U.TF = TF;
  U.TF_LIST = TF_LIST;
  U.intervalMs = intervalMs;
  U.LOCALE = LOCALE;

  IV.util = U;
})(typeof window !== 'undefined' ? window : globalThis);
