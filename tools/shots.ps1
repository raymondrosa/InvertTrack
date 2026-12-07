# InverTrack - tools/shots.ps1
# Genera tools/shot.html (shell de index.html con un escenario inyectado) y captura
# pantallas reales con Edge headless en tools/shots/.
# Uso: powershell -ExecutionPolicy Bypass -File tools\shots.ps1 [-Only main,ai]
param(
  [string]$Only = ""
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
$outDir = Join-Path $here "shots"
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (-not (Test-Path $edge)) { throw "No se encontro Edge" }

# ---------- 1) Generar tools/shot.html ----------
$html = [System.IO.File]::ReadAllText((Join-Path $repo "index.html"), [System.Text.Encoding]::UTF8)
if (-not $html.Contains("<head>")) { throw "index.html sin <head>" }
$html = $html.Replace("<head>", "<head>`n<base href=`"../`">")

$seed = @'
<script>
/* SEMILLAS DE ESCENARIO (solo para capturas; se ejecuta antes de app.js) */
(function () {
  try {
    var sc = (location.hash || '').replace(/^#/, '') || 'main';
    var U = window.IV && IV.util;
    if (!U) return;
    var KEY = 'state.v1';
    var st = U.storage.get(KEY, null) || {};
    st.settings = st.settings || {};
    if (sc === 'light') {
      st.settings.theme = 'light';
      U.storage.set(KEY, st);
    } else if (sc === 'tablet' || sc === 'mobile') {
      st.settings.viewMode = sc;
      st.collapsedTouched = false;
      st.collapsed = { left: false, right: false };
      U.storage.set(KEY, st);
    } else if (sc === 'collapsed') {
      st.collapsed = { left: true, right: true };
      st.collapsedTouched = true;
      U.storage.set(KEY, st);
    } else if (sc === 'ai-settings') {
      st.tab = 'settings';
      st.settings.viewMode = 'desktop';
      var aiSeed = st.settings.ai || {};
      aiSeed.provider = 'openrouter';
      aiSeed.baseUrl = 'https://openrouter.ai/api/v1';
      aiSeed.model = 'deepseek/deepseek-chat-v3-0324:free';
      aiSeed.rememberKey = true;
      st.settings.ai = aiSeed;
      U.storage.set(KEY, st);
    } else if (sc === 'portfolio') {
      st.tab = 'portfolio';
      U.storage.set(KEY, st);
      U.storage.set('portfolio.v1', {
        cash: 2500,
        currency: 'USD',
        positions: [
          { id: 'pos_bitcoin', symbolId: 'BTCUSDT', qty: 0.42, avgPrice: 48200, openedAt: Date.now() - 86400000 * 120, note: 'Largo plazo' },
          { id: 'pos_eth', symbolId: 'ETHUSDT', qty: 3.5, avgPrice: 2650, openedAt: Date.now() - 86400000 * 80, note: 'ETH core' },
          { id: 'pos_sol', symbolId: 'SOLUSDT', qty: 28, avgPrice: 176, openedAt: Date.now() - 86400000 * 45, note: '' },
          { id: 'pos_aapl', symbolId: 'AAPL', qty: 12, avgPrice: 214, openedAt: Date.now() - 86400000 * 200, note: 'Dividendos' }
        ]
      });
    } else if (sc === 'alerts') {
      st.tab = 'alerts';
      U.storage.set(KEY, st);
      U.storage.set('alerts.v1', [
        { id: 'al_1', symbolId: 'BTCUSDT', kind: 'price', op: 'crossUp', value: 58500, note: 'Ruptura de resistencia diaria', enabled: true, once: false, createdAt: Date.now() - 3600000, lastTriggered: null, triggerCount: 0 },
        { id: 'al_2', symbolId: 'BTCUSDT', kind: 'price', op: 'below', value: 52000, note: 'Soporte clave', enabled: true, once: true, createdAt: Date.now() - 7200000, lastTriggered: Date.now() - 600000, triggerCount: 1 },
        { id: 'al_3', symbolId: 'ETHUSDT', kind: 'change', op: 'crossDown', value: -5, note: 'Caida fuerte del dia', enabled: true, once: false, createdAt: Date.now() - 1800000, lastTriggered: null, triggerCount: 0 },
        { id: 'al_4', symbolId: 'BTCUSDT', kind: 'rsi', op: 'above', value: 70, note: 'Sobrecompra RSI', enabled: false, once: false, createdAt: Date.now() - 900000, lastTriggered: null, triggerCount: 0 }
      ]);
    } else if (sc === 'ray-note' || sc === 'coords') {
      st.settings.viewMode = 'desktop';
      U.storage.set(KEY, st);
      var nowR = Date.now();
      var tR = Math.floor(nowR / 3600000) * 3600;
      U.storage.set('drawings.BTCUSDT', [
        {
          id: 'ray1', type: 'ray',
          points: [{ t: tR - 3600 * 30, price: 56200 }, { t: tR - 3600 * 10, price: 53100 }],
          color: '#2962ff', width: 2, style: 'solid', created: nowR - 86400000, updated: nowR - 86400000,
          note: {
            text: 'Rayo de referencia: si rompe 55.200 con volumen, busco continuacion hacia 57.000. Vigilar cierre de vela.',
            author: 'Raymond', createdAt: nowR - 86400000, updatedAt: nowR - 86400000
          }
        },
        {
          id: 'rect1', type: 'rect',
          points: [{ t: tR - 3600 * 18, price: 54500 }, { t: tR - 3600 * 8, price: 53800 }],
          color: '#26a69a', width: 2, style: 'solid', created: nowR - 3600000, updated: nowR - 3600000
        }
      ]);
    } else if (sc === 'scales') {
      st.settings.viewMode = 'desktop';
      U.storage.set(KEY, st);
    } else if (sc === 'portfolio-math') {
      st.settings.viewMode = 'desktop';
      st.tab = 'portfolio';
      U.storage.set(KEY, st);
      U.storage.set('portfolio.v1', {
        cash: 500,
        currency: 'USD',
        positions: [
          { id: 'pm_btc1', symbolId: 'BTCUSDT', qty: 0.2, avgPrice: 50000, openedAt: Date.now() - 86400000 * 20, note: '', showEntryRay: false },
          { id: 'pm_btc2', symbolId: 'BTCUSDT', qty: 0.3, avgPrice: 52000, openedAt: Date.now() - 86400000 * 5, note: '', showEntryRay: false },
          { id: 'pm_eth', symbolId: 'ETHUSDT', qty: 2, avgPrice: 3000, openedAt: Date.now() - 86400000 * 10, note: '', showEntryRay: false },
          { id: 'pm_est', symbolId: 'ZZZZ', qty: 10, avgPrice: 100, openedAt: Date.now() - 86400000 * 2, note: 'Sin cotizacion: estimada', showEntryRay: false }
        ]
      });
    } else if (sc === 'entry-touch') {
      st.settings.viewMode = 'desktop';
      st.tab = 'portfolio';
      U.storage.set(KEY, st);
      U.storage.set('portfolio.v1', {
        cash: 800,
        currency: 'USD',
        positions: [
          { id: 'pt_btc', symbolId: 'BTCUSDT', qty: 0.5, avgPrice: 45000, openedAt: Date.now() - 86400000 * 30, note: 'Compra escalonada', showEntryRay: true },
          { id: 'pt_eth', symbolId: 'ETHUSDT', qty: 3, avgPrice: 3000, openedAt: Date.now() - 86400000 * 30, note: '', showEntryRay: false }
        ]
      });
    } else if (sc === 'coinbase') {
      st.settings.viewMode = 'desktop';
      st.settings.market = st.settings.market || {};
      st.settings.market.cryptoSource = 'coinbase';
      U.storage.set(KEY, st);
    } else if (sc === 'ai-model-browser') {
      st.settings.viewMode = 'desktop';
      st.tab = 'settings';
      U.storage.set(KEY, st);
    } else if (sc === 'ai-free') {
      st.settings.viewMode = 'desktop';
      st.settings.ai = st.settings.ai || {};
      st.settings.ai.provider = 'pollinations';
      st.settings.ai.baseUrl = 'https://text.pollinations.ai/openai';
      st.settings.ai.model = 'openai';
      st.tab = 'settings';
      U.storage.set(KEY, st);
    } else if (sc === 'fractional') {
      st.settings.viewMode = 'desktop';
      st.tab = 'portfolio';
      U.storage.set(KEY, st);
      U.storage.set('portfolio.v1', {
        cash: 200,
        currency: 'USD',
        positions: [
          { id: 'frac_btc', symbolId: 'BTCUSDT', qty: 0.00005, avgPrice: 49000, openedAt: Date.now() - 86400000 * 3, note: 'Compra fraccionaria', showEntryRay: true },
          { id: 'frac_eth', symbolId: 'ETHUSDT', qty: 0.5, avgPrice: 3500, openedAt: Date.now() - 86400000 * 10, note: '', showEntryRay: false }
        ]
      });
    } else if (sc === 'ai-chat') {
      st.settings.viewMode = 'desktop';
      st.tab = 'ai';
      st.settings.ai = st.settings.ai || {};
      st.settings.ai.provider = 'none';
      U.storage.set(KEY, st);
    } else if (sc === 'ai-tabs' || sc === 'ai-tabs-technical') {
      st.settings.viewMode = 'desktop';
      st.tab = 'ai';
      st.settings.ai = st.settings.ai || {};
      st.settings.ai.provider = 'none';
      U.storage.set(KEY, st);
    } else if (sc === 'stock-premarket') {
      st.settings.viewMode = 'desktop';
      st.symbolId = 'AAPL';
      st.watchlist = ['AAPL', 'MSFT', 'NVDA', 'BTCUSDT'];
      U.storage.set(KEY, st);
    } else if (sc === 'ai-output-expand') {
      st.settings.viewMode = 'desktop';
      st.tab = 'ai';
      st.settings.ai = st.settings.ai || {};
      st.settings.ai.provider = 'none';
      U.storage.set(KEY, st);
    } else if (sc === 'draw-tab') {
      st.settings.viewMode = 'desktop';
      st.leftTab = 'draw';
      U.storage.set(KEY, st);
    } else if (sc === 'notes') {
      st.tab = 'notes';
      U.storage.set(KEY, st);
      var nowN = Date.now();
      var t0 = Math.floor(nowN / 3600000) * 3600;
      U.storage.set('drawings.BTCUSDT', [
        { id: 'cm1', type: 'comment', points: [{ t: t0 - 3600 * 30, price: 57200 }], text: 'Ojo: resistencia en 57.200. Si cierra por encima con volumen, abro largo con stop bajo el m\u00ednimo del d\u00eda.', author: 'Raymond', color: '#2962ff', width: 2, style: 'solid', created: nowN - 3600000 * 5, updated: nowN - 3600000 * 5 },
        { id: 'cm2', type: 'comment', points: [{ t: t0 - 3600 * 10, price: 54100 }], text: 'Soporte clave en 53.900-54.000. Rompi\u00f3 a la baja; esperar confirmaci\u00f3n antes de comprar.', author: 'Ana', color: '#26a69a', width: 2, style: 'solid', created: nowN - 3600000 * 26, updated: nowN - 3600000 * 26 },
        { id: 'cm3', type: 'comment', points: [{ t: t0 - 3600 * 2, price: 54800 }], text: 'RSI en 35, vigilo posible rebote. El volumen de la \u00faltima hora es bajo.', author: 'Raymond', color: '#f5a623', width: 2, style: 'solid', created: nowN - 3600000 * 2, updated: nowN - 3600000 * 2 }
      ]);
    } else if (sc === 'profiles') {
      if (!IV.util.profiles.list().some(function (p) { return p.name === 'Ana'; })) {
        IV.util.profiles.create('Ana');
      }
      U.storage.set('drawings.BTCUSDT', [
        { id: 'cmx', type: 'comment', points: [{ t: Math.floor(Date.now() / 3600000) * 3600, price: 54500 }], text: 'Comentario de Raymond para ver el chip firmado en el gr\u00e1fico.', author: 'Raymond', color: '#2962ff', width: 2, style: 'solid', created: Date.now(), updated: Date.now() }
      ]);
    } else if (sc === 'import-preview') {
      st.tab = 'ai';
      U.storage.set(KEY, st);
      var nowI = Date.now();
      var tI = Math.floor(nowI / 3600000) * 3600;
      U.storage.set('drawings.BTCUSDT', [
        { id: 'imp1', type: 'comment', points: [{ t: tI - 3600 * 6, price: 54900 }], text: 'Nota de ejemplo que viaja dentro del archivo .json.', author: 'Raymond', color: '#2962ff', width: 2, style: 'solid', created: nowI - 3600000 * 6, updated: nowI - 3600000 * 6 },
        { id: 'imp2', type: 'trendline', points: [{ t: tI - 3600 * 20, price: 56500 }, { t: tI - 3600 * 4, price: 54500 }], color: '#26a69a', width: 2, style: 'solid', created: nowI - 86400000, updated: nowI - 86400000 }
      ]);
    } else if (sc === 'range-5a') {
      st.settings.viewMode = 'desktop';
      st.range = '5A';
      st.interval = '1d';
      U.storage.set(KEY, st);
    } else if (sc === 'entry-ray') {
      st.settings.viewMode = 'desktop';
      st.tab = 'portfolio';
      U.storage.set(KEY, st);
      U.storage.set('portfolio.v1', {
        cash: 1200,
        currency: 'USD',
        positions: [
          { id: 'pos_btc_entry', symbolId: 'BTCUSDT', qty: 0.42, avgPrice: 52800, openedAt: Date.now() - 86400000 * 24, note: 'Entrada por ruptura', showEntryRay: true },
          { id: 'pos_eth_entry', symbolId: 'ETHUSDT', qty: 2.1, avgPrice: 3300, openedAt: Date.now() - 86400000 * 12, note: '', showEntryRay: false }
        ]
      });
    } else if (sc === 'resized') {
      st.settings.viewMode = 'desktop';
      st.layout = { left: 340, right: 480, paneRatio: 0.38 };
      U.storage.set(KEY, st);
    } else if (sc === 'stock-providers') {
      st.tab = 'settings';
      st.settings.viewMode = 'desktop';
      U.storage.set(KEY, st);
    }
  } catch (e) { /* silencio: las capturas no deben romperse */ }
})();
</script>
'@

$scenario = @'
<script>
/* ESCENARIO DE CAPTURA */
(function () {
  var sc = (location.hash || '').replace(/^#/, '') || 'main';
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function waitFor(fn, timeout) {
    var t0 = Date.now();
    return new Promise(function (resolve) {
      (function tick() {
        var ok = false;
        try { ok = !!fn(); } catch (e) { ok = false; }
        if (ok) return resolve(true);
        if (Date.now() - t0 > (timeout || 15000)) return resolve(false);
        setTimeout(tick, 120);
      })();
    });
  }
  function clickText(txt) {
    var els = Array.prototype.slice.call(document.querySelectorAll('button, .tab, .tf-btn, .dd-item, .sym-item'));
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].textContent || '').replace(/\s+/g, ' ').trim();
      if (t.indexOf(txt) >= 0) { els[i].click(); return els[i]; }
    }
    return null;
  }
  /* Pinta de forma sincrona para que la captura no dependa de requestAnimationFrame
     (con --virtual-time-budget el frame puede quedar sin ejecutar). */
  function forcePaint() {
    try {
      var c = IV.App && IV.App.getChart && IV.App.getChart();
      if (!c) return;
      try { if (typeof c.resize === 'function') c.resize(); } catch (e) { /* ignore */ }
      if (typeof c._render === 'function') c._render();
      else if (typeof c.requestDraw === 'function') c.requestDraw();
      /* invalidar layout para que el compositor headless vuelva a rasterizar el canvas */
      try {
        var host = document.getElementById('chartHost');
        if (host) {
          host.style.transform = 'translateZ(0)';
          void host.offsetHeight;
          host.style.transform = '';
        }
      } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  async function run() {
    try {
      var chart = IV.App && IV.App.getChart && IV.App.getChart();
      if (chart) {
        await waitFor(function () { return chart.geometry().candles > 100; }, 20000);
      }
      await sleep(500);
      forcePaint();

      if (sc === 'ai') {
        IV.App.openTab('ai');
        await sleep(450);
        clickText('Informe completo');
        await waitFor(function () {
          var box = document.querySelector('#tab-ai .ai-lg, #tab-ai .md, #tab-ai [data-report]');
          return box && (box.textContent || '').length > 600;
        }, 25000);
        await sleep(400);
      } else if (sc === 'drawings') {
        var layer = chart.layers.draw;
        var g = chart.geometry();
        var r = layer.getBoundingClientRect();
        function P(type, x, y) {
          layer.dispatchEvent(new PointerEvent(type, {
            clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true,
            pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0,
            buttons: type === 'pointerup' ? 0 : 1
          }));
        }
        function draw(tool, pts) {
          IV.Drawings.setTool(tool);
          for (var i = 0; i < pts.length; i++) {
            var x = pts[i][0], y = pts[i][1];
            if (i === 0) P('pointerdown', x, y);
            P('pointermove', x, y);
            if (i === pts.length - 1) P('pointerup', x, y);
          }
        }
        var W = g.plot.w, H = g.plot.h;
        draw('trendline', [[W * 0.18, H * 0.78], [W * 0.62, H * 0.34]]);
        draw('hline', [[W * 0.5, H * 0.52]]);
        draw('rect', [[W * 0.66, H * 0.28], [W * 0.9, H * 0.5]]);
        draw('fib', [[W * 0.1, H * 0.85], [W * 0.26, H * 0.42]]);
        draw('position', [[W * 0.72, H * 0.64], [W * 0.72, H * 0.78], [W * 0.72, H * 0.44]]);
        await sleep(250);
        IV.Drawings.setTool('cursor');
        await sleep(150);
        P('pointerdown', W * 0.4, H * 0.62);
        P('pointerup', W * 0.4, H * 0.62);
        await sleep(400);
      } else if (sc === 'portfolio') {
        IV.App.openTab('portfolio');
        await waitFor(function () {
          return document.querySelectorAll('#tab-portfolio .pf-row, #tab-portfolio tbody tr').length >= 3;
        }, 12000);
        await sleep(700);
      } else if (sc === 'alerts') {
        IV.App.openTab('alerts');
        await waitFor(function () {
          return document.querySelectorAll('#tab-alerts .al-item, #tab-alerts .al-row').length >= 2;
        }, 10000);
        await sleep(600);
      } else if (sc === 'notes') {
        IV.App.openTab('notes');
        await waitFor(function () {
          return document.querySelectorAll('#tab-notes .nt-item').length >= 2;
        }, 12000);
        await sleep(500);
        /* seleccionar un comentario en el grafico para mostrar la barra de estilo */
        try {
          var c0 = document.querySelector('#chartHost');
          if (c0) {
            var g0 = chart.geometry();
            var lay = chart.layers.draw;
            var r0 = lay.getBoundingClientRect();
            var x0 = r0.left + chart.xForTime((JSON.parse(localStorage.getItem(Object.keys(localStorage).filter(function (k) { return /drawings\.BTCUSDT$/.test(k); })[0]) || '[]')[2] || {}).points[0].t);
            var y0 = r0.top + chart.yForPrice(54800);
            lay.dispatchEvent(new PointerEvent('pointerdown', { clientX: x0, clientY: y0, bubbles: true, pointerId: 1, isPrimary: true }));
            lay.dispatchEvent(new PointerEvent('pointerup', { clientX: x0, clientY: y0, bubbles: true, pointerId: 1, isPrimary: true }));
          }
        } catch (e) { /* ignore */ }
        await sleep(400);
      } else if (sc === 'ray-note' || sc === 'coords') {
        await sleep(1200);
        try {
          var D0 = IV.Drawings;
          var list0 = (D0 && D0.getDrawings) ? D0.getDrawings() : [];
          var ray0 = (list0 || []).filter(function (d) { return d.type === 'ray'; })[0];
          if (ray0) {
            D0.setTool('cursor');
            D0.select(ray0.id);
            await sleep(500);
            if (sc === 'coords') {
              var sel0 = D0.getSelected ? D0.getSelected() : null;
              if (sel0 && IV.App.openCoordinatesEditor) IV.App.openCoordinatesEditor(sel0);
              await sleep(700);
            }
          }
        } catch (e) { /* ignore */ }
        await sleep(400);
      } else if (sc === 'range-5a' || sc === 'resized') {
        await sleep(1600);
        forcePaint();
      } else if (sc === 'entry-ray') {
        IV.App.openTab('portfolio');
        await waitFor(function () {
          return document.querySelectorAll('#tab-portfolio .pf-row').length >= 1;
        }, 12000);
        await sleep(1200);
      } else if (sc === 'stock-providers') {
        IV.App.openTab('settings');
        await waitFor(function () { return document.querySelector('#tab-settings'); }, 5000);
        await sleep(400);
        var titles2 = Array.prototype.slice.call(document.querySelectorAll('#tab-settings .section-title'));
        for (var tj = 0; tj < titles2.length; tj++) {
          if ((titles2[tj].textContent || '').indexOf('Datos de mercado') >= 0) {
            titles2[tj].scrollIntoView({ block: 'start' });
            break;
          }
        }
        await sleep(700);
      } else if (sc === 'scales') {
        await waitFor(function () { return chart && chart.geometry && chart.geometry().candles > 100; }, 20000);
        await sleep(900);
        try {
          var g = chart.geometry();
          var pm = (g.priceMin + g.priceMax) / 2;
          var half = Math.max(1, (g.priceMax - g.priceMin) * 0.32);
          if (chart.setPriceScaleMode) {
            chart.setPriceScaleMode('manual', { min: pm - half, max: pm + half });
          }
          await sleep(300);
        } catch (e) { /* ignore */ }
        await sleep(700);
        forcePaint();
      } else if (sc === 'portfolio-math') {
        IV.App.openTab('portfolio');
        await waitFor(function () {
          return document.querySelectorAll('#tab-portfolio .pf-row').length >= 1;
        }, 12000);
        await sleep(1200);
        forcePaint();
      } else if (sc === 'entry-touch') {
        await waitFor(function () {
          return chart && chart.geometry && chart.geometry().candles > 100;
        }, 24000);
        await waitFor(function () {
          var D = IV.Drawings;
          var ds = D && D.getDrawings ? D.getDrawings() : [];
          return ds.some(function (d) { return d.source === 'position' && d.lastTouchT; });
        }, 12000);
        IV.App.openTab('portfolio');
        await sleep(1200);
        forcePaint();
        await sleep(500);
        forcePaint();
      } else if (sc === 'coinbase') {
        await waitFor(function () { return chart && chart.geometry && chart.geometry().candles > 100; }, 24000);
        await sleep(1200);
        forcePaint();
        await sleep(500);
        forcePaint();
      } else if (sc === 'ai-model-browser') {
        IV.App.openTab('settings');
        await waitFor(function () { return document.querySelector('#tab-settings'); }, 5000);
        await sleep(500);
        try { IV.App.openModelBrowser('openrouter'); } catch (e) { /* ignore */ }
        await waitFor(function () { return document.querySelectorAll('#mbList .mb-row').length > 0; }, 18000);
        await sleep(900);
      } else if (sc === 'ai-free') {
        IV.App.openTab('settings');
        await waitFor(function () { return document.querySelector('#tab-settings'); }, 5000);
        await sleep(400);
        var t3 = Array.prototype.slice.call(document.querySelectorAll('#tab-settings .section-title'));
        for (var k3 = 0; k3 < t3.length; k3++) {
          if ((t3[k3].textContent || '').indexOf('Inteligencia') >= 0) { t3[k3].scrollIntoView({ block: 'start' }); break; }
        }
        await sleep(800);
      } else if (sc === 'fractional') {
        await waitFor(function () { return chart && chart.geometry && chart.geometry().candles > 100; }, 24000);
        await waitFor(function () {
          var D = IV.Drawings;
          var ds = D && D.getDrawings ? D.getDrawings() : [];
          return ds.some(function (d) { return d.source === 'position'; });
        }, 10000);
        IV.App.openTab('portfolio');
        await sleep(1200);
        forcePaint();
        await sleep(500);
        forcePaint();
      } else if (sc === 'ai-chat') {
        IV.App.openTab('ai');
        await waitFor(function () { return document.querySelector('.ai-chip'); }, 8000);
        await sleep(600);
        var chip = document.querySelector('.ai-chip');
        if (chip) chip.click();
        await waitFor(function () { return document.querySelectorAll('.ai-msg-bot').length >= 2; }, 8000);
        await sleep(800);
        var exp = document.querySelector('#aiChatExpand');
        if (exp) exp.click();
        await sleep(800);
      } else if (sc === 'ai-tabs') {
        IV.App.openTab('ai');
        await waitFor(function () { return document.querySelector('#tab-ai [data-ai-tab]'); }, 8000);
        await sleep(600);
        var chipT = document.querySelector('#tab-ai .ai-chip');
        if (chipT) chipT.click();
        await waitFor(function () { return document.querySelectorAll('#tab-ai .ai-msg-bot').length >= 2; }, 8000);
        await sleep(800);
      } else if (sc === 'ai-tabs-technical') {
        IV.App.openTab('ai');
        await waitFor(function () { return document.querySelector('#tab-ai [data-ai-tab="technical"]'); }, 8000);
        await sleep(500);
        var tabBtn = document.querySelector('#tab-ai [data-ai-tab="technical"]');
        if (tabBtn) tabBtn.click();
        await sleep(500);
        var runBtn = document.querySelector('#tab-ai [data-mode="technical"]') || document.querySelector('#tab-ai .ai-pane button');
        if (runBtn) runBtn.click();
        await waitFor(function () {
          var md = document.querySelector('#tab-ai .ai-md');
          return md && (md.textContent || '').trim().length > 40;
        }, 20000);
        await sleep(900);
      } else if (sc === 'stock-premarket') {
        await waitFor(function () { return chart && chart.geometry && chart.geometry().candles > 50; }, 24000);
        await sleep(1000);
        try {
          IV.App.applyExtendedQuote('AAPL', { ok: true, source: 'yahoo', marketState: 'pre', pre: { price: 352.4, changePct: 1.24 }, post: null });
          IV.App.applyExtendedQuote('MSFT', { ok: true, source: 'yahoo', marketState: 'pre', pre: { price: 488.15, changePct: 0.62 }, post: null });
        } catch (e) { /* ignore */ }
        await sleep(600);
        forcePaint();
      } else if (sc === 'ai-output-expand') {
        IV.App.openTab('ai');
        await waitFor(function () { return document.querySelector('#tab-ai [data-ai-tab="resumen"]'); }, 8000);
        var rtab = document.querySelector('#tab-ai [data-ai-tab="resumen"]');
        if (rtab) rtab.click();
        await sleep(500);
        var fullBtn = document.querySelector('#tab-ai [data-mode="full"]');
        if (fullBtn) fullBtn.click();
        await waitFor(function () {
          var md = document.querySelector('#tab-ai .ai-md');
          return md && (md.textContent || '').trim().length > 80;
        }, 20000);
        await sleep(700);
        var expOut = document.querySelector('#aiOutputExpand');
        if (expOut && expOut.getAttribute('aria-pressed') !== 'true') { try { expOut.click(); } catch (e) { /* ignore */ } }
        await sleep(700);
      } else if (sc === 'draw-tab') {
        await waitFor(function () { return chart && chart.geometry && chart.geometry().candles > 100; }, 20000);
        await sleep(1200);
        forcePaint();
        await sleep(400);
        forcePaint();
      } else if (sc === 'profiles') {
        IV.App.openProfiles();
        await sleep(700);
      } else if (sc === 'import-preview') {
        IV.App.showImportPreview(IV.util.profiles.exportData(), 'invertrack_raymond_2026-12-03.json');
        await sleep(700);
      } else if (sc === 'settings') {
        IV.App.openTab('settings');
        await sleep(700);
      } else if (sc === 'ai-settings') {
        IV.App.openTab('settings');
        await waitFor(function () { return document.querySelector('#tab-settings'); }, 5000);
        await sleep(400);
        var titles = Array.prototype.slice.call(document.querySelectorAll('#tab-settings .section-title'));
        for (var ti = 0; ti < titles.length; ti++) {
          if ((titles[ti].textContent || '').indexOf('Inteligencia') >= 0) {
            titles[ti].scrollIntoView({ block: 'start' });
            break;
          }
        }
        await sleep(700);
      } else if (sc === 'tablet' || sc === 'mobile' || sc === 'collapsed') {
        await sleep(1300);
      } else if (sc === 'picker') {
        IV.App.openSymbolPicker();
        await sleep(600);
        var inp = document.querySelector('.modal input');
        if (inp) {
          inp.value = 'ETH';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await sleep(900);
      } else if (sc === 'interval') {
        var dayBtn = document.querySelector('#intervalBar .tf-btn[data-tf="1d"]');
        if (dayBtn) dayBtn.click();
        await sleep(2500);
        forcePaint();
      } else if (sc === 'stock') {
        IV.App.openSymbolPicker();
        await sleep(500);
        var stockInput = document.querySelector('.modal input');
        if (stockInput) {
          stockInput.value = 'AAPL';
          stockInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await sleep(900);
        var stockItem = document.querySelector('.modal .sym-item[data-id="AAPL"]') || document.querySelector('.modal .sym-item');
        if (stockItem) stockItem.click();
        await waitFor(function () { return chart && chart.geometry().candles > 50; }, 20000);
        await sleep(1800);
        forcePaint();
      } else {
        await sleep(1200);
      }
      forcePaint();
      document.documentElement.setAttribute('data-shot', sc);
    } catch (e) {
      document.title = 'SHOT ERROR: ' + (e && e.message ? e.message : e);
    }
  }

  window.addEventListener('load', function () { setTimeout(run, 300); });
})();
</script>
'@

$html = $html.Replace('<script src="js/app.js"></script>', $seed + "`n" + '<script src="js/app.js"></script>')
$html = $html.Replace('</body>', $scenario + "`n</body>")
$shotHtml = Join-Path $here "shot.html"
[System.IO.File]::WriteAllText($shotHtml, $html, [System.Text.UTF8Encoding]::new($false))
Write-Host "shot.html generado: $shotHtml"

# ---------- 2) Escenarios ----------
$all = @(
  @{ name = 'main';      hash = 'main';      w = 1600; h = 900; budget = 14000 },
  @{ name = 'ai';        hash = 'ai';        w = 1600; h = 900; budget = 26000 },
  @{ name = 'drawings';  hash = 'drawings';  w = 1600; h = 900; budget = 18000 },
  @{ name = 'portfolio'; hash = 'portfolio'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'alerts';    hash = 'alerts';    w = 1600; h = 900; budget = 18000 },
  @{ name = 'notes';     hash = 'notes';     w = 1600; h = 900; budget = 20000 },
  @{ name = 'profiles';  hash = 'profiles';  w = 1600; h = 900; budget = 20000 },
  @{ name = 'import-preview'; hash = 'import-preview'; w = 1600; h = 900; budget = 20000 },
  @{ name = 'settings';  hash = 'settings';  w = 1600; h = 900; budget = 16000 },
  @{ name = 'picker';    hash = 'picker';    w = 1600; h = 900; budget = 16000 },
  @{ name = 'light';     hash = 'light';     w = 1600; h = 900; budget = 14000 },
  @{ name = 'interval';  hash = 'interval';  w = 1600; h = 900; budget = 22000 },
  @{ name = 'stock';     hash = 'stock';     w = 1600; h = 900; budget = 26000 },
  @{ name = 'narrow';    hash = 'main';      w = 1024; h = 768; budget = 14000 },
  @{ name = 'portfolio-narrow'; hash = 'portfolio'; w = 1024; h = 768; budget = 18000 },
  @{ name = 'tablet';    hash = 'tablet';    w = 1280; h = 800; budget = 16000 },
  @{ name = 'mobile';    hash = 'mobile';    w = 500; h = 900; budget = 16000 },
  @{ name = 'collapsed'; hash = 'collapsed'; w = 1600; h = 900; budget = 16000 },
  @{ name = 'ai-settings'; hash = 'ai-settings'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'ray-note';  hash = 'ray-note';  w = 1600; h = 900; budget = 22000 },
  @{ name = 'coords';    hash = 'coords';    w = 1600; h = 900; budget = 22000 },
  @{ name = 'range-5a';  hash = 'range-5a';  w = 1600; h = 900; budget = 30000 },
  @{ name = 'entry-ray'; hash = 'entry-ray'; w = 1600; h = 900; budget = 24000 },
  @{ name = 'resized';   hash = 'resized';   w = 1600; h = 900; budget = 20000 },
  @{ name = 'stock-providers'; hash = 'stock-providers'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'scales';   hash = 'scales';   w = 1600; h = 900; budget = 24000 },
  @{ name = 'portfolio-math'; hash = 'portfolio-math'; w = 1600; h = 900; budget = 24000 },
  @{ name = 'entry-touch'; hash = 'entry-touch'; w = 1600; h = 900; budget = 28000 },
  @{ name = 'coinbase'; hash = 'coinbase'; w = 1600; h = 900; budget = 26000 },
  @{ name = 'ai-model-browser'; hash = 'ai-model-browser'; w = 1600; h = 900; budget = 30000 },
  @{ name = 'ai-free'; hash = 'ai-free'; w = 1600; h = 900; budget = 20000 },
  @{ name = 'fractional'; hash = 'fractional'; w = 1600; h = 900; budget = 26000 },
  @{ name = 'ai-chat'; hash = 'ai-chat'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'ai-tabs'; hash = 'ai-tabs'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'ai-tabs-technical'; hash = 'ai-tabs-technical'; w = 1600; h = 900; budget = 28000 },
  @{ name = 'stock-premarket'; hash = 'stock-premarket'; w = 1600; h = 900; budget = 18000 },
  @{ name = 'ai-output-expand'; hash = 'ai-output-expand'; w = 1600; h = 900; budget = 24000 },
  @{ name = 'draw-tab'; hash = 'draw-tab'; w = 1600; h = 900; budget = 20000 }
)

if ($Only) {
  $wanted = $Only.Split(',') | ForEach-Object { $_.Trim() }
  $all = $all | Where-Object { $wanted -contains $_.name }
}

$baseUrl = ([uri]("file:///" + ($shotHtml.Replace('\', '/').Replace(' ', '%20')))).AbsoluteUri
$failed = 0
foreach ($s in $all) {
  $name = $s.name
  $prof = Join-Path $env:TEMP ("ivshot_" + $name)
  if (Test-Path $prof) { Remove-Item -Recurse -Force $prof -ErrorAction SilentlyContinue }
  $png = Join-Path $outDir ($name + ".png")
  if (Test-Path $png) { Remove-Item $png -Force }
  $url = $baseUrl + "#" + $s.hash
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $edge -ArgumentList @(
    "--headless=old", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--user-data-dir=$prof", "--window-size=$($s.w),$($s.h)",
    "--virtual-time-budget=$($s.budget)", "--screenshot=`"$png`"", $url
  ) -PassThru -Wait
  $sw.Stop()
  if ((Test-Path $png) -and ((Get-Item $png).Length -gt 20000)) {
    Write-Host ("[OK]   {0,-10} {1,6} KB  {2} ms" -f $name, [math]::Round((Get-Item $png).Length / 1KB), $sw.ElapsedMilliseconds)
  } else {
    Write-Host ("[FAIL] {0,-10} exit={1} {2} ms" -f $name, $p.ExitCode, $sw.ElapsedMilliseconds)
    $failed++
  }
  if (Test-Path $prof) { Remove-Item -Recurse -Force $prof -ErrorAction SilentlyContinue }
}

Write-Host ""
if ($failed -eq 0) { Write-Host "Capturas OK -> tools/shots" } else { Write-Host "$failed capturas fallaron"; exit 1 }
