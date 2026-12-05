/*!
 * InverTrack · tests/drawings.test.js
 * Pruebas de lógica pura de IV.Drawings (sin navegador, sin red, sin DOM).
 * Se ejecuta con: node tests/drawings.test.js
 * Cubre: distancia punto-segmento/punto-rayo, hit-testing, normalización de
 * rectángulos, Fibonacci, estadísticas de medición/posición, modelo y
 * payloads de persistencia, tabla de herramientas, API defensiva y
 * comentarios con autor (SPEC §18.1: modelo, layout y anti-solape de chips,
 * API CRUD, autores de perfil, evento drawings:changed y persistencia real).
 */
'use strict';

const assert = require('assert');
const path = require('path');

/* Shim mínimo de localStorage para probar la persistencia real por perfil:
 * util.js guarda los dibujos como `iv.p.<perfil>.drawings.<símbolo>`. */
(function installMemoryStorage() {
  if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) return;
  const store = new Map();
  globalThis.localStorage = {
    get length() { return store.size; },
    key: function (i) {
      const keys = Array.from(store.keys());
      return i >= 0 && i < keys.length ? keys[i] : null;
    },
    getItem: function (k) { return store.has(String(k)) ? store.get(String(k)) : null; },
    setItem: function (k, v) { store.set(String(k), String(v)); },
    removeItem: function (k) { store.delete(String(k)); },
    clear: function () { store.clear(); }
  };
})();

require(path.join(__dirname, '..', 'js', 'util.js'));
require(path.join(__dirname, '..', 'js', 'drawings.js'));

const IV = globalThis.IV;
const D = IV && IV.Drawings;

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('  ok  ' + name);
}
function near(a, b, eps, msg) {
  const lim = eps === undefined ? 1e-9 : eps;
  assert.ok(Math.abs(a - b) <= lim, (msg || 'valor') + ': ' + a + ' ≉ ' + b);
}

/* ============================================================
 * 0. Carga del módulo y API
 * ============================================================ */
test('IV.Drawings expuesto con la API del SPEC §8', function () {
  assert.ok(D, 'IV.Drawings no existe');
  ['init', 'setTool', 'getTool', 'setStyle', 'getStyle', 'getSelected', 'select',
    'deleteSelected', 'deleteById', 'clearAll', 'setSymbol', 'refresh',
    'onToolChange', 'onChange', 'onSelectionChange', 'exportData', 'importData',
    'createComment', 'getComments', 'updateComment', 'deleteComment',
    'updatePoints', 'setNote', 'getNotes', 'syncPositionRays'
  ].forEach(function (fn) { assert.strictEqual(typeof D[fn], 'function', 'falta ' + fn); });
  assert.ok(Array.isArray(D.tools), 'tools no es array');
  assert.ok(D._test, 'no hay funciones puras para pruebas');
});

test('la tabla de herramientas coincide con el SPEC (12, ids, teclas, iconos)', function () {
  const expected = [
    ['cursor', 'V'], ['trendline', 'T'], ['ray', 'R'], ['hline', 'H'],
    ['vline', 'J'], ['rect', 'B'], ['fib', 'F'], ['text', 'X'],
    ['arrow', 'A'], ['measure', 'M'], ['position', 'P'], ['comment', 'C']
  ];
  assert.strictEqual(D.tools.length, expected.length);
  const keys = {};
  expected.forEach(function (pair, i) {
    const t = D.tools[i];
    assert.strictEqual(t.id, pair[0], 'id en posición ' + i);
    assert.strictEqual(t.key, pair[1], 'tecla de ' + pair[0]);
    assert.ok(typeof t.name === 'string' && t.name.length > 2, 'nombre de ' + pair[0]);
    assert.ok(typeof t.hint === 'string' && t.hint.length > 5, 'hint de ' + pair[0]);
    assert.ok(t.icon.indexOf('<svg') === 0 && t.icon.indexOf('currentColor') > 0, 'icono de ' + pair[0]);
    assert.ok(!keys[t.key], 'tecla duplicada ' + t.key);
    keys[t.key] = true;
  });
  assert.strictEqual(D._test.TOOL_POINTS.position, 3);
  assert.strictEqual(D._test.TOOL_POINTS.hline, 1);
  assert.strictEqual(D._test.TOOL_POINTS.trendline, 2);
  assert.strictEqual(D._test.TOOL_POINTS.comment, 1);
  assert.strictEqual(D._test.DRAW_TYPES.comment, 1);
});

test('herramienta comment: nombre, tecla C, un punto y bocadillo (SPEC §18.1)', function () {
  const tool = D.tools.filter(function (t) { return t.id === 'comment'; })[0];
  assert.ok(tool, 'falta la herramienta comment');
  assert.strictEqual(tool.name, 'Comentario');
  assert.strictEqual(tool.key, 'C');
  assert.strictEqual(tool.points, 1);
  assert.strictEqual(tool.hint, 'Haz clic en el gráfico para colocar un comentario');
  assert.ok(tool.icon.indexOf('<svg') === 0 && tool.icon.indexOf('currentColor') > 0);
});

/* ============================================================
 * 1. Distancia punto-segmento
 * ============================================================ */
test('distToSegment: punto sobre el segmento = 0', function () {
  near(D._test.distToSegment(5, 0, 0, 0, 10, 0), 0);
  near(D._test.distToSegment(0, 0, 0, 0, 10, 10), 0);
  near(D._test.distToSegment(10, 10, 0, 0, 10, 10), 0);
});

test('distToSegment: perpendicular, extremos y segmento degenerado', function () {
  near(D._test.distToSegment(5, 3, 0, 0, 10, 0), 3);       // proyección interior
  near(D._test.distToSegment(13, 0, 0, 0, 10, 0), 3);      // más allá del final
  near(D._test.distToSegment(-4, 0, 0, 0, 10, 0), 4);      // antes del inicio
  near(D._test.distToSegment(3, 4, 0, 0, 0, 0), 5);        // segmento degenerado
  near(D._test.distToSegment(5, 5, 0, 0, 10, 10), 0);
});

/* ============================================================
 * 2. Distancia punto-rayo
 * ============================================================ */
test('distToRay: se prolonga más allá del segundo punto', function () {
  near(D._test.distToRay(30, 0, 0, 0, 10, 0), 0);          // sobre la prolongación
  near(D._test.distToRay(30, 4, 0, 0, 10, 0), 4);          // paralelo a la prolongación
  near(D._test.distToRay(5, 3, 0, 0, 10, 0), 3);           // entre origen y segundo punto
});

test('distToRay: por detrás del origen y rayo degenerado', function () {
  near(D._test.distToRay(-5, 0, 0, 0, 10, 0), 5);          // detrás del origen
  near(D._test.distToRay(0, 0, 0, 0, 0, 0), 0);            // rayo degenerado
  near(D._test.distToRay(3, 4, 0, 0, 0, 0), 5);
});

/* ============================================================
 * 3. Normalización de rectángulos
 * ============================================================ */
test('normalizeRect: esquinas en cualquier orden', function () {
  const r = D._test.normalizeRect(10, 20, 0, 5);
  assert.deepStrictEqual(r, { x1: 0, y1: 5, x2: 10, y2: 20, w: 10, h: 15 });
  const r2 = D._test.normalizeRect(0, 5, 10, 20);
  assert.deepStrictEqual(r2, r);
  const r3 = D._test.normalizeRect(7, 7, 7, 7);
  assert.strictEqual(r3.w, 0);
  assert.strictEqual(r3.h, 0);
  const r4 = D._test.normalizeRect(-3, 4, 2, -1);
  assert.deepStrictEqual(r4, { x1: -3, y1: -1, x2: 2, y2: 4, w: 5, h: 5 });
});

/* ============================================================
 * 4. Hit-testing de figuras
 * ============================================================ */
const PLOT = { x: 0, y: 0, w: 100, h: 100 };

