/*!
 * InverTrack · tests/panels.test.js
 * Pruebas de lógica pura de IV.Portfolio e IV.Alerts (sin navegador ni red).
 * Ejecutar: node tests/panels.test.js   ·   Termina con "OK n pruebas".
 * Rol: panels-dev · 2026-12-03
 */
'use strict';

const assert = require('assert');
const path = require('path');

/* Carga de los scripts clásicos en el orden de index.html (util primero). */
require(path.join(__dirname, '..', 'js', 'util.js'));
require(path.join(__dirname, '..', 'js', 'portfolio.js'));
require(path.join(__dirname, '..', 'js', 'alerts.js'));

const IV = globalThis.IV;
const U = IV.util;
const P = IV.Portfolio;
const A = IV.Alerts;
const pc = P.calc;
const ac = A.calc;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push({ name: name, error: err });
  }
}

/* ============================================================
 * 1. API pública expuesta
 * ============================================================ */
test('IV.Portfolio expone mount/positions/refresh/entryLines', function () {
  assert.strictEqual(typeof P.mount, 'function');
  assert.strictEqual(typeof P.positions, 'function');
  assert.strictEqual(typeof P.refresh, 'function');
  assert.strictEqual(typeof P.entryLines, 'function');
  assert.ok(pc, 'falta IV.Portfolio.calc');
});

test('IV.Alerts expone mount/items/linesFor/openCreate/refresh', function () {
  assert.strictEqual(typeof A.mount, 'function');
  assert.strictEqual(typeof A.items, 'function');
  assert.strictEqual(typeof A.linesFor, 'function');
  assert.strictEqual(typeof A.openCreate, 'function');
  assert.strictEqual(typeof A.refresh, 'function');
  assert.ok(ac, 'falta IV.Alerts.calc');
});

test('positions() e items() devuelven listas vacías antes de montar', function () {
  assert.deepStrictEqual(P.positions(), []);
  assert.deepStrictEqual(P.entryLines(), []);
  assert.deepStrictEqual(P.entryLines('BTCUSDT'), []);
  assert.deepStrictEqual(A.items(), []);
  assert.deepStrictEqual(A.linesFor('BTCUSDT'), []);
});

/* ============================================================
 * 2. Conversión numérica tolerante (coma decimal española)
 * ============================================================ */
test('toNum acepta números, decimales con coma y rechaza basura', function () {
  assert.strictEqual(pc.toNum(42), 42);
  assert.strictEqual(pc.toNum('2'), 2);
  assert.strictEqual(pc.toNum('1.234,5'), 1234.5);
  assert.strictEqual(pc.toNum('0,25'), 0.25);
  assert.strictEqual(pc.toNum('-3.5'), -3.5);
  assert.ok(Number.isNaN(pc.toNum('abc')));
  assert.ok(Number.isNaN(pc.toNum('')));
  assert.ok(Number.isNaN(pc.toNum(null)));
  assert.ok(Number.isNaN(pc.toNum(Infinity)));
});

test('toNum interpreta formatos es/en, miles y fracciones (SPEC §31)', function () {
  const cases = [
    ['49.000', 49000],
    ['49,000', 49000],
    ['1.234.567', 1234567],
    ['1,234,567', 1234567],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['49.000,00', 49000],
    ['.00005', 0.00005],
    ['0,00005', 0.00005],
    ['0.00005', 0.00005],
    ['0,001', 0.001],
    ['0.001', 0.001],
    ['49000.5', 49000.5],
    ['1234,567', 1234.567],
    ['-1.500', -1500],
    ['+49.000', 49000],
    ['1e-5', 0.00001],
    ['0', 0],
    ['000.123', 0.123],
    ['1 234,56', 1234.56]
  ];
  cases.forEach(function (entry) {
    assert.strictEqual(pc.toNum(entry[0]), entry[1], 'toNum(' + JSON.stringify(entry[0]) + ')');
  });
  [NaN, Infinity, 'Infinity', 'abc', '5%', '', '   ', null, undefined, {}, []].forEach(function (bad) {
    assert.ok(Number.isNaN(pc.toNum(bad)), 'debe ser NaN: ' + String(bad));
  });
});

test('P&L firmado con fracciones y entryLines a 49.000 (bug SPEC §31)', function () {
  const qty = pc.toNum('.00005');
  const avg = pc.toNum('49.000');
  assert.strictEqual(qty, 0.00005);
  assert.strictEqual(avg, 49000);
  const position = {
    id: 'btc-frac', symbolId: 'BTCUSDT', qty: qty, avgPrice: avg,
    openedAt: 1773300000000, note: '', showEntryRay: true
  };
  const metrics = pc.positionMetrics(position, { price: 42000 });
  assert.strictEqual(metrics.estimated, false);
  assert.ok(near(metrics.invested, 2.45, 1e-9), 'invertido 2,45');
  assert.ok(near(metrics.value, 2.1, 1e-9), 'valor 2,10');
  assert.ok(near(metrics.pnl, -0.35, 1e-9), 'pnl -0,35: ' + metrics.pnl);
  assert.ok(near(metrics.pnlPct, -14.2857142857, 1e-6), 'pnlPct ~ -14,2857: ' + metrics.pnlPct);
  const lines = pc.buildEntryLines([position], { BTCUSDT: { price: 42000 } });
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0].price, 49000, 'el rayo va a 49.000, no a 49');
  assert.strictEqual(lines[0].t, 1773300000);
  assert.strictEqual(lines[0].qty, 0.00005);
  assert.ok(lines[0].label.indexOf('0,00005') >= 0, lines[0].label);
  assert.ok(lines[0].label.indexOf('49.000,00') >= 0, lines[0].label);
  assert.strictEqual(lines[0].color, '#ef5350');
  const validated = pc.validatePosition({ symbolId: 'BTCUSDT', qty: '.00005', avgPrice: '49.000' });
  assert.strictEqual(validated.ok, true);
});

test('stocks y precios enteros no tienen regresión con el nuevo toNum', function () {
  assert.strictEqual(pc.toNum('214.00'), 214);
  assert.strictEqual(pc.toNum('214,00'), 214);
  assert.strictEqual(pc.toNum('1,234.56'), 1234.56);
  const metrics = pc.positionMetrics({
    id: 'aapl', symbolId: 'AAPL', qty: pc.toNum('12'),
    avgPrice: pc.toNum('214.00'), openedAt: Date.now()
  }, { price: 220 });
  assert.ok(near(metrics.invested, 2568, 1e-9));
  assert.ok(near(metrics.pnl, 72, 1e-9));
  assert.ok(near(metrics.pnlPct, (6 / 214) * 100, 1e-9));
});

