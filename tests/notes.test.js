/*!
 * InverTrack · tests/notes.test.js
 * Pruebas de IV.Notes: lógica pura (normalizado, orden, fechas, colores,
 * validación) y montaje DOM mínimo con tools/dom-stub.js (sin navegador ni red).
 * Ejecutar: node tests/notes.test.js   ·   Termina con "OK n pruebas".
 * Rol: panels-dev · 2026-12-03
 */
'use strict';

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/* --- Carga con DOM simulado si está disponible (permite probar mount) --- */
let doc = null;
let IV = null;
let U = null;
try {
  const stub = require(path.join(ROOT, 'tools', 'dom-stub.js'));
  doc = stub.install();
  require(path.join(ROOT, 'js', 'util.js'));
  IV = globalThis.window.IV;
  U = IV.util;
} catch (e) {
  require(path.join(ROOT, 'js', 'util.js'));
  IV = (globalThis.window && globalThis.window.IV) || globalThis.IV;
  U = IV.util;
}

require(path.join(ROOT, 'js', 'notes.js'));

const N = IV.Notes;
const nc = N.calc;

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push({ name: name, error: err });
  }
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function buttons(root) {
  return Array.prototype.slice.call(root.querySelectorAll('button'));
}

function buttonByText(root, text) {
  return buttons(root).filter(function (b) { return b.textContent.indexOf(text) >= 0; })[0] || null;
}

function rowItems(host) {
  return Array.prototype.slice.call(host.querySelectorAll('.nt-item'));
}