test('hitTest hline / vline', function () {
  const h = { type: 'hline', pts: [{ x: 50, y: 40 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(h, 20, 42, 6), true);
  assert.strictEqual(D._test.hitTest(h, 20, 60, 6), false);
  assert.strictEqual(D._test.hitTest(h, 120, 40, 6), false);

  const v = { type: 'vline', pts: [{ x: 30, y: 60 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(v, 32, 10, 6), true);
  assert.strictEqual(D._test.hitTest(v, 60, 10, 6), false);
});

test('hitTest trendline / flecha / medición (segmento finito)', function () {
  const seg = { type: 'trendline', pts: [{ x: 10, y: 10 }, { x: 90, y: 90 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(seg, 50, 52, 6), true);
  assert.strictEqual(D._test.hitTest(seg, 50, 80, 6), false);
  assert.strictEqual(D._test.hitTest(seg, 95, 95, 6), false); // fuera del segmento
  const arrow = { type: 'arrow', pts: [{ x: 10, y: 10 }, { x: 90, y: 90 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(arrow, 50, 52, 6), true);
  const measure = { type: 'measure', pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(measure, 50, 5, 6), true);
  assert.strictEqual(D._test.hitTest(measure, 50, 8, 6), false);
});

test('hitTest rayo (se prolonga)', function () {
  const ray = { type: 'ray', pts: [{ x: 10, y: 50 }, { x: 50, y: 50 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(ray, 90, 51, 6), true);
  assert.strictEqual(D._test.hitTest(ray, 90, 60, 6), false);
  assert.strictEqual(D._test.hitTest(ray, 2, 50, 6), false); // detrás del origen
});

test('hitTest rectángulo: interior y borde con tolerancia', function () {
  const rect = { type: 'rect', pts: [{ x: 20, y: 20 }, { x: 60, y: 60 }], plot: PLOT };
  assert.strictEqual(D._test.hitTest(rect, 40, 40, 6), true);   // dentro
  assert.strictEqual(D._test.hitTest(rect, 61, 40, 6), true);  // junto al borde
  assert.strictEqual(D._test.hitTest(rect, 90, 90, 6), false); // lejos
  assert.strictEqual(D._test.hitTest(rect, 5, 5, 6), false);
});

test('hitTest Fibonacci (niveles + diagonal)', function () {
  const fib = {
    type: 'fib',
    pts: [{ x: 20, y: 10 }, { x: 20, y: 90 }],
    plot: PLOT,
    levels: [10, 30, 50, 70, 90],
    x1: 20,
    x2: 100
  };
  assert.strictEqual(D._test.hitTest(fib, 70, 51, 4), true);
  assert.strictEqual(D._test.hitTest(fib, 70, 59, 4), false);
  assert.strictEqual(D._test.hitTest(fib, 10, 10, 4), false); // fuera del tramo x
});

test('hitTest texto (caja medida)', function () {
  const txt = { type: 'text', pts: [{ x: 10, y: 20 }], plot: PLOT, textW: 50, textH: 17 };
  assert.strictEqual(D._test.hitTest(txt, 20, 25, 4), true);
  assert.strictEqual(D._test.hitTest(txt, 70, 25, 4), false);
  assert.strictEqual(D._test.hitTest(txt, 20, 50, 4), false);
});

test('hitTest posición (3 puntos y zona de cajas)', function () {
  const pos = {
    type: 'position',
    pts: [{ x: 20, y: 50 }, { x: 20, y: 70 }, { x: 20, y: 20 }],
    plot: PLOT
  };
  assert.strictEqual(D._test.hitTest(pos, 60, 21, 5), true); // línea de objetivo
  assert.strictEqual(D._test.hitTest(pos, 60, 45, 5), true); // dentro de la caja
  assert.strictEqual(D._test.hitTest(pos, 5, 50, 5), false);  // a la izquierda del ancla
});

test('hitTest tolera figuras inválidas y puntos vacíos', function () {
  assert.strictEqual(D._test.hitTest(null, 0, 0, 5), false);
  assert.strictEqual(D._test.hitTest({ type: 'trendline', pts: [] }, 0, 0, 5), false);
  assert.strictEqual(D._test.hitTest({ type: 'rect', pts: [{ x: 1, y: 1 }] }, 1, 1, 5), false);
  assert.strictEqual(D._test.hitTest({ type: 'desconocido', pts: [{ x: 1, y: 1 }] }, 1, 1, 5), false);
});

test('hitHandle devuelve el índice del tirador más cercano', function () {
  const pts = [{ x: 10, y: 10 }, { x: 50, y: 50 }];
  assert.strictEqual(D._test.hitHandle(pts, 12, 12, 8), 0);
  assert.strictEqual(D._test.hitHandle(pts, 52, 48, 8), 1);
  assert.strictEqual(D._test.hitHandle(pts, 30, 30, 8), -1);
  assert.strictEqual(D._test.hitHandle(null, 0, 0, 8), -1);
});

/* ============================================================
 * 5. Fibonacci
 * ============================================================ */
test('FIB_LEVELS: 0, .236, .382, .5, .618, .786, 1', function () {
  const ratios = D._test.FIB_LEVELS.map(function (l) { return l.ratio; });
  assert.deepStrictEqual(ratios, [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
  const labels = D._test.FIB_LEVELS.map(function (l) { return l.label; });
  assert.deepStrictEqual(labels, ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1']);
});

test('fibPrice: nivel 0 en el segundo punto y 1 en el primero', function () {
  near(D._test.fibPrice(100, 200, 0), 200);       // 0 % retroceso = fin del impulso
  near(D._test.fibPrice(100, 200, 1), 100);       // 100 % retroceso = inicio
  near(D._test.fibPrice(100, 200, 0.5), 150);
  near(D._test.fibPrice(100, 200, 0.618), 138.2, 1e-6); // retroceso profundo del 61.8 %
  near(D._test.fibPrice(200, 100, 0), 100);       // funciona en ambos sentidos
});

test('fibSeries: 7 niveles ordenados con precio coherente', function () {
  const series = D._test.fibSeries(100, 200);
  assert.strictEqual(series.length, 7);
  near(series[0].price, 200);
  near(series[6].price, 100);
  for (let i = 1; i < series.length; i++) {
    assert.ok(series[i].price <= series[i - 1].price, 'serie debería descender');
  }
});

/* ============================================================
 * 6. Medición y posición
 * ============================================================ */
test('measureStats: Δ precio, Δ % y barras (alcista)', function () {
  const m = D._test.measureStats(100, 110, 5);
  near(m.delta, 10);
  near(m.pct, 10);
  assert.strictEqual(m.bars, 5);
  assert.strictEqual(m.up, true);
});

test('measureStats: bajista y precio inicial cero', function () {
  const m = D._test.measureStats(100, 90, 3);
  near(m.delta, -10);
  near(m.pct, -10);
  assert.strictEqual(m.up, false);
  const zero = D._test.measureStats(0, 5, 1);
  assert.strictEqual(zero.pct, 0); // evita división por cero
  assert.strictEqual(zero.up, true);
});

test('positionStats: largo, R:R y porcentajes', function () {
  const p = D._test.positionStats(100, 95, 110);
  assert.strictEqual(p.side, 'long');
  near(p.risk, 5);
  near(p.reward, 10);
  near(p.rr, 2);
  near(p.stopPct, -5);
  near(p.targetPct, 10);
});

test('positionStats: corto y stop = entrada (rr null)', function () {
  const short = D._test.positionStats(100, 105, 90);
  assert.strictEqual(short.side, 'short');
  near(short.rr, 2);
  near(short.stopPct, 5);
  near(short.targetPct, -10);
  const flat = D._test.positionStats(100, 100, 120);
  assert.strictEqual(flat.rr, null);
  assert.strictEqual(flat.risk, 0);
});

/* ============================================================
 * 7. Payloads de persistencia
 * ============================================================ */
const SAMPLE = [
  { id: 'a', type: 'trendline', points: [{ t: 1000.4, price: 100.123456789 }, { t: 2000.6, price: 200 }], color: '#26a69a', width: 3, style: 'dashed', created: 1, updated: 2 },
  { id: 'b', type: 'measure', points: [{ t: 1, price: 1 }, { t: 2, price: 2 }], ephemeral: true },
  { id: 'c', type: 'hline', points: [{ t: 10, price: 42.5 }] },
  { id: 'd', type: 'desconocido', points: [] },
  { id: 'e', type: 'rect', points: [{ t: 'x', price: 1 }, { t: 2, price: 3 }] },
  { id: 'f', type: 'rect', points: [{ t: 1, price: 1 }, { t: 2, price: 2 }, { t: 999, price: 999 }] }
];

test('serialize: descarta measure, tipos desconocidos y puntos inválidos', function () {
  const out = D._test.serialize(SAMPLE);
  assert.strictEqual(out.length, 3);
  const ids = out.map(function (d) { return d.id; });
  assert.deepStrictEqual(ids, ['a', 'c', 'f']);
  assert.ok(!out.some(function (d) { return d.type === 'measure'; }), 'measure no debe persistirse');
});

test('serialize: normaliza y conserva campos del modelo', function () {
  const out = D._test.serialize(SAMPLE);
  const a = out[0];
  assert.strictEqual(a.type, 'trendline');
  assert.strictEqual(a.color, '#26a69a');
  assert.strictEqual(a.width, 3);
  assert.strictEqual(a.style, 'dashed');
  assert.strictEqual(a.created, 1);
  assert.strictEqual(a.updated, 2);
  assert.strictEqual(a.points[0].t, 1000);       // t redondeado a segundos
  near(a.points[0].price, 100.12345679, 1e-8);   // precio con 8 decimales
  assert.strictEqual(a.points[1].t, 2001);

  const c = out[1];
  assert.strictEqual(c.color, '#2962ff');        // estilo por defecto
  assert.strictEqual(c.width, 2);
  assert.strictEqual(c.style, 'solid');

  const f = out[2];
  assert.strictEqual(f.points.length, 2);        // recorta los puntos sobrantes
  assert.strictEqual(f.points[0].t, 1);
  assert.strictEqual(f.points[1].t, 2);
});

test('cleanDrawing rechaza puntos/campos inválidos y valida nº de puntos', function () {
  assert.strictEqual(D._test.cleanDrawing(null), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'trendline', points: [] }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'trendline', points: [{ t: 1, price: 1 }] }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'position', points: [{ t: 1, price: 1 }, { t: 2, price: 2 }] }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'hline', points: [{ t: NaN, price: 1 }] }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'hline', points: [{ t: 1, price: Infinity }] }), null);
  const ok = D._test.cleanDrawing({ type: 'position', points: [{ t: 1, price: 1 }, { t: 2, price: 2 }, { t: 3, price: 3 }] });
  assert.ok(ok && ok.points.length === 3);
  assert.ok(typeof ok.id === 'string' && ok.id.length > 3); // genera id si falta
});

test('cleanDrawing: texto vacío se descarta y texto válido se conserva', function () {
  assert.strictEqual(D._test.cleanDrawing({ type: 'text', points: [{ t: 1, price: 2 }], text: '   ' }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'text', points: [{ t: 1, price: 2 }] }), null);
  const ok = D._test.cleanDrawing({ type: 'text', points: [{ t: 1, price: 2 }], text: 'Soporte clave' });
  assert.strictEqual(ok.text, 'Soporte clave');
});

test('serialize tolera listas inválidas', function () {
  assert.deepStrictEqual(D._test.serialize(null), []);
  assert.deepStrictEqual(D._test.serialize(undefined), []);
  assert.deepStrictEqual(D._test.serialize('nada'), []);
  assert.deepStrictEqual(D._test.serialize([]), []);
});

test('deserialize: array, {drawings}, {data:{drawings}} y basura', function () {
  assert.strictEqual(D._test.deserialize(SAMPLE).length, 3);
  assert.strictEqual(D._test.deserialize({ drawings: SAMPLE }).length, 3);
  assert.strictEqual(D._test.deserialize({ data: { drawings: SAMPLE } }).length, 3);
  assert.deepStrictEqual(D._test.deserialize(null), []);
  assert.deepStrictEqual(D._test.deserialize('texto'), []);
  assert.deepStrictEqual(D._test.deserialize({ foo: 1 }), []);
});

test('ida y vuelta de persistencia es estable', function () {
  const once = D._test.serialize(SAMPLE);
  const twice = D._test.serialize(D._test.deserialize(once));
  assert.deepStrictEqual(twice, once);
  const three = D._test.serialize(D._test.deserialize({ version: 1, drawings: once }));
  assert.deepStrictEqual(three, once);
});

/* ============================================================
 * 8. API defensiva y estado sin chart (sin DOM)
 * ============================================================ */
test('init sin chart / sin layers devuelve false sin excepciones', function () {
  assert.strictEqual(D.init({}), false);
  assert.strictEqual(D.init({ chart: {} }), false);
  assert.strictEqual(D.init(), false);
});

test('estado inicial y estilos por defecto', function () {
  assert.strictEqual(D.getTool(), 'cursor');
  const st = D.getStyle();
  assert.deepStrictEqual(st, { color: '#2962ff', width: 2, style: 'solid' });
  assert.strictEqual(D.getSelected(), null);
});

test('setStyle valida color/ancho/estilo y no lanza sin chart', function () {
  const st = D.setStyle({ color: '#ef5350', width: 99, style: 'raro' });
  assert.strictEqual(st.color, '#ef5350');
  assert.strictEqual(st.width, 3);         // se limita al máximo de la barra
  assert.strictEqual(st.style, 'solid');   // estilo inválido => solid
  D.setStyle({ width: 0, style: 'dotted' });
  const st2 = D.getStyle();
  assert.strictEqual(st2.width, 1);
  assert.strictEqual(st2.style, 'dotted');
  D.setStyle({ color: '#2962ff', width: 2, style: 'solid' });
});

test('callbacks onToolChange/onChange/onSelectionChange devuelven off', function () {
  let tools = 0;
  let sels = 0;
  const offTool = D.onToolChange(function () { tools++; });
  const offSel = D.onSelectionChange(function () { sels++; });
  assert.ok(tools >= 1, 'onToolChange debería notificar el estado actual');
  assert.ok(sels >= 1, 'onSelectionChange debería notificar el estado actual');
  const toolId = D.setTool('rect');
  assert.strictEqual(toolId, 'rect');
  D.setTool('cursor');
  offTool();
  offSel();
  const before = tools;
  D.setTool('rect');
  D.setTool('cursor');
  assert.strictEqual(tools, before, 'el callback no debe recibir eventos tras off()');
  assert.strictEqual(D.getTool(), 'cursor');
});

test('setTool con id desconocido cae a cursor', function () {
  D.setTool('inexistente');
  assert.strictEqual(D.getTool(), 'cursor');
});

test('setSymbol y exportData funcionan sin localStorage (fallback)', function () {
  D.setSymbol('TESTUSDT');
  const exp = D.exportData();
  assert.strictEqual(exp.symbolId, 'TESTUSDT');
  assert.ok(Array.isArray(exp.drawings));
  assert.strictEqual(exp.drawings.length, 0);
  assert.strictEqual(exp.version, 1);
});

test('importData: entradas inválidas devuelven 0 sin excepciones', function () {
  assert.strictEqual(D.importData(null), 0);
  assert.strictEqual(D.importData({ foo: 1 }), 0);
  assert.strictEqual(D.importData([]), 0);
});

test('importData: importa dibujos válidos y los expone en exportData', function () {
  const n = D.importData([
    { type: 'hline', points: [{ t: 100, price: 50 }], color: '#f5a623' },
    { type: 'measure', points: [{ t: 1, price: 1 }, { t: 2, price: 2 }] },
    { type: 'text', points: [{ t: 100, price: 60 }], text: 'Ojo aquí' }
  ]);
  assert.strictEqual(n, 2); // measure se descarta
  const exp = D.exportData();
  assert.strictEqual(exp.drawings.length, 2);
  assert.strictEqual(exp.drawings[0].type, 'hline');
  assert.strictEqual(exp.drawings[0].color, '#f5a623');
  assert.strictEqual(exp.drawings[1].text, 'Ojo aquí');
});

test('deleteById/deleteSelected funcionan sin canvas', function () {
  // Se limpia importando un dataset vacío por la API interna: dejamos el estado
  // con dibujos y comprobamos que deleteById funciona sin canvas.
  const exp = D.exportData();
  assert.ok(exp.drawings.length >= 1);
  const id = exp.drawings[0].id;
  assert.strictEqual(D.deleteById(id), true);
  assert.strictEqual(D.deleteById('no-existe'), false);
  assert.strictEqual(D.getSelected(), null);
});

/* ============================================================
 * 9. Contraste WCAG de colores (fix: el azul por defecto no se blanquea)
 * ============================================================ */
const DARK_BG = '#0b0e15';      // --chart-bg del tema oscuro (css/app.css)
const DARK_TEXT = '#9099ad';    // --chart-text del tema oscuro
const LIGHT_BG = '#ffffff';     // --chart-bg del tema claro
const LIGHT_TEXT = '#6d7688';   // --chart-text del tema claro

test('contraste WCAG: el azul por defecto se conserva en tema oscuro', function () {
  assert.strictEqual(D._test.ensureLegible('#2962ff', DARK_BG, DARK_TEXT), '#2962ff');
  const ratio = D._test.contrastRatio(D._test.parseHexColor('#2962ff'), D._test.parseHexColor(DARK_BG));
  assert.ok(ratio >= 3.5, 'ratio de contraste azul/oscuro inesperadamente bajo: ' + ratio);
  // Regresión del bug: la heurística antigua (|ΔL| < 0.16) sí lo blanqueaba.
  const lumColor = D._test.luminance(D._test.parseHexColor('#2962ff'));
  const lumBg = D._test.luminance(D._test.parseHexColor(DARK_BG));
  assert.ok(Math.abs(lumColor - lumBg) < 0.16, 'la diferencia de luminancia era < 0.16 (caso del bug)');
});

test('contraste WCAG: toda la paleta por defecto se conserva en tema oscuro', function () {
  D._test.PALETTE.forEach(function (color) {
    assert.strictEqual(D._test.ensureLegible(color, DARK_BG, DARK_TEXT), color, color + ' no debería sustituirse');
    const ratio = D._test.contrastRatio(D._test.parseHexColor(color), D._test.parseHexColor(DARK_BG));
    assert.ok(ratio >= 2.5, color + ' ratio ' + ratio);
  });
});

test('contraste WCAG: blanco sobre tema claro se sustituye por el texto', function () {
  assert.strictEqual(D._test.ensureLegible('#ffffff', LIGHT_BG, LIGHT_TEXT), LIGHT_TEXT);
  const ratio = D._test.contrastRatio(D._test.parseHexColor('#ffffff'), D._test.parseHexColor(LIGHT_BG));
  assert.ok(ratio < 2.5, 'blanco sobre blanco debería dar ratio < 2.5, es ' + ratio);
  // Azul, verde, rojo y magenta sí superan 2.5 sobre blanco: se mantienen.
  ['#2962ff', '#26a69a', '#ef5350', '#e040fb'].forEach(function (c) {
    assert.strictEqual(D._test.ensureLegible(c, LIGHT_BG, LIGHT_TEXT), c, c + ' debería conservarse en claro');
  });
  // El naranja #f5a623 no alcanza 2.5 sobre blanco: se corrige.
  const orange = D._test.ensureLegible('#f5a623', LIGHT_BG, LIGHT_TEXT);
  assert.strictEqual(orange, LIGHT_TEXT);
  assert.ok(D._test.contrastRatio(D._test.parseHexColor('#f5a623'), D._test.parseHexColor(LIGHT_BG)) < 2.5);
});

test('contraste WCAG: el umbral es 2.5 y los colores no-hex no se alteran', function () {
  assert.strictEqual(D._test.MIN_CONTRAST, 2.5);
  assert.strictEqual(D._test.ensureLegible('rgba(0,0,0,0.5)', LIGHT_BG, LIGHT_TEXT), 'rgba(0,0,0,0.5)');
  assert.strictEqual(D._test.ensureLegible('#12345', LIGHT_BG, LIGHT_TEXT), '#12345');
  assert.strictEqual(D._test.ensureLegible('#123', LIGHT_BG, LIGHT_TEXT), '#123'); // hex corto oscuro: se conserva
});

/* ============================================================
 * 10. Comentarios con autor (SPEC §18.1)
 * ============================================================ */
test('cleanDrawing acepta comentarios y sanea texto/autor', function () {
  const d = D._test.cleanDrawing({
    type: 'comment',
    points: [{ t: 1500.7, price: 123.456789123 }],
    text: '  Hola\nmundo  ',
    author: '  Ana   Pérez '
  });
  assert.ok(d, 'debería aceptar un comentario con texto');
  assert.strictEqual(d.type, 'comment');
  assert.strictEqual(d.text, 'Hola\nmundo');
  assert.strictEqual(d.author, 'Ana Pérez');
  assert.strictEqual(d.points[0].t, 1501);
  assert.ok(Math.abs(d.points[0].price - 123.45678912) < 1e-8);
  assert.strictEqual(d.color, '#2962ff');
  assert.strictEqual(d.width, 2);
  assert.strictEqual(d.style, 'solid');
  assert.strictEqual(typeof d.created, 'number');
  assert.strictEqual(typeof d.updated, 'number');
  // Sin autor no se atribuye al perfil activo al importar.
  const noAuthor = D._test.cleanDrawing({ type: 'comment', points: [{ t: 1, price: 2 }], text: 'hola' });
  assert.strictEqual(noAuthor.author, 'Invitado');
});

test('cleanDrawing rechaza comentarios sin texto o sin punto', function () {
  assert.strictEqual(D._test.cleanDrawing({ type: 'comment', points: [{ t: 1, price: 2 }], text: '   ' }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'comment', points: [{ t: 1, price: 2 }] }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'comment', points: [], text: 'x' }), null);
  assert.strictEqual(D._test.cleanDrawing({ type: 'comment', points: [{ t: NaN, price: 2 }], text: 'x' }), null);
});

test('serialize/deserialize conservan comentarios y su autor', function () {
  const payload = [
    { id: 'c1', type: 'comment', points: [{ t: 10, price: 20 }], text: 'Ojo', author: 'Ana', created: 5, updated: 6 },
    { id: 'h1', type: 'hline', points: [{ t: 10, price: 20 }] },
    { id: 'c2', type: 'comment', points: [{ t: 11, price: 21 }], text: '   ' }
  ];
  const out = D._test.serialize(payload);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].type, 'comment');
  assert.strictEqual(out[0].text, 'Ojo');
  assert.strictEqual(out[0].author, 'Ana');
  assert.strictEqual(out[0].created, 5);
  assert.strictEqual(out[0].updated, 6);
  const back = D._test.deserialize(D._test.serialize(out));
  assert.deepStrictEqual(back, out);
});

test('wrapCommentLines: máx. 2 líneas, ancho 240 px y elipsis', function () {
  const measure = function (s) { return String(s).length * 7; };
  const short = D._test.wrapCommentLines('Soporte clave', 240, 2, measure);
  assert.deepStrictEqual(short.lines, ['Soporte clave']);
  assert.strictEqual(short.truncated, false);

  const longText = 'Esta es una frase muy larga que no cabe en dos líneas de doscientos cuarenta ' +
    'píxeles y debe recortarse con puntos suspensivos al final';
  const long = D._test.wrapCommentLines(longText, 240, 2, measure);
  assert.strictEqual(long.lines.length, 2);
  assert.ok(long.truncated, 'debería marcar truncado');
  long.lines.forEach(function (l) { assert.ok(measure(l) <= 240, 'línea demasiado ancha: ' + l); });
  assert.ok(/…$/.test(long.lines[1]), 'la última línea debería terminar en …: ' + long.lines[1]);

  // Saltos de línea explícitos: se respetan y se limita a 2 líneas.
  const multi = D._test.wrapCommentLines('uno\ndos\ntres', 240, 2, measure);
  assert.strictEqual(multi.lines.length, 2);
  assert.strictEqual(multi.lines[0], 'uno');
  assert.strictEqual(multi.lines[1], 'dos…');
  assert.ok(multi.truncated);

  // Texto vacío no revienta.
  const empty = D._test.wrapCommentLines('', 240, 2, measure);
  assert.strictEqual(empty.lines.length, 1);
  assert.strictEqual(empty.truncated, false);

  // Palabra más ancha que el chip: se parte por caracteres sin superar el ancho.
  const huge = D._test.wrapCommentLines('x'.repeat(100), 70, 2, measure);
  huge.lines.forEach(function (l) { assert.ok(measure(l) <= 70, 'línea demasiado ancha: ' + l); });
});

test('commentLayout: chip a la derecha del pin y recortado al plot', function () {
  const plot = { x: 0, y: 0, w: 400, h: 200 };
  const box = D._test.commentLayout(100, 100, 90, 120, 2, plot);
  assert.ok(box.w >= 120, 'el chip debe caber el texto');
  assert.ok(box.h > 0);
  assert.ok(box.x > 100, 'el chip debe ir a la derecha si cabe');
  assert.ok(box.y <= 100 && box.y + box.h >= 100, 'el chip debe centrarse verticalmente');
  assert.ok(box.x + box.w <= plot.x + plot.w, 'no debe salirse del plot por la derecha');

  // Cerca del borde derecho se voltea a la izquierda del pin.
  const flipped = D._test.commentLayout(380, 100, 90, 120, 2, plot);
  assert.ok(flipped.x + flipped.w <= 380, 'debería voltear a la izquierda del pin');
  assert.ok(flipped.x >= plot.x);

  // Cerca de los bordes verticales se mantiene dentro del plot.
  const top = D._test.commentLayout(200, 2, 90, 120, 2, plot);
  assert.ok(top.y >= plot.y);
  const bottom = D._test.commentLayout(200, 198, 90, 120, 2, plot);
  assert.ok(bottom.y + bottom.h <= plot.y + plot.h);
});

test('resolveCommentOverlaps: chips sin solape no se desplazan', function () {
  const plot = { x: 0, y: 0, w: 400, h: 300 };
  const boxes = [
    { x: 20, y: 40, w: 120, h: 45 },
    { x: 200, y: 40, w: 120, h: 45 },   // no solapa horizontalmente
    { x: 20, y: 200, w: 120, h: 45 }    // no solapa verticalmente
  ];
  const out = D._test.resolveCommentOverlaps(boxes, { plot: plot });
  assert.strictEqual(out.length, 3);
  out.forEach(function (b, i) {
    assert.strictEqual(b.x, boxes[i].x);
    assert.strictEqual(b.y, boxes[i].y);
    assert.strictEqual(b.w, boxes[i].w);
    assert.strictEqual(b.h, boxes[i].h);
  });
  // Idempotente: resolver lo ya resuelto no mueve nada.
  const again = D._test.resolveCommentOverlaps(out, { plot: plot });
  assert.deepStrictEqual(again, out);
});

test('resolveCommentOverlaps: el chip que colisiona se desplaza en vertical', function () {
  const plot = { x: 0, y: 0, w: 400, h: 300 };
  const a = { x: 40, y: 100, w: 140, h: 45 };
  const b = { x: 40, y: 120, w: 140, h: 45 }; // solapa con a
  const out = D._test.resolveCommentOverlaps([a, b], { plot: plot });
  assert.strictEqual(out[0].y, a.y, 'el primero conserva su posición');
  assert.notStrictEqual(out[1].y, b.y, 'el segundo debe desplazarse');
  // Sin solape y dentro del plot.
  assert.ok(out[1].y >= plot.y + 3 && out[1].y + out[1].h <= plot.y + plot.h - 3,
    'chip fuera del plot: ' + JSON.stringify(out[1]));
  assert.ok(!(out[1].y < out[0].y + out[0].h && out[1].y + out[1].h > out[0].y),
    'los chips no deben solaparse: ' + JSON.stringify(out));
  // Solo se mueve la Y: x/ancho/alto intactos.
  assert.strictEqual(out[1].x, b.x);
  assert.strictEqual(out[1].w, b.w);
  assert.strictEqual(out[1].h, b.h);
  assert.ok(Math.abs(out[1].y - b.y) <= D._test.COMMENT_MAX_SHIFT,
    'el desplazamiento debe estar limitado');
});

test('resolveCommentOverlaps: respeta el plot y el máximo de desplazamiento', function () {
  const plot = { x: 0, y: 30, w: 300, h: 120 };
  const boxes = [];
  for (let i = 0; i < 5; i++) boxes.push({ x: 10, y: 80, w: 120, h: 40 });
  const out = D._test.resolveCommentOverlaps(boxes, { plot: plot, step: 8, maxShift: 40 });
  assert.strictEqual(out.length, 5);
  out.forEach(function (b, i) {
    assert.ok(b.y >= plot.y, 'y fuera del plot por arriba: ' + b.y);
    assert.ok(b.y + b.h <= plot.y + plot.h, 'chip fuera del plot por abajo: ' + (b.y + b.h));
    assert.ok(Math.abs(b.y - boxes[i].y) <= 40 + 1e-6,
      'desplazamiento > maxShift: ' + Math.abs(b.y - boxes[i].y));
  });
  // Con maxShift insuficiente para separarlos, tampoco debe desbordar el plot.
  const tiny = D._test.resolveCommentOverlaps(boxes, { plot: plot, maxShift: 6 });
  tiny.forEach(function (b) {
    assert.ok(b.y >= plot.y && b.y + b.h <= plot.y + plot.h);
  });
  // Un único chip nunca se desplaza.
  const one = D._test.resolveCommentOverlaps([{ x: 10, y: 50, w: 100, h: 40 }], { plot: plot });
  assert.strictEqual(one[0].y, 50);
});

test('commentHeaderText: "Autor · fecha relativa"', function () {
  const now = Date.now();
  const text = D._test.commentHeaderText({ author: 'Ana', created: now - 5000 });
  assert.strictEqual(text.indexOf('Ana · '), 0, text);
  assert.ok(/hace/.test(text), text);
  const noAuthor = D._test.commentHeaderText({ created: now });
  assert.strictEqual(noAuthor.indexOf('Invitado · '), 0, noAuthor);
  const noDate = D._test.commentHeaderText({ author: 'Bea' });
  assert.strictEqual(noDate.indexOf('Bea · '), 0, noDate);
});

test('hitTest comentario: pin y chip seleccionables', function () {
  const shape = {
    type: 'comment',
    pts: [{ x: 50, y: 50 }],
    plot: PLOT,
    commentBox: { x: 62, y: 30, w: 30, h: 40 }
  };
  assert.strictEqual(D._test.hitTest(shape, 50, 50, 4), true);   // pin
  assert.strictEqual(D._test.hitTest(shape, 55, 54, 4), true);   // borde del pin
  assert.strictEqual(D._test.hitTest(shape, 75, 45, 4), true);   // chip
  assert.strictEqual(D._test.hitTest(shape, 50, 120, 4), false); // lejos
  assert.strictEqual(D._test.hitTest({ type: 'comment', pts: [{ x: 50, y: 50 }], plot: PLOT }, 50, 50, 4), true);
});

test('API de comentarios: create/get/update/delete', function () {
  D.setSymbol('CMTUSDT');
  assert.deepStrictEqual(D.getComments(), []);

  const author = IV.util.profiles.currentName();
  const c = D.createComment({ t: 1500.7, price: 123.456, text: '  Hola\nmundo  ' });
  assert.ok(c, 'createComment debería devolver el dibujo');
  assert.strictEqual(c.type, 'comment');
  assert.strictEqual(c.text, 'Hola\nmundo');
  assert.strictEqual(c.author, author, 'el autor debe ser el del perfil activo');
  assert.strictEqual(c.points[0].t, 1501);
  assert.ok(Math.abs(c.points[0].price - 123.456) < 1e-9);
  assert.strictEqual(typeof c.created, 'number');
  assert.strictEqual(typeof c.updated, 'number');

  const list = D.getComments();
  assert.strictEqual(list.length, 1);
  ['id', 't', 'price', 'text', 'author', 'created', 'updated'].forEach(function (k) {
    assert.ok(Object.prototype.hasOwnProperty.call(list[0], k), 'getComments sin campo ' + k);
  });
  assert.strictEqual(list[0].t, 1501);
  assert.strictEqual(list[0].price, 123.456);

  // Texto vacío/cancelado o sin punto no crea nada.
  assert.strictEqual(D.createComment({ t: 1, price: 2, text: '   ' }), null);
  assert.strictEqual(D.createComment({ t: 1, price: 2 }), null);
  assert.strictEqual(D.createComment({ text: 'sin punto' }), null);
  assert.strictEqual(D.getComments().length, 1);

  // Autor explícito se respeta (normalizado).
  const other = D.createComment({ t: 2000, price: 100, text: 'Otro autor', author: '  Bea ' });
  assert.strictEqual(other.author, 'Bea');

  // updateComment actualiza texto/autor y conserva el modelo.
  assert.strictEqual(D.updateComment(c.id, { text: 'Editado', author: 'Carla' }), true);
  let updated = D.getComments().filter(function (x) { return x.id === c.id; })[0];
  assert.strictEqual(updated.text, 'Editado');
  assert.strictEqual(updated.author, 'Carla');
  assert.ok(updated.updated >= updated.created);

  // Sigue siendo un dibujo normal para el resto de la API.
  D.select(c.id);
  assert.ok(D.getSelected() && D.getSelected().id === c.id);
  assert.strictEqual(D.getSelected().type, 'comment');

  // Ediciones inválidas no tocan el texto.
  assert.strictEqual(D.updateComment(c.id, { text: '  ' }), false);
  assert.strictEqual(D.updateComment('no-existe', { text: 'x' }), false);
  assert.strictEqual(D.updateComment(c.id, {}), false);
  updated = D.getComments().filter(function (x) { return x.id === c.id; })[0];
  assert.strictEqual(updated.text, 'Editado');

  // deleteComment solo borra comentarios.
  assert.strictEqual(D.deleteComment(other.id), true);
  assert.strictEqual(D.deleteComment(other.id), false);
  assert.strictEqual(D.getComments().length, 1);
});

test('drawings:changed se emite en alta, edición, baja y persistencia', function () {
  D.setSymbol('EVTUSDT');
  const events = [];
  const off = IV.util.bus.on('drawings:changed', function (p) { events.push(p); });
  try {
    const c = D.createComment({ t: 10, price: 20, text: 'Evento' });
    assert.ok(c);
    assert.ok(events.length >= 1, 'sin evento en el alta');
    const afterCreate = events.length;
    assert.strictEqual(events[events.length - 1].symbolId, 'EVTUSDT');
    assert.strictEqual(events[events.length - 1].count, 1);

    D.updateComment(c.id, { text: 'Evento 2' });
    assert.ok(events.length > afterCreate, 'sin evento en la edición');

    D.deleteComment(c.id);
    assert.strictEqual(events.length, afterCreate + 2);
    assert.strictEqual(events[events.length - 1].count, 0);

    // Persistencia: save() con cambios pendientes también avisa.
    const d2 = D.createComment({ t: 11, price: 21, text: 'Persistir evento' });
    assert.ok(d2);
    const beforeSave = events.length;
    assert.strictEqual(D.save(), true);
    assert.ok(events.length > beforeSave, 'sin evento al persistir');
  } finally {
    off();
  }
});

test('persistencia: el comentario sobrevive al cambiar de símbolo', function () {
  D.setSymbol('PERSISTTEST');
  assert.deepStrictEqual(D.getComments(), []);
  const c = D.createComment({ t: 111, price: 222, text: 'Persistente', author: 'Ana' });
  assert.ok(c);
  assert.strictEqual(D.save(), true);

  D.setSymbol('OTROSD');
  assert.deepStrictEqual(D.getComments(), []);
  D.setSymbol('PERSISTTEST');
  const list = D.getComments();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].text, 'Persistente');
  assert.strictEqual(list[0].author, 'Ana');
  // No se mezclan datos entre símbolos.
  assert.strictEqual(D.getComments('OTROSD').length, 0);
  assert.strictEqual(D.getComments('PERSISTTEST').length, 1);

  // exportData incluye el comentario con su autor.
  const exp = D.exportData();
  const dump = exp.drawings.filter(function (d) { return d.type === 'comment'; })[0];
  assert.ok(dump, 'exportData debería incluir el comentario');
  assert.strictEqual(dump.author, 'Ana');
  assert.strictEqual(dump.text, 'Persistente');

  // importData conserva comentarios junto al resto de dibujos.
  const n = D.importData([
    { type: 'comment', points: [{ t: 5, price: 6 }], text: 'Importado', author: 'Bea' },
    { type: 'hline', points: [{ t: 5, price: 6 }] }
  ]);
  assert.strictEqual(n, 2);
  const imported = D.getComments();
  assert.strictEqual(imported.length, 1);
  assert.strictEqual(imported[0].text, 'Importado');
  assert.strictEqual(imported[0].author, 'Bea');
  assert.strictEqual(D.exportData().drawings.length, 2);

  // Supr/selección funcionan igual con comentarios.
  D.select(imported[0].id);
  assert.strictEqual(D.deleteSelected(), true);
  assert.deepStrictEqual(D.getComments(), []);
});