test('cash e import no se rompen con el nuevo toNum', function () {
  assert.strictEqual(pc.sanitizeData({ cash: '1.234,56', positions: [] }).cash, 1234.56);
  assert.strictEqual(pc.sanitizeData({ cash: '49.000', positions: [] }).cash, 49000);
  assert.strictEqual(pc.sanitizeData({ cash: '-500', positions: [] }).cash, 0);
  const imported = pc.parseImport([
    { symbolId: 'BTCUSDT', qty: '.00005', avgPrice: '49.000', showEntryRay: true }
  ]);
  assert.strictEqual(imported.ok, true);
  assert.strictEqual(imported.data.positions[0].qty, 0.00005);
  assert.strictEqual(imported.data.positions[0].avgPrice, 49000);
});

test('priceScaleWarning avisa en cripto con precio medio sospechosamente bajo', function () {
  const warning = pc.priceScaleWarning(49, 97000, 'crypto');
  assert.ok(typeof warning === 'string' && warning, 'debe avisar con 49 frente a 97.000');
  assert.ok(/precio medio/i.test(warning), warning);
  assert.ok(/49\.000|49,000|49000/.test(warning), 'sugiere el valor con miles: ' + warning);
  assert.ok(pc.priceScaleWarning(0.00005, 49000, 'crypto'), 'avisa con fracción diminuta');
  assert.strictEqual(pc.priceScaleWarning(49000, 97000, 'crypto'), null);
  assert.strictEqual(pc.priceScaleWarning(49, 97000, 'stock'), null, 'solo cripto');
  assert.strictEqual(pc.priceScaleWarning(49, null, 'crypto'), null);
  assert.strictEqual(pc.priceScaleWarning(49, 0, 'crypto'), null);
  assert.strictEqual(pc.priceScaleWarning(NaN, 97000, 'crypto'), null);
  assert.strictEqual(pc.priceScaleWarning(-5, 97000, 'crypto'), null);
});

/* ============================================================
 * 3. P&L por posición
 * ============================================================ */
const pos = function (symbolId, qty, avgPrice, extra) {
  return Object.assign({ id: 'p_' + symbolId, symbolId: symbolId, qty: qty, avgPrice: avgPrice }, extra || {});
};

test('P&L de posición con cotización: valor, P&L y porcentaje', function () {
  const m = pc.positionMetrics(pos('BTCUSDT', 2, 50000), { id: 'BTCUSDT', price: 60000, change: -1000, changePct: -1.7 });
  assert.strictEqual(m.invested, 100000);
  assert.strictEqual(m.value, 120000);
  assert.strictEqual(m.pnl, 20000);
  assert.strictEqual(m.pnlPct, 20);
  assert.strictEqual(m.estimated, false);
  assert.strictEqual(m.price, 60000);
  assert.strictEqual(m.dayPnl, -2000);
  assert.strictEqual(m.dayPct, -1.7);
});

test('P&L de posición fraccionaria perdedora', function () {
  const m = pc.positionMetrics(pos('ETHUSDT', 0.5, 100), { id: 'ETHUSDT', price: 90 });
  assert.strictEqual(m.invested, 50);
  assert.strictEqual(m.value, 45);
  assert.strictEqual(m.pnl, -5);
  assert.strictEqual(m.pnlPct, -10);
  assert.strictEqual(m.dayPnl, 0);
  assert.strictEqual(m.dayPct, null);
});

test('Sin cotización se usa avgPrice y se marca estimado', function () {
  const m = pc.positionMetrics(pos('XYZ', 3, 20), null);
  assert.strictEqual(m.estimated, true);
  assert.strictEqual(m.price, null);
  assert.strictEqual(m.value, 60);
  assert.strictEqual(m.pnl, 0);
  assert.strictEqual(m.pnlPct, 0);
  assert.strictEqual(m.dayPnl, 0);
});

/* ============================================================
 * 4. Totales de cartera
 * ============================================================ */
test('Totales con posiciones cotizadas y sin cotizar', function () {
  const positions = [
    pos('AAA', 2, 50000),
    pos('BBB', 1, 30000),   // sin cotización -> estimado con avgPrice
    pos('CCC', 1, 100)
  ];
  const quotes = {
    AAA: { id: 'AAA', price: 60000, change: -1000, changePct: -1.7 },
    CCC: { id: 'CCC', price: 90, change: -5, changePct: -5 }
  };
  const t = pc.totals(positions, quotes);
  assert.strictEqual(t.count, 3);
  assert.strictEqual(t.quoted, 2);
  assert.strictEqual(t.estimated, 1);
  assert.strictEqual(t.marketValue, 120000 + 30000 + 90);
  assert.strictEqual(t.invested, 100000 + 30000 + 100);
  assert.strictEqual(t.pnl, 20000 - 10);
  assert.ok(Math.abs(t.pnlPct - ((20000 - 10) / 130100) * 100) < 1e-9);
  assert.strictEqual(t.dayPnl, -2000 - 5);
  const prevValue = t.marketValue - t.dayPnl;
  assert.ok(Math.abs(t.dayPct - (t.dayPnl / prevValue) * 100) < 1e-9);
  assert.strictEqual(t.best.symbolId, 'AAA');
  assert.strictEqual(t.worst.symbolId, 'CCC');
});

test('Totales de cartera vacía son neutros', function () {
  const t = pc.totals([], {});
  assert.strictEqual(t.count, 0);
  assert.strictEqual(t.marketValue, 0);
  assert.strictEqual(t.invested, 0);
  assert.strictEqual(t.pnl, 0);
  assert.strictEqual(t.pnlPct, 0);
  assert.strictEqual(t.best, null);
  assert.strictEqual(t.worst, null);
  assert.strictEqual(t.dayPct, null);
});

test('Totales toleran posiciones inválidas sin lanzar', function () {
  const t = pc.totals([{ symbolId: 'X', qty: NaN, avgPrice: 'x' }, null, undefined], {});
  assert.strictEqual(t.count, 3);
  assert.strictEqual(t.marketValue, 0);
});

/* ============================================================
 * 5. Asignación, concentración y orden
 * ============================================================ */
test('Asignación suma 100 % y ordena de mayor a menor', function () {
  const t = pc.totals([
    pos('AAA', 1, 100),
    pos('BBB', 2, 100),
    pos('CCC', 3, 100)
  ], {
    AAA: { price: 100 }, BBB: { price: 100 }, CCC: { price: 100 }
  });
  const alloc = pc.allocation(t);
  assert.strictEqual(alloc.length, 3);
  assert.strictEqual(alloc[0].symbolId, 'CCC');
  assert.strictEqual(alloc[2].symbolId, 'AAA');
  let sum = 0;
  alloc.forEach(function (a) { sum += a.weight; });
  assert.ok(Math.abs(sum - 100) < 1e-9);
  assert.ok(alloc[0].weight > alloc[1].weight && alloc[1].weight > alloc[2].weight);
});

test('Asignación vacía devuelve []', function () {
  assert.deepStrictEqual(pc.allocation(pc.totals([], {})), []);
  assert.deepStrictEqual(pc.allocation(null), []);
});

