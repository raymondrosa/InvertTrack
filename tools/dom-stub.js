/*!
 * InverTrack · tools/dom-stub.js
 * Shim de navegador para Node: parser HTML mínimo, Document/Element,
 * canvas 2D no-op, localStorage, fetch offline, WebSocket que falla,
 * ResizeObserver, rAF, matchMedia, Notification, Blob/URL, etc.
 *
 * Uso:
 *   const { install } = require('./dom-stub');
 *   const document = install();      // deja document/window en globalThis
 *
 * Autor: test-harness-dev · 2026-12-03
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'index.html');
const CSS_PATH = path.join(ROOT, 'css', 'app.css');

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr'
]);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'xmp']);
const SKIP_TAGS = new Set(['script', 'link', 'noscript']);

/* Valores por defecto de las variables CSS del chart (por si falta app.css). */
const DEFAULT_CSS_VARS = {
  '--chart-bg': '#131722',
  '--chart-grid': '#1f2739',
  '--chart-text': '#d1d4dc',
  '--chart-text-2': '#787b86',
  '--chart-up': '#26a69a',
  '--chart-down': '#ef5350',
  '--chart-crosshair': '#9598a1',
  '--chart-watermark': '#363c4e',
  '--bg': '#131722',
  '--bg-1': '#1e222d',
  '--bg-2': '#2a2e39',
  '--text': '#d1d4dc',
  '--text-2': '#787b86',
  '--border': '#2a2e39',
  '--accent': '#2962ff',
  '--up': '#26a69a',
  '--down': '#ef5350'
};

/* PNG 1×1 transparente válido, en data URL. */
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', hellip: '\u2026',
  mdash: '\u2014', ndash: '\u2013', laquo: '\u00ab', raquo: '\u00bb',
  times: '\u00d7', divide: '\u00f7', middot: '\u00b7', bull: '\u2022'
};

function decodeEntities(str) {
  if (!str || str.indexOf('&') < 0) return str;
  return String(str).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, function (m, body) {
    if (body.charAt(0) === '#') {
      const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
      const n = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (isFinite(n) && n >= 0 && n <= 0x10ffff) {
        try { return String.fromCodePoint(n); } catch (_) { return m; }
      }
      return m;
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : m;
  });
}

function escapeText(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/* ============================================================
 * Eventos
 * ============================================================ */
class StubEvent {
  constructor(type, init) {
    init = init || {};
    this.type = String(type || '');
    this.bubbles = !!init.bubbles;
    this.cancelable = !!init.cancelable;
    this.composed = !!init.composed;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.eventPhase = 0;
    this.timeStamp = Date.now();
    this.isTrusted = false;
    this._propagationStopped = false;
    this._immediateStopped = false;
    for (const k of Object.keys(init)) {
      if (k === 'bubbles' || k === 'cancelable' || k === 'composed') continue;
      this[k] = init[k];
    }
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._propagationStopped = true; }
  stopImmediatePropagation() { this._propagationStopped = true; this._immediateStopped = true; }
  get returnValue() { return !this.defaultPrevented; }
  set returnValue(v) { if (!v) this.preventDefault(); }
  get srcElement() { return this.target; }
  composedPath() { return this.target ? [this.target] : []; }
}

class StubCustomEvent extends StubEvent {
  constructor(type, init) { super(type, init); this.detail = init && init.detail !== undefined ? init.detail : null; }
}

class StubMouseEvent extends StubEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    const setDefault = (k, v) => { if (this[k] === undefined) this[k] = v; };
    setDefault('button', 0); setDefault('buttons', 0);
    setDefault('clientX', 0); setDefault('clientY', 0);
    setDefault('screenX', 0); setDefault('screenY', 0);
    setDefault('pageX', this.clientX); setDefault('pageY', this.clientY);
    setDefault('movementX', 0); setDefault('movementY', 0);
    setDefault('ctrlKey', false); setDefault('shiftKey', false);
    setDefault('altKey', false); setDefault('metaKey', false);
    setDefault('relatedTarget', null); setDefault('detail', 0);
  }
}

class StubPointerEvent extends StubMouseEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    const setDefault = (k, v) => { if (this[k] === undefined) this[k] = v; };
    setDefault('pointerId', 1);
    setDefault('pointerType', 'mouse');
    setDefault('isPrimary', true);
    setDefault('width', 1); setDefault('height', 1);
    setDefault('pressure', 0.5); setDefault('tangentialPressure', 0);
    setDefault('tiltX', 0); setDefault('tiltY', 0); setDefault('twist', 0);
  }
}

class StubKeyboardEvent extends StubEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    const setDefault = (k, v) => { if (this[k] === undefined) this[k] = v; };
    setDefault('key', ''); setDefault('code', '');
    setDefault('keyCode', 0); setDefault('which', 0); setDefault('charCode', 0);
    setDefault('ctrlKey', false); setDefault('shiftKey', false);
    setDefault('altKey', false); setDefault('metaKey', false);
    setDefault('repeat', false); setDefault('isComposing', false);
    setDefault('location', 0);
  }
}

class StubWheelEvent extends StubMouseEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    const setDefault = (k, v) => { if (this[k] === undefined) this[k] = v; };
    setDefault('deltaX', 0); setDefault('deltaY', 0); setDefault('deltaZ', 0);
    setDefault('deltaMode', 0); setDefault('wheelDelta', -this.deltaY * 3);
  }
}

class StubFocusEvent extends StubEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    if (this.relatedTarget === undefined) this.relatedTarget = null;
  }
}

class StubInputEvent extends StubEvent {
  constructor(type, init) {
    super(type, init);
    init = init || {};
    if (this.data === undefined) this.data = null;
    if (this.inputType === undefined) this.inputType = '';
  }
}

/* Registro global de excepciones lanzadas desde listeners (equivalente a
 * "Uncaught Error" que en el navegador llegaría a window.onerror). */
const eventErrors = [];

function reportEventError(err, node, evt) {
  const info = {
    phase: 'event',
    type: evt && evt.type,
    target: node && (node.id || node.nodeName || node.tagName || String(node)),
    message: err && err.message ? String(err.message) : String(err),
    stack: err && err.stack ? String(err.stack) : ''
  };
  eventErrors.push(info);
  try { console.error('[dom-stub] excepción en listener "' + info.type + '" de ' + info.target + ': ' + info.message); } catch (_) { /* ignore */ }
}

class StubEventTarget {
  constructor() {
    Object.defineProperty(this, '_listeners', {
      value: Object.create(null), writable: true, enumerable: false, configurable: true
    });
  }

  addEventListener(type, fn, options) {
    if (!fn || typeof fn !== 'function') return;
    type = String(type);
    const opts = typeof options === 'object' && options ? options : { capture: !!options };
    const capture = !!opts.capture;
    const once = !!opts.once;
    const list = this._listeners[type] || (this._listeners[type] = []);
    for (const l of list) {
      if (l.fn === fn && l.capture === capture) return;
    }
    list.push({ fn, capture, once, options: opts });
  }

  removeEventListener(type, fn, options) {
    type = String(type);
    const capture = !!(typeof options === 'object' && options ? options.capture : options);
    const list = this._listeners[type];
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].fn === fn && list[i].capture === capture) list.splice(i, 1);
    }
    if (!list.length) delete this._listeners[type];
  }

  dispatchEvent(evt) {
    if (!evt || typeof evt.type !== 'string') throw new TypeError('dispatchEvent requiere un Event');
    if (!(evt instanceof StubEvent)) {
      const raw = evt;
      evt = new StubEvent(raw.type, raw);
      evt.target = raw.target || null;
    }
    if (!evt.target) evt.target = this;
    const path = buildEventPath(this);
    try {
      for (let i = path.length - 1; i >= 1; i--) {
        if (evt._propagationStopped) break;
        invokeListeners(path[i], evt, 1);
      }
      if (!evt._propagationStopped) invokeListeners(this, evt, 2);
      if (evt.bubbles && !evt._propagationStopped) {
        for (let i = 1; i < path.length; i++) {
          if (evt._propagationStopped) break;
          invokeListeners(path[i], evt, 3);
        }
      }
    } finally {
      evt.currentTarget = null;
      evt.eventPhase = 0;
    }
    return !evt.defaultPrevented;
  }
}

function buildEventPath(target) {
  const path = [];
  let n = target;
  while (n) { path.push(n); n = n.parentNode || null; }
  const stub = globalThis.__DOM_STUB__;
  if (stub && stub.window && path[path.length - 1] !== stub.window) path.push(stub.window);
  return path;
}