/* ============================================================
 * 11. Coordenadas exactas y notas asociadas (SPEC §21)
 * ============================================================ */
test('herramienta ray: hint de coordenadas exactas (SPEC §21.1)', function () {
  const tool = D.tools.filter(function (t) { return t.id === 'ray'; })[0];
  assert.ok(tool);
  assert.strictEqual(tool.hint,
    'Haz clic en el origen; se extiende a la derecha. Edita sus coordenadas exactas desde la barra de selección.');
});

test('cleanDrawing/serialize conservan la nota asociada al dibujo', function () {
  const d = D._test.cleanDrawing({
    type: 'ray',
    points: [{ t: 1, price: 2 }, { t: 3, price: 4 }],
    note: { text: ' hola\nmundo ', author: ' Ana ', createdAt: 5, updatedAt: 6 }
  });
  assert.ok(d && d.note, 'debería conservar la nota');
  assert.strictEqual(d.note.text, 'hola\nmundo');
  assert.strictEqual(d.note.author, 'Ana');
  assert.strictEqual(d.note.createdAt, 5);
  assert.strictEqual(d.note.updatedAt, 6);
  const back = D._test.deserialize(D._test.serialize([d]));
  assert.deepStrictEqual(back[0].note, d.note);
  // Nota vacía/inválida se descarta.
  const no = D._test.cleanDrawing({ type: 'hline', points: [{ t: 1, price: 2 }], note: { text: '   ' } });
  assert.ok(no && !no.note);
});