test('Concentración >40 % se detecta', function () {
  const t = pc.totals([
    pos('AAA', 9, 100),
    pos('BBB', 1, 100)
  ], { AAA: { price: 100 }, BBB: { price: 100 } });
  const c = pc.concentration(t);
  assert.strictEqual(c.limit, 40);
  assert.strictEqual(c.over, true);
  assert.strictEqual(c.symbolId, 'AAA');
  assert.ok(c.weight > 40);
  assert.strictEqual(pc.CONCENTRATION_LIMIT, 40);
});

test('Cartera equilibrada no supera el límite de concentración', function () {
  const t = pc.totals([
    pos('AAA', 1, 100),
    pos('BBB', 1, 100),
    pos('CCC', 1, 100)
  ], { AAA: { price: 100 }, BBB: { price: 100 }, CCC: { price: 100 } });
  assert.strictEqual(pc.concentration(t).over, false);
});

test('sortRows ordena por porcentaje y por símbolo', function () {
  const t = pc.totals([
    pos('AAA', 1, 100),
    pos('BBB', 1, 100),
    pos('CCC', 1, 100)
  ], {
    AAA: { price: 110 }, BBB: { price: 100 }, CCC: { price: 90 }
  });
  const desc = pc.sortRows(t.rows, 'pnlPct', 'desc');
  assert.deepStrictEqual(desc.map(function (r) { return r.symbolId; }), ['AAA', 'BBB', 'CCC']);
  const asc = pc.sortRows(t.rows, 'pnlPct', 'asc');
  assert.deepStrictEqual(asc.map(function (r) { return r.symbolId; }), ['CCC', 'BBB', 'AAA']);
  const bySym = pc.sortRows(t.rows, 'symbol', 'asc');
  assert.deepStrictEqual(bySym.map(function (r) { return r.symbolId; }), ['AAA', 'BBB', 'CCC']);
  const bySymDesc = pc.sortRows(t.rows, 'symbol', 'desc');
  assert.deepStrictEqual(bySymDesc.map(function (r) { return r.symbolId; }), ['CCC', 'BBB', 'AAA']);
});

test('los campos de orden de la lista son todos válidos para sortRows', function () {
  assert.ok(Array.isArray(pc.SORT_FIELDS));
  assert.ok(pc.SORT_FIELDS.length >= 5);
  const t = pc.totals([
    pos('AAA', 1, 100),
    pos('BBB', 2, 50),
    pos('CCC', 3, 10)
  ], {
    AAA: { price: 110, change: 5 },
    BBB: { price: 45, change: -2 }
    // CCC sin cotización: las claves numéricas deben tratarse como 0 sin lanzar
  });
  pc.SORT_FIELDS.forEach(function (field) {
    const asc = pc.sortRows(t.rows, field.key, 'asc');
    const desc = pc.sortRows(t.rows, field.key, 'desc');
    assert.strictEqual(asc.length, 3, 'asc ' + field.key);
    assert.strictEqual(desc.length, 3, 'desc ' + field.key);
  });
  const byPriceDesc = pc.sortRows(t.rows, 'price', 'desc');
  assert.strictEqual(byPriceDesc[0].symbolId, 'AAA');
  assert.strictEqual(byPriceDesc[2].symbolId, 'CCC'); // estimada (precio nulo) va al final
});

/* ============================================================
 * 6. Validación y saneado de posiciones
 * ============================================================ */
test('validatePosition acepta datos válidos (incluidas comas decimales)', function () {
  const ok = pc.validatePosition({ symbolId: 'BTCUSDT', qty: '2', avgPrice: '50.000,5', note: '' });
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(ok.errors, {});
});

test('validatePosition rechaza símbolo, cantidad y precio inválidos', function () {
  assert.strictEqual(pc.validatePosition({ symbolId: '', qty: 1, avgPrice: 1 }).ok, false);
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: 0, avgPrice: 1 }).errors.qty);
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: -2, avgPrice: 1 }).errors.qty);
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: 'abc', avgPrice: 1 }).errors.qty);
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: 1, avgPrice: 0 }).errors.avgPrice);
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: 1, avgPrice: -5 }).errors.avgPrice);
  const longNote = new Array(220).join('x');
  assert.ok(pc.validatePosition({ symbolId: 'X', qty: 1, avgPrice: 1, note: longNote }).errors.note);
});

test('sanitizePosition descarta datos incompletos y trunca la nota', function () {
  assert.strictEqual(pc.sanitizePosition(null), null);
  assert.strictEqual(pc.sanitizePosition({ symbolId: 'X', qty: 0, avgPrice: 10 }), null);
  assert.strictEqual(pc.sanitizePosition({ symbolId: '', qty: 1, avgPrice: 10 }), null);
  const note = new Array(260).join('y');
  const clean = pc.sanitizePosition({ symbolId: 'AAA', qty: '2', avgPrice: '10', note: note });
  assert.ok(clean);
  assert.strictEqual(clean.symbolId, 'AAA');
  assert.strictEqual(clean.qty, 2);
  assert.strictEqual(clean.avgPrice, 10);
  assert.strictEqual(clean.note.length, 200);
  assert.ok(clean.id);
});

test('sanitizeData normaliza efectivo, moneda y posiciones', function () {
  const data = pc.sanitizeData({
    cash: '1500,5',
    currency: 'usd',
    positions: [pos('AAA', 1, 10), { symbolId: 'BAD', qty: 0, avgPrice: 0 }]
  });
  assert.strictEqual(data.cash, 1500.5);
  assert.strictEqual(data.currency, 'USD');
  assert.strictEqual(data.positions.length, 1);
  assert.deepStrictEqual(pc.sanitizeData(null), { cash: 0, currency: 'USD', positions: [] });
});

/* ============================================================
 * 6-bis. Entradas de posición en el gráfico (SPEC §25)
 * ============================================================ */
test('showEntryRay se normaliza al cargar/importar (default false)', function () {
  assert.strictEqual(
    pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10 }).showEntryRay, false);
  assert.strictEqual(
    pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: true }).showEntryRay, true);
  assert.strictEqual(
    pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: 1 }).showEntryRay, false);
  const data = pc.sanitizeData({
    positions: [{ symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: true }]
  });
  assert.strictEqual(data.positions[0].showEntryRay, true);
  const imported = pc.parseImport([
    { symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: true },
    { symbolId: 'BBB', qty: 2, avgPrice: 20 }
  ]);
  assert.strictEqual(imported.ok, true);
  assert.strictEqual(imported.data.positions[0].showEntryRay, true);
  assert.strictEqual(imported.data.positions[1].showEntryRay, false);
  const legacy = pc.parseImport({ positions: [{ symbolId: 'CCC', qty: 1, avgPrice: 5 }] });
  assert.strictEqual(legacy.ok, true);
  assert.strictEqual(legacy.data.positions[0].showEntryRay, false);
  const metrics = pc.positionMetrics(
    { id: 'p', symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: true }, { price: 11 });
  assert.strictEqual(metrics.showEntryRay, true);
  assert.strictEqual(metrics.openedAt, null);
});