function invokeListeners(node, evt, phase) {
  if (!node || (typeof node !== 'object' && typeof node !== 'function')) return;
  evt.currentTarget = node;
  evt.eventPhase = phase;
  const store = node._listeners;
  const list = store && store[evt.type];
  if (list && list.length) {
    const snapshot = list.slice();
    for (const l of snapshot) {
      if (evt._immediateStopped) break;
      if (phase === 1 && !l.capture) continue;
      if (phase === 3 && l.capture) continue;
      if (l.once) {
        const idx = list.indexOf(l);
        if (idx >= 0) list.splice(idx, 1);
      }
      try {
        l.fn.call(node, evt);
      } catch (err) {
        reportEventError(err, node, evt);
      }
    }
  }
  // Handler on<type> (window.onerror, ws.onopen, ...)
  if (phase !== 1) {
    const handler = node['on' + evt.type];
    if (typeof handler === 'function' && node !== evt._handlerNode) {
      const prev = evt._handlerNode;
      evt._handlerNode = node;
      try { handler.call(node, evt); } catch (err) { reportEventError(err, node, evt); }
      evt._handlerNode = prev;
    }
  }
}

/* ============================================================
 * NodeList
 * ============================================================ */
class StubNodeList {
  constructor(items) {
    const list = Array.isArray(items) ? items.slice() : [];
    Object.defineProperty(this, '_items', { value: list, enumerable: false });
    for (let i = 0; i < list.length; i++) this[i] = list[i];
  }
  get length() { return this._items.length; }
  item(i) { return this._items[i] || null; }
  forEach(cb, thisArg) { this._items.forEach(cb, thisArg); }
  entries() { return this._items.entries(); }
  keys() { return this._items.keys(); }
  values() { return this._items.values(); }
  [Symbol.iterator]() { return this._items[Symbol.iterator](); }
  toArray() { return this._items.slice(); }
}

/* ============================================================
 * Selectores CSS (subconjunto): #id .class tag [attr=v] , descendencia
 * y combinadores > + ~, pseudos básicos.
 * ============================================================ */
function splitTopLevel(str, sepChar) {
  const out = [];
  let depth = 0, quote = null, cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sepChar && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseCompound(part) {
  const c = { tag: null, id: null, classes: [], attrs: [], pseudos: [] };
  let s = String(part || '').trim();
  if (!s) return null;
  const tagM = /^([a-zA-Z][\w:-]*|\*)/.exec(s);
  if (tagM) {
    c.tag = tagM[1] === '*' ? null : tagM[1].toLowerCase();
    s = s.slice(tagM[0].length);
  }
  while (s.length) {
    let m;
    if ((m = /^#([\w-]+)/.exec(s))) { c.id = m[1]; s = s.slice(m[0].length); continue; }
    if ((m = /^\.([\w-]+)/.exec(s))) { c.classes.push(m[1]); s = s.slice(m[0].length); continue; }
    if ((m = /^\[\s*([\w:-]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?\s*\]/.exec(s))) {
      c.attrs.push({
        name: m[1].toLowerCase(),
        op: m[2] || null,
        value: m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5] !== undefined ? m[5] : null
      });
      s = s.slice(m[0].length);
      continue;
    }
    if ((m = /^:([\w-]+)(?:\(([^)]*)\))?/.exec(s))) {
      c.pseudos.push({ name: m[1].toLowerCase(), arg: m[2] !== undefined ? m[2] : null });
      s = s.slice(m[0].length);
      continue;
    }
    s = s.slice(1);
  }
  return c;
}

function parseGroup(groupStr) {
  // Protege espacios dentro de [...] y (...) antes de separar.
  let protectedStr = '';
  let depth = 0, quote = null;
  for (let i = 0; i < groupStr.length; i++) {
    const ch = groupStr[i];
    if (quote) { protectedStr += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; protectedStr += ch; continue; }
    if (ch === '[' || ch === '(') { depth++; protectedStr += ch; continue; }
    if (ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); protectedStr += ch; continue; }
    if (/\s/.test(ch) && depth > 0) { protectedStr += '\u0000'; continue; }
    protectedStr += ch;
  }
  const tokens = [];
  let rest = protectedStr.trim();
  let combinator = null;
  let pendingSpace = false;
  while (rest.length) {
    const combM = /^([>+~])\s*/.exec(rest);
    if (combM) {
      combinator = combM[1];
      pendingSpace = false;
      rest = rest.slice(combM[0].length);
      continue;
    }
    if (/^\s+/.test(rest)) {
      pendingSpace = true;
      rest = rest.replace(/^\s+/, '');
      continue;
    }
    // Siguiente compuesto: hasta espacio o combinador fuera de corchetes.
    let i = 0, depth2 = 0, quote2 = null;
    for (; i < rest.length; i++) {
      const ch = rest[i];
      if (quote2) { if (ch === quote2) quote2 = null; continue; }
      if (ch === '"' || ch === "'") { quote2 = ch; continue; }
      if (ch === '[' || ch === '(') depth2++;
      else if (ch === ']' || ch === ')') depth2 = Math.max(0, depth2 - 1);
      else if (depth2 === 0 && (ch === '>' || ch === '+' || ch === '~')) break;
      else if (depth2 === 0 && /\s/.test(ch)) break;
    }
    const piece = rest.slice(0, i).replace(/\u0000/g, ' ');
    rest = rest.slice(i);
    const compound = parseCompound(piece);
    if (!compound) continue;
    tokens.push({ combinator: tokens.length === 0 ? null : (combinator || (pendingSpace ? ' ' : ' ')), compound });
    combinator = null;
    pendingSpace = false;
  }
  return tokens.length ? tokens : null;
}

const selectorCache = new Map();

function parseSelector(selector) {
  selector = String(selector || '').trim();
  if (!selector) return [];
  if (selectorCache.has(selector)) return selectorCache.get(selector);
  const groups = splitTopLevel(selector, ',')
    .map(function (g) { return parseGroup(g.trim()); })
    .filter(Boolean);
  selectorCache.set(selector, groups);
  return groups;
}

function attrMatches(el, def) {
  const actual = el.getAttribute(def.name);
  if (actual === null || actual === undefined) return false;
  if (!def.op) return true;
  const v = String(actual);
  const w = def.value === null || def.value === undefined ? '' : String(def.value);
  switch (def.op) {
    case '=': return v === w;
    case '^=': return w === '' ? false : v.indexOf(w) === 0;
    case '$=': return w === '' ? false : v.slice(-w.length) === w;
    case '*=': return w === '' ? false : v.indexOf(w) >= 0;
    case '~=': return v.split(/\s+/).indexOf(w) >= 0;
    case '|=': return v === w || v.indexOf(w + '-') === 0;
    default: return false;
  }
}

function elementIndex(el) {
  if (!el.parentNode) return 0;
  let i = 0;
  for (const sib of el.parentNode.childNodes) {
    if (sib.nodeType === 1) {
      i++;
      if (sib === el) return i;
    }
  }
  return 0;
}

function nthMatches(arg, el) {
  const idx = elementIndex(el);
  const a = String(arg || '').replace(/\s+/g, '').toLowerCase();
  if (a === 'odd') return idx % 2 === 1;
  if (a === 'even') return idx % 2 === 0;
  let m;
  if ((m = /^([+-]?\d+)$/.exec(a))) return idx === parseInt(m[1], 10);
  if ((m = /^([+-]?\d*)n([+-]\d+)?$/.exec(a))) {
    const aCoef = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : parseInt(m[1], 10);
    const b = m[2] ? parseInt(m[2], 10) : 0;
    if (aCoef === 0) return idx === b;
    const n = (idx - b) / aCoef;
    return Number.isInteger(n) && n >= 0;
  }
  return false;
}

function compoundMatches(el, c) {
  if (!el || el.nodeType !== 1) return false;
  if (c.tag && String(el.tagName).toLowerCase() !== c.tag) return false;
  if (c.id && el.id !== c.id) return false;
  for (const cls of c.classes) {
    if (!el.classList.contains(cls)) return false;
  }
  for (const def of c.attrs) {
    if (!attrMatches(el, def)) return false;
  }
  for (const p of c.pseudos) {
    switch (p.name) {
      case 'first-child': if (elementIndex(el) !== 1) return false; break;
      case 'last-child': {
        const sibs = el.parentNode ? el.parentNode.children : [];
        if (sibs[sibs.length - 1] !== el) return false;
        break;
      }
      case 'only-child': {
        const sibs = el.parentNode ? el.parentNode.children : [];
        if (sibs.length !== 1) return false;
        break;
      }
      case 'nth-child': if (!nthMatches(p.arg, el)) return false; break;
      case 'not': {
        const groups = parseSelector(p.arg || '');
        if (groups.some(function (g) { return groupMatches(el, g); })) return false;
        break;
      }
      case 'checked': {
        const tag = String(el.tagName).toLowerCase();
        if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
          if (!el.checked) return false;
        } else if (tag === 'option') {
          if (!el.selected) return false;
        } else return false;
        break;
      }
      case 'disabled': if (!el.hasAttribute('disabled')) return false; break;
      case 'enabled': if (el.hasAttribute('disabled')) return false; break;
      case 'empty': if (el.childNodes.length) return false; break;
      case 'root': if (!el.ownerDocument || el.ownerDocument.documentElement !== el) return false; break;
      case 'focus': {
        const doc = el.ownerDocument;
        if (!doc || doc.activeElement !== el) return false;
        break;
      }
      case 'first-of-type': {
        if (!el.parentNode) return false;
        const same = el.parentNode.children.filter(function (n) { return n.tagName === el.tagName; });
        if (same[0] !== el) return false;
        break;
      }
      case 'last-of-type': {
        if (!el.parentNode) return false;
        const same = el.parentNode.children.filter(function (n) { return n.tagName === el.tagName; });
        if (same[same.length - 1] !== el) return false;
        break;
      }
      default:
        // Pseudos desconocidos: no filtran (evita falsos negativos).
        break;
    }
  }
  return true;
}