(async function main() {

  /* ============================================================
   * 1. API pública y lógica pura
   * ============================================================ */
  await test('IV.Notes expone mount/refresh y IV.Notes.calc', async function () {
    assert.strictEqual(typeof N.mount, 'function');
    assert.strictEqual(typeof N.refresh, 'function');
    assert.ok(nc && typeof nc === 'object');
    ['initials', 'colorForAuthor', 'normalizeComments', 'sortComments',
      'validateCommentText', 'displayDate', 'formatPrice'
    ].forEach(function (fn) {
      assert.strictEqual(typeof nc[fn], 'function', 'falta calc.' + fn);
    });
  });

  await test('normalizeComments filtra inválidos y aplica valores por defecto', async function () {
    const raw = [
      { id: 'a', t: 200, price: 100, text: '  hola  ', author: 'Ana', created: 10, updated: 11 },
      { id: '', t: 1, text: 'sin id' },
      { id: 'b', t: 1, text: '   ' },
      null,
      'texto',
      { id: 'c', t: 'no', price: 'nope', text: 'nota', author: '', created: '?' }
    ];
    const list = nc.normalizeComments(raw);
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].id, 'a');
    assert.strictEqual(list[0].text, 'hola');
    assert.strictEqual(list[0].author, 'Ana');
    assert.strictEqual(list[0].t, 200);
    assert.strictEqual(list[0].price, 100);
    assert.strictEqual(list[1].id, 'c');
    assert.strictEqual(list[1].author, 'Anónimo');
    assert.strictEqual(list[1].t, null);
    assert.strictEqual(list[1].price, null);
    assert.strictEqual(list[1].created, null);
    assert.deepStrictEqual(nc.normalizeComments(null), []);
    assert.deepStrictEqual(nc.normalizeComments(undefined), []);
    const long = nc.normalizeComments([{ id: 'd', t: 1, text: new Array(5000).join('x') }]);
    assert.strictEqual(long[0].text.length, nc.MAX_TEXT);
  });

  await test('sortComments ordena por t desc con desempate por creación', async function () {
    const raw = [
      { id: 'old', t: 100, created: 5 },
      { id: 'new', t: 300, created: 1 },
      { id: 'tieA', t: 200, created: 10 },
      { id: 'tieB', t: 200, created: 20 },
      { id: 'noT', t: null, created: 99 }
    ];
    const sorted = nc.sortComments(raw);
    const ids = sorted.map(function (c) { return c.id; });
    assert.deepStrictEqual(ids.slice(0, 3), ['new', 'tieB', 'tieA']);
    assert.strictEqual(ids[ids.length - 1], 'noT');
    assert.strictEqual(raw[0].id, 'old', 'sortComments no debe mutar la entrada');
    assert.deepStrictEqual(nc.sortComments(null), []);
  });

  await test('validateCommentText rechaza vacío y acepta texto normalizado', async function () {
    assert.strictEqual(nc.validateCommentText('').ok, false);
    assert.strictEqual(nc.validateCommentText('   \n\t ').ok, false);
    assert.strictEqual(nc.validateCommentText(null).ok, false);
    const ok = nc.validateCommentText('  Hola mundo  ');
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(ok.value, 'Hola mundo');
    const crlf = nc.validateCommentText('linea1\r\nlinea2');
    assert.strictEqual(crlf.value, 'linea1\nlinea2');
    const long = new Array(nc.MAX_TEXT + 2).join('x');
    const bad = nc.validateCommentText(long);
    assert.strictEqual(bad.ok, false);
    assert.ok(/larga/i.test(bad.error));
  });

  await test('displayDate usa created y cae a la hora del ancla', async function () {
    const withCreated = nc.displayDate({ created: 1700000000000, t: 1 });
    assert.notStrictEqual(withCreated, '—');
    assert.ok(/\d/.test(withCreated));
    const onlyAnchor = nc.displayDate({ t: 1700000000 });
    assert.notStrictEqual(onlyAnchor, '—');
    assert.strictEqual(nc.displayDate({}), '—');
    assert.strictEqual(nc.displayDate(null), '—');
  });

  await test('formatPrice formatea números y marca ausentes', async function () {
    assert.notStrictEqual(nc.formatPrice(123.45), '—');
    assert.ok(/123/.test(nc.formatPrice(123.45)));
    assert.strictEqual(nc.formatPrice(null), '—');
    assert.strictEqual(nc.formatPrice(NaN), '—');
    assert.strictEqual(nc.formatPrice(undefined), '—');
  });

  await test('initials calcula hasta dos iniciales', async function () {
    assert.strictEqual(nc.initials('Raymond'), 'RA');
    assert.strictEqual(nc.initials('Ana María'), 'AM');
    assert.strictEqual(nc.initials(''), 'AN');
    assert.strictEqual(nc.initials('   '), 'AN');
    assert.strictEqual(nc.initials(null), 'AN');
    assert.strictEqual(nc.initials('  josé   luis  '), 'JL');
  });

  await test('colorForAuthor usa el color del perfil y un hash estable', async function () {
    const profiles = [{ id: 'p1', name: 'Ana', color: '#123456' }];
    const palette = ['#111111', '#222222'];
    assert.strictEqual(nc.colorForAuthor('ana', profiles, palette), '#123456');
    assert.strictEqual(nc.colorForAuthor('  Ana  ', profiles, palette), '#123456');
    const unknown = nc.colorForAuthor('Desconocido', profiles, palette);
    assert.strictEqual(unknown, nc.colorForAuthor('Desconocido', [], palette));
    assert.ok(palette.indexOf(unknown) >= 0);
    assert.ok(palette.indexOf(nc.colorForAuthor('', [], palette)) >= 0);
  });

  /* ============================================================
   * 2. Montaje DOM mínimo (si dom-stub está disponible)
   * ============================================================ */
  await test('mount construye la pestaña Notas con estado vacío', async function () {
    if (!doc) return; // entorno sin DOM: se omite con elegancia
    const fake = {
      comments: [],
      tool: null,
      selected: null,
      calls: { create: 0, update: 0, delete: 0 },
      setTool: function (tool) { fake.tool = tool; return true; },
      select: function (id) { fake.selected = id; return true; },
      createComment: function (data) {
        fake.calls.create++;
        const comment = {
          id: 'c' + (fake.comments.length + 1),
          t: data.t, price: data.price, text: data.text, author: data.author,
          created: Date.now(), updated: Date.now()
        };
        fake.comments.push(comment);
        U.bus.emit('drawings:changed', { symbolId: 'BTCUSDT', count: fake.comments.length });
        return comment;
      },
      getComments: function () {
        return fake.comments.map(function (c) { return Object.assign({}, c); });
      },
      updateComment: function (id, patch) {
        const comment = fake.comments.filter(function (c) { return c.id === id; })[0];
        if (!comment) return false;
        if (patch && typeof patch.text === 'string') comment.text = patch.text;
        if (patch && typeof patch.author === 'string') comment.author = patch.author;
        comment.updated = Date.now();
        fake.calls.update++;
        U.bus.emit('drawings:changed', { symbolId: 'BTCUSDT', count: fake.comments.length });
        return true;
      },
      deleteComment: function (id) {
        let idx = -1;
        fake.comments.forEach(function (c, i) { if (c.id === id) idx = i; });
        if (idx < 0) return false;
        fake.comments.splice(idx, 1);
        fake.calls.delete++;
        U.bus.emit('drawings:changed', { symbolId: 'BTCUSDT', count: fake.comments.length });
        return true;
      }
    };
    IV.Drawings = fake;

    const toasts = [];
    const chart = {
      centered: [],
      centerOn: function (t, price) { chart.centered.push({ t: t, price: price }); return true; }
    };
    let candles = [{ t: 1700000000, o: 1, h: 2, l: 0.5, c: 123.45, v: 10 }];
    let symbol = { id: 'BTCUSDT', label: 'BTC/USDT', name: 'Bitcoin' };
    const ctx = {
      getSymbol: function () { return symbol; },
      getSymbolId: function () { return symbol.id; },
      getInterval: function () { return '1h'; },
      getCandles: function () { return candles; },
      getChart: function () { return chart; },
      chart: chart,
      getSettings: function () { return {}; },
      updateSettings: function () {},
      searchSymbols: function () { return []; },
      toast: function (msg, type) { toasts.push({ msg: msg, type: type }); },
      confirm: function () { return Promise.resolve(true); },
      util: U,
      bus: U.bus
    };

    const host = doc.querySelector('#tab-notes');
    assert.ok(host, 'index.html debe tener #tab-notes');
    N.mount(host, ctx);
    assert.ok(host.querySelector('.nt-root'), 'debe crear .nt-root');
    assert.ok(doc.getElementById('notes-css'), 'debe inyectar notes-css');
    assert.ok(host.textContent.indexOf('Comentarios · BTC/USDT') >= 0, 'cabecera con símbolo');
    assert.ok(host.querySelector('.nt-empty'), 'estado vacío');
    assert.ok(host.querySelector('.nt-textarea'), 'formulario rápido');
    const badge = doc.getElementById('notesBadge');
    assert.ok(badge, 'debe existir #notesBadge');
    assert.strictEqual(badge.textContent, '0');
    assert.ok(String(badge.className).indexOf('hidden') >= 0, 'badge oculto sin notas');

    /* Alta desde el formulario (última vela) */
    const textarea = host.querySelector('.nt-textarea');
    textarea.value = 'Primera nota desde la pestaña';
    host.querySelector('.nt-form button.btn.primary').click();
    await sleep(0);
    assert.strictEqual(fake.calls.create, 1, 'createComment llamado');
    assert.strictEqual(rowItems(host).length, 1, 'una nota listada');
    const item = rowItems(host)[0];
    assert.ok(item.textContent.indexOf('Primera nota desde la pestaña') >= 0);
    assert.ok(item.textContent.indexOf('Mi perfil') >= 0, 'autor del perfil activo');
    assert.ok(/\d/.test(item.textContent), 'precio visible');
    assert.strictEqual(textarea.value, '', 'el textarea se vacía tras añadir');
    assert.strictEqual(badge.textContent, '1');
    assert.ok(String(badge.className).indexOf('hidden') < 0, 'badge visible con notas');

    /* Refresco por bus drawings:changed + orden por t desc */
    fake.comments.push({
      id: 'ext', t: 1800000000, price: 222, text: 'Nota externa',
      author: 'Raymond', created: Date.now(), updated: Date.now()
    });
    U.bus.emit('drawings:changed', { symbolId: 'BTCUSDT', count: fake.comments.length });
    await sleep(0);
    assert.strictEqual(rowItems(host).length, 2);
    assert.ok(rowItems(host)[0].textContent.indexOf('Nota externa') >= 0,
      'la nota con t mayor va primero');

    /* Ir: centerOn + select */
    buttonByText(rowItems(host)[0], 'Ir').click();
    assert.strictEqual(chart.centered.length, 1);
    assert.strictEqual(chart.centered[0].t, 1800000000);
    assert.strictEqual(fake.selected, 'ext');

    /* Editar con prompt */
    const realPrompt = U.prompt;
    U.prompt = function () { return Promise.resolve('Nota editada'); };
    buttonByText(rowItems(host)[0], 'Editar').click();
    await sleep(0); await sleep(0);
    U.prompt = realPrompt;
    assert.strictEqual(fake.calls.update, 1, 'updateComment llamado');
    assert.ok(host.textContent.indexOf('Nota editada') >= 0, 'texto actualizado en la lista');

    /* Eliminar con confirmación */
    buttonByText(rowItems(host)[0], 'Eliminar').click();
    await sleep(0); await sleep(0);
    assert.strictEqual(fake.calls.delete, 1, 'deleteComment llamado');
    assert.strictEqual(rowItems(host).length, 1, 'queda una nota');
    assert.strictEqual(badge.textContent, '1');

    /* Sin velas: aviso, no crea */
    candles = [];
    textarea.value = 'Sin velas cargadas';
    host.querySelector('.nt-form button.btn.primary').click();
    await sleep(0);
    assert.strictEqual(fake.calls.create, 1, 'no crea sin velas');
    assert.ok(toasts.some(function (t) { return /velas/i.test(t.msg); }), 'aviso de velas');

    /* Botón Comentar en el gráfico activa la herramienta */
    host.querySelector('.nt-head button.btn.primary').click();
    assert.strictEqual(fake.tool, 'comment');
    assert.ok(toasts.some(function (t) { return /Haz clic en el gráfico/.test(t.msg); }));

    /* app:symbol refresca la cabecera */
    symbol = { id: 'ETHUSDT', label: 'ETH/USDT', name: 'Ethereum' };
    U.bus.emit('app:symbol', { spec: symbol });
    await sleep(0);
    assert.ok(host.textContent.indexOf('Comentarios · ETH/USDT') >= 0, 'cabecera con el nuevo símbolo');

    /* Sin IV.Drawings: aviso, sin lanzar */
    IV.Drawings = undefined;
    N.refresh();
    const warn = host.querySelector('.nt-warn');
    assert.ok(warn && String(warn.className).indexOf('hidden') < 0, 'aviso de módulo ausente');
    IV.Drawings = fake;
    N.refresh();

    /* Doble montaje: un solo root y un solo <style> */
    N.mount(host, ctx);
    assert.strictEqual(host.querySelectorAll('.nt-root').length, 1, 'un solo root');
    assert.strictEqual(doc.querySelectorAll('#notes-css').length, 1, 'un solo notes-css');
    assert.strictEqual(rowItems(host).length, 1, 'conserva las notas tras remontar');
  });

  /* ============================================================
   * Resultado
   * ============================================================ */
  if (failures.length) {
    console.error('FALLOS: ' + failures.length + ' de ' + (passed + failures.length) + ' pruebas');
    failures.forEach(function (f) {
      console.error('- ' + f.name + ': ' + (f.error && f.error.message ? f.error.message : f.error));
      if (f.error && f.error.stack) {
        console.error(String(f.error.stack).split('\n').slice(0, 4).join('\n'));
      }
    });
    process.exit(1);
  } else {
    console.log('OK ' + passed + ' pruebas');
  }
})().catch(function (err) {
  console.error('ERROR FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