test('toggleEntryRay alterna la marca sin mutar la lista original', function () {
  const base = [
    { id: 'p1', symbolId: 'AAA', qty: 1, avgPrice: 10, showEntryRay: false },
    { id: 'p2', symbolId: 'BBB', qty: 2, avgPrice: 20, showEntryRay: true }
  ];
  const on = pc.toggleEntryRay(base, 'p1');
  assert.strictEqual(on.changed, true);
  assert.strictEqual(on.positions[0].showEntryRay, true);
  assert.strictEqual(on.positions[1].showEntryRay, true, 'no toca las demás');
  assert.strictEqual(base[0].showEntryRay, false, 'no muta la entrada');
  const off = pc.toggleEntryRay(on.positions, 'p1');
  assert.strictEqual(off.changed, true);
  assert.strictEqual(off.positions[0].showEntryRay, false);
  const missing = pc.toggleEntryRay(base, 'no-existe');
  assert.strictEqual(missing.changed, false);
  assert.strictEqual(missing.positions.length, 2);
  assert.deepStrictEqual(pc.toggleEntryRay(null, 'x').positions, []);
});

test('buildEntryLines devuelve las líneas marcadas con etiqueta y color', function () {
  const positions = [
    { id: 'p1', symbolId: 'BTCUSDT', qty: 0.42, avgPrice: 48200, openedAt: 1773300000000, showEntryRay: true },
    { id: 'p2', symbolId: 'ETHUSDT', qty: 3.5, avgPrice: 2650, openedAt: 1773200000000, showEntryRay: false },
    { id: 'p3', symbolId: 'BTCUSDT', qty: 1, avgPrice: 56000, openedAt: 1773100000000, showEntryRay: true },
    { id: 'p4', symbolId: 'SOLUSDT', qty: 2, avgPrice: 100, openedAt: 1773000000000, showEntryRay: true }
  ];
  const quotes = { BTCUSDT: { price: 54084.64 }, ETHUSDT: { price: 1598.84 } };
  const lines = pc.buildEntryLines(positions, quotes);
  assert.strictEqual(lines.length, 3);
  const btcUp = lines.filter(function (l) { return l.positionId === 'p1'; })[0];
  assert.ok(btcUp);
  assert.strictEqual(btcUp.symbolId, 'BTCUSDT');
  assert.strictEqual(btcUp.t, 1773300000);
  assert.strictEqual(btcUp.price, 48200);
  assert.strictEqual(btcUp.qty, 0.42);
  assert.strictEqual(btcUp.label.indexOf('Compra '), 0);
  assert.ok(/0,42/.test(btcUp.label), 'cantidad formateada: ' + btcUp.label);
  assert.ok(/48\.200,00/.test(btcUp.label), 'precio medio formateado: ' + btcUp.label);
  assert.ok(btcUp.label.indexOf(' · ') > 0, 'incluye fecha: ' + btcUp.label);
  assert.strictEqual(btcUp.color, '#26a69a', 'verde si cotiza por encima del precio medio');
  const btcDown = lines.filter(function (l) { return l.positionId === 'p3'; })[0];
  assert.strictEqual(btcDown.color, '#ef5350', 'rojo si cotiza por debajo');
  const sol = lines.filter(function (l) { return l.positionId === 'p4'; })[0];
  assert.strictEqual(sol.color, '#2962ff', 'azul neutro sin cotización');
  assert.deepStrictEqual(
    pc.buildEntryLines(positions, quotes, 'BTCUSDT').map(function (l) { return l.positionId; }),
    ['p1', 'p3']);
  assert.strictEqual(pc.buildEntryLines(positions, quotes, 'ETHUSDT').length, 0);
  assert.strictEqual(pc.buildEntryLines(positions, quotes).length, 3);
  assert.deepStrictEqual(pc.buildEntryLines(null, null), []);
  assert.deepStrictEqual(
    pc.buildEntryLines([{ id: 'x', symbolId: 'AAA', qty: 1, avgPrice: 1, openedAt: 1, showEntryRay: 'sí' }], {}),
    [], 'solo acepta showEntryRay === true');
});

test('entryLabel y entryColor son coherentes', function () {
  const label = pc.entryLabel({ qty: 2, avgPrice: 100, openedAt: 1773300000000 });
  assert.strictEqual(label.indexOf('Compra 2 @ '), 0, label);
  assert.ok(label.indexOf(' · ') > 0, label);
  assert.deepStrictEqual(pc.ENTRY_COLORS, {
    up: '#26a69a', down: '#ef5350', neutral: '#2962ff'
  });
  assert.strictEqual(pc.entryColor(100, 110), '#26a69a');
  assert.strictEqual(pc.entryColor(100, 90), '#ef5350');
  assert.strictEqual(pc.entryColor(100, 100), '#2962ff');
  assert.strictEqual(pc.entryColor(100, null), '#2962ff');
  assert.strictEqual(pc.entryColor(null, 100), '#2962ff');
  assert.ok(/^\d/.test(pc.shortEntryDate(1773300000000)) || pc.shortEntryDate(1773300000000) === '');
});

/* ============================================================
 * 7. Importación y exportación
 * ============================================================ */
test('parseImport acepta array de posiciones', function () {
  const r = pc.parseImport([{ symbolId: 'AAA', qty: 2, avgPrice: 10 }]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.count, 1);
  assert.strictEqual(r.skipped, 0);
  assert.strictEqual(r.data.positions[0].symbolId, 'AAA');
});

test('parseImport acepta el formato {cash,currency,positions}', function () {
  const r = pc.parseImport({
    cash: 500, currency: 'USD',
    positions: [{ symbolId: 'AAA', qty: 2, avgPrice: 10 }]
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.cash, 500);
  assert.strictEqual(r.count, 1);
});

test('parseImport acepta el volcado de IV.util.storage.exportAll', function () {
  const payload = JSON.stringify({
    app: 'InverTrack',
    data: { 'portfolio.v1': { cash: 100, currency: 'USD', positions: [{ symbolId: 'BBB', qty: 1, avgPrice: 5 }] } }
  });
  const r = pc.parseImport(payload);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.cash, 100);
  assert.strictEqual(r.count, 1);
  assert.strictEqual(r.data.positions[0].symbolId, 'BBB');
});

test('parseImport informa posiciones descartadas', function () {
  const r = pc.parseImport([
    { symbolId: 'AAA', qty: 1, avgPrice: 1 },
    { symbolId: 'BBB', qty: 0, avgPrice: 1 },
    { symbolId: 'CCC', qty: 1, avgPrice: -2 }
  ]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.count, 1);
  assert.strictEqual(r.skipped, 2);
});