function groupMatches(el, tokens) {
  return matchToken(el, tokens, tokens.length - 1);
}

function matchToken(el, tokens, idx) {
  if (!el || el.nodeType !== 1) return false;
  const token = tokens[idx];
  if (!token || !compoundMatches(el, token.compound)) return false;
  if (idx === 0) return true;
  const comb = token.combinator || ' ';
  if (comb === '>') {
    return matchToken(el.parentElement, tokens, idx - 1);
  }
  if (comb === '+') {
    return matchToken(el.previousElementSibling, tokens, idx - 1);
  }
  if (comb === '~') {
    let sib = el.previousElementSibling;
    while (sib) {
      if (matchToken(sib, tokens, idx - 1)) return true;
      sib = sib.previousElementSibling;
    }
    return false;
  }
  // descendencia
  let parent = el.parentElement;
  while (parent) {
    if (matchToken(parent, tokens, idx - 1)) return true;
    parent = parent.parentElement;
  }
  return false;
}

function selectorMatches(el, selector) {
  const groups = parseSelector(selector);
  for (const tokens of groups) {
    if (groupMatches(el, tokens)) return true;
  }
  return false;
}

/* ============================================================
 * Serialización / navegación
 * ============================================================ */
function serializeNode(node) {
  if (!node) return '';
  if (node.nodeType === 3) return escapeText(node.data);
  if (node.nodeType === 8) return '<!--' + node.data + '-->';
  if (node.nodeType === 9 || node.nodeType === 11) {
    return node.childNodes.map(serializeNode).join('');
  }
  if (node.nodeType !== 1) return '';
  const tag = node.localName;
  let out = '<' + tag;
  for (const pair of node._attrs) out += ' ' + pair[0] + '="' + escapeAttr(pair[1]) + '"';
  out += '>';
  if (VOID_TAGS.has(tag)) return out;
  return out + node.childNodes.map(serializeNode).join('') + '</' + tag + '>';
}

function collectElements(root, out) {
  for (const child of root.childNodes) {
    if (child.nodeType === 1) {
      out.push(child);
      collectElements(child, out);
    } else if (child.nodeType === 11) {
      collectElements(child, out);
    }
  }
  return out;
}

function invalidateHTML(node) {
  let n = node;
  while (n) {
    if (n._htmlRaw !== undefined && n._htmlRaw !== null) n._htmlRaw = null;
    n = n.parentNode;
  }
}

/* ============================================================
 * Nodo base
 * ============================================================ */
class StubNode extends StubEventTarget {
  constructor(ownerDocument, nodeType, nodeName) {
    super();
    this.ownerDocument = ownerDocument || null;
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.parentNode = null;
    this.childNodes = [];
  }

  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const arr = this.parentNode.childNodes;
    const i = arr.indexOf(this);
    return i < 0 ? null : arr[i + 1] || null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const arr = this.parentNode.childNodes;
    const i = arr.indexOf(this);
    return i <= 0 ? null : arr[i - 1] || null;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get isConnected() {
    let n = this;
    while (n) {
      if (n.nodeType === 9) return true;
      n = n.parentNode;
    }
    return false;
  }
  get children() {
    return this.childNodes.filter(function (n) { return n.nodeType === 1; });
  }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() {
    const list = this.children;
    return list[list.length - 1] || null;
  }
  get nextElementSibling() {
    let n = this.nextSibling;
    while (n && n.nodeType !== 1) n = n.nextSibling;
    return n || null;
  }
  get previousElementSibling() {
    let n = this.previousSibling;
    while (n && n.nodeType !== 1) n = n.previousSibling;
    return n || null;
  }

  getRootNode() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n;
  }

  contains(node) {
    let n = node;
    while (n) {
      if (n === this) return true;
      n = n.parentNode;
    }
    return false;
  }

  appendChild(child) {
    if (!child) throw new TypeError('appendChild: el nodo no puede ser null');
    if (child.nodeType === 11) {
      const kids = child.childNodes.slice();
      child.childNodes.length = 0;
      kids.forEach(function (k) { this.appendChild(k); }, this);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    invalidateHTML(this);
    return child;
  }

  insertBefore(child, ref) {
    if (!child) throw new TypeError('insertBefore: el nodo no puede ser null');
    if (ref === null || ref === undefined) return this.appendChild(child);
    if (child.nodeType === 11) {
      const kids = child.childNodes.slice();
      child.childNodes.length = 0;
      kids.forEach(function (k) { this.insertBefore(k, ref); }, this);
      return child;
    }
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) throw new Error('insertBefore: el nodo de referencia no es hijo de este nodo');
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.splice(idx, 0, child);
    invalidateHTML(this);
    return child;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx < 0) throw new Error('removeChild: el nodo no es hijo de este nodo');
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    invalidateHTML(this);
    return child;
  }

  replaceChild(newChild, oldChild) {
    this.insertBefore(newChild, oldChild);
    return this.removeChild(oldChild);
  }

  append() {
    for (let i = 0; i < arguments.length; i++) {
      const n = arguments[i];
      if (n === null || n === undefined) continue;
      this.appendChild(typeof n === 'string' || typeof n === 'number'
        ? this.ownerDocument.createTextNode(String(n)) : n);
    }
  }

  prepend() {
    const ref = this.firstChild;
    for (let i = 0; i < arguments.length; i++) {
      const n = arguments[i];
      if (n === null || n === undefined) continue;
      const node = typeof n === 'string' || typeof n === 'number'
        ? this.ownerDocument.createTextNode(String(n)) : n;
      this.insertBefore(node, ref);
    }
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  replaceWith() {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    let first = null;
    for (const n of arguments) {
      const node = typeof n === 'string' || typeof n === 'number'
        ? this.ownerDocument.createTextNode(String(n)) : n;
      parent.insertBefore(node, this);
      if (!first) first = node;
    }
    parent.removeChild(this);
  }

  cloneNode(deep) {
    let copy;
    if (this.nodeType === 3) copy = this.ownerDocument.createTextNode(this.data);
    else if (this.nodeType === 8) copy = this.ownerDocument.createComment(this.data);
    else if (this.nodeType === 11) copy = this.ownerDocument.createDocumentFragment();
    else if (this.nodeType === 1) {
      copy = this.ownerDocument.createElement(this.localName);
      for (const pair of this._attrs) copy.setAttribute(pair[0], pair[1]);
    } else return null;
    if (deep) {
      for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    }
    return copy;
  }

  get textContent() {
    let out = '';
    for (const child of this.childNodes) out += child.textContent;
    return out;
  }
  set textContent(value) {
    this.childNodes.length = 0;
    invalidateHTML(this);
    if (value !== null && value !== undefined && String(value) !== '') {
      this.appendChild(this.ownerDocument.createTextNode(String(value)));
    }
  }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }

  querySelector(selector) {
    const all = this._collectAll();
    for (const el of all) {
      if (selectorMatches(el, selector)) return el;
    }
    return null;
  }
  querySelectorAll(selector) {
    const all = this._collectAll();
    return new StubNodeList(all.filter(function (el) { return selectorMatches(el, selector); }));
  }
  getElementsByTagName(tag) {
    const t = String(tag || '').toLowerCase();
    return new StubNodeList(this._collectAll().filter(function (el) {
      return t === '*' || el.localName === t;
    }));
  }
  getElementsByClassName(name) {
    const list = String(name || '').split(/\s+/).filter(Boolean);
    return new StubNodeList(this._collectAll().filter(function (el) {
      return list.every(function (c) { return el.classList.contains(c); });
    }));
  }
  matches(selector) { return selectorMatches(this, selector); }
  closest(selector) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (selectorMatches(n, selector)) return n;
      n = n.parentNode;
    }
    return null;
  }
  _collectAll() {
    const out = [];
    collectElements(this, out);
    return out;
  }
  normalize() { /* no-op */ }
}