test('updatePoints: rayo, hline y vline con coordenadas exactas y estilos', function () {
  D.setSymbol('UPDTEST');
  D.importData([
    { id: 'ray1', type: 'ray', points: [{ t: 1000, price: 100 }, { t: 2000, price: 110 }], color: '#26a69a', width: 3, style: 'dashed' },
    { id: 'hline1', type: 'hline', points: [{ t: 1500, price: 50 }], color: '#ef5350' },
    { id: 'vline1', type: 'vline', points: [{ t: 1200, price: 60 }] }
  ]);
  const before = D.getDrawings().filter(function (d) { return d.id === 'ray1'; })[0];
  assert.strictEqual(D.updatePoints('ray1', [
    { t: 3000.6, price: 120.123456789 },
    { t: 4000.2, price: 130.987654321 }
  ]), true);
  const list = D.getDrawings();
  const ray = list.filter(function (d) { return d.id === 'ray1'; })[0];
  assert.strictEqual(ray.points[0].t, 3001);
  assert.strictEqual(ray.points[1].t, 4000);
  assert.ok(Math.abs(ray.points[0].price - 120.12345679) < 1e-8);
  assert.ok(Math.abs(ray.points[1].price - 130.98765432) < 1e-8);
  assert.ok(ray.updated >= before.updated);
  assert.strictEqual(ray.color, '#26a69a');
  assert.strictEqual(ray.width, 3);
  assert.strictEqual(ray.style, 'dashed');

  // hline: solo precio; conserva t.
  assert.strictEqual(D.updatePoints('hline1', [{ price: 77.5 }]), true);
  const hl = D.getDrawings().filter(function (d) { return d.id === 'hline1'; })[0];
  assert.strictEqual(hl.points[0].price, 77.5);
  assert.strictEqual(hl.points[0].t, 1500);

  // vline: solo t; conserva price.
  assert.strictEqual(D.updatePoints('vline1', [{ t: 1900.4 }]), true);
  const vl = D.getDrawings().filter(function (d) { return d.id === 'vline1'; })[0];
  assert.strictEqual(vl.points[0].t, 1900);
  assert.strictEqual(vl.points[0].price, 60);
});