test('parseImport rechaza JSON inválido y formatos desconocidos', function () {
  assert.strictEqual(pc.parseImport('no es json').ok, false);
  assert.strictEqual(pc.parseImport(null).ok, false);
  assert.strictEqual(pc.parseImport({ foo: 1 }).ok, false);
  const allBad = pc.parseImport({ positions: [{ symbolId: 'X', qty: 0, avgPrice: 0 }] });
  assert.strictEqual(allBad.ok, false);
  assert.ok(typeof allBad.error === 'string' && allBad.error.length > 0);
  assert.strictEqual(pc.parseImport('[]').ok, true);
});

/* ============================================================
 * 8. Cruces de precio / variación / RSI (alertas)
 * ============================================================ */
test('evaluateTick: supera (above) es un disparo por cruce', function () {
  assert.strictEqual(ac.evaluateTick('above', 101, 100, 99).trigger, true);
  assert.strictEqual(ac.evaluateTick('above', 102, 100, 101).trigger, false); // ya estaba arriba
  assert.strictEqual(ac.evaluateTick('above', 100, 100, 99).trigger, false);  // tocar no supera
  assert.strictEqual(ac.evaluateTick('above', 101, 100, 100).trigger, true);
  assert.strictEqual(ac.evaluateTick('above', 99, 100, 98).trigger, false);
});

test('evaluateTick: baja de (below) es un disparo por cruce', function () {
  assert.strictEqual(ac.evaluateTick('below', 99, 100, 101).trigger, true);
  assert.strictEqual(ac.evaluateTick('below', 98, 100, 99).trigger, false);
  assert.strictEqual(ac.evaluateTick('below', 100, 100, 101).trigger, false);
  assert.strictEqual(ac.evaluateTick('below', 101, 100, 102).trigger, false);
});

test('evaluateTick: cruce hacia arriba exige valor previo', function () {
  assert.strictEqual(ac.evaluateTick('crossUp', 100, 100, 99).trigger, true);
  assert.strictEqual(ac.evaluateTick('crossUp', 101, 100, 100).trigger, true);
  assert.strictEqual(ac.evaluateTick('crossUp', 100, 100, 100).trigger, false);
  assert.strictEqual(ac.evaluateTick('crossUp', 99, 100, 98).trigger, false);
  assert.strictEqual(ac.evaluateTick('crossUp', 101, 100, undefined).trigger, false);
  assert.strictEqual(ac.evaluateTick('crossUp', 101, 100, null).trigger, false);
});

test('evaluateTick: cruce hacia abajo exige valor previo', function () {
  assert.strictEqual(ac.evaluateTick('crossDown', 100, 100, 101).trigger, true);
  assert.strictEqual(ac.evaluateTick('crossDown', 99, 100, 100).trigger, true);
  assert.strictEqual(ac.evaluateTick('crossDown', 99, 100, 100.5).trigger, true);
  assert.strictEqual(ac.evaluateTick('crossDown', 99, 100, 98).trigger, false);
  assert.strictEqual(ac.evaluateTick('crossDown', 99, 100, undefined).trigger, false);
});

test('evaluateTick: primera lectura de above/below evalúa el estado', function () {
  assert.deepStrictEqual(ac.evaluateTick('above', 120, 100, undefined), { trigger: true, reason: 'initial' });
  assert.strictEqual(ac.evaluateTick('above', 80, 100, undefined).trigger, false);
  assert.strictEqual(ac.evaluateTick('below', 80, 100, undefined).trigger, true);
  assert.strictEqual(ac.evaluateTick('below', 120, 100, undefined).trigger, false);
});

test('evaluateTick: valores no finitos u operador desconocido no disparan', function () {
  assert.strictEqual(ac.evaluateTick('above', NaN, 100, 99).trigger, false);
  assert.strictEqual(ac.evaluateTick('above', 101, NaN, 99).trigger, false);
  assert.strictEqual(ac.evaluateTick('above', 101, 100, NaN).trigger, true); // NaN prev -> estado inicial
  assert.strictEqual(ac.evaluateTick('raro', 101, 100, 99).trigger, false);
});

test('shouldEvaluateFirst: solo alertas creadas en esta sesión', function () {
  const start = 1000;
  assert.strictEqual(ac.shouldEvaluateFirst({ createdAt: 1500 }, start), true);
  assert.strictEqual(ac.shouldEvaluateFirst({ createdAt: 1000 }, start), true);
  assert.strictEqual(ac.shouldEvaluateFirst({ createdAt: 500 }, start), false);
  assert.strictEqual(ac.shouldEvaluateFirst({ createdAt: 0 }, start), false);
  assert.strictEqual(ac.shouldEvaluateFirst({}, start), false);
  assert.strictEqual(ac.shouldEvaluateFirst(null, start), false);
});

/* ============================================================
 * 9. Validación y saneado de alertas
 * ============================================================ */
function validAlert(overrides) {
  return Object.assign({
    symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 100000, note: '', enabled: true, once: false
  }, overrides || {});
}

test('validateAlert acepta precio, variación negativa y RSI en rango', function () {
  assert.strictEqual(ac.validateAlert(validAlert()).ok, true);
  assert.strictEqual(ac.validateAlert(validAlert({ kind: 'change', op: 'crossDown', value: -5.5 })).ok, true);
  assert.strictEqual(ac.validateAlert(validAlert({ kind: 'rsi', op: 'above', value: 70 })).ok, true);
  assert.strictEqual(ac.validateAlert(validAlert({ kind: 'rsi', op: 'below', value: 0 })).ok, true);
  assert.strictEqual(ac.validateAlert(validAlert({ kind: 'rsi', op: 'below', value: 100 })).ok, true);
});

test('validateAlert rechaza símbolo, tipo, condición y valor inválidos', function () {
  assert.ok(ac.validateAlert(validAlert({ symbolId: '' })).errors.symbolId);
  assert.ok(ac.validateAlert(validAlert({ kind: 'otro' })).errors.kind);
  assert.ok(ac.validateAlert(validAlert({ op: 'otro' })).errors.op);
  assert.ok(ac.validateAlert(validAlert({ value: 'abc' })).errors.value);
  assert.ok(ac.validateAlert(validAlert({ value: 0 })).errors.value);
  assert.ok(ac.validateAlert(validAlert({ value: -10 })).errors.value);
  assert.ok(ac.validateAlert(validAlert({ kind: 'rsi', value: 105 })).errors.value);
  assert.ok(ac.validateAlert(validAlert({ kind: 'rsi', value: -1 })).errors.value);
  const longNote = new Array(220).join('x');
  assert.ok(ac.validateAlert(validAlert({ note: longNote })).errors.note);
  assert.strictEqual(ac.validateAlert(null).ok, false);
});

