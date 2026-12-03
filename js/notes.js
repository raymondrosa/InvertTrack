/*!
 * InverTrack · js/notes.js
 * Pestaña «Notas»: comentarios con autor anclados al gráfico. Lista, creación
 * rápida en la última vela, edición/borrado, salto al punto del gráfico y
 * badge del tab. Los comentarios viven en IV.Drawings (tipo 'comment') y se
 * persisten con los dibujos del símbolo y del perfil activo.
 * Rol: panels-dev · 2026-12-03
 *
 * API pública (SPEC §18.3):
 *   IV.Notes.mount(el, ctx)
 *   IV.Notes.refresh()
 *
 * Ampliación documentada: IV.Notes.calc expone la lógica pura (sin DOM) para
 * pruebas y reutilización. No altera el contrato.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  /* ============================================================
   * Constantes y estado
   * ============================================================ */
  const STYLE_ID = 'notes-css';
  const MAX_TEXT = 4000;
  const DEFAULT_PALETTE = ['#2962ff', '#26a69a', '#f5a623', '#e040fb',
    '#ef5350', '#00acc1', '#7e57c2', '#ff7043'];

  const state = {
    mounted: false,
    ctx: null,
    el: null,
    root: null,
    refs: {},
    offBus: [],
    symbolId: ''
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

  function promptDialog(title, initial, opts) {
    const c = ctxApi();
    try {
      if (typeof c.prompt === 'function') return c.prompt(title, initial, opts);
    } catch (_) { /* ignora */ }
    try { return U.prompt(title, initial, opts); } catch (_) { return Promise.resolve(null); }
  }

  function drawingsApi() {
    const D = IV.Drawings;
    return D && typeof D === 'object' ? D : null;
  }

  function profilesApi() {
    return U && U.profiles && typeof U.profiles === 'object' ? U.profiles : null;
  }

  function bus() {
    const b = ctxApi().bus;
    return b && typeof b.on === 'function' ? b : U.bus;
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

  function getSymbolId() {
    const c = ctxApi();
    try {
      if (typeof c.getSymbolId === 'function') {
        const id = c.getSymbolId();
        if (id) return String(id);
      }
    } catch (_) { /* ignora */ }
    try {
      if (typeof c.getSymbol === 'function') {
        const spec = c.getSymbol();
        if (spec && spec.id) return String(spec.id);
      }
    } catch (_) { /* ignora */ }
    return '';
  }

  function getSymbolSpec() {
    const c = ctxApi();
    try {
      if (typeof c.getSymbol === 'function') {
        const spec = c.getSymbol();
        if (spec && typeof spec === 'object') return spec;
      }
    } catch (_) { /* ignora */ }
    const id = getSymbolId();
    return { id: id, label: id || '—' };
  }

  function symbolLabel() {
    const spec = getSymbolSpec();
    return (spec && (spec.label || spec.id)) || getSymbolId() || '—';
  }

  function chartSafe() {
    const c = ctxApi();
    try {
      if (typeof c.getChart === 'function') return c.getChart() || null;
    } catch (_) { /* ignora */ }
    return c.chart || null;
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

  function commentsForSymbol(symbolId) {
    const D = drawingsApi();
    if (!D || typeof D.getComments !== 'function') return [];
    try {
      const list = D.getComments(symbolId || undefined);
      return Array.isArray(list) ? list : [];
    } catch (e) {
      U.log('notes.getComments', e);
      return [];
    }
  }

  function currentAuthorName() {
    try {
      const p = profilesApi();
      if (p && typeof p.currentName === 'function') {
        const name = p.currentName();
        if (name) return String(name);
      }
    } catch (_) { /* ignora */ }
    return 'Anónimo';
  }

  function profilesList() {
    try {
      const p = profilesApi();
      if (p && typeof p.list === 'function') {
        const list = p.list();
        return Array.isArray(list) ? list : [];
      }
    } catch (_) { /* ignora */ }
    return [];
  }

  function avatarPalette() {
    try {
      const p = profilesApi();
      if (p && Array.isArray(p.palette) && p.palette.length) return p.palette;
    } catch (_) { /* ignora */ }
    return DEFAULT_PALETTE;
  }

  function profileInitials(name) {
    try {
      const p = profilesApi();
      if (p && typeof p.initials === 'function') {
        const ini = p.initials(name);
        if (ini) return String(ini);
      }
    } catch (_) { /* ignora */ }
    return calc.initials(name);
  }

  /* ============================================================
   * Lógica pura (testeable en node)
   * ============================================================ */
  function initials(name) {
    const clean = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (!clean) return 'AN';
    const parts = clean.split(' ');
    const first = parts[0] || '';
    const a = first.charAt(0);
    const b = parts.length > 1 ? (parts[1] || '').charAt(0) : first.charAt(1);
    return ((a + (b || '')).toUpperCase().slice(0, 2)) || 'AN';
  }

  /** Color de avatar: el del perfil si el autor coincide; si no, hash estable. */
  function colorForAuthor(name, profiles, palette) {
    const list = Array.isArray(profiles) ? profiles : [];
    const pal = Array.isArray(palette) && palette.length ? palette : DEFAULT_PALETTE;
    const clean = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    const lower = clean.toLowerCase();
    if (lower) {
      for (let i = 0; i < list.length; i++) {
        const profile = list[i];
        if (profile && typeof profile.name === 'string' &&
            profile.name.trim().toLowerCase() === lower && profile.color) {
          return String(profile.color);
        }
      }
    }
    let h = 0;
    for (let i = 0; i < clean.length; i++) h = (h * 31 + clean.charCodeAt(i)) >>> 0;
    return pal[h % pal.length];
  }

  function normalizeComments(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!id) return;
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (!text) return;
      const t = toNum(item.t);
      const price = toNum(item.price);
      const created = toNum(item.created);
      const updated = toNum(item.updated);
      out.push({
        id: id,
        t: isNum(t) ? t : null,
        price: isNum(price) ? price : null,
        text: text.slice(0, MAX_TEXT),
        author: typeof item.author === 'string' && item.author.trim()
          ? item.author.trim().slice(0, 80) : 'Anónimo',
        created: isNum(created) ? created : null,
        updated: isNum(updated) ? updated : null
      });
    });
    return out;
  }

  function compareComments(a, b) {
    const at = a && isNum(a.t) ? a.t : null;
    const bt = b && isNum(b.t) ? b.t : null;
    if (at !== null && bt !== null && at !== bt) return bt - at;
    if (at !== null && bt === null) return -1;
    if (at === null && bt !== null) return 1;
    const ac = a && isNum(a.created) ? a.created : 0;
    const bc = b && isNum(b.created) ? b.created : 0;
    if (ac !== bc) return bc - ac;
    return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
  }

  /** Ordena por fecha del ancla (t) descendente; empate por creación descendente. */
  function sortComments(list) {
    return (Array.isArray(list) ? list.slice() : []).sort(compareComments);
  }

  function validateCommentText(text) {
    const raw = text === null || text === undefined ? '' : String(text);
    const value = raw.replace(/\r\n?/g, '\n').trim();
    if (!value) return { ok: false, error: 'Escribe un texto para la nota.' };
    if (value.length > MAX_TEXT) {
      return { ok: false, error: 'La nota es demasiado larga (máximo ' + MAX_TEXT + ' caracteres).' };
    }
    return { ok: true, value: value };
  }

  function displayDate(comment) {
    if (!comment) return '—';
    if (isNum(comment.created) && comment.created > 0) return U.fmt.dateTime(comment.created);
    if (isNum(comment.t)) return U.fmt.dateTime(comment.t * 1000);
    return '—';
  }

  function formatPrice(price) {
    return isNum(price) ? U.fmt.price(price) : '—';
  }

  const calc = {
    MAX_TEXT: MAX_TEXT,
    DEFAULT_PALETTE: DEFAULT_PALETTE.slice(),
    initials: initials,
    colorForAuthor: colorForAuthor,
    normalizeComments: normalizeComments,
    compareComments: compareComments,
    sortComments: sortComments,
    validateCommentText: validateCommentText,
    displayDate: displayDate,
    formatPrice: formatPrice
  };

  /* ============================================================
   * Estilos (inyectados una única vez)
   * ============================================================ */
  const CSS = [
    '#tab-notes .nt-root{display:flex;flex-direction:column;gap:10px;padding:10px 12px 22px;min-width:0}',
    '.nt-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}',
    '.nt-head-main{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}',
    '.nt-title{font-size:15px;font-weight:650;line-height:1.3;color:var(--text,#e6e9f0);overflow-wrap:anywhere}',
    '.nt-count{font-size:11px}',
    '.nt-head-actions{display:flex;gap:5px;flex-wrap:wrap}',
    '.nt-warn{display:flex;gap:8px;align-items:flex-start;font-size:12px;line-height:1.4;padding:8px 10px;border:1px solid rgba(240,185,11,.45);background:rgba(240,185,11,.12);border-radius:var(--radius-sm,8px);color:var(--text,#e6e9f0)}',
    '.nt-warn-icon{color:var(--warn,#f0b90b);font-weight:700}',
    '.nt-card{margin:0;overflow:hidden;min-width:0}',
    '.nt-form{display:flex;flex-direction:column;gap:8px}',
    '.nt-textarea{width:100%;min-height:62px;max-height:180px;resize:vertical;box-sizing:border-box;font:inherit;font-size:12.5px;line-height:1.4}',
    '.nt-form-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.nt-hint{line-height:1.4;min-width:0;overflow-wrap:anywhere}',
    '.nt-list-body{padding:0}',
    '.nt-list{display:flex;flex-direction:column;min-width:0}',
    '.nt-item{display:flex;gap:9px;padding:10px 11px;border-bottom:1px solid var(--border,#2a3140);min-width:0}',
    '.nt-item:last-child{border-bottom:0}',
    '.nt-item:hover{background:var(--bg-3,rgba(255,255,255,.03))}',
    '.nt-avatar{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;letter-spacing:.02em;color:#fff;flex:0 0 auto;box-shadow:inset 0 0 0 1px rgba(0,0,0,.18)}',
    '.nt-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}',
    '.nt-item-top{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}',
    '.nt-author{font-size:12px;font-weight:650;color:var(--text,#e6e9f0);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.nt-date{font-size:10.5px;color:var(--text-3,#8a93a6);white-space:nowrap}',
    '.nt-price{font-size:10.5px;color:var(--text-2,#a7b0c0);font-variant-numeric:tabular-nums;margin-left:auto;white-space:nowrap}',
    '.nt-text{font-size:12.5px;line-height:1.45;color:var(--text,#e6e9f0);white-space:pre-wrap;overflow-wrap:anywhere}',
    '.nt-item-actions{display:flex;gap:4px;flex-wrap:wrap;margin-top:3px}',
    '.nt-item-actions .btn{padding:2px 8px;font-size:11px;line-height:1.35}',
    '.nt-del{color:var(--down,#ef5350)}',
    '.nt-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 14px;text-align:center}',
    '.nt-empty-icon{font-size:26px;line-height:1;opacity:.65}',
    '.nt-empty-title{font-weight:600;color:var(--text,#e6e9f0);overflow-wrap:anywhere}',
    '.nt-empty-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:2px}',
    '.nt-foot{padding:0 4px;line-height:1.4}'
  ].join('\n');

  function injectStyles() {
    try {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {
      U.log('notes.injectStyles', e);
    }
  }

  /* ============================================================
   * Render
   * ============================================================ */
  function buildShell(el) {
    U.clear(el);
    const refs = (state.refs = {});
    const root = U.el('div', { class: 'nt-root' });

    refs.title = U.el('div', { class: 'nt-title' });
    refs.count = U.el('span', { class: 'nt-count muted small' });
    const head = U.el('div', { class: 'nt-head' },
      U.el('div', { class: 'nt-head-main' }, refs.title, refs.count),
      U.el('div', { class: 'nt-head-actions' },
        U.el('button', {
          class: 'btn primary sm',
          type: 'button',
          title: 'Activar la herramienta Comentario en el gráfico',
          on: { click: activateCommentTool }
        }, '＋ Comentar en el gráfico'))
    );

    refs.warn = U.el('div', { class: 'nt-warn hidden', attrs: { role: 'status' } });

    refs.textarea = U.el('textarea', {
      class: 'textarea nt-textarea',
      rows: 3,
      placeholder: 'Escribe una nota sobre la última vela…',
      attrs: { 'aria-label': 'Texto de la nueva nota' }
    });
    refs.textarea.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submitQuick();
      }
    });
    refs.formHint = U.el('div', { class: 'nt-hint small muted' });
    const formCard = U.el('div', { class: 'card nt-card' },
      U.el('div', { class: 'card-head' }, U.el('div', { class: 'card-title' }, 'Nueva nota')),
      U.el('div', { class: 'card-body nt-form' },
        refs.textarea,
        U.el('div', { class: 'nt-form-row' },
          refs.formHint,
          U.el('button', {
            class: 'btn primary sm',
            type: 'button',
            title: 'Añadir la nota anclada a la última vela (Ctrl+Enter)',
            on: { click: submitQuick }
          }, 'Añadir en la última vela')))
    );

    refs.list = U.el('div', { class: 'nt-list' });
    const listCard = U.el('div', { class: 'card nt-card' },
      U.el('div', { class: 'card-head' },
        U.el('div', { class: 'card-title' }, 'Comentarios del símbolo')),
      U.el('div', { class: 'card-body nt-list-body' }, refs.list)
    );

    root.appendChild(head);
    root.appendChild(refs.warn);
    root.appendChild(formCard);
    root.appendChild(listCard);
    root.appendChild(U.el('div', { class: 'nt-foot small muted' },
      'Las notas se guardan con los dibujos de este símbolo en tu perfil activo. El autor se toma del perfil actual.'));
    el.appendChild(root);
    state.root = root;
  }

  function drawingsMissing() {
    const D = drawingsApi();
    return !D || typeof D.getComments !== 'function' || typeof D.createComment !== 'function';
  }

  function renderHeader(comments) {
    if (!state.refs.title) return;
    state.refs.title.textContent = 'Comentarios · ' + symbolLabel();
    state.refs.count.textContent = comments.length
      ? '· ' + comments.length + (comments.length === 1 ? ' nota' : ' notas')
      : '· sin notas';
    const warn = state.refs.warn;
    if (!warn) return;
    if (drawingsMissing()) {
      U.clear(warn);
      warn.appendChild(U.el('span', { class: 'nt-warn-icon', attrs: { 'aria-hidden': 'true' } }, '⚠'));
      warn.appendChild(U.el('span', {},
        'Los comentarios no están disponibles: falta el módulo de dibujos (IV.Drawings). ',
        'Revisa que js/drawings.js esté cargado.'));
      warn.classList.remove('hidden');
    } else {
      warn.classList.add('hidden');
      U.clear(warn);
    }
  }

  function renderFormHint() {
    if (!state.refs.formHint) return;
    const candles = candlesSafe();
    const last = candles.length ? candles[candles.length - 1] : null;
    if (last && isNum(last.c)) {
      const date = isNum(last.t) ? U.fmt.dateTime(last.t * 1000) : '';
      state.refs.formHint.textContent = 'Se anclará en la última vela · ' +
        U.fmt.price(last.c) + (date ? ' · ' + date : '');
    } else {
      state.refs.formHint.textContent = 'Sin velas cargadas: usa «Comentar en el gráfico» para anclar la nota donde quieras.';
    }
  }

  function renderEmpty() {
    const wrap = state.refs.list;
    U.clear(wrap);
    wrap.appendChild(U.el('div', { class: 'nt-empty' },
      U.el('div', { class: 'nt-empty-icon', attrs: { 'aria-hidden': 'true' } }, '💬'),
      U.el('div', { class: 'nt-empty-title' }, 'Todavía no hay notas de ' + symbolLabel()),
      U.el('div', { class: 'small muted' },
        'Ancla un comentario en cualquier punto del gráfico con la herramienta Comentario, ' +
        'o escribe arriba una nota sobre la última vela. Se guarda por símbolo y perfil.'),
      U.el('div', { class: 'nt-empty-actions' },
        U.el('button', {
          class: 'btn primary sm', type: 'button',
          on: { click: activateCommentTool }
        }, 'Comentar en el gráfico'),
        U.el('button', {
          class: 'btn ghost sm', type: 'button',
          on: { click: focusComposer }
        }, 'Añadir en la última vela'))
    ));
  }

  function actionButton(label, title, fn, extraClass) {
    return U.el('button', {
      class: 'btn ghost sm' + (extraClass ? ' ' + extraClass : ''),
      type: 'button',
      title: title,
      on: { click: fn }
    }, label);
  }

  function commentItem(comment, profiles, palette) {
    const author = comment.author || 'Anónimo';
    const color = calc.colorForAuthor(author, profiles, palette);
    const avatar = U.el('span', {
      class: 'nt-avatar',
      style: { background: color },
      attrs: { 'aria-hidden': 'true', title: author }
    }, profileInitials(author));

    const top = U.el('div', { class: 'nt-item-top' },
      U.el('span', { class: 'nt-author', title: author }, author),
      U.el('span', { class: 'nt-date', title: 'Fecha de la nota' }, calc.displayDate(comment)),
      U.el('span', { class: 'nt-price', title: 'Precio en el que se ancló la nota' }, calc.formatPrice(comment.price))
    );
    const body = U.el('div', { class: 'nt-body' },
      top,
      U.el('div', { class: 'nt-text' }, comment.text),
      U.el('div', { class: 'nt-item-actions' },
        actionButton('Ir', 'Centrar el gráfico en esta nota', function () { goToComment(comment); }),
        actionButton('Editar', 'Editar el texto de esta nota', function () { editComment(comment); }),
        actionButton('Eliminar', 'Eliminar esta nota', function () { deleteComment(comment); }, 'nt-del')
      )
    );

    return U.el('div', {
      class: 'nt-item',
      attrs: { role: 'listitem', 'data-comment-id': comment.id }
    }, avatar, body);
  }

  function renderList(comments) {
    const wrap = state.refs.list;
    if (!wrap) return;
    if (!comments.length) {
      renderEmpty();
      return;
    }
    U.clear(wrap);
    const profiles = profilesList();
    const palette = avatarPalette();
    comments.forEach(function (comment) {
      try { wrap.appendChild(commentItem(comment, profiles, palette)); } catch (e) { U.log('notes.commentItem', e); }
    });
  }

  function updateBadge(count) {
    try {
      const badge = document.getElementById('notesBadge');
      if (!badge) return;
      badge.textContent = String(count);
      badge.classList.toggle('hidden', count === 0);
      badge.title = count === 0 ? 'Sin notas en este símbolo'
        : count + (count === 1 ? ' nota en ' : ' notas en ') + symbolLabel();
    } catch (e) {
      U.log('notes.updateBadge', e);
    }
  }

  function refresh() {
    if (!state.mounted) return;
    try {
      state.symbolId = getSymbolId();
      const comments = calc.sortComments(calc.normalizeComments(
        commentsForSymbol(state.symbolId)));
      renderHeader(comments);
      renderFormHint();
      renderList(comments);
      updateBadge(comments.length);
    } catch (e) {
      U.log('notes.refresh', e);
    }
  }

  /* ============================================================
   * Acciones
   * ============================================================ */
  function activateCommentTool() {
    const D = drawingsApi();
    if (!D || typeof D.setTool !== 'function') {
      toast('Los comentarios no están disponibles: falta el módulo de dibujos.', 'error', 5200);
      return;
    }
    try {
      D.setTool('comment');
    } catch (e) {
      U.log('notes.setTool', e);
      toast('No se pudo activar la herramienta Comentario.', 'error');
      return;
    }
    toast('Haz clic en el gráfico para colocar el comentario.', 'info', 5200);
  }

  function focusComposer() {
    try {
      if (state.refs.textarea) state.refs.textarea.focus();
    } catch (_) { /* ignora */ }
  }

  function submitQuick() {
    try {
      const textarea = state.refs.textarea;
      const check = calc.validateCommentText(textarea ? textarea.value : '');
      if (!check.ok) {
        toast(check.error, 'warn');
        focusComposer();
        return;
      }
      const candles = candlesSafe();
      if (!candles.length) {
        toast('Aún no hay velas cargadas; espera al gráfico o comenta directamente en él.', 'warn', 5200);
        return;
      }
      const last = candles[candles.length - 1];
      if (!last || !isNum(last.t) || !isNum(last.c)) {
        toast('La última vela no es válida; usa «Comentar en el gráfico».', 'warn');
        return;
      }
      const D = drawingsApi();
      if (!D || typeof D.createComment !== 'function') {
        toast('Los comentarios no están disponibles: falta el módulo de dibujos.', 'error', 5200);
        return;
      }
      let created = null;
      try {
        created = D.createComment({
          t: last.t,
          price: last.c,
          text: check.value,
          author: currentAuthorName()
        });
      } catch (e) {
        U.log('notes.createComment', e);
        toast('No se pudo añadir la nota.', 'error');
        return;
      }
      if (!created) {
        toast('No se pudo añadir la nota.', 'error');
        return;
      }
      if (created && typeof created.then === 'function') {
        created.then(function () { refresh(); }, function () {
          toast('No se pudo añadir la nota.', 'error');
        });
      }
      if (textarea) textarea.value = '';
      toast('Nota añadida en la última vela.', 'success');
      refresh();
    } catch (e) {
      U.log('notes.submitQuick', e);
      toast('No se pudo añadir la nota.', 'error');
    }
  }

  function goToComment(comment) {
    try {
      const chart = chartSafe();
      const t = comment && isNum(comment.t) ? comment.t : null;
      let moved = false;
      if (chart && typeof chart.centerOn === 'function' && t !== null) {
        try {
          moved = !!chart.centerOn(t, isNum(comment.price) ? comment.price : undefined);
        } catch (e) {
          U.log('notes.centerOn', e);
        }
      }
      const D = drawingsApi();
      if (D && typeof D.select === 'function' && comment && comment.id) {
        try { D.select(comment.id); } catch (e) { U.log('notes.select', e); }
      }
      if (!chart || typeof chart.centerOn !== 'function') {
        toast('El gráfico aún no está disponible.', 'warn');
      } else if (t === null) {
        toast('Esta nota no tiene un punto temporal válido.', 'warn');
      } else if (!moved) {
        toast('No se pudo centrar el gráfico en esa nota.', 'warn');
      } else {
        toast('Nota centrada en el gráfico.', 'info');
      }
    } catch (e) {
      U.log('notes.goToComment', e);
    }
  }

  function editComment(comment) {
    try {
      if (!comment || !comment.id) return;
      const D = drawingsApi();
      if (!D || typeof D.updateComment !== 'function') {
        toast('No se puede editar: falta el módulo de dibujos.', 'error', 5200);
        return;
      }
      const promise = promptDialog('Editar nota', comment.text, {
        multiline: true,
        required: true,
        hint: (comment.author || 'Anónimo') + ' · ' + calc.displayDate(comment)
      });
      Promise.resolve(promise).then(function (value) {
        if (value === null || value === undefined) return;
        const check = calc.validateCommentText(value);
        if (!check.ok) {
          toast(check.error, 'warn');
          return;
        }
        let ok = false;
        try { ok = D.updateComment(comment.id, { text: check.value }); } catch (e) {
          U.log('notes.updateComment', e);
        }
        if (ok) {
          toast('Nota actualizada.', 'success');
          refresh();
        } else {
          toast('No se pudo actualizar la nota.', 'error');
        }
      }, function () { /* cancelado */ });
    } catch (e) {
      U.log('notes.editComment', e);
    }
  }

  function deleteComment(comment) {
    try {
      if (!comment || !comment.id) return;
      const D = drawingsApi();
      if (!D || typeof D.deleteComment !== 'function') {
        toast('No se puede eliminar: falta el módulo de dibujos.', 'error', 5200);
        return;
      }
      const msg = '¿Eliminar la nota de ' + (comment.author || 'Anónimo') +
        ' del ' + calc.displayDate(comment) + '?';
      confirmDialog(msg, { title: 'Eliminar nota', okLabel: 'Eliminar', danger: true })
        .then(function (ok) {
          if (!ok) return;
          let done = false;
          try { done = D.deleteComment(comment.id); } catch (e) { U.log('notes.deleteComment', e); }
          if (done) {
            toast('Nota eliminada.', 'info');
            refresh();
          } else {
            toast('No se pudo eliminar la nota.', 'error');
          }
        }, function () { /* cancelado */ });
    } catch (e) {
      U.log('notes.deleteComment', e);
    }
  }

  /* ============================================================
   * Ciclo de vida / API pública
   * ============================================================ */
  function cleanup() {
    state.offBus.forEach(function (off) {
      try { off(); } catch (_) { /* ignora */ }
    });
    state.offBus = [];
    state.mounted = false;
  }

  function bindBus() {
    const b = bus();
    if (!b || typeof b.on !== 'function') return;
    state.offBus.push(b.on('drawings:changed', function () {
      try { refresh(); } catch (e) { U.log('notes.drawingsChanged', e); }
    }));
    state.offBus.push(b.on('app:symbol', function () {
      try { refresh(); } catch (e) { U.log('notes.appSymbol', e); }
    }));
    state.offBus.push(b.on('profiles:changed', function () {
      try { refresh(); } catch (e) { U.log('notes.profilesChanged', e); }
    }));
  }

  function mount(el, ctx) {
    if (!el || typeof el.appendChild !== 'function') {
      U.log('notes.mount: contenedor inválido');
      return;
    }
    try {
      cleanup();
      state.ctx = ctx && typeof ctx === 'object' ? ctx : {};
      state.el = el;
      state.symbolId = getSymbolId();
      injectStyles();
      buildShell(el);
      state.mounted = true;
      bindBus();
      refresh();
    } catch (e) {
      U.log('notes.mount', e);
      try {
        U.clear(el);
        el.appendChild(U.el('div', { class: 'empty' },
          U.el('div', { class: 'empty-icon', text: '⚠' }),
          U.el('b', { text: 'No se pudieron cargar las notas' })));
      } catch (_) { /* ignora */ }
    }
  }

  IV.Notes = {
    mount: mount,
    refresh: refresh,
    /* Ampliación: lógica pura expuesta para pruebas y reutilización. */
    calc: calc
  };
})(typeof window !== 'undefined' ? window : globalThis);