test('updatePoints: rechaza tamaños, NaN e ids inexistentes sin tocar el dibujo', function () {
  const before = D.getDrawings();
  const rayPts = [{ t: 1, price: 2 }, { t: 3, price: 4 }];
  assert.strictEqual(D.updatePoints('ray1', [rayPts[0]]), false);
  assert.strictEqual(D.updatePoints('ray1', []), false);
  assert.strictEqual(D.updatePoints('ray1', null), false);
  assert.strictEqual(D.updatePoints('ray1', 'x'), false);
  assert.strictEqual(D.updatePoints('ray1', [{ t: NaN, price: 2 }, rayPts[1]]), false);
  assert.strictEqual(D.updatePoints('ray1', [rayPts[0], { t: 3, price: Infinity }]), false);
  assert.strictEqual(D.updatePoints('ray1', [{ t: '3', price: 2 }, rayPts[1]]), false);
  assert.strictEqual(D.updatePoints('nope', rayPts), false);
  assert.strictEqual(D.updatePoints('hline1', [{ price: NaN }]), false);
  assert.strictEqual(D.updatePoints('vline1', [{ t: NaN }]), false);
  assert.deepStrictEqual(D.getDrawings(), before);
});

test('updatePoints emite drawings:changed y persiste', function () {
  const events = [];
  const off = IV.util.bus.on('drawings:changed', function (p) { events.push(p); });
  try {
    assert.strictEqual(D.updatePoints('ray1', [{ t: 10, price: 20 }, { t: 30, price: 40 }]), true);
    assert.ok(events.length >= 1, 'sin evento al actualizar puntos');
    assert.strictEqual(events[events.length - 1].symbolId, 'UPDTEST');
    assert.strictEqual(typeof events[events.length - 1].count, 'number');
  } finally { off(); }
  assert.strictEqual(D.save(), true);
  D.setSymbol('OTROUPD');
  D.setSymbol('UPDTEST');
  const ray = D.getDrawings().filter(function (d) { return d.id === 'ray1'; })[0];
  assert.ok(ray, 'el rayo debería persistir');
  assert.strictEqual(ray.points[0].t, 10);
  assert.strictEqual(ray.points[1].price, 40);
});

