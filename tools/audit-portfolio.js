/*!
 * InverTrack · auditoría matemática de la cartera (sin red ni DOM).
 * Comprueba invariantes de IV.Portfolio.calc con casos aleatorios y de borde.
 * Ejecutar: node tools/audit-portfolio.js
 */
'use strict';

const path = require('path');
require(path.join(__dirname, '..', 'js', 'util.js'));
require(path.join(__dirname, '..', 'js', 'portfolio.js'));

const IV = globalThis.IV;
const pc = IV.Portfolio.calc;
const EPS = 1e-6;

let checks = 0;
const failures = [];

function ok(cond, label, detail) {
  checks++;
  if (!cond) failures.push(label + (detail ? ' — ' + detail : ''));
}
function near(a, b, tol) {
  return typeof a === 'number' && typeof b === 'number' && isFinite(a) && isFinite(b) && Math.abs(a - b) <= (tol == null ? EPS : tol);
}

function randomPositions(n, seed) {
  let s = seed || 1;
  const rnd = function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: 'p' + i,
      symbolId: 'SYM' + (i % 3),
      qty: Math.round((0.01 + rnd() * 20) * 1000) / 1000,
      avgPrice: Math.round((1 + rnd() * 500) * 100) / 100,
      openedAt: Date.now() - Math.floor(rnd() * 200) * 86400000,
      note: '',
      showEntryRay: rnd() > 0.5
    });
  }
  return out;
}

function quoteMap(positions, mode, seed) {
  let s = seed || 7;
  const rnd = function () { s = (s * 1103515245 + 12345) >>> 0; return s / 4294967296; };
  const map = {};
  positions.forEach(function (p) {
    if (mode === 'none') return;
    const price = Math.round((p.avgPrice * (0.5 + rnd() * 1.5)) * 100) / 100;
    if (mode === 'full') {
      const change = Math.round((price * (rnd() - 0.4) * 0.1) * 100) / 100;
      map[p.symbolId] = { price: price, change: change, changePct: (change / (price - change)) * 100 };
    } else if (mode === 'pctOnly') {
      map[p.symbolId] = { price: price, changePct: (rnd() - 0.3) * 20 };
    } else if (mode === 'changeOnly') {
      map[p.symbolId] = { price: price, change: (rnd() - 0.3) * price * 0.1 };
    } else if (mode === 'zero') {
      map[p.symbolId] = { price: 0, change: 0, changePct: 0 };
    } else if (mode === 'partial') {
      if (p.symbolId !== 'SYM2') {
        const change = (rnd() - 0.4) * price * 0.1;
        map[p.symbolId] = { price: price, change: change, changePct: (change / (price - change)) * 100 };
      }
    }
  });
  return map;
}

/* 1. Invariantes con cotizaciones completas en 40 escenarios aleatorios */
for (let seed = 1; seed <= 40; seed++) {
  const positions = randomPositions(1 + (seed % 6), seed * 3 + 11);
  const quotes = quoteMap(positions, 'full', seed * 7 + 3);
  const t = pc.totals(positions, quotes);
  t.rows.forEach(function (r) {
    ok(near(r.value - r.invested, r.pnl, 0.01), 'fila P&L = valor - invertido', r.symbolId);
    ok(near(r.pnlPct, r.invested > 0 ? (r.pnl / r.invested) * 100 : 0, 1e-6), 'fila P&L % coherente', r.symbolId);
  });
  ok(near(t.pnl, t.marketValue - t.invested, 0.01), 'total P&L = valor - invertido', 'seed ' + seed);
  ok(near(t.pnlPct, t.invested > 0 ? (t.pnl / t.invested) * 100 : 0, 1e-6), 'total P&L % coherente', 'seed ' + seed);
  if (t.prevValue == null) { /* no previsto */ }
  const prev = t.marketValue - t.dayPnl;
  if (prev > 0) ok(near(t.dayPct, (t.dayPnl / prev) * 100, 1e-6), 'total P&L día % coherente', 'seed ' + seed);
  const alloc = pc.allocation(t.rows);
  const sum = alloc.reduce(function (a, x) { return a + x.weight; }, 0);
  if (t.marketValue > 0) ok(near(sum, 100, 1e-6), 'pesos de asignación suman 100', 'seed ' + seed + ' sum=' + sum);
}