test('sanitizeAlert aplica valores por defecto y descarta registros inválidos', function () {
  assert.strictEqual(ac.sanitizeAlert(null), null);
  assert.strictEqual(ac.sanitizeAlert({ kind: 'price', op: 'above', value: 1 }), null); // sin símbolo
  assert.strictEqual(ac.sanitizeAlert({ symbolId: 'X', kind: 'raro', op: 'above', value: 1 }), null);
  assert.strictEqual(ac.sanitizeAlert({ symbolId: 'X', kind: 'price', op: 'above', value: 0 }), null);
  assert.strictEqual(ac.sanitizeAlert({ symbolId: 'X', kind: 'rsi', op: 'above', value: 120 }), null);
  const clean = ac.sanitizeAlert({ symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: '100' });
  assert.ok(clean);
  assert.strictEqual(clean.enabled, true);
  assert.strictEqual(clean.once, false);
  assert.strictEqual(clean.triggerCount, 0);
  assert.strictEqual(clean.lastTriggered, null);
  assert.strictEqual(clean.createdAt, 0);
  assert.strictEqual(clean.value, 100);
  assert.ok(clean.id);
  const off = ac.sanitizeAlert(validAlert({ enabled: false, once: true, triggerCount: 3, lastTriggered: 1234 }));
  assert.strictEqual(off.enabled, false);
  assert.strictEqual(off.once, true);
  assert.strictEqual(off.triggerCount, 3);
  assert.strictEqual(off.lastTriggered, 1234);
});

test('normalizeAlerts filtra inválidos y acepta el envoltorio {items}', function () {
  const list = ac.normalizeAlerts([
    validAlert(),
    { symbolId: 'X', kind: 'price', op: 'above', value: 0 },
    null,
    validAlert({ symbolId: 'ETHUSDT', kind: 'rsi', value: 30, op: 'below' })
  ]);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].symbolId, 'BTCUSDT');
  assert.strictEqual(list[1].kind, 'rsi');
  assert.strictEqual(ac.normalizeAlerts({ items: [validAlert()] }).length, 1);
  assert.deepStrictEqual(ac.normalizeAlerts(null), []);
});

test('normalizeHistory ordena, sanea y recorta a 100 entradas', function () {
  const raw = [];
  for (let i = 0; i < 105; i++) {
    raw.push({
      id: 'h' + i, alertId: 'a', symbolId: 'BTCUSDT', label: 'BTC/USDT',
      kind: 'price', op: 'above', value: 100, current: 101 + i,
      message: 'Aviso ' + i, note: '', ts: 1000 + i
    });
  }
  raw.push({ ts: 5000 });          // sin mensaje -> fuera
  raw.push({ message: 'sin ts' }); // sin ts -> fuera
  const clean = ac.normalizeHistory(raw);
  assert.strictEqual(clean.length, 100);
  assert.ok(clean[0].ts > clean[99].ts, 'debe quedar ordenado de más reciente a más antiguo');
  assert.strictEqual(clean[0].ts, 1104);
  assert.deepStrictEqual(ac.normalizeHistory(null), []);
});

test('trimHistory recorta al máximo indicado', function () {
  const list = [{}, {}, {}, {}];
  assert.strictEqual(ac.trimHistory(list, 2).length, 2);
  assert.strictEqual(ac.trimHistory(list, 0).length, 4); // máximo inválido -> límite por defecto
  assert.strictEqual(ac.trimHistory(null, 2).length, 0);
});

test('historyEntry construye la entrada del historial disparado', function () {
  const alert = { id: 'al_1', symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 100000, note: 'mi nota' };
  const entry = ac.historyEntry(alert, 100250, 'BTC/USDT', 1700000000000);
  assert.strictEqual(entry.alertId, 'al_1');
  assert.strictEqual(entry.symbolId, 'BTCUSDT');
  assert.strictEqual(entry.label, 'BTC/USDT');
  assert.strictEqual(entry.kind, 'price');
  assert.strictEqual(entry.current, 100250);
  assert.strictEqual(entry.ts, 1700000000000);
  assert.strictEqual(entry.note, 'mi nota');
  assert.ok(entry.message.indexOf('BTC/USDT') === 0);
  assert.ok(entry.message.indexOf('100.250') >= 0);
});

/* ============================================================
 * 10. Formato y descripciones en español
 * ============================================================ */
test('formatValue formatea precio, variación y RSI', function () {
  assert.ok(/100/.test(ac.formatValue('price', 100)));
  const change = ac.formatValue('change', -5.25);
  assert.ok(/5/.test(change) && /%/.test(change) && /-/.test(change));
  assert.ok(/^71[.,]3$/.test(ac.formatValue('rsi', 71.26)));
  assert.strictEqual(ac.formatValue('price', NaN), '—');
  assert.strictEqual(ac.formatValue('price', null), '—');
});

test('describeAlert y triggerText describen la condición en español', function () {
  const alert = { symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 100000 };
  const described = ac.describeAlert(alert, 'BTC/USDT');
  assert.ok(described.indexOf('BTC/USDT') === 0);
  assert.ok(described.indexOf('supera') > 0);
  assert.ok(described.indexOf('Precio') > 0);

  const changeAlert = { symbolId: 'AAPL', kind: 'change', op: 'crossDown', value: -5 };
  const changeText = ac.describeAlert(changeAlert, 'AAPL');
  assert.ok(changeText.indexOf('Variación 24 h') > 0);
  assert.ok(changeText.indexOf('cruza hacia abajo') > 0);

  const rsiAlert = { symbolId: 'ETHUSDT', kind: 'rsi', op: 'above', value: 70 };
  assert.ok(ac.describeAlert(rsiAlert, 'ETH/USDT').indexOf('RSI(14)') > 0);

  const triggered = ac.triggerText(alert, 100250, 'BTC/USDT');
  assert.ok(triggered.indexOf('valor actual') > 0);
  assert.ok(triggered.indexOf('100.250') > 0);
});

test('etiquetas de tipo y condición', function () {
  assert.strictEqual(ac.kindLabel('price'), 'Precio');
  assert.strictEqual(ac.kindLabel('change'), 'Variación 24 h');
  assert.strictEqual(ac.kindLabel('rsi'), 'RSI(14)');
  assert.strictEqual(ac.opLabel('above'), 'supera');
  assert.strictEqual(ac.opLabel('crossDown'), 'cruza hacia abajo');
  assert.deepStrictEqual(ac.KINDS, ['price', 'change', 'rsi']);
  assert.deepStrictEqual(ac.OPS, ['above', 'below', 'crossUp', 'crossDown']);
});

test('formato monetario y porcentual de IV.util no rompe con valores raros', function () {
  assert.notStrictEqual(U.fmt.money(1234.5, 'USD'), '—');
  assert.ok(/1\D*234/.test(U.fmt.money(1234.5, 'USD')) || /1234/.test(U.fmt.money(1234.5, 'USD')));
  assert.ok(/%/.test(U.fmt.pct(12.345)));
  assert.strictEqual(U.fmt.money(NaN, 'USD'), '—');
  assert.strictEqual(U.fmt.price(Infinity), '—');
});