class StubText extends StubNode {
  constructor(doc, data) {
    super(doc, 3, '#text');
    this.data = String(data == null ? '' : data);
    this.nodeValue = this.data;
  }
  get textContent() { return this.data; }
  set textContent(v) {
    this.data = String(v == null ? '' : v);
    this.nodeValue = this.data;
  }
  get nodeValue() { return this.data; }
  set nodeValue(v) { this.data = String(v == null ? '' : v); }
  get length() { return this.data.length; }
  cloneNode() { return this.ownerDocument.createTextNode(this.data); }
}

class StubComment extends StubNode {
  constructor(doc, data) {
    super(doc, 8, '#comment');
    this.data = String(data == null ? '' : data);
  }
  get textContent() { return ''; }
  set textContent(v) { /* no-op */ }
}

class StubDocumentFragment extends StubNode {
  constructor(doc) { super(doc, 11, '#document-fragment'); }
}

/* ============================================================
 * classList / style / dataset
 * ============================================================ */
class StubClassList {
  constructor(el) { this._el = el; }
  _list() {
    const v = this._el.getAttribute('class');
    return v ? v.split(/\s+/).filter(Boolean) : [];
  }
  _set(list) {
    if (list.length) this._el.setAttribute('class', list.join(' '));
    else this._el.removeAttribute('class');
  }
  get length() { return this._list().length; }
  get value() { return this._el.getAttribute('class') || ''; }
  set value(v) { this._el.setAttribute('class', String(v || '')); }
  item(i) { return this._list()[i] || null; }
  contains(cls) { return this._list().indexOf(String(cls)) >= 0; }
  add() {
    const list = this._list();
    for (const n of arguments) {
      const name = String(n);
      if (name && name.split(/\s+/).length === 1 && list.indexOf(name) < 0) list.push(name);
    }
    this._set(list);
  }
  remove() {
    const names = Array.prototype.map.call(arguments, String);
    this._set(this._list().filter(function (c) { return names.indexOf(c) < 0; }));
  }
  toggle(cls, force) {
    cls = String(cls);
    const has = this.contains(cls);
    if (force === true) { if (!has) this.add(cls); return true; }
    if (force === false) { if (has) this.remove(cls); return false; }
    if (has) { this.remove(cls); return false; }
    this.add(cls);
    return true;
  }
  replace(oldCls, newCls) {
    const list = this._list();
    const i = list.indexOf(String(oldCls));
    if (i < 0) return false;
    list[i] = String(newCls);
    this._set(list);
    return true;
  }
  forEach(cb, thisArg) { this._list().forEach(cb, thisArg); }
  [Symbol.iterator]() { return this._list()[Symbol.iterator](); }
}

function cssPropToCamel(name) {
  name = String(name || '');
  if (name.indexOf('--') === 0) return name;
  return name.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); });
}

function createStyleObject() {
  const s = {};
  Object.defineProperty(s, 'setProperty', {
    value: function (name, value) {
      const key = cssPropToCamel(name);
      if (key.indexOf('--') === 0) s[key] = String(value);
      else s[key] = String(value);
    },
    enumerable: false
  });
  Object.defineProperty(s, 'getPropertyValue', {
    value: function (name) {
      const key = cssPropToCamel(name);
      const v = s[key];
      return v === undefined ? '' : String(v);
    },
    enumerable: false
  });
  Object.defineProperty(s, 'removeProperty', {
    value: function (name) {
      const key = cssPropToCamel(name);
      const old = s[key];
      delete s[key];
      return old === undefined ? '' : String(old);
    },
    enumerable: false
  });
  Object.defineProperty(s, 'getPropertyPriority', {
    value: function () { return ''; }, enumerable: false
  });
  Object.defineProperty(s, 'item', {
    value: function (i) {
      const keys = Object.keys(s).filter(function (k) { return typeof s[k] !== 'function'; });
      return keys[i] || '';
    },
    enumerable: false
  });
  Object.defineProperty(s, 'cssText', {
    get: function () {
      return Object.keys(s)
        .filter(function (k) { return typeof s[k] !== 'function'; })
        .map(function (k) { return k + ': ' + s[k]; })
        .join('; ');
    },
    set: function (v) {
      Object.keys(s).forEach(function (k) { if (typeof s[k] !== 'function') delete s[k]; });
      String(v || '').split(';').forEach(function (pair) {
        const idx = pair.indexOf(':');
        if (idx < 0) return;
        const prop = cssPropToCamel(pair.slice(0, idx).trim());
        const val = pair.slice(idx + 1).trim();
        if (prop && val) s[prop] = val;
      });
    },
    enumerable: false
  });
  return s;
}

function datasetAttrName(key) {
  return 'data-' + String(key).replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
}

function datasetPropName(attr) {
  return attr.slice(5).replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); });
}

function createDataset(el) {
  return new Proxy({}, {
    get: function (target, key) {
      if (typeof key !== 'string') return undefined;
      const v = el.getAttribute(datasetAttrName(key));
      return v === null ? undefined : v;
    },
    set: function (target, key, value) {
      if (typeof key !== 'string') return false;
      el.setAttribute(datasetAttrName(key), String(value));
      return true;
    },
    has: function (target, key) {
      return typeof key === 'string' && el.hasAttribute(datasetAttrName(key));
    },
    deleteProperty: function (target, key) {
      if (typeof key === 'string') el.removeAttribute(datasetAttrName(key));
      return true;
    },
    ownKeys: function () {
      const out = [];
      for (const pair of el._attrs) {
        if (pair[0].indexOf('data-') === 0) out.push(datasetPropName(pair[0]));
      }
      return out;
    },
    getOwnPropertyDescriptor: function (target, key) {
      if (typeof key !== 'string') return undefined;
      const v = el.getAttribute(datasetAttrName(key));
      if (v === null) return undefined;
      return { value: v, enumerable: true, configurable: true, writable: true };
    }
  });
}

/* ============================================================
 * Elementos
 * ============================================================ */
const RECT = { width: 1200, height: 700 };

class StubElement extends StubNode {
  constructor(doc, tag) {
    const name = String(tag || 'div');
    super(doc, 1, name.toUpperCase());
    Object.defineProperty(this, '_attrs', {
      value: new Map(), writable: true, enumerable: false, configurable: true
    });
    this._tag = name.toLowerCase();
    this._style = null;
    this._classList = null;
    this._dataset = null;
    this._htmlRaw = undefined;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.selected = false;
    this.files = null;
    this.tabIndex = -1;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this._rect = null;
  }

  get tagName() { return this.nodeName; }
  get localName() { return this._tag; }

  get attributes() {
    const map = this._attrs;
    return {
      length: map.size,
      item: function (i) { return Array.from(map.entries())[i] || null; },
      getNamedItem: function (name) {
        const v = map.get(String(name).toLowerCase());
        return v === undefined ? null : { name: String(name).toLowerCase(), value: v };
      }
    };
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    const v = this._attrs.get(key);
    return v === undefined ? null : v;
  }
  getAttributeNames() { return Array.from(this._attrs.keys()); }
  hasAttribute(name) { return this._attrs.has(String(name).toLowerCase()); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const val = String(value === null || value === undefined ? '' : value);
    this._attrs.set(key, val);
    if (key === 'style') {
      const s = this.style;
      Object.keys(s).forEach(function (k) { if (typeof s[k] !== 'function') delete s[k]; });
      s.cssText = val;
    }
    invalidateHTML(this);
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    invalidateHTML(this);
  }
  toggleAttribute(name, force) {
    const key = String(name).toLowerCase();
    const has = this._attrs.has(key);
    if (force === true) { if (!has) this.setAttribute(key, ''); return true; }
    if (force === false) { if (has) this.removeAttribute(key); return false; }
    if (has) { this.removeAttribute(key); return false; }
    this.setAttribute(key, '');
    return true;
  }

  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', String(v)); }

  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', String(v === null || v === undefined ? '' : v)); }

  get classList() {
    if (!this._classList) this._classList = new StubClassList(this);
    return this._classList;
  }

  get style() {
    if (!this._style) this._style = createStyleObject();
    return this._style;
  }
  set style(v) {
    const s = this.style;
    if (typeof v === 'string') s.cssText = v;
    else if (v && typeof v === 'object') {
      Object.keys(v).forEach(function (k) { s[k] = v[k]; });
    }
  }

  get dataset() {
    if (!this._dataset) this._dataset = createDataset(this);
    return this._dataset;
  }

  get checked() { return this.hasAttribute('checked'); }
  set checked(v) { if (v) this.setAttribute('checked', ''); else this.removeAttribute('checked'); }

  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(v) { if (v) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }

  get selected() { return this.hasAttribute('selected'); }
  set selected(v) { if (v) this.setAttribute('selected', ''); else this.removeAttribute('selected'); }

  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }

  get readOnly() { return this.hasAttribute('readonly'); }
  set readOnly(v) { if (v) this.setAttribute('readonly', ''); else this.removeAttribute('readonly'); }

  get innerHTML() {
    if (this._htmlRaw !== undefined && this._htmlRaw !== null) return this._htmlRaw;
    return this.childNodes.map(serializeNode).join('');
  }
  set innerHTML(v) {
    const raw = v === null || v === undefined ? '' : String(v);
    this.childNodes.length = 0;
    if (raw) {
      const frag = parseHTML(raw, this.ownerDocument, {});
      for (const child of frag.childNodes.slice()) {
        child.parentNode = this;
        this.childNodes.push(child);
      }
    }
    this._htmlRaw = raw;
  }

  get outerHTML() { return serializeNode(this); }
  set outerHTML(v) {
    if (!this.parentNode) return;
    const holder = this.ownerDocument.createElement('div');
    holder.innerHTML = v;
    const parent = this.parentNode;
    for (const child of holder.childNodes.slice()) parent.insertBefore(child, this);
    parent.removeChild(this);
  }

  get textContent() {
    let out = '';
    for (const child of this.childNodes) out += child.textContent;
    return out;
  }
  set textContent(v) {
    this.childNodes.length = 0;
    invalidateHTML(this);
    if (v !== null && v !== undefined && String(v) !== '') {
      this.appendChild(this.ownerDocument.createTextNode(String(v)));
    }
  }

  insertAdjacentHTML(position, html) {
    const frag = parseHTML(String(html || ''), this.ownerDocument, {});
    const nodes = frag.childNodes.slice();
    const pos = String(position || '').toLowerCase();
    if (pos === 'beforeend') {
      for (const n of nodes) this.appendChild(n);
    } else if (pos === 'afterbegin') {
      const ref = this.firstChild;
      for (const n of nodes) this.insertBefore(n, ref);
    } else if (pos === 'beforebegin' && this.parentNode) {
      for (const n of nodes) this.parentNode.insertBefore(n, this);
    } else if (pos === 'afterend' && this.parentNode) {
      const ref = this.nextSibling;
      for (const n of nodes) this.parentNode.insertBefore(n, ref);
    }
  }

  getBoundingClientRect() {
    if (this._rect) return Object.assign({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0 }, this._rect);
    return {
      x: 0, y: 0, top: 0, left: 0,
      width: RECT.width, height: RECT.height,
      right: RECT.width, bottom: RECT.height
    };
  }
  getClientRects() { return [this.getBoundingClientRect()]; }

  get clientWidth() { return Math.round(this.getBoundingClientRect().width); }
  get clientHeight() { return Math.round(this.getBoundingClientRect().height); }
  get offsetWidth() { return this.clientWidth; }
  get offsetHeight() { return this.clientHeight; }
  get offsetLeft() { return 0; }
  get offsetTop() { return 0; }
  get scrollWidth() { return this.clientWidth; }
  get scrollHeight() { return this.clientHeight; }
  get clientLeft() { return 0; }
  get clientTop() { return 0; }

  scrollIntoView() { /* no-op */ }
  scrollTo() { /* no-op */ }
  scrollBy() { /* no-op */ }
  focus() {
    const doc = this.ownerDocument;
    if (doc) doc.activeElement = this;
  }
  blur() {
    const doc = this.ownerDocument;
    if (doc && doc.activeElement === this) doc.activeElement = null;
  }
  select() { this.focus(); }
  setSelectionRange() { /* no-op */ }
  click() {
    this.dispatchEvent(new StubMouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  }
  setPointerCapture() { /* no-op */ }
  releasePointerCapture() { /* no-op */ }
  hasPointerCapture() { return false; }
  requestFullscreen() { return Promise.resolve(); }
  animate() { return { cancel: function () {}, finish: function () {}, finished: Promise.resolve(), play: function () {}, pause: function () {} }; }
}

/* Reflexión de propiedades comunes a atributos (como el DOM real). */
Object.defineProperties(StubElement.prototype, {
  title: {
    get: function () { return this.getAttribute('title') || ''; },
    set: function (v) { this.setAttribute('title', String(v == null ? '' : v)); },
    configurable: true
  },
  role: {
    get: function () { return this.getAttribute('role') || ''; },
    set: function (v) { this.setAttribute('role', String(v == null ? '' : v)); },
    configurable: true
  },
  type: {
    get: function () { return this.getAttribute('type') || ''; },
    set: function (v) { this.setAttribute('type', String(v == null ? '' : v)); },
    configurable: true
  },
  name: {
    get: function () { return this.getAttribute('name') || ''; },
    set: function (v) { this.setAttribute('name', String(v == null ? '' : v)); },
    configurable: true
  },
  placeholder: {
    get: function () { return this.getAttribute('placeholder') || ''; },
    set: function (v) { this.setAttribute('placeholder', String(v == null ? '' : v)); },
    configurable: true
  },
  href: {
    get: function () { return this.getAttribute('href') || ''; },
    set: function (v) { this.setAttribute('href', String(v == null ? '' : v)); },
    configurable: true
  },
  src: {
    get: function () { return this.getAttribute('src') || ''; },
    set: function (v) { this.setAttribute('src', String(v == null ? '' : v)); },
    configurable: true
  },
  alt: {
    get: function () { return this.getAttribute('alt') || ''; },
    set: function (v) { this.setAttribute('alt', String(v == null ? '' : v)); },
    configurable: true
  },
  accept: {
    get: function () { return this.getAttribute('accept') || ''; },
    set: function (v) { this.setAttribute('accept', String(v == null ? '' : v)); },
    configurable: true
  },
  download: {
    get: function () { return this.getAttribute('download') || ''; },
    set: function (v) { this.setAttribute('download', String(v == null ? '' : v)); },
    configurable: true
  },
  htmlFor: {
    get: function () { return this.getAttribute('for') || ''; },
    set: function (v) { this.setAttribute('for', String(v == null ? '' : v)); },
    configurable: true
  },
  rows: {
    get: function () { return parseInt(this.getAttribute('rows') || '0', 10) || 0; },
    set: function (v) { this.setAttribute('rows', String(v)); },
    configurable: true
  },
  cols: {
    get: function () { return parseInt(this.getAttribute('cols') || '0', 10) || 0; },
    set: function (v) { this.setAttribute('cols', String(v)); },
    configurable: true
  },
  min: {
    get: function () { return this.getAttribute('min') || ''; },
    set: function (v) { this.setAttribute('min', String(v)); },
    configurable: true
  },
  max: {
    get: function () { return this.getAttribute('max') || ''; },
    set: function (v) { this.setAttribute('max', String(v)); },
    configurable: true
  },
  step: {
    get: function () { return this.getAttribute('step') || ''; },
    set: function (v) { this.setAttribute('step', String(v)); },
    configurable: true
  },
  isContentEditable: {
    get: function () { return this.hasAttribute('contenteditable'); },
    configurable: true
  }
});

/* ============================================================
 * Canvas 2D
 * ============================================================ */
function createCanvasContext(canvas) {
  const target = {
    canvas: canvas,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'ltr',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    filter: 'none',
    save: function () {},
    restore: function () {},
    scale: function () {},
    rotate: function () {},
    translate: function () {},
    transform: function () {},
    setTransform: function () {},
    resetTransform: function () {},
    clearRect: function () {},
    fillRect: function () {},
    strokeRect: function () {},
    beginPath: function () {},
    closePath: function () {},
    moveTo: function () {},
    lineTo: function () {},
    bezierCurveTo: function () {},
    quadraticCurveTo: function () {},
    arc: function () {},
    arcTo: function () {},
    ellipse: function () {},
    rect: function () {},
    roundRect: function () {},
    fill: function () {},
    stroke: function () {},
    clip: function () {},
    fillText: function () {},
    strokeText: function () {},
    measureText: function (text) {
      return {
        width: 10 * String(text == null ? '' : text).length,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: 10,
        fontBoundingBoxAscent: 8,
        fontBoundingBoxDescent: 2
      };
    },
    drawImage: function () {},
    createLinearGradient: function () { return { addColorStop: function () {} }; },
    createRadialGradient: function () { return { addColorStop: function () {} }; },
    createConicGradient: function () { return { addColorStop: function () {} }; },
    createPattern: function () { return {}; },
    createImageData: function (w, h) {
      const width = typeof w === 'object' ? w.width : w;
      const height = typeof w === 'object' ? w.height : h;
      return { width: width, height: height, data: new Uint8ClampedArray(Math.max(1, width * height * 4)) };
    },
    getImageData: function (x, y, w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
    },
    putImageData: function () {},
    setLineDash: function () {},
    getLineDash: function () { return []; },
    isPointInPath: function () { return false; },
    isPointInStroke: function () { return false; },
    getTransform: function () { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; },
    drawFocusIfNeeded: function () {},
    scrollPathIntoView: function () {}
  };
  return new Proxy(target, {
    get: function (t, prop) {
      if (prop in t) return t[prop];
      if (typeof prop === 'string' && /^[a-zA-Z]/.test(prop)) {
        // Cualquier método extra de canvas: no-op.
        const fn = function () { return undefined; };
        t[prop] = fn;
        return fn;
      }
      return undefined;
    },
    set: function (t, prop, value) { t[prop] = value; return true; }
  });
}