/* 2. Posiciones estimadas: P&L 0 y valor = invertido */
{
  const positions = randomPositions(4, 99);
  const t = pc.totals(positions, {});
  t.rows.forEach(function (r) {
    ok(r.estimated === true, 'sin cotización => estimada');
    ok(near(r.pnl, 0, 1e-9), 'estimada P&L 0');
    ok(near(r.value, r.invested, 1e-6), 'estimada valor = invertido');
  });
  ok(near(t.marketValue, t.invested, 1e-6), 'totales estimados: valor = invertido');
  ok(near(t.pnl, 0, 1e-9), 'totales estimados: P&L 0');
}

/* 3. Casos de borde de cotización */
{
  const positions = [{ id: 'a', symbolId: 'AAA', qty: 2, avgPrice: 100, openedAt: Date.now(), showEntryRay: false }];
  const zero = pc.positionMetrics(positions[0], { price: 0, change: 0, changePct: 0 });
  ok(zero.estimated === true, 'precio 0 se trata como sin cotización (no valor 0)');
  ok(near(zero.pnl, 0), 'precio 0 no genera P&L -100%');

  const pctOnly = pc.positionMetrics(positions[0], { price: 110, changePct: 10 });
  const expectedPnl = (110 - 110 / 1.1) * 2;
  ok(near(pctOnly.dayPnl, expectedPnl, 0.01), 'changePct sin change deriva P&L día', 'dayPnl=' + pctOnly.dayPnl);
  ok(near(pctOnly.dayPct, 10, 1e-9), 'changePct sin change conserva % día');

  const changeOnly = pc.positionMetrics(positions[0], { price: 110, change: 10 });
  ok(near(changeOnly.dayPnl, 20, 0.01), 'change sin changePct calcula P&L día');
  ok(near(changeOnly.dayPct, 10, 0.01), 'change sin changePct deriva % día', 'dayPct=' + changeOnly.dayPct);

  const noDay = pc.positionMetrics(positions[0], { price: 110 });
  ok(near(noDay.dayPnl, 0), 'sin datos de día: P&L día 0');
  ok(noDay.dayPct == null, 'sin datos de día: % día nulo');

  const zeroQty = pc.positionMetrics({ id: 'z', symbolId: 'AAA', qty: 0, avgPrice: 100 }, { price: 110, change: 1 });
  ok(near(zeroQty.value, 0) && near(zeroQty.pnl, 0), 'cantidad 0 no produce NaN');
}

/* 4. Normalización de openedAt (segundos vs milisegundos) y efectivo negativo */
{
  const sec = pc.sanitizePosition({ id: 's', symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000 });
  ok(sec && sec.openedAt > 1e12, 'openedAt en segundos se normaliza a ms', sec ? String(sec.openedAt) : 'null');
  const ms = pc.sanitizePosition({ id: 'm', symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000000 });
  ok(ms && ms.openedAt === 1700000000000, 'openedAt en ms se conserva');

  const lines = pc.buildEntryLines([{ id: 'x', symbolId: 'AAA', qty: 1, avgPrice: 10, openedAt: 1700000000, showEntryRay: true }], {});
  ok(lines.length === 1 && lines[0].t > 1e9, 'entryLines no genera fechas de 1970', lines[0] ? String(lines[0].t) : 'sin línea');

  const neg = pc.sanitizeData({ cash: -500, positions: [] });
  ok(neg.cash >= 0, 'efectivo importado negativo se corrige', 'cash=' + neg.cash);
}

/* 5. Duplicados del mismo símbolo: los totales no se descuadran */
{
  const positions = [
    { id: 'd1', symbolId: 'BTCUSDT', qty: 1, avgPrice: 100, openedAt: Date.now() },
    { id: 'd2', symbolId: 'BTCUSDT', qty: 1, avgPrice: 200, openedAt: Date.now() }
  ];
  const t = pc.totals(positions, { BTCUSDT: { price: 300, change: 0, changePct: 0 } });
  ok(near(t.marketValue, 600), 'duplicados valor total');
  ok(near(t.invested, 300), 'duplicados invertido total');
  ok(near(t.pnl, 300), 'duplicados P&L total');
  ok(near(pc.concentration(t.rows).weight, 100), 'duplicados concentración 100%');
}

console.log('Auditoría de cartera: ' + checks + ' comprobaciones · ' + failures.length + ' fallos');
if (failures.length) {
  failures.forEach(function (f) { console.log('  ✗ ' + f); });
  process.exit(1);
}
console.log('OK: invariantes matemáticos de la cartera');