/* ============================================================
 * 11. Líneas del gráfico
 * ============================================================ */
test('buildLines devuelve solo alertas de precio activas del símbolo', function () {
  const alerts = [
    { id: 'a1', symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 100000, enabled: true },
    { id: 'a2', symbolId: 'BTCUSDT', kind: 'price', op: 'crossDown', value: 90000, enabled: true },
    { id: 'a3', symbolId: 'BTCUSDT', kind: 'price', op: 'above', value: 95000, enabled: false },
    { id: 'a4', symbolId: 'ETHUSDT', kind: 'price', op: 'above', value: 3000, enabled: true },
    { id: 'a5', symbolId: 'BTCUSDT', kind: 'change', op: 'above', value: 5, enabled: true },
    { id: 'a6', symbolId: 'BTCUSDT', kind: 'rsi', op: 'above', value: 70, enabled: true }
  ];
  const lines = ac.buildLines(alerts, 'BTCUSDT');
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0].price, 100000);
  assert.strictEqual(lines[0].color, '#26a69a');
  assert.strictEqual(lines[0].style, 'dashed');
  assert.ok(lines[0].label.indexOf('≥') >= 0);
  assert.strictEqual(lines[1].price, 90000);
  assert.strictEqual(lines[1].color, '#ef5350');
  assert.ok(lines[1].label.indexOf('≤') >= 0);
  assert.deepStrictEqual(ac.buildLines(null, 'BTCUSDT'), []);
});

/* ============================================================
 * 12. Robustez general
 * ============================================================ */
test('la lógica pura no depende del DOM ni de IV.Market', function () {
  assert.strictEqual(typeof document, 'undefined');
  assert.ok(!IV.Market, 'la prueba debe correr sin IV.Market');
  const m = pc.positionMetrics({ symbolId: 'ZZZ', qty: 1, avgPrice: 10 }, { price: 20 });
  assert.strictEqual(m.pnl, 10);
  assert.strictEqual(pc.symbolLabel('ZZZ'), 'ZZZ');
});

test('las funciones puras no lanzan con entradas extremas', function () {
  assert.doesNotThrow(function () { pc.totals(null, null); });
  assert.doesNotThrow(function () { pc.allocation(undefined); });
  assert.doesNotThrow(function () { pc.concentration('x'); });
  assert.doesNotThrow(function () { pc.sortRows(null, 'value', 'desc'); });
  assert.doesNotThrow(function () { pc.parseImport(undefined); });
  assert.doesNotThrow(function () { ac.evaluateTick('above', 1, 2, 3); });
  assert.doesNotThrow(function () { ac.describeAlert(null, null); });
  assert.doesNotThrow(function () { ac.historyEntry(null, null, null, null); });
  assert.doesNotThrow(function () { ac.buildLines(undefined, 'X'); });
});

/* ============================================================
 * 13. Invariantes matemáticos de la cartera (SPEC §27)
 * ============================================================ */
function near(a, b, tol) {
  return typeof a === 'number' && typeof b === 'number' &&
    isFinite(a) && isFinite(b) && Math.abs(a - b) <= (tol == null ? 1e-6 : tol);
}

test('invariantes: P&L = valor - invertido por fila y total; pesos suman 100', function () {
  let seed = 12345;
  const rnd = function () {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const positions = [];
  for (let i = 0; i < 12; i++) {
    positions.push({
      id: 'ip' + i,
      symbolId: 'SYM' + (i % 4),
      qty: Math.round((0.01 + rnd() * 20) * 1000) / 1000,
      avgPrice: Math.round((1 + rnd() * 500) * 100) / 100,
      openedAt: Date.now() - Math.floor(rnd() * 100) * 86400000,
      note: '',
      showEntryRay: rnd() > 0.5
    });
  }
  const quotes = {};
  positions.forEach(function (p) {
    if (quotes[p.symbolId]) return;
    const price = Math.round(p.avgPrice * (0.5 + rnd() * 1.5) * 100) / 100;
    const change = Math.round(price * (rnd() - 0.4) * 0.1 * 100) / 100;
    quotes[p.symbolId] = {
      price: price,
      change: change,
      changePct: (change / (price - change)) * 100
    };
  });
  const t = pc.totals(positions, quotes);
  assert.strictEqual(t.rows.length, 12);
  t.rows.forEach(function (r) {
    assert.ok(near(r.pnl, r.value - r.invested, 0.01), 'fila pnl = value - invested');
    assert.ok(near(r.pnlPct, r.invested > 0 ? (r.pnl / r.invested) * 100 : 0, 1e-6),
      'fila pnlPct coherente');
    assert.ok(isFinite(r.dayPnl), 'fila dayPnl finito');
    assert.ok(r.dayPct === null || isFinite(r.dayPct), 'fila dayPct finito o nulo');
  });
  assert.ok(near(t.pnl, t.marketValue - t.invested, 0.01), 'total pnl = marketValue - invested');
  assert.ok(near(t.pnlPct, t.invested > 0 ? (t.pnl / t.invested) * 100 : 0, 1e-6),
    'total pnlPct coherente');
  const previous = t.marketValue - t.dayPnl;
  if (previous > 0) {
    assert.ok(near(t.dayPct, (t.dayPnl / previous) * 100, 1e-6), 'total dayPct coherente');
  }
  const alloc = pc.allocation(t);
  assert.strictEqual(alloc.length, 4, 'un slice por símbolo');
  const weightSum = alloc.reduce(function (acc, x) { return acc + x.weight; }, 0);
  assert.ok(near(weightSum, 100, 1e-6), 'pesos suman 100 (' + weightSum + ')');
  alloc.forEach(function (a) { assert.ok(isFinite(a.weight), 'peso finito'); });
});

test('P&L del día se deriva cuando falta change o changePct', function () {
  const pos = {
    id: 'd1', symbolId: 'AAA', qty: 2, avgPrice: 100,
    openedAt: Date.now(), showEntryRay: false
  };
  const pctOnly = pc.positionMetrics(pos, { price: 110, changePct: 10 });
  assert.ok(near(pctOnly.dayPnl, 20, 0.01), 'changePct sin change deriva dayPnl');
  assert.ok(near(pctOnly.dayPct, 10, 1e-9), 'changePct sin change conserva %');
  const changeOnly = pc.positionMetrics(pos, { price: 110, change: 10 });
  assert.ok(near(changeOnly.dayPnl, 20, 0.01), 'change sin changePct calcula dayPnl');
  assert.ok(near(changeOnly.dayPct, 10, 1e-6), 'change sin changePct deriva %');
  const none = pc.positionMetrics(pos, { price: 110 });
  assert.strictEqual(none.dayPnl, 0, 'sin datos dayPnl 0');
  assert.strictEqual(none.dayPct, null, 'sin datos dayPct null');
  const both = pc.positionMetrics(pos, { price: 110, change: 10, changePct: 9.5 });
  assert.ok(near(both.dayPnl, 20, 0.01));
  assert.strictEqual(both.dayPct, 9.5, 'con ambos se respeta changePct');
  const badPct = pc.positionMetrics(pos, { price: 110, changePct: -100 });
  assert.strictEqual(badPct.dayPnl, 0, 'changePct -100 no se puede derivar');
  assert.strictEqual(badPct.dayPct, null);
  const negative = pc.positionMetrics(pos, { price: 90, change: -10 });
  assert.ok(near(negative.dayPnl, -20, 0.01), 'día negativo');
  assert.ok(near(negative.dayPct, -10, 1e-6), 'día % negativo derivado');
});

test('cotización 0 o no finita se trata como estimada', function () {
  const pos = { id: 'z', symbolId: 'AAA', qty: 2, avgPrice: 100, openedAt: Date.now() };
  [0, -5, NaN, Infinity, null, undefined, 'x'].forEach(function (bad) {
    const m = pc.positionMetrics(pos, { price: bad, change: 5, changePct: 5 });
    assert.strictEqual(m.estimated, true, 'precio ' + String(bad) + ' => estimada');
    assert.strictEqual(m.price, null);
    assert.strictEqual(m.pnl, 0);
    assert.ok(near(m.value, 200, 1e-9), 'valor = invertido en estimada');
    assert.strictEqual(m.dayPnl, 0);
    assert.strictEqual(m.dayPct, null);
  });
  assert.strictEqual(pc.positionMetrics(pos, null).estimated, true);
  const zeroQty = pc.positionMetrics(
    { id: 'q', symbolId: 'AAA', qty: 0, avgPrice: 100 }, { price: 110, change: 1 });
  assert.strictEqual(zeroQty.value, 0);
  assert.strictEqual(zeroQty.pnl, 0);
  assert.strictEqual(zeroQty.pnlPct, 0);
});

test('openedAt en segundos se normaliza a milisegundos', function () {
  const sec = pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000 });
  assert.ok(sec && sec.openedAt > 1e12, 'segundos → ms');
  const ms = pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000000 });
  assert.strictEqual(ms.openedAt, 1700000000000, 'ms se conserva');
  const bad = pc.sanitizePosition({ symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: Infinity });
  assert.ok(bad && isFinite(bad.openedAt) && bad.openedAt > 0, 'no finito se neutraliza');
  const lines = pc.buildEntryLines([
    { id: 'x', symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000, showEntryRay: true }
  ], {});
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].t > 1e9, 'entryLines no genera 1970');
  assert.ok(lines[0].label.indexOf(' · ') > 0, 'etiqueta con fecha normalizada');
  const data = pc.sanitizeData({
    positions: [{ symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000 }]
  });
  assert.ok(data.positions[0].openedAt > 1e12);
});