class StubCanvasElement extends StubElement {
  constructor(doc, tag) {
    super(doc, tag || 'canvas');
    this.width = 300;
    this.height = 150;
    this._ctx = null;
  }
  getContext(type) {
    if (String(type) !== '2d') return null;
    if (!this._ctx) this._ctx = createCanvasContext(this);
    return this._ctx;
  }
  toDataURL(type) {
    if (type && String(type).indexOf('image/') !== 0) return TINY_PNG;
    return TINY_PNG;
  }
  toBlob(cb, type) {
    const blob = new StubBlob([''], { type: type || 'image/png' });
    setTimeout(function () { if (typeof cb === 'function') cb(blob); }, 0);
  }
  captureStream() { return { getTracks: function () { return []; } }; }
}

/* ============================================================
 * Documento
 * ============================================================ */
class StubDocument extends StubNode {
  constructor(stub) {
    super(null, 9, '#document');
    this._stub = stub;
    this.ownerDocument = null;
    this.readyState = 'loading';
    this.activeElement = null;
    this.defaultView = null;
    this.location = null;
    this.cookie = '';
    this.hidden = false;
    this.visibilityState = 'visible';
    this._title = '';
    this.fonts = {
      ready: Promise.resolve(),
      status: 'loaded',
      check: function () { return true; },
      addEventListener: function () {},
      removeEventListener: function () {},
      add: function () {}
    };
    this.pointerLockElement = null;
    this.fullscreenElement = null;
  }

  get documentElement() {
    for (const child of this.childNodes) {
      if (child.nodeType === 1 && child.localName === 'html') return child;
    }
    return null;
  }
  get head() {
    const html = this.documentElement;
    if (!html) return null;
    for (const child of html.childNodes) {
      if (child.nodeType === 1 && child.localName === 'head') return child;
    }
    return null;
  }
  get body() {
    const html = this.documentElement;
    if (!html) return null;
    for (const child of html.childNodes) {
      if (child.nodeType === 1 && child.localName === 'body') return child;
    }
    return null;
  }

  get title() {
    if (this._title) return this._title;
    const t = this.querySelector('title');
    return t ? t.textContent : '';
  }
  set title(v) {
    this._title = String(v == null ? '' : v);
    const t = this.querySelector('title');
    if (t) t.textContent = this._title;
  }

  createElement(tag) {
    const name = String(tag || 'div');
    if (name.toLowerCase() === 'canvas') return new StubCanvasElement(this, 'canvas');
    return new StubElement(this, name);
  }
  createElementNS(ns, tag) { return this.createElement(tag); }
  createTextNode(data) { return new StubText(this, data); }
  createComment(data) { return new StubComment(this, data); }
  createDocumentFragment() { return new StubDocumentFragment(this); }
  createAttribute(name) { return { name: String(name).toLowerCase(), value: '' }; }

  createEvent(type) {
    const t = String(type || '').toLowerCase();
    if (t === 'mouseevent' || t === 'mouseevents') return new StubMouseEvent('');
    if (t === 'keyboardevent' || t === 'keyevents') return new StubKeyboardEvent('');
    if (t === 'customevent') return new StubCustomEvent('');
    if (t === 'wheelevent') return new StubWheelEvent('');
    return new StubEvent('');
  }
  createEventNS() { return new StubEvent(''); }

  getElementById(id) {
    const target = String(id);
    for (const el of this._collectAll()) {
      if (el.id === target) return el;
    }
    return null;
  }
  getElementsByName(name) {
    return new StubNodeList(this._collectAll().filter(function (el) { return el.getAttribute('name') === String(name); }));
  }
  elementFromPoint() { return this.body; }
  elementsFromPoint() { return this.body ? [this.body] : []; }
  hasFocus() { return !!this.activeElement; }
  getSelection() { return { removeAllRanges: function () {}, addRange: function () {}, toString: function () { return ''; }, rangeCount: 0 }; }
  execCommand() { return false; }
  write() { /* no-op */ }
  open() { /* no-op */ }
  close() { /* no-op */ }
}

/* ============================================================
 * Parser HTML
 * ============================================================ */
function findTagEnd(html, start) {
  let quote = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '>') return i;
  }
  return -1;
}

function parseAttributes(raw) {
  const attrs = [];
  const re = /([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const name = m[1];
    if (!name || name === '/') continue;
    let value = '';
    if (m[2] !== undefined) value = m[2];
    else if (m[3] !== undefined) value = m[3];
    else if (m[4] !== undefined) value = m[4];
    attrs.push([name.toLowerCase(), decodeEntities(value)]);
  }
  return attrs;
}

/**
 * Parser HTML mínimo. Devuelve un DocumentFragment.
 * opts.skipTags: Set de etiquetas a ignorar (script/link/noscript en index.html).
 */
function parseHTML(html, doc, opts) {
  opts = opts || {};
  const skipTags = opts.skipTags || null;
  const fragment = doc.createDocumentFragment();
  const stack = [{ node: fragment, tag: null }];
  html = String(html == null ? '' : html);
  let i = 0;

  function addText(text) {
    if (!text) return;
    const node = doc.createTextNode(decodeEntities(text));
    const parent = stack[stack.length - 1].node;
    node.parentNode = parent;
    parent.childNodes.push(node);
  }

  function findCloseTag(tag) {
    const re = new RegExp('</\\s*' + tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*>', 'i');
    const rest = html.slice(i);
    const m = re.exec(rest);
    if (!m) return { index: -1, length: 0 };
    return { index: i + m.index, length: m[0].length };
  }

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { addText(html.slice(i)); break; }
    if (lt > i) addText(html.slice(i, lt));

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    if (html.startsWith('</', lt)) {
      const end = html.indexOf('>', lt);
      if (end < 0) { i = html.length; break; }
      const closing = html.slice(lt + 2, end).trim().split(/\s+/)[0].toLowerCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closing) { stack.length = k; break; }
      }
      i = end + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, lt + 1);
    if (tagEnd < 0) { addText(html.slice(lt)); i = html.length; break; }
    const raw = html.slice(lt + 1, tagEnd);
    const selfClose = /\/\s*$/.test(raw.replace(/\s+$/, ''));
    const tagM = /^([a-zA-Z][\w:-]*)/.exec(raw);
    if (!tagM) { i = tagEnd + 1; continue; }
    const tag = tagM[1].toLowerCase();
    const attrs = parseAttributes(raw.slice(tagM[0].length));
    i = tagEnd + 1;

    if (RAW_TEXT_TAGS.has(tag)) {
      const close = findCloseTag(tag);
      const text = close.index < 0 ? html.slice(i) : html.slice(i, close.index);
      if (!skipTags || !skipTags.has(tag)) {
        const el = doc.createElement(tag);
        attrs.forEach(function (pair) { el.setAttribute(pair[0], pair[1]); });
        if (tag === 'title' || tag === 'textarea') el.appendChild(doc.createTextNode(decodeEntities(text)));
        else el.appendChild(doc.createTextNode(text));
        const parent = stack[stack.length - 1].node;
        parent.appendChild(el);
      }
      i = close.index < 0 ? html.length : close.index + close.length;
      continue;
    }

    if (VOID_TAGS.has(tag)) {
      if (!skipTags || !skipTags.has(tag)) {
        const el = doc.createElement(tag);
        attrs.forEach(function (pair) { el.setAttribute(pair[0], pair[1]); });
        const parent = stack[stack.length - 1].node;
        parent.appendChild(el);
      }
      continue;
    }

    if (skipTags && skipTags.has(tag)) {
      // Contenedor ignorado: consumir hasta su cierre (sin nodos).
      const close = findCloseTag(tag);
      if (selfClose) continue;
      i = close.index < 0 ? html.length : close.index + close.length;
      continue;
    }

    const el = doc.createElement(tag);
    attrs.forEach(function (pair) { el.setAttribute(pair[0], pair[1]); });
    const parent = stack[stack.length - 1].node;
    parent.appendChild(el);
    if (!selfClose) stack.push({ node: el, tag: tag });
  }

  return fragment;
}