test('setNote: alta, edición, autor, vacío e id inválido', function () {
  D.setSymbol('NOTETEST');
  D.importData([
    { id: 'ray2', type: 'ray', points: [{ t: 1000, price: 100 }, { t: 2000, price: 110 }] },
    { id: 'rect5', type: 'rect', points: [{ t: 1100, price: 90 }, { t: 1900, price: 120 }] }
  ]);
  const author = IV.util.profiles.currentName();
  assert.strictEqual(D.setNote('ray2', '  Nota con\nsalto  '), true);
  let ray = D.getDrawings().filter(function (d) { return d.id === 'ray2'; })[0];
  assert.ok(ray.note, 'debería crear la nota');
  assert.strictEqual(ray.note.text, 'Nota con\nsalto');
  assert.strictEqual(ray.note.author, author);
  assert.strictEqual(typeof ray.note.createdAt, 'number');
  assert.strictEqual(typeof ray.note.updatedAt, 'number');
  const createdAt = ray.note.createdAt;

  assert.strictEqual(D.setNote('ray2', 'Nota editada'), true);
  ray = D.getDrawings().filter(function (d) { return d.id === 'ray2'; })[0];
  assert.strictEqual(ray.note.text, 'Nota editada');
  assert.strictEqual(ray.note.createdAt, createdAt, 'createdAt se conserva al editar');
  assert.ok(ray.note.updatedAt >= createdAt);

  // Texto vacío elimina la nota; hacerlo de nuevo no falla.
  assert.strictEqual(D.setNote('ray2', '   '), true);
  ray = D.getDrawings().filter(function (d) { return d.id === 'ray2'; })[0];
  assert.ok(!ray.note, 'la nota debería eliminarse');
  assert.strictEqual(D.setNote('ray2', ''), true);

  // Id inexistente -> false.
  assert.strictEqual(D.setNote('no-existe', 'x'), false);

  // También en rectángulos y persiste.
  assert.strictEqual(D.setNote('rect5', 'Nota en rect'), true);
  assert.strictEqual(D.save(), true);
  D.setSymbol('OTRONOTE');
  D.setSymbol('NOTETEST');
  const rect = D.getDrawings().filter(function (d) { return d.id === 'rect5'; })[0];
  assert.ok(rect && rect.note && rect.note.text === 'Nota en rect');
});

test('setNote emite drawings:changed', function () {
  let events = 0;
  const off = IV.util.bus.on('drawings:changed', function () { events++; });
  try {
    assert.strictEqual(D.setNote('ray2', 'Con evento'), true);
    assert.ok(events >= 1, 'sin evento al crear la nota');
    const before = events;
    assert.strictEqual(D.setNote('ray2', '   '), true);
    assert.ok(events > before, 'sin evento al eliminar la nota');
  } finally { off(); }
});

test('getNotes: combina comentarios sueltos y notas asociadas', function () {
  D.setSymbol('NOTESMIX');
  D.importData([
    { id: 'c1', type: 'comment', points: [{ t: 1000, price: 50 }], text: 'Comentario', author: 'Ana', created: 111, updated: 222 },
    { id: 'r1', type: 'ray', points: [{ t: 2000, price: 60 }, { t: 3000, price: 70 }] },
    { id: 'h1', type: 'hline', points: [{ t: 2500, price: 65 }] },
    { id: 'x1', type: 'trendline', points: [{ t: 2600, price: 66 }, { t: 2700, price: 67 }] }
  ]);
  assert.strictEqual(D.setNote('r1', 'Nota rayo'), true);
  assert.strictEqual(D.setNote('h1', 'Nota hline'), true);
  const notes = D.getNotes();
  assert.strictEqual(notes.length, 3);
  const byId = {};
  notes.forEach(function (n) { byId[n.drawingId] = n; });
  assert.strictEqual(byId.c1.drawingType, 'comment');
  assert.strictEqual(byId.c1.text, 'Comentario');
  assert.strictEqual(byId.c1.author, 'Ana');
  assert.strictEqual(byId.c1.createdAt, 111);
  assert.strictEqual(byId.c1.updatedAt, 222);
  assert.strictEqual(byId.c1.t, 1000);
  assert.strictEqual(byId.c1.price, 50);
  assert.strictEqual(byId.r1.drawingType, 'ray');
  assert.strictEqual(byId.r1.text, 'Nota rayo');
  assert.strictEqual(byId.r1.t, 2000);
  assert.strictEqual(byId.r1.price, 60);
  assert.strictEqual(byId.r1.author, IV.util.profiles.currentName());
  assert.ok(!byId.x1, 'un dibujo sin nota no debe aparecer');
  // Símbolo distinto sin datos -> [].
  assert.deepStrictEqual(D.getNotes('OTROMIX'), []);
});

test('getNotes/exportData/importData conservan notas y coordenadas', function () {
  D.setSymbol('PERSIST21');
  D.importData([{ id: 'pray', type: 'ray', points: [{ t: 100, price: 10 }, { t: 200, price: 20 }] }]);
  assert.strictEqual(D.updatePoints('pray', [{ t: 150, price: 15 }, { t: 250, price: 25 }]), true);
  assert.strictEqual(D.setNote('pray', 'Persistente'), true);
  assert.strictEqual(D.save(), true);
  const exp = D.exportData();
  const dump = exp.drawings.filter(function (d) { return d.id === 'pray'; })[0];
  assert.ok(dump && dump.note && dump.note.text === 'Persistente');
  assert.strictEqual(dump.points[0].t, 150);

  D.setSymbol('OTROP21');
  D.setSymbol('PERSIST21');
  const list = D.getDrawings();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].note.text, 'Persistente');
  assert.strictEqual(list[0].points[0].t, 150);

  // Reimportar un dibujo con nota la conserva.
  const n = D.importData([
    { type: 'ray', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }], note: { text: 'Importada', author: 'Bea', createdAt: 5, updatedAt: 6 } }
  ]);
  assert.strictEqual(n, 1);
  const note = D.getNotes()[0];
  assert.strictEqual(note.text, 'Importada');
  assert.strictEqual(note.author, 'Bea');
  assert.strictEqual(note.createdAt, 5);
});

/* ============================================================
 * 12. Rayos de entrada de posiciones (SPEC §25)
 * ============================================================ */
const SYNC_ENTRY = {
  positionId: 'p1', symbolId: 'SYNCPOS',
  t: 1700000000.4, price: 50000.123456789, qty: 0.5,
  label: 'Compra 0,5 @ 50.000', color: '#26a69a'
};

test('syncPositionRays: crea un rayo horizontal por posición', function () {
  D.setSymbol('SYNCPOS');
  const res = D.syncPositionRays([SYNC_ENTRY]);
  assert.deepStrictEqual(res, { created: 1, updated: 0, removed: 0 });
  const list = D.getDrawings();
  assert.strictEqual(list.length, 1);
  const ray = list[0];
  assert.strictEqual(ray.type, 'ray');
  assert.strictEqual(ray.source, 'position');
  assert.strictEqual(ray.positionId, 'p1');
  assert.strictEqual(ray.style, 'dashed');
  assert.strictEqual(ray.width, 1);
  assert.strictEqual(ray.label, 'Compra 0,5 @ 50.000');
  assert.strictEqual(ray.color, '#26a69a');
  assert.strictEqual(ray.points.length, 2);
  assert.strictEqual(ray.points[0].t, 1700000000);
  assert.ok(Math.abs(ray.points[0].price - 50000.12345679) < 1e-8);
  assert.strictEqual(ray.points[1].t, 1700000000 + D._test.POS_RAY_SPAN);
  assert.strictEqual(ray.points[1].price, ray.points[0].price);
  assert.strictEqual(ray.points[0].price, ray.points[1].price, 'pendiente 0');
});

test('syncPositionRays: sin cambios no actualiza ni emite drawings:changed', function () {
  let events = 0;
  const off = IV.util.bus.on('drawings:changed', function () { events++; });
  try {
    const idBefore = D.getDrawings()[0].id;
    const res = D.syncPositionRays([SYNC_ENTRY]);
    assert.deepStrictEqual(res, { created: 0, updated: 0, removed: 0 });
    assert.strictEqual(events, 0, 'no debería emitir sin cambios');
    const list = D.getDrawings();
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].id, idBefore, 'no debería recrear el rayo');
  } finally { off(); }
});