test('efectivo importado negativo se neutraliza a 0', function () {
  assert.strictEqual(pc.sanitizeData({ cash: -500, positions: [] }).cash, 0);
  assert.strictEqual(pc.sanitizeData({ cash: -0.01, positions: [] }).cash, 0);
  assert.strictEqual(pc.sanitizeData({ cash: 0, positions: [] }).cash, 0);
  assert.strictEqual(pc.sanitizeData({ cash: '1200,5', positions: [] }).cash, 1200.5);
  assert.strictEqual(pc.sanitizeData({ cash: 'abc', positions: [] }).cash, 0);
});

test('allocation y concentration agregan posiciones duplicadas por símbolo', function () {
  const now = Date.now();
  const t = pc.totals([
    { id: 'd1', symbolId: 'BTCUSDT', qty: 1, avgPrice: 100, openedAt: now },
    { id: 'd2', symbolId: 'BTCUSDT', qty: 1, avgPrice: 200, openedAt: now },
    { id: 'e1', symbolId: 'ETHUSDT', qty: 1, avgPrice: 100, openedAt: now }
  ], {
    BTCUSDT: { price: 300, change: 0, changePct: 0 },
    ETHUSDT: { price: 100, change: 0, changePct: 0 }
  });
  assert.strictEqual(t.marketValue, 700);
  assert.strictEqual(t.invested, 400);
  assert.strictEqual(t.pnl, 300);
  const alloc = pc.allocation(t);
  assert.strictEqual(alloc.length, 2, 'un solo slice por símbolo');
  const btc = alloc.filter(function (a) { return a.symbolId === 'BTCUSDT'; })[0];
  assert.strictEqual(btc.value, 600, 'valores del mismo símbolo se suman');
  assert.strictEqual(btc.count, 2);
  assert.deepStrictEqual(btc.ids, ['d1', 'd2']);
  assert.ok(near(btc.weight, (600 / 700) * 100, 1e-9));
  const weightSum = alloc.reduce(function (acc, x) { return acc + x.weight; }, 0);
  assert.ok(near(weightSum, 100, 1e-9), 'pesos suman 100');
  const conc = pc.concentration(t);
  assert.strictEqual(conc.symbolId, 'BTCUSDT');
  assert.ok(near(conc.weight, (600 / 700) * 100, 1e-9));
  assert.strictEqual(conc.over, true);
  const duplicated = pc.totals([
    { id: 'x', symbolId: 'AAA', qty: 1, avgPrice: 100, openedAt: now },
    { id: 'y', symbolId: 'AAA', qty: 1, avgPrice: 100, openedAt: now }
  ], { AAA: { price: 100, change: 0, changePct: 0 } });
  assert.ok(near(pc.concentration(duplicated).weight, 100, 1e-9));
  const zero = pc.allocation([{ symbolId: 'AAA', value: 0 }, { symbolId: 'BBB', value: 0 }]);
  assert.strictEqual(zero.length, 2);
  zero.forEach(function (a) { assert.strictEqual(a.weight, 0, 'total 0 no produce NaN'); });
});

test('totales sin NaN/Infinity con cantidades y cotizaciones raras', function () {
  const t = pc.totals([
    { id: 'r', symbolId: 'AAA', qty: NaN, avgPrice: 100, openedAt: Date.now() },
    { id: 's', symbolId: 'BBB', qty: 2, avgPrice: 'x', openedAt: Date.now() },
    { id: 'u', symbolId: 'CCC', qty: 1, avgPrice: 100, openedAt: Date.now() }
  ], {
    AAA: { price: 110, change: 1 },
    BBB: { price: 50 },
    CCC: { price: Infinity, change: NaN, changePct: NaN }
  });
  [t.marketValue, t.invested, t.pnl, t.pnlPct, t.dayPnl].forEach(function (v) {
    assert.ok(isFinite(v), 'total finito: ' + v);
  });
  t.rows.forEach(function (r) {
    ['value', 'invested', 'pnl', 'pnlPct', 'dayPnl'].forEach(function (k) {
      assert.ok(isFinite(r[k]), 'fila ' + k + ' finito');
    });
    assert.ok(r.dayPct === null || isFinite(r.dayPct));
  });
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