/* ============================================================
 * Window / storage / fetch / WebSocket / varios
 * ============================================================ */
class StubStorage {
  constructor() { this._map = new Map(); }
  get length() { return this._map.size; }
  key(i) {
    const keys = Array.from(this._map.keys());
    return i >= 0 && i < keys.length ? keys[i] : null;
  }
  getItem(key) {
    const k = String(key);
    return this._map.has(k) ? this._map.get(k) : null;
  }
  setItem(key, value) { this._map.set(String(key), String(value)); }
  removeItem(key) { this._map.delete(String(key)); }
  clear() { this._map.clear(); }
  get [Symbol.toStringTag]() { return 'Storage'; }
}

class StubBlob {
  constructor(parts, options) {
    this._parts = parts || [];
    this.type = (options && options.type) || '';
    this.size = this._parts.reduce(function (acc, p) {
      if (typeof p === 'string') return acc + Buffer.byteLength(p);
      if (p && p.byteLength) return acc + p.byteLength;
      if (p && p.length) return acc + p.length;
      return acc;
    }, 0);
  }
  text() {
    const self = this;
    return Promise.resolve(this._parts.map(function (p) { return typeof p === 'string' ? p : String(p); }).join(''));
  }
  arrayBuffer() {
    const str = this._parts.map(function (p) { return typeof p === 'string' ? p : ''; }).join('');
    const buf = Buffer.from(str);
    return Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  slice() { return new StubBlob(this._parts); }
}

class StubFileReader extends StubEventTarget {
  constructor() {
    super();
    this.result = null;
    this.error = null;
    this.readyState = 0;
    this.onload = null;
    this.onerror = null;
  }
  readAsText(file) {
    const self = this;
    this.readyState = 1;
    setTimeout(function () {
      let text = '';
      if (file && typeof file.text === 'function') {
        Promise.resolve(file.text()).then(function (t) {
          self.result = t;
          self.readyState = 2;
          self.dispatchEvent(new StubEvent('load', { bubbles: false }));
        });
      } else {
        self.result = text;
        self.readyState = 2;
        self.dispatchEvent(new StubEvent('load', { bubbles: false }));
      }
    }, 0);
  }
}

class StubNotification extends StubEventTarget {
  constructor(title, options) {
    super();
    this.title = String(title || '');
    this.body = options && options.body ? String(options.body) : '';
    this.tag = options && options.tag ? String(options.tag) : '';
    this.onclick = null;
    this.onclose = null;
    this.close = function () {};
  }
  static requestPermission(cb) {
    if (typeof cb === 'function') setTimeout(function () { cb('denied'); }, 0);
    return Promise.resolve('denied');
  }
}
StubNotification.permission = 'denied';
StubNotification.maxActions = 0;

class StubResizeObserver {
  constructor(cb) { this._cb = cb; }
  observe() { /* no-op */ }
  unobserve() { /* no-op */ }
  disconnect() { /* no-op */ }
}

class StubWebSocket extends StubEventTarget {
  constructor(url) {
    super();
    this.url = String(url || '');
    this.readyState = 0; // CONNECTING
    this.bufferedAmount = 0;
    this.binaryType = 'blob';
    this.protocol = '';
    this.extensions = '';
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    const self = this;
    setTimeout(function () {
      if (self.readyState === 3) return;
      self.readyState = 3;
      const err = new StubEvent('error', { bubbles: false, cancelable: false, message: 'offline-test' });
      try { self.dispatchEvent(err); } catch (_) { /* ignore */ }
      const close = new StubEvent('close', { bubbles: false, cancelable: false, code: 1006, reason: 'offline-test', wasClean: false });
      try { self.dispatchEvent(close); } catch (_) { /* ignore */ }
    }, 0);
  }
  send() { /* no-op */ }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const close = new StubEvent('close', { bubbles: false, cancelable: false, code: 1000, reason: 'cierre del stub', wasClean: true });
    try { this.dispatchEvent(close); } catch (_) { /* ignore */ }
  }
}
StubWebSocket.CONNECTING = 0;
StubWebSocket.OPEN = 1;
StubWebSocket.CLOSING = 2;
StubWebSocket.CLOSED = 3;
StubWebSocket.prototype.CONNECTING = 0;
StubWebSocket.prototype.OPEN = 1;
StubWebSocket.prototype.CLOSING = 2;
StubWebSocket.prototype.CLOSED = 3;

function readCssVars() {
  const vars = Object.assign({}, DEFAULT_CSS_VARS);
  try {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    const re = /(--[a-zA-Z0-9-]+)\s*:\s*([^;}]+)/g;
    let m;
    while ((m = re.exec(css))) {
      const name = m[1];
      const value = m[2].trim();
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_CSS_VARS, name)) vars[name] = value;
    }
  } catch (_) { /* app.css ausente: usar defaults */ }
  return vars;
}

/* ============================================================
 * Window
 * ============================================================ */
class StubWindow extends StubEventTarget {
  constructor() {
    super();
    this.innerWidth = 1280;
    this.innerHeight = 800;
    this.outerWidth = 1280;
    this.outerHeight = 800;
    this.devicePixelRatio = 1;
    this.scrollX = 0;
    this.scrollY = 0;
    this.pageXOffset = 0;
    this.pageYOffset = 0;
    this.screenX = 0;
    this.screenY = 0;
    this.screen = { width: 1280, height: 800, availWidth: 1280, availHeight: 800, colorDepth: 24, pixelDepth: 24 };
    this.name = '';
    this.closed = false;
    this.opener = null;
    this.parent = null;
    this.top = null;
    this.window = null;
    this.self = null;
    this.frames = null;
    this.document = null;
    this.localStorage = null;
    this.sessionStorage = null;
    this.navigator = null;
    this.location = null;
    this.performance = globalThis.performance;
    this.onerror = null;
    this.onunhandledrejection = null;
  }
  scrollTo() { /* no-op */ }
  scrollBy() { /* no-op */ }
  getSelection() { return { removeAllRanges: function () {}, addRange: function () {}, toString: function () { return ''; } }; }
  alert() { /* no-op */ }
  confirm() { return false; }
  prompt() { return null; }
  close() { /* no-op */ }
  focus() { /* no-op */ }
}