test('syncPositionRays: actualiza t/precio/label/color y conserva note', function () {
  const before = D.getDrawings()[0];
  assert.strictEqual(D.setNote(before.id, 'Nota de mi entrada'), true);
  let events = 0;
  const off = IV.util.bus.on('drawings:changed', function () { events++; });
  let res;
  try {
    res = D.syncPositionRays([{
      positionId: 'p1', symbolId: 'SYNCPOS',
      t: 1700003600, price: 51000, qty: 0.5,
      label: 'Compra 0,5 @ 51.000', color: '#ef5350'
    }]);
  } finally { off(); }
  assert.deepStrictEqual(res, { created: 0, updated: 1, removed: 0 });
  assert.ok(events >= 1, 'debería emitir drawings:changed al actualizar');
  const ray = D.getDrawings()[0];
  assert.strictEqual(ray.id, before.id, 'conserva el id');
  assert.strictEqual(ray.points[0].t, 1700003600);
  assert.strictEqual(ray.points[0].price, 51000);
  assert.strictEqual(ray.points[1].t, 1700003600 + D._test.POS_RAY_SPAN);
  assert.strictEqual(ray.points[1].price, 51000);
  assert.strictEqual(ray.label, 'Compra 0,5 @ 51.000');
  assert.strictEqual(ray.color, '#ef5350');
  assert.ok(ray.note && ray.note.text === 'Nota de mi entrada', 'la nota debe conservarse');
  assert.strictEqual(ray.source, 'position');
  assert.strictEqual(ray.style, 'dashed');
  assert.strictEqual(ray.width, 1);
});

test('syncPositionRays: elimina auto-rayos huérfanos y no toca otros dibujos', function () {
  D.setSymbol('SYNCMIX');
  D.importData([
    { id: 'trend1', type: 'trendline', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }], color: '#f5a623' },
    { id: 'normalRay', type: 'ray', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }] },
    { id: 'hline1', type: 'hline', points: [{ t: 2, price: 3 }] }
  ]);
  const res = D.syncPositionRays([
    { positionId: 'p1', symbolId: 'SYNCMIX', t: 100, price: 50, label: 'Entrada A', color: '#26a69a' }
  ]);
  assert.deepStrictEqual(res, { created: 1, updated: 0, removed: 0 });
  assert.strictEqual(D.getDrawings().length, 4);

  // Cambiar a otra posición: elimina p1 y crea p2 sin borrar los demás.
  const res2 = D.syncPositionRays([
    { positionId: 'p2', symbolId: 'SYNCMIX', t: 200, price: 60, label: 'Entrada B', color: '#2962ff' }
  ]);
  assert.deepStrictEqual(res2, { created: 1, updated: 0, removed: 1 });
  const list = D.getDrawings();
  const ids = list.map(function (d) { return d.id; });
  assert.ok(ids.indexOf('trend1') >= 0 && ids.indexOf('normalRay') >= 0 && ids.indexOf('hline1') >= 0,
    'no debe tocar los dibujos ajenos: ' + ids.join(','));
  const autoRays = list.filter(function (d) { return d.source === 'position'; });
  assert.strictEqual(autoRays.length, 1);
  assert.strictEqual(autoRays[0].positionId, 'p2');
  // Vaciar: desaparece el auto-rayo y quedan los otros.
  const res3 = D.syncPositionRays([]);
  assert.deepStrictEqual(res3, { created: 0, updated: 0, removed: 1 });
  assert.strictEqual(D.getDrawings().length, 3);
  assert.ok(!D.getDrawings().some(function (d) { return d.source === 'position'; }));
});

test('syncPositionRays: ignora entradas de otro símbolo o inválidas', function () {
  D.setSymbol('SYNCFILTER');
  let res = D.syncPositionRays([
    { positionId: 'otro', symbolId: 'OTRO', t: 1, price: 2 },
    { positionId: 'nan', symbolId: 'SYNCFILTER', t: NaN, price: 2 },
    { positionId: 'sinprecio', symbolId: 'SYNCFILTER', t: 1 },
    { positionId: '', symbolId: 'SYNCFILTER', t: 1, price: 2 }
  ]);
  assert.deepStrictEqual(res, { created: 0, updated: 0, removed: 0 });
  assert.strictEqual(D.getDrawings().length, 0);
  assert.deepStrictEqual(D.syncPositionRays(null), { created: 0, updated: 0, removed: 0 });
  assert.deepStrictEqual(D.syncPositionRays('x'), { created: 0, updated: 0, removed: 0 });

  res = D.syncPositionRays([{ positionId: 7, symbolId: 'SYNCFILTER', t: 10, price: 20 }]);
  assert.deepStrictEqual(res, { created: 1, updated: 0, removed: 0 });
  const ray = D.getDrawings()[0];
  assert.strictEqual(ray.positionId, '7');
  assert.strictEqual(ray.label, undefined, 'sin label no se guarda label');
  assert.strictEqual(ray.color, '#2962ff', 'color por defecto del estilo actual');
});

test('syncPositionRays: drawings:changed solo cuando hay cambios', function () {
  D.setSymbol('SYNCEVT');
  const entries = [{ positionId: 'e1', symbolId: 'SYNCEVT', t: 1000, price: 77, label: 'Entrada', color: '#26a69a' }];
  let events = 0;
  const off = IV.util.bus.on('drawings:changed', function () { events++; });
  try {
    assert.deepStrictEqual(D.syncPositionRays(entries), { created: 1, updated: 0, removed: 0 });
    assert.strictEqual(events, 1);
    assert.deepStrictEqual(D.syncPositionRays(entries), { created: 0, updated: 0, removed: 0 });
    assert.strictEqual(events, 1, 'sin cambios no emite');
    assert.deepStrictEqual(D.syncPositionRays([
      { positionId: 'e1', symbolId: 'SYNCEVT', t: 1000, price: 77, label: 'Entrada editada', color: '#26a69a' }
    ]), { created: 0, updated: 1, removed: 0 });
    assert.strictEqual(events, 2);
    assert.deepStrictEqual(D.syncPositionRays([]), { created: 0, updated: 0, removed: 1 });
    assert.strictEqual(events, 3);
    assert.deepStrictEqual(D.syncPositionRays([]), { created: 0, updated: 0, removed: 0 });
    assert.strictEqual(events, 3, 'sin cambios no emite');
  } finally { off(); }
});

test('syncPositionRays: source/positionId/label persisten al cambiar de símbolo', function () {
  D.setSymbol('SYNCPERSIST');
  assert.deepStrictEqual(D.syncPositionRays([
    { positionId: 'pos-persist', symbolId: 'SYNCPERSIST', t: 1700000000, price: 1234.5, label: 'Persistente', color: '#e040fb' }
  ]), { created: 1, updated: 0, removed: 0 });
  assert.strictEqual(D.save(), true);
  const exp = D.exportData();
  const dump = exp.drawings.filter(function (d) { return d.source === 'position'; })[0];
  assert.ok(dump, 'exportData debe incluir el rayo de entrada');
  assert.strictEqual(dump.positionId, 'pos-persist');
  assert.strictEqual(dump.label, 'Persistente');

  D.setSymbol('OTROPERSIST');
  D.setSymbol('SYNCPERSIST');
  const list = D.getDrawings();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].source, 'position');
  assert.strictEqual(list[0].positionId, 'pos-persist');
  assert.strictEqual(list[0].label, 'Persistente');
  assert.strictEqual(list[0].points[0].price, 1234.5);

  // Al volver a sincronizar con la posición, no se duplica.
  assert.deepStrictEqual(D.syncPositionRays([
    { positionId: 'pos-persist', symbolId: 'SYNCPERSIST', t: 1700000000, price: 1234.5, label: 'Persistente', color: '#e040fb' }
  ]), { created: 0, updated: 0, removed: 0 });
});

/* ============================================================
 * 13. Marca del último toque del precio de compra (SPEC §28)
 * ============================================================ */
test('cleanDrawing conserva y valida lastTouchT/lastTouchLabel', function () {
  const d = D._test.cleanDrawing({
    type: 'ray', source: 'position', positionId: 'p1',
    points: [{ t: 1, price: 2 }, { t: 3, price: 2 }],
    label: 'Compra',
    lastTouchT: 1700100000.6,
    lastTouchLabel: '  03   dic '
  });
  assert.ok(d, 'debería aceptar el rayo de entrada');
  assert.strictEqual(d.lastTouchT, 1700100001, 'lastTouchT se redondea a segundos');
  assert.strictEqual(d.lastTouchLabel, '03 dic');
  // Valores inválidos se descartan.
  [0, -5, NaN, Infinity, '1700', null].forEach(function (bad) {
    const b = D._test.cleanDrawing({
      type: 'ray', source: 'position', positionId: 'p1',
      points: [{ t: 1, price: 2 }, { t: 3, price: 2 }],
      lastTouchT: bad, lastTouchLabel: 'x'
    });
    assert.strictEqual(b.lastTouchT, undefined, 'lastTouchT inválido: ' + String(bad));
    assert.strictEqual(b.lastTouchLabel, undefined);
  });
  // Etiqueta larga se recorta a ~40.
  const longLabel = D._test.cleanDrawing({
    type: 'ray', source: 'position', positionId: 'p1',
    points: [{ t: 1, price: 2 }, { t: 3, price: 2 }],
    lastTouchT: 10, lastTouchLabel: 'x'.repeat(90)
  });
  assert.strictEqual(longLabel.lastTouchLabel.length, D._test.LAST_TOUCH_LABEL_MAX);
  // Ida y vuelta de serialización.
  const back = D._test.deserialize(D._test.serialize([d]));
  assert.strictEqual(back[0].lastTouchT, d.lastTouchT);
  assert.strictEqual(back[0].lastTouchLabel, d.lastTouchLabel);
});

test('syncPositionRays: guarda y actualiza lastTouchT/lastTouchLabel', function () {
  D.setSymbol('SYNCTOUCH');
  const base = {
    positionId: 'tp1', symbolId: 'SYNCTOUCH', t: 1700000000, price: 50000,
    label: 'Compra 0,5 @ 50.000', color: '#26a69a'
  };
  let res = D.syncPositionRays([Object.assign({}, base, {
    lastTouchT: 1700100000.6, lastTouchLabel: '  03   dic '
  })]);
  assert.deepStrictEqual(res, { created: 1, updated: 0, removed: 0 });
  let ray = D.getDrawings()[0];
  assert.strictEqual(ray.lastTouchT, 1700100001);
  assert.strictEqual(ray.lastTouchLabel, '03 dic');
  assert.strictEqual(ray.label, 'Compra 0,5 @ 50.000');

  assert.strictEqual(D.setNote(ray.id, 'Nota intacta'), true);
  let events = 0;
  const off = IV.util.bus.on('drawings:changed', function () { events++; });
  try {
    res = D.syncPositionRays([Object.assign({}, base, {
      lastTouchT: 1700200000, lastTouchLabel: '04 dic'
    })]);
  } finally { off(); }
  assert.deepStrictEqual(res, { created: 0, updated: 1, removed: 0 });
  assert.ok(events >= 1, 'debería emitir al cambiar lastTouchT');
  ray = D.getDrawings()[0];
  assert.strictEqual(ray.lastTouchT, 1700200000);
  assert.strictEqual(ray.lastTouchLabel, '04 dic');
  assert.strictEqual(ray.label, 'Compra 0,5 @ 50.000', 'label de compra intacto');
  assert.strictEqual(ray.color, '#26a69a');
  assert.ok(ray.note && ray.note.text === 'Nota intacta', 'la nota debe conservarse');
  // Misma entrada: sin cambios.
  assert.deepStrictEqual(D.syncPositionRays([Object.assign({}, base, {
    lastTouchT: 1700200000, lastTouchLabel: '04 dic'
  })]), { created: 0, updated: 0, removed: 0 });
});

test('syncPositionRays: elimina lastTouchT/label si dejan de venir', function () {
  const base = {
    positionId: 'tp1', symbolId: 'SYNCTOUCH', t: 1700000000, price: 50000,
    label: 'Compra 0,5 @ 50.000', color: '#26a69a'
  };
  const res = D.syncPositionRays([base]);
  assert.deepStrictEqual(res, { created: 0, updated: 1, removed: 0 });
  const ray = D.getDrawings()[0];
  assert.strictEqual(ray.lastTouchT, undefined);
  assert.strictEqual(ray.lastTouchLabel, undefined);
  assert.ok(ray.note && ray.note.text === 'Nota intacta', 'la nota sigue intacta');
  // Sin toque, solo rayo base y label de compra.
  assert.strictEqual(ray.label, 'Compra 0,5 @ 50.000');
});

test('syncPositionRays: ignora lastTouchT inválidos y label sin tiempo', function () {
  D.setSymbol('SYNCTOUCHBAD');
  const base = { positionId: 'bad', symbolId: 'SYNCTOUCHBAD', t: 1000, price: 10, label: 'Compra' };
  assert.deepStrictEqual(D.syncPositionRays([base]), { created: 1, updated: 0, removed: 0 });
  assert.strictEqual(D.getDrawings()[0].lastTouchT, undefined);
  // Fija una marca válida y comprueba que cada valor inválido la elimina.
  const badValues = [NaN, 0, -5, '1700', Infinity, null, undefined];
  badValues.forEach(function (bad) {
    D.syncPositionRays([Object.assign({}, base, { lastTouchT: 5000, lastTouchLabel: '09 dic' })]);
    assert.strictEqual(D.getDrawings()[0].lastTouchT, 5000);
    const res = D.syncPositionRays([Object.assign({}, base, { lastTouchT: bad, lastTouchLabel: 'x' })]);
    assert.deepStrictEqual(res, { created: 0, updated: 1, removed: 0 },
      'debería eliminar la marca con ' + String(bad));
    const ray = D.getDrawings()[0];
    assert.strictEqual(ray.lastTouchT, undefined, 'lastTouchT inválido no debe guardarse: ' + String(bad));
    assert.strictEqual(ray.lastTouchLabel, undefined);
  });
  // Label sin lastTouchT tampoco se guarda.
  const res = D.syncPositionRays([Object.assign({}, base, { lastTouchLabel: 'solo etiqueta' })]);
  assert.deepStrictEqual(res, { created: 0, updated: 0, removed: 0 });
  assert.strictEqual(D.getDrawings()[0].lastTouchLabel, undefined);
});

test('syncPositionRays: no toca otros dibujos y conserva el resto de props', function () {
  D.setSymbol('SYNCTOUCHMIX');
  D.importData([
    { id: 'trendT', type: 'trendline', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }], color: '#f5a623' },
    { id: 'normalRayT', type: 'ray', points: [{ t: 1, price: 2 }, { t: 3, price: 4 }] },
    { id: 'cmT', type: 'comment', points: [{ t: 1000, price: 10 }], text: 'Comentario', author: 'Ana' }
  ]);
  let res = D.syncPositionRays([{
    positionId: 'mix1', symbolId: 'SYNCTOUCHMIX', t: 1000, price: 50,
    label: 'Entrada', color: '#2962ff', lastTouchT: 2000, lastTouchLabel: '02 dic'
  }]);
  assert.deepStrictEqual(res, { created: 1, updated: 0, removed: 0 });
  const autoRay = D.getDrawings().filter(function (d) { return d.source === 'position'; })[0];
  assert.strictEqual(autoRay.lastTouchT, 2000);
  assert.strictEqual(autoRay.lastTouchLabel, '02 dic');
  const others = D.getDrawings().filter(function (d) { return d.id !== autoRay.id; });
  assert.strictEqual(others.length, 3);
  assert.ok(others.some(function (d) { return d.id === 'trendT' && d.color === '#f5a623'; }));
  assert.ok(others.some(function (d) { return d.id === 'normalRayT' && !d.source; }));
  assert.ok(others.some(function (d) { return d.id === 'cmT' && d.text === 'Comentario'; }));
  // Eliminar el rayo no toca a los demás.
  res = D.syncPositionRays([]);
  assert.deepStrictEqual(res, { created: 0, updated: 0, removed: 1 });
  assert.strictEqual(D.getDrawings().length, 3);
});

test('syncPositionRays: lastTouchT/label persisten y viajan en export/import', function () {
  D.setSymbol('SYNCTOUCHP');
  D.syncPositionRays([{
    positionId: 'pt', symbolId: 'SYNCTOUCHP', t: 1700000000, price: 42,
    label: 'Compra', color: '#26a69a', lastTouchT: 1700300000, lastTouchLabel: '05 dic'
  }]);
  assert.strictEqual(D.save(), true);
  const exp = D.exportData();
  const dump = exp.drawings.filter(function (d) { return d.source === 'position'; })[0];
  assert.ok(dump, 'exportData debe incluir el rayo');
  assert.strictEqual(dump.lastTouchT, 1700300000);
  assert.strictEqual(dump.lastTouchLabel, '05 dic');
  D.setSymbol('OTROTOUCH');
  D.setSymbol('SYNCTOUCHP');
  const list = D.getDrawings();
  assert.strictEqual(list[0].lastTouchT, 1700300000);
  assert.strictEqual(list[0].lastTouchLabel, '05 dic');
  // Reimportar un rayo con marca de toque la conserva.
  const n = D.importData([{
    type: 'ray', source: 'position', positionId: 'imp', points: [{ t: 1, price: 2 }, { t: 3, price: 2 }],
    lastTouchT: 123.6, lastTouchLabel: '01 dic'
  }]);
  assert.strictEqual(n, 1);
  const imported = D.getDrawings()[0];
  assert.strictEqual(imported.lastTouchT, 124);
  assert.strictEqual(imported.lastTouchLabel, '01 dic');
});

test('lastTouchLayout: punto, línea y etiqueta encima con clamp al plot', function () {
  const plot = { x: 0, y: 0, w: 400, h: 200 };
  const lay = D._test.lastTouchLayout(200, 100, 80, plot, null);
  assert.strictEqual(lay.x, 200);
  assert.strictEqual(lay.y, 100);
  assert.strictEqual(lay.lineEndX, 400, 'la línea llega al borde derecho');
  assert.ok(lay.labelBox.w >= 80 + 2 * 2);
  assert.ok(lay.labelBox.y + lay.labelBox.h <= 100, 'la etiqueta va encima del punto');
  assert.ok(lay.labelBox.x >= plot.x + 3);
  assert.ok(lay.labelBox.x + lay.labelBox.w <= plot.x + plot.w - 3);

  // Evita tapar el chip de compra: se coloca por encima o debajo de él.
  const originChip = { x: 150, y: 85, w: 120, h: 30 };
  const withChip = D._test.lastTouchLayout(200, 100, 80, plot, originChip);
  assert.strictEqual(D._test.boxesOverlap(withChip.labelBox, originChip), false,
    'la etiqueta no debe tapar el chip de compra');
  assert.ok(withChip.labelBox.y >= plot.y + 3);
  assert.ok(withChip.labelBox.y + withChip.labelBox.h <= plot.y + plot.h - 3);

  // Cerca del borde derecho: la caja se recorta al plot.
  const right = D._test.lastTouchLayout(395, 100, 200, plot, null);
  assert.ok(right.labelBox.x + right.labelBox.w <= plot.x + plot.w - 3 + 1e-9);
  // Cerca del borde inferior: no se sale por abajo.
  const bottom = D._test.lastTouchLayout(200, 195, 80, plot, null);
  assert.ok(bottom.labelBox.y + bottom.labelBox.h <= plot.y + plot.h - 3 + 1e-9);
  assert.ok(bottom.labelBox.y >= plot.y);
});

/* ============================================================
 * Resultado
 * ============================================================ */
console.log('\nOK ' + checks + ' pruebas');