function createLocation(href) {
  return {
    href: href,
    protocol: 'file:',
    host: '',
    hostname: '',
    port: '',
    pathname: href.replace(/^file:\/\//, ''),
    search: '',
    hash: '',
    origin: 'null',
    reload: function () { /* no-op (evita bucles en el arnés) */ },
    assign: function () { /* no-op */ },
    replace: function () { /* no-op */ },
    toString: function () { return href; }
  };
}

/* ============================================================
 * install()
 * ============================================================ */
function install(opts) {
  opts = opts || {};
  const htmlPath = opts.htmlPath || HTML_PATH;
  const href = 'file:///' + String(htmlPath).replace(/\\/g, '/');
  const cssVars = opts.cssVars || readCssVars();

  const win = new StubWindow();
  const doc = new StubDocument(null);
  const stub = {
    window: win,
    document: doc,
    cssVars: cssVars,
    localStorage: new StubStorage(),
    errors: eventErrors,
    href: href,
    installTime: Date.now()
  };

  doc._stub = stub;
  doc.defaultView = win;
  win.document = doc;
  win.window = win;
  win.self = win;
  win.parent = win;
  win.top = win;
  win.frames = win;
  win.localStorage = stub.localStorage;
  win.sessionStorage = new StubStorage();
  win.location = createLocation(href);
  doc.location = win.location;
  win.navigator = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) InverTrackHarness/1.0',
    appName: 'Netscape',
    appVersion: '5.0 (InverTrackHarness)',
    platform: 'Win32',
    language: 'es-BO',
    languages: ['es-BO', 'es'],
    onLine: true,
    cookieEnabled: true,
    hardwareConcurrency: 4,
    maxTouchPoints: 0,
    clipboard: {
      writeText: function () { return Promise.resolve(); },
      readText: function () { return Promise.resolve(''); }
    },
    sendBeacon: function () { return true; },
    vibrate: function () { return true; }
  };

  // Documento: parsear index.html si existe.
  let htmlText = opts.html;
  if (htmlText === undefined) {
    try {
      htmlText = fs.readFileSync(htmlPath, 'utf8');
    } catch (_) {
      htmlText = '<!doctype html><html><head><title>InverTrack</title></head><body></body></html>';
    }
  }
  const frag = parseHTML(htmlText, doc, { skipTags: SKIP_TAGS });
  for (const child of frag.childNodes.slice()) {
    doc.appendChild(child);
  }
  if (!doc.documentElement) {
    const htmlEl = doc.createElement('html');
    const headEl = doc.createElement('head');
    const bodyEl = doc.createElement('body');
    htmlEl.appendChild(headEl);
    htmlEl.appendChild(bodyEl);
    doc.appendChild(htmlEl);
  }
  doc.readyState = 'loading';

  // --- globales de eventos/constructores ---
  function defineGlobal(name, value) {
    try {
      Object.defineProperty(globalThis, name, {
        value: value, configurable: true, writable: true, enumerable: false
      });
    } catch (_) {
      try { globalThis[name] = value; } catch (__) { /* ignore */ }
    }
  }

  defineGlobal('window', win);
  defineGlobal('self', win);
  defineGlobal('document', doc);
  // En el navegador window === globalThis; aquí son objetos distintos, así que
  // reflejamos window.IV en globalThis.IV para que las sondas puedan usar
  // `globalThis.IV` exactamente igual que `window.IV`.
  try {
    Object.defineProperty(globalThis, 'IV', {
      configurable: true,
      enumerable: false,
      get: function () { return win.IV; },
      set: function (v) { win.IV = v; }
    });
  } catch (_) { /* sin IV global: usar window.IV */ }
  defineGlobal('location', win.location);
  defineGlobal('navigator', win.navigator);
  defineGlobal('localStorage', stub.localStorage);
  defineGlobal('sessionStorage', win.sessionStorage);
  defineGlobal('devicePixelRatio', 1);
  defineGlobal('innerWidth', win.innerWidth);
  defineGlobal('innerHeight', win.innerHeight);
  defineGlobal('screen', win.screen);
  defineGlobal('history', {
    length: 1, state: null,
    pushState: function () {}, replaceState: function () {}, back: function () {}, forward: function () {}, go: function () {}
  });
  defineGlobal('Event', StubEvent);
  defineGlobal('CustomEvent', StubCustomEvent);
  defineGlobal('MouseEvent', StubMouseEvent);
  defineGlobal('PointerEvent', StubPointerEvent);
  defineGlobal('KeyboardEvent', StubKeyboardEvent);
  defineGlobal('WheelEvent', StubWheelEvent);
  defineGlobal('FocusEvent', StubFocusEvent);
  defineGlobal('InputEvent', StubInputEvent);
  defineGlobal('EventTarget', StubEventTarget);
  defineGlobal('Node', StubNode);
  defineGlobal('Element', StubElement);
  defineGlobal('HTMLElement', StubElement);
  defineGlobal('HTMLCanvasElement', StubCanvasElement);
  defineGlobal('HTMLInputElement', StubElement);
  defineGlobal('HTMLTextAreaElement', StubElement);
  defineGlobal('HTMLSelectElement', StubElement);
  defineGlobal('DocumentFragment', StubDocumentFragment);
  defineGlobal('NodeList', StubNodeList);
  defineGlobal('Blob', StubBlob);
  defineGlobal('File', StubBlob);
  defineGlobal('FileReader', StubFileReader);
  defineGlobal('Notification', StubNotification);
  defineGlobal('ResizeObserver', StubResizeObserver);
  defineGlobal('WebSocket', StubWebSocket);
  defineGlobal('Storage', StubStorage);
  defineGlobal('DOMException', globalThis.DOMException || Error);

  // URL + object URLs (conserva la URL nativa de Node).
  const NativeURL = globalThis.URL;
  if (NativeURL && !NativeURL.__ivStubPatched) {
    NativeURL.createObjectURL = function () { return 'blob:file:///invertrack-stub/' + (++objectUrlSeq); };
    NativeURL.revokeObjectURL = function () { /* no-op */ };
    NativeURL.__ivStubPatched = true;
  }
  defineGlobal('URL', NativeURL);

  // fetch: rechaza al instante (offline determinista).
  defineGlobal('fetch', function (url) {
    const err = new Error('offline-test');
    err.name = 'TypeError';
    err.isOffline = true;
    err.url = String(url);
    return Promise.reject(err);
  });
  defineGlobal('XMLHttpRequest', class StubXHR extends StubEventTarget {
    constructor() {
      super();
      this.readyState = 0; this.status = 0; this.response = null; this.responseText = '';
      this.onload = null; this.onerror = null; this.onreadystatechange = null;
      this.timeout = 0; this.withCredentials = false;
    }
    open() { this.readyState = 1; }
    setRequestHeader() {}
    send() {
      const self = this;
      setTimeout(function () {
        self.readyState = 4; self.status = 0;
        const ev = new StubEvent('error', { bubbles: false });
        try { self.dispatchEvent(ev); } catch (_) { /* ignore */ }
      }, 0);
    }
    abort() {}
    getAllResponseHeaders() { return ''; }
    set withCredentials(v) { this._withCredentials = v; }
    get withCredentials() { return !!this._withCredentials; }
  });

  defineGlobal('requestAnimationFrame', function (cb) {
    return setTimeout(function () { try { cb(performance.now()); } catch (e) { reportEventError(e, win, new StubEvent('animationframe')); } }, 8);
  });
  defineGlobal('cancelAnimationFrame', function (id) { clearTimeout(id); });
  defineGlobal('requestIdleCallback', function (cb) {
    return setTimeout(function () { cb({ didTimeout: false, timeRemaining: function () { return 5; } }); }, 1);
  });
  defineGlobal('cancelIdleCallback', function (id) { clearTimeout(id); });
  defineGlobal('matchMedia', function (query) {
    return {
      media: String(query || ''),
      matches: false,
      onchange: null,
      addEventListener: function () {},
      removeEventListener: function () {},
      addListener: function () {},
      removeListener: function () {},
      dispatchEvent: function () { return false; }
    };
  });
  defineGlobal('getComputedStyle', function (el) {
    return {
      getPropertyValue: function (prop) {
        if (!prop) return '';
        if (String(prop).indexOf('--') === 0) return cssVars[prop] || '';
        if (el && el.style && el.style[cssPropToCamel(prop)] !== undefined) {
          return String(el.style[cssPropToCamel(prop)]);
        }
        return '';
      },
      getPropertyPriority: function () { return ''; },
      item: function () { return ''; },
      length: 0
    };
  });
  defineGlobal('alert', function () { /* no-op */ });
  defineGlobal('confirm', function () { return false; });
  defineGlobal('prompt', function () { return null; });
  defineGlobal('atob', function (b64) { return Buffer.from(String(b64), 'base64').toString('binary'); });
  defineGlobal('btoa', function (bin) { return Buffer.from(String(bin), 'binary').toString('base64'); });

  // Propiedades de window que apuntan a los mismos stubs.
  win.requestAnimationFrame = globalThis.requestAnimationFrame;
  win.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  win.matchMedia = globalThis.matchMedia;
  win.getComputedStyle = globalThis.getComputedStyle;
  win.fetch = globalThis.fetch;
  win.WebSocket = StubWebSocket;
  win.ResizeObserver = StubResizeObserver;
  win.Notification = StubNotification;
  win.Blob = StubBlob;
  win.FileReader = StubFileReader;
  win.URL = NativeURL;
  win.Event = StubEvent;
  win.CustomEvent = StubCustomEvent;
  win.MouseEvent = StubMouseEvent;
  win.PointerEvent = StubPointerEvent;
  win.KeyboardEvent = StubKeyboardEvent;
  win.WheelEvent = StubWheelEvent;
  win.Node = StubNode;
  win.Element = StubElement;
  win.HTMLElement = StubElement;
  win.HTMLCanvasElement = StubCanvasElement;
  win.DocumentFragment = StubDocumentFragment;
  win.NodeList = StubNodeList;
  win.EventTarget = StubEventTarget;
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.setInterval = setInterval;
  win.clearInterval = clearInterval;
  win.console = console;
  win.performance = globalThis.performance;
  win.requestIdleCallback = globalThis.requestIdleCallback;
  win.cancelIdleCallback = globalThis.cancelIdleCallback;
  win.alert = globalThis.alert;
  win.confirm = globalThis.confirm;
  win.prompt = globalThis.prompt;
  win.atob = globalThis.atob;
  win.btoa = globalThis.btoa;
  win.devicePixelRatio = 1;
  win.innerWidth = 1280;
  win.innerHeight = 800;

  // Atajos de eventos a nivel global (como en el navegador).
  defineGlobal('addEventListener', function (type, fn, o) { win.addEventListener(type, fn, o); });
  defineGlobal('removeEventListener', function (type, fn, o) { win.removeEventListener(type, fn, o); });
  defineGlobal('dispatchEvent', function (evt) { return win.dispatchEvent(evt); });

  globalThis.__DOM_STUB__ = stub;
  return doc;
}

let objectUrlSeq = 0;

module.exports = {
  install,
  parseHTML,
  // Expuestos para depuración / pruebas del propio arnés:
  StubEvent,
  StubDocument,
  StubElement,
  StubCanvasElement,
  StubWebSocket,
  StubNodeList,
  DEFAULT_CSS_VARS,
  TINY_PNG
};
