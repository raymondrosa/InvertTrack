# InverTrack — Especificación técnica y contratos de módulos

> **Léelo completo antes de escribir código.** Este documento es el contrato entre módulos.
> Todos trabajamos en el mismo disco y en el mismo workspace. Cada quien escribe **solo sus archivos**.

---

## 1. Producto

**InverTrack** es una aplicación web de análisis de inversiones tipo TradingView, en **español**, que:

- Muestra un gráfico de velas interactivo (zoom, desplazamiento, crosshair) con volumen, indicadores superpuestos y un oscilador.
- Permite **dibujar** líneas, rayos, horizontales, verticales, rectángulos, retrocesos de Fibonacci, flechas, textos, mediciones y posiciones (entrada/stop/objetivo) con edición y persistencia.
- Muestra **watchlist con cotizaciones en tiempo real** (cripto por WebSocket de Binance; acciones/índices vía proveedor configurable o demo).
- Gestiona **alertas** de precio/% con notificación del navegador, sonido, historial y líneas sobre el gráfico.
- Gestiona una **cartera** de posiciones con P&L en vivo y asignación de capital.
- Incluye una **IA integrada**: motor local de análisis técnico/fundamental (siempre disponible) + chat/análisis con LLM opcional (OpenAI-compatible o Gemini).

### Restricciones duras

1. **Sin dependencias externas ni build tools.** Nada de React, TradingView, jQuery, npm, CDN de librerías.
2. **Scripts clásicos** (`<script src>`), no ES modules. Debe funcionar abriendo `index.html` con doble clic (`file://`).
3. **Sin `import`/`export` ni top-level await.** Solo IIFE que cuelgan su API de `window.IV`.
4. **Todo el texto visible al usuario en español.**
5. Código que corra en navegadores modernos (Chrome/Edge/Firefox/Safari recientes): ES2020 (`const/let`, arrow, async/await, optional chaining `?.`, `??`).
6. **Nunca** romper la app por un fallo de red o de un proveedor de datos: degradar con mensajes y datos demo.
7. Nada de `alert()`, `prompt()`, `confirm()` nativos. Usar `IV.util.modal/prompt/confirm/toast`.
8. No escribir `console.log` en producción (usar `IV.util.log`, que solo imprime si `IV.debug === true`).

---

## 2. Estructura de archivos y propiedad

| Archivo | Dueño | Contenido |
|---|---|---|
| `index.html` | **Lead** | Shell HTML, contenedores, orden de scripts |
| `css/app.css` | **Lead** | Tema, layout, componentes globales, utilidades |
| `js/util.js` | **Lead** | Utilidades compartidas (`IV.util`) |
| `js/app.js` | **Lead** | Integración, estado, watchlist, ajustes, modales, atajos |
| `js/indicators.js` | **data-dev** | `IV.Indicators` |
| `js/market.js` | **data-dev** | `IV.Market` (catálogo, proveedores, tiempo real, fundamentales) |
| `js/chart.js` | **chart-dev** | `IV.Chart` (motor canvas) |
| `js/drawings.js` | **drawings-dev** | `IV.Drawings` (herramientas de dibujo) |
| `js/portfolio.js` | **panels-dev** | `IV.Portfolio` (cartera) |
| `js/alerts.js` | **panels-dev** | `IV.Alerts` (alertas) |
| `js/ai.js` | **ai-dev** | `IV.AI` (análisis local + LLM) |
| `tests/*.test.js` | cada dev | Pruebas de lógica pura ejecutables con node |
| `tools/*` | **Lead** | Verificación, build |

**Regla de oro:** solo se edita el archivo propio (y los tests propios). Si un archivo compartido necesita un cambio, se reporta al Lead; no se toca.

### Orden de carga (ya definido en `index.html`)

`util.js` → `indicators.js` → `market.js` → `chart.js` → `drawings.js` → `portfolio.js` → `alerts.js` → `ai.js` → `app.js`

Cada módulo debe estar disponible en el momento en que se carga `app.js`, **sin** ejecutar trabajo pesado al cargar (solo definir API). Todo se inicializa desde `IV.App.init()`.

### Plantilla obligatoria de archivo

```js
/*!
 * InverTrack · js/miModulo.js
 * Descripción breve.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  // ... implementación ...

  IV.MiModulo = { /* API pública */ };
})(typeof window !== 'undefined' ? window : globalThis);
```

- Indentación 2 espacios, punto y coma, `const`/`let`.
- Cabecera de archivo con comentario de propósito, autor (rol) y fecha.
- Si hay una desviación consciente de este SPEC, documentarla en un comentario `/* DESVIACIÓN: ... */` y reportarla.

---

## 3. Modelo de datos compartido

### Vela (candle)

```js
{ t: 1733251200, o: 96850.4, h: 97210.8, l: 96402.1, c: 97011.2, v: 412.83 }
```

- `t` = **inicio de la vela en segundos Unix UTC** (no milisegundos).
- Orden **ascendente**, sin duplicados, como máximo ~1000 elementos en el gráfico.
- `o/h/l/c/v` numéricos y finitos (`v` puede ser 0).

### Símbolo (symbol spec)

```js
{
  id: 'BTCUSDT',              // único, estable, usado en storage y UI
  label: 'BTC/USDT',          // etiqueta visible
  name: 'Bitcoin',            // nombre largo
  type: 'crypto',             // 'crypto' | 'stock' | 'index' | 'fx' | 'commodity' | 'etf'
  currency: 'USD',
  exchange: 'Binance',        // texto para mostrar
  basePrice: 97000,           // precio de referencia para datos demo
  sources: {                  // símbolos por proveedor (todos opcionales)
    binance: 'BTCUSDT',
    bybit: 'BTCUSDT',
    coinbase: 'BTC-USD',
    kraken: 'XBTUSD',
    twelvedata: 'BTC/USD',
    yahoo: 'BTC-USD',
    coingecko: 'bitcoin'
  }
}
```

`IV.Market.byId(id)` siempre devuelve un spec para los ids del catálogo; para ids desconocidos debe devolver un spec sintético válido (para símbolos personalizados).

### Cotización (quote)

```js
{ id, price, change, changePct, high, low, volume, ts, source, demo }
```

`change` y `changePct` son variación 24 h (o de sesión para acciones). `ts` = ms.

---

## 4. `IV.util` — API disponible

Ya está implementada en `js/util.js`. **Leerla antes de usarla.** Resumen:

```js
IV.util.$ / $$ / el(tag, props, ...hijos) / esc / text / append / clear
IV.util.fmt.num(v, dec=2) / fmt.price(v) / fmt.pct(v, dec=2, signed) / fmt.money(v, cur='USD')
         fmt.compact(v) / fmt.qty(v) / fmt.time(tsSec, tf) / fmt.date(tsSec) / fmt.dateTime(tsMs)
         fmt.timeOnly(tsMs) / fmt.ago(tsMs) / fmt.duration(ms) / fmt.decimalsFor(v)
IV.util.clamp / lerp / roundTo / sum / mean / median / stdev / groupBy / uniq / uniqBy / sortBy
         hashCode(str) / escapeRegex / deepClone / safeJson / sleep / isNum / uid(prefix)
         debounce(fn, ms) / throttle(fn, ms)
IV.util.storage.get(key, def) / set(key, val) / remove(key) / rawKeys() / exportAll() / importAll(data) / clearAll()
IV.util.bus.on(evt, fn) -> off / once / off / emit(evt, payload) / count(evt)
IV.util.toast(msg, 'info'|'success'|'error'|'warn', ms)
IV.util.modal({title, body, actions, width, dismissible}) -> {el, body, close}
IV.util.confirm(msg, {title, okLabel, danger}) -> Promise<boolean>
IV.util.prompt(title, initial, {hint, placeholder, multiline, required}) -> Promise<string|null>
IV.util.sound('alert'|'ok'|'click') / notify(title, body) / requestNotifyPermission() -> Promise
IV.util.download(filename, content, mime) / pickFile(accept) -> Promise<{name,text}|null> / copyText(text)
IV.util.md(text) -> HTML (markdown seguro)  // para respuestas de IA
IV.util.domReady(fn) / log(...) / toCSV(rows, headers)
IV.util.TF ({'1m':60000,...}) / TF_LIST / intervalMs(tf) / LOCALE
```

**`IV.util.el`**: props especiales `class`, `text`, `html`, `style` (objeto|string), `dataset`, `attrs`, `on` ({click: fn}) u `onclick: fn`. Los hijos se pasan como argumentos restantes (arrays anidados permitidos).

---

## 5. `IV.Indicators` (data-dev)

Funciones **puras**, deterministas, sin DOM. Toda función que devuelve serie retorna `[{t, v}]` alineado por vela (solo desde que hay suficientes datos).

```js
sma(candles, period) -> [{t,v}]
ema(candles, period) -> [{t,v}]
wma(candles, period) -> [{t,v}]
rsi(candles, period=14) -> [{t,v}]                 // Wilder, 0..100
macd(candles, {fast=12, slow=26, signal=9}) -> {macd:[{t,v}], signal:[{t,v}], hist:[{t,v}]}
bollinger(candles, {period=20, mult=2}) -> {upper, mid, lower}   // [{t,v}], {t,v}]...
atr(candles, period=14) -> [{t,v}]
stoch(candles, {k=14, d=3, smooth=3}) -> {k:[{t,v}], d:[{t,v}]}
vwap(candles, {period=null}) -> [{t,v}]            // anclado al inicio de la serie si period=null
obv(candles) -> [{t,v}]
adx(candles, period=14) -> [{t,v}]
swingPoints(candles, {lookback=5}) -> [{index, t, price, kind:'high'|'low'}]
supportResistance(candles, {lookback=120, tolerancePct=0.6, maxLevels=6})
   -> { levels:[{price, strength:1..5, touches, kind:'support'|'resistance'|'both'}],
        support:number|null, resistance:number|null }
fibLevels(high, low) -> [{ratio, label, price}]    // 0, .236, .382, .5, .618, .786, 1
detectPatterns(candles) -> [{index, kind, direction:'bull'|'bear'|'neutral', name, note}]
analyze(candles) -> snapshot   // ver abajo
```

### `analyze(candles)` — resumen técnico completo

```js
{
  ok: true,
  last, prevClose, change, changePct,
  ema20, ema50, ema200, sma20, sma50, sma200, vwap,
  trend: { direction:'up'|'down'|'side', strength:0..100, label, emaAligned, priceVsEma200, slopePct },
  momentum: { rsi, rsiState:'sobrecompra'|'sobreventa'|'neutro', macdValue, macdSignal, macdHist, macdState, stochK, stochD },
  volatility: { atr, atrPct, bbWidth, bbPctB, regime:'baja'|'media'|'alta' },
  volume: { last, avg20, ratio, state:'bajo'|'normal'|'alto' },
  levels: { support, resistance, supports:[...], resistances:[...], pivots: [...] },
  structure: { higherHighs, higherLows, lowerHighs, lowerLows, description },
  range: { high, low, high52w, low52w, drawdownPct, distToHighPct, distToLowPct },
  patterns: [{name, direction, note}],
  score: -100..100,          // positivo = sesgo alcista
  verdict: 'Alcista fuerte'|'Alcista'|'Neutro'|'Bajista'|'Bajista fuerte',
  risk: { atrPct, label, suggestedStop, target1, target2, rr },
  stats: { candles, from, to, intervalSec }
}
```

Si hay menos de 60 velas, `ok:false` con `reason` y los campos disponibles. No lanzar excepciones.

**Rigor:** usa datos reales de las velas, sin números mágicos inventados. Puedes añadir funciones extra (p. ej. `ichimoku`) si son puras y están documentadas.

---

## 6. `IV.Market` (data-dev)

### API pública

```js
init(config)                        // configura; la llama app.js al arrancar
getConfig()                         // copia de la config activa
catalog                             // array de specs curado (~200: cripto, acciones, índices, divisas, materias primas)
byId(id) -> spec                    // sintético si no existe
search(query, limit=12) -> [spec]   // busca por id, label, name, exchange
candles(specOrId, interval, {limit=600, force=false}={})
    -> Promise<{ candles, source, demo, error, meta }>
quote(specOrId) -> Promise<quote|null>
subscribeQuotes(specs, cb) -> unsubscribe
    // cb(quotesById, {source, ts}); una sola conexión WS compartida y un solo poller
watchCandles(specOrId, interval, cb) -> unsubscribe
    // cb(candle, {closed, source, demo}); para la vela en curso / nuevas velas
fundamentals(specOrId) -> Promise<{ok, source, data, error}>
getStatus() -> { online, provider, demo, lastError, crypto:{connected, host}, stocks:{provider, ok}, ts }
```

Config (viene de `settings.market` de app.js):

```js
{
  cryptoHost: 'api.binance.com',   // o 'data-api.binance.vision' | 'api.binance.us'
  stockProvider: 'auto',           // 'auto' | 'twelvedata' | 'yahoo' | 'demo'
  twelveKey: '',                   // clave gratuita de twelvedata.com
  coingeckoKey: '',                // opcional (demo key)
  corsProxies: ['https://api.allorigins.win/raw?url={url}'],  // {url} se reemplaza con encodeURIComponent
  demo: true,                      // usar datos sintéticos si un proveedor falla
  pollSec: 20
}
```

### Requisitos de comportamiento

- **Cripto (tiempo real real):** REST de Binance (`/api/v3/klines`, `/api/v3/ticker/24hr`), WebSocket combinado `wss://stream.binance.com:9443/stream?streams=...` con `@kline_<tf>` para el gráfico y `@miniTicker` para la watchlist. Si el host falla, probar alternativas (`data-api.binance.vision`, `api.binance.us`). Si falla el WS, hacer polling REST cada `pollSec`.
- **Acciones/índices/divisas:** si `stockProvider === 'twelvedata'` o hay `twelveKey`, usar `https://api.twelvedata.com/time_series` y `/quote` (API key, CORS permitido). Si `yahoo`, usar `https://query1.finance.yahoo.com/v8/finance/chart/...` a través de los proxies CORS configurados. Si `auto`: twelvedata si hay clave, luego yahoo con proxies, luego demo.
- **Demo:** generador determinista (semilla = `hashCode(id + interval)`) de precios realistas por GBM a partir de `basePrice`; velas completas hasta "ahora"; cotizaciones sintéticas cada ~1.5 s. Marcar siempre `demo:true`. La app debe poder funcionar 100 % en demo.
- **Degradación:** `candles()` nunca rechaza la promesa por un fallo de proveedor: devuelve `{candles: demoCandles, demo:true, error:'motivo'}` si `config.demo`, o `{candles: [], demo:false, error}` si no. `quote()` devuelve `null` si no hay dato.
- **Caché:** por `id|interval`, TTL 45 s (`force` la ignora); deduplicar peticiones concurrentes. Máximo 8 peticiones simultáneas al proveedor por defecto.
- **Timeouts:** 12 s por petición con `AbortController`. Reintento con backoff exponencial (máx 3) para WS (1 s, 2 s, 4 s, máx 15 s).
- **Intervalos:** `['1m','5m','15m','30m','1h','4h','1d','1w']`. Mapear a cada proveedor correctamente (Binance directo; twelvedata `1min…1day,1week`; yahoo `1m…1d,1wk` con rangos válidos).
- **`subscribeQuotes`:** recibe un array de specs; internamente mantiene la unión de símbolos suscritos entre todos los llamadores y una única conexión. Emite la primera respuesta con datos en caché (si existen) y luego actualizaciones. Devuelve función para cancelar solo ese callback.
- **`watchCandles`:** para cripto usa el stream `@kline`; para el resto actualiza la vela en curso desde los polls; en demo emite cada 1 s. Debe debouncear a ~4 Hz como máximo.
- **`fundamentals`:**
  - Cripto → CoinGecko `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=<ids>&price_change_percentage=7d,30d,1y` (CORS OK, sin clave; con `coingeckoKey` usar cabecera `x-cg-demo-api-key`). Cachear 5 min.
  - Acciones/índices → si hay `twelveKey`: `/profile` + `/statistics`; si no, devolver `{ok:false, error:'Configura una clave de Twelve Data para fundamentales de acciones.'}`.
  - Datos normalizados: `{ marketCap, volume24h, circulating, totalSupply, maxSupply, ath, athChangePct, high52, low52, avgVolume, pe, eps, dividendYield, beta, sector, industry, changes:{d1,d7,d30,d90,y1}, source, asOf }`.
- Emitir `IV.util.bus.emit('market:status', status)` cuando cambie el estado de conexión/fallback.
- **Catálogo mínimo:** 80 cripto (las principales y algunas medianas; `sources.binance`, `sources.coingecko`), 90 acciones US (AAPL, MSFT, NVDA, TSLA, AMZN, GOOGL, META, AMD, JPM, V, KO, ...), 15 índices (`^GSPC`, `^IXIC`, `^DJI`, `^RUT`, `^VIX`, `^GDAXI`, `^FTSE`, `^N225`, `^HSI`, `^IBEX`, `^STOXX50E`, ...), 15 pares FX, 8 materias primas (oro, plata, petróleo...), 6 ETF. Incluir `basePrice` razonable.
- Los datos se obtienen del lado del navegador; es normal que algunos proveedores exijan clave o proxy CORS: la app debe explicarlo en Ajustes, no fallar.

---

## 7. `IV.Chart` (chart-dev) — motor de gráfico canvas

`new IV.Chart(containerEl, opts)`. Crea su propio DOM dentro del contenedor (`chart-canvas` para precio, `draw-canvas` encima para dibujos). El contenedor `#chartHost` ya existe (`.chart-host`, `position:relative`).

### Opciones

```js
{
  theme: 'dark'|'light',
  showVolume: true,
  rightAxis: 64,        // px reservados
  timeAxis: 28,
  initialBars: 160,
  paneRatio: 0.26       // altura del oscilador
}
```

Los colores se leen de las variables CSS del `documentElement` en `setTheme`/`resize`:
`--chart-bg`, `--chart-grid`, `--chart-text`, `--chart-text-2`, `--chart-up`, `--chart-down`,
`--chart-crosshair`, `--chart-watermark`. Con fallback a constantes si no existen.

### Métodos

```js
setData(candles, {resetView=true})   // reemplaza serie; resetea zoom si resetView
updateLast(candle)                   // misma vela -> reemplaza; t mayor -> agrega; t menor -> ignora
setTimeframe(tf)                     // formatea eje temporal y calcula duración de vela
setIndicators(list)                  // [{type:'ema'|'sma'|'bb'|'vwap', period, mult?, color?}]
setPane(pane)                        // null | {type:'rsi',period} | {type:'macd',fast,slow,signal} | {type:'stoch',k,d}
setPriceLines(lines)                 // [{price, color, label, style:'solid'|'dashed'|'dotted'}]
setTheme(theme)
requestDraw()                        // agenda repintado (rAF, deduplicado)
fitContent()                         // ver últimas `initialBars` y autoscale
resize()                             // recalcula tamaño (llamado desde app al cambiar paneles)
destroy()
snapshot() -> dataURL PNG            // combina velas + overlay de dibujos sobre fondo
getVisible() -> {from, to}           // índices visibles (to exclusivo)
geometry() -> { ... }                // ver abajo
xForIndex(i) / indexForX(x) / yForPrice(p) / priceForY(y)
xForTime(t) / timeForX(x)
layers = { price: canvas, draw: canvas }
el = contenedor raíz creado
```

### `geometry()` (píxeles CSS)

```js
{
  dpr, width, height,
  plot:  {x, y, w, h},          // área de velas (sin ejes)
  priceAxis: {x, y, w, h},
  timeAxis: {x, y, w, h},
  pane:  {x, y, w, h} | null,   // área del oscilador (sobre el eje temporal)
  barSpacing,                   // px por vela (>= 1)
  priceMin, priceMax,           // rango del eje de precios
  paneMin, paneMax,             // rango del oscilador o null
  visible: {from, to},          // índices (pueden ser fraccionarios)
  candles: n
}
```

**Convención de coordenadas (crítica para drawings):**

- `xForIndex(i) = plot.x + (i - visible.from + 0.5) * barSpacing` (centro de la vela `i`, `i` admite fracciones).
- `indexForX(x) = visible.from + (x - plot.x) / barSpacing - 0.5` (inversa exacta).
- `yForPrice(p) = plot.y + (priceMax - p) / (priceMax - priceMin) * plot.h`.
- `priceForY(y) = priceMax - (y - plot.y) / plot.h * (priceMax - priceMin)`.
- `xForTime(t)`: buscar la vela por tiempo; interpolar entre velas vecinas; **fuera de rango** extrapolar con la duración del marco temporal (nunca devolver `null` si hay velas).

### Interacción y eventos (bus)

- Rueda del ratón: zoom anclado al cursor (mín. 20 velas, máx. 4000 o `candles.length`).
- Arrastrar sobre el área de velas: desplazar (pan).
- Doble clic: `fitContent()`.
- Crosshair al mover; se oculta al salir.
- Emitir: `chart:draw`, `chart:crosshair` ({x,y,index,time,price,inside,candle}), `chart:click` ({x,y,index,time,price,button,event}), `chart:dblclick`, `chart:contextmenu` ({x,y,index,price,event}), `chart:pan`, `chart:zoom`, `chart:resize`, `chart:visible` ({from,to,bars}).
- **Importante:** los listeners de puntero van en el `container` (no en `draw-canvas`). Si `IV.Drawings` captura un evento (su canvas está encima), hará `stopPropagation()`; el chart no debe asumir que siempre recibe los eventos.

### Dibujo del gráfico (calidad visual TradingView)

- Velas rojo/verde con cuerpo y mechas, borde fino; `up = #26a69a`, `down = #ef5350`.
- Volumen en el 18 % inferior del área de velas con alpha ~0.28, coloreado como su vela.
- Rejilla horizontal/vertical sutil; etiquetas del eje de precios a la derecha (5–7 niveles, decimales adaptativos) y del eje temporal abajo.
- Leyenda superior izquierda: `SÍMBOLO · TF` y `O H L C` del crosshair (o última vela) + variación con color.
- Línea de último precio horizontal punteada + etiqueta en el eje.
- Indicadores: líneas de 1–2 px con colores por defecto (EMA20 `#f5a623`, EMA50 `#4caf50`, EMA200 `#e91e63`, BB `#7e57c2`), leyenda con valor actual.
- Oscilador: RSI con zonas 30/70, MACD con histograma, Estocástico con 20/80.
- Crosshair con líneas discontinuas y etiquetas de precio/tiempo en los ejes.
- Estado sin datos: mensaje centrado ("Cargando velas…", "Sin datos").
- Marca de agua grande con el símbolo y "InverTrack" muy sutil.
- DPR correcto (`devicePixelRatio`), nitidez de texto; rendimiento: solo dibujar velas visibles, ≤ 60 fps.

---

## 8. `IV.Drawings` (drawings-dev)

Capa de dibujos sobre `chart.layers.draw` (canvas 2D encima del gráfico, mismo tamaño). 

```js
IV.Drawings.init({chart, container})   // una vez, tras crear el Chart
tools = [...]                          // definición de herramientas para la toolbar
setTool(id) / getTool()
setStyle({color, width, style}) / getStyle()
getSelected() / select(id) / deleteSelected() / deleteById(id) / clearAll()
setSymbol(symbolId)                    // carga dibujos persistidos de ese símbolo
refresh()                              // repintar (también escucha chart:draw)
onToolChange(cb) / onChange(cb) / onSelectionChange(cb) -> off
exportData() / importData(data)
```

### Herramientas (`tools`)

Cada item: `{id, name, key, icon, hint}` donde `icon` es una cadena SVG inline (24×24, `stroke="currentColor"`).

| id | Nombre | Tecla | Puntos | Comportamiento |
|---|---|---|---|---|
| `cursor` | Seleccionar | `V` | — | Seleccionar/arrastrar/editar |
| `trendline` | Línea de tendencia | `T` | 2 | Segmento entre 2 puntos |
| `ray` | Rayo | `R` | 2 | Se prolonga a la derecha |
| `hline` | Línea horizontal | `H` | 1 | Solo precio |
| `vline` | Línea vertical | `J` | 1 | Solo tiempo |
| `rect` | Rectángulo | `B` | 2 | Relleno translúcido |
| `fib` | Retroceso Fibonacci | `F` | 2 | Niveles 0 .236 .382 .5 .618 .786 1 con etiquetas |
| `text` | Texto | `X` | 1 + texto | Pide texto con `IV.util.prompt` |
| `arrow` | Flecha | `A` | 2 | Punto + punta |
| `measure` | Medir | `M` | 2 | Δ precio, Δ %, barras; no se guarda (efímero) |
| `position` | Posición | `P` | 3 | Entrada, stop, objetivo: cajas verde/roja + R:R |

### Modelo y persistencia

```js
{ id, type, points:[{t, price}], color, width, style:'solid'|'dashed'|'dotted',
  text, created, updated }
```

- Storage: `IV.util.storage.set('drawings.' + symbolId, [ ...dibujos ])`.
- `setSymbol(id)` carga; guarda de forma diferida (debounce 250 ms) ante cada cambio.
- Las coordenadas son `{t, price}` → convertir con `chart.xForTime/yForPrice` en cada repintado. El dibujo se mueve con el gráfico al hacer pan/zoom.
- Al cambiar de símbolo se conservan los dibujos guardados; al recargar la app también.
- `measure` se descarta al cambiar de herramienta/símbolo.

### Interacción

- Escuchar `pointerdown/move/up/dblclick/contextmenu/wheel` **en `chart.layers.draw`** (fase target), y hacer `stopPropagation()` en los eventos que maneje, para que el pan/zoom del chart no interfiera. **No** detener `pointermove` cuando solo se actualiza el crosshair.
- Hover: resaltar extremos (handles de 7 px), cursor `move`/`nwse-resize`; `Esc` cancela; `Delete`/`Backspace` borra el seleccionado.
- Borrar con doble clic sobre un dibujo en modo `cursor` (con confirmación implícita por undo? no: directo).
- Estilo por defecto: color `#2962ff`, ancho 2, solid. Al seleccionar, notificar para que `app.js` muestre la barra de estilo (colores: `#2962ff #26a69a #ef5350 #f5a623 #e040fb #ffffff`; anchos 1/2/3; estilos solid/dashed/dotted).
- Repintar en `chart:draw` (clip al `geometry().plot`), usando colores legibles en tema claro y oscuro.
- Guardar/limpiar debe mostrar toast ("Dibujos guardados", "Dibujos eliminados") con confirmación al limpiar todo.
- Los textos se editan con doble clic (reescribir).

---

## 9. `IV.Alerts` (panels-dev)

```js
IV.Alerts.mount(el, ctx)       // construye la pestaña completa "Avisos"
IV.Alerts.items() -> alert[]
IV.Alerts.linesFor(symbolId) -> [{price, color, label, style}]   // para chart.setPriceLines
IV.Alerts.openCreate(prefill)  // abre el formulario (usado por el botón del topbar)
IV.Alerts.refresh()
```

### Modelo (storage `alerts.v1`)

```js
{ id, symbolId, kind:'price'|'change'|'rsi', op:'above'|'below'|'crossUp'|'crossDown',
  value, note, enabled:true, once:false, createdAt, lastTriggered, triggerCount }
```

- `price`: precio cruza/supera/está por debajo del valor.
- `change`: variación 24 h % respecto al valor (cruza hacia arriba/abajo).
- `rsi`: RSI(14) del símbolo en el marco actual; se evalúa al cierre de vela usando `ctx.getCandles()` (solo para el símbolo activo) — documentar esa limitación en la UI.
- Evaluación: suscripción a `IV.Market.subscribeQuotes` con los símbolos de las alertas + evaluación al recibir velas; detectar el cruce comparando con el valor previo (guardar `prevPrice` en memoria). `once`: se desactiva tras disparar.
- Al disparar: `IV.util.toast`, `IV.util.sound('alert')`, `IV.util.notify`, historial (`alerts.history.v1`, últimas 100), `bus.emit('alerts:triggered', alert)`, `bus.emit('alerts:changed')` y badge (`#alertsBadge`).
- UI: botón de permiso de notificaciones, toggle de sonido, formulario (símbolo con `ctx.searchSymbols`, tipo, condición, valor, nota), lista con switch on/off, borrar, historial con hora y precio, estado vacío claro. Estilos con clases prefijadas `al-*` inyectadas en un `<style id="alerts-css">`.
- `app.js` llamará `chart.setPriceLines(IV.Alerts.linesFor(symbolId))` cuando cambie el símbolo y al recibir `alerts:changed`. Implementa `linesFor` devolviendo líneas horizontales para las alertas de tipo `price` activas del símbolo.

## 10. `IV.Portfolio` (panels-dev)

```js
IV.Portfolio.mount(el, ctx)     // construye la pestaña "Cartera"
IV.Portfolio.positions() -> position[]
IV.Portfolio.refresh()
```

### Modelo (storage `portfolio.v1`)

```js
{ cash: 0, currency:'USD', positions:[
  { id, symbolId, qty, avgPrice, openedAt, note }
]}
```

- Valoración en vivo con `IV.Market.subscribeQuotes` y `quote()`; recalcular totales al recibir cotizaciones y al cambiar posiciones.
- Totales: valor de mercado, invertido, P&L absoluto y %, P&L del día, mejor/peor posición, exposición por activo.
- Donut de asignación (canvas o `conic-gradient`) con leyenda; aviso si una posición > 40 % (concentración).
- Tabla de posiciones: símbolo, cantidad, precio medio, precio actual, valor, P&L %, P&L, botones editar/eliminar. Formulario modal para añadir/editar (símbolo vía `ctx.searchSymbols`, cantidad, precio medio, nota). Validar números > 0.
- Si un símbolo no tiene cotización, mostrar "—" y usar `avgPrice` para el valor (marcarlo como estimado).
- Exportar CSV y JSON, importar JSON, y limpiar con confirmación.
- Estilos prefijados `pf-*` en `<style id="portfolio-css">`.

**`ctx` compartido** (lo pasa `app.js` a estos dos módulos y a IA):

```js
{
  getSymbol() -> spec,            // símbolo activo
  getSymbolId() -> string,
  getInterval() -> '1h',
  getCandles() -> candle[],
  getChart() -> chart,
  chart,                          // instancia
  getSettings() -> settings,      // objeto vivo (solo lectura)
  updateSettings(patch),          // merge + persistir + aplicar
  searchSymbols(q, limit) -> [spec],
  requestSymbol(symbolId) -> Promise,   // cambia símbolo (app recarga datos)
  requestInterval(tf) -> Promise,       // cambia marco temporal
  openTab(tabId),                 // 'ai' | 'portfolio' | 'alerts' | 'settings'
  toast, modal, confirm, util: IV.util, bus: IV.util.bus, market: IV.Market
}
```

Eventos del bus que emite `app.js`:

- `app:ready` (al terminar init)
- `app:symbol` `{spec, interval}` — al cambiar de símbolo o marco temporal
- `app:quotes` `{quotes}` — cotizaciones de la watchlist (informativo)
- `app:settings` `{settings}`

---

## 11. `IV.AI` (ai-dev)

```js
IV.AI.mount(el, ctx)                    // construye la pestaña "✦ IA"
IV.AI.buildReport(opts) -> Promise<report>   // reutilizable/testeable
// opts: {mode:'technical'|'fundamental'|'full', symbol, candles, fundamentals, analysis, portfolio}
```

### Contenido de la pestaña

1. **Cabecera de estado**: "IA local (motor de reglas)" o "IA conectada: <modelo>" + botón Ajustes.
2. **Acciones**: `Informe técnico`, `Fundamental`, `Informe completo`, `Analizar cartera` (si hay posiciones).
3. **Tarjetas de resumen** (siempre, sin LLM): veredicto con score, tendencia, RSI, MACD, ATR/volatilidad, soporte/resistencia, patrón detectado.
4. **Salida markdown** en un contenedor `.md` (usa `IV.util.md`), con streaming si hay LLM, botón detener y "copiar".
5. **Chat**: historial en memoria (máx 12 mensajes), entrada multilínea, preguntas sugeridas ("¿Cómo está la tendencia?", "¿Dónde pongo el stop?", "Riesgos del activo").
6. **Aviso**: "Análisis educativo; no es asesoría financiera." Siempre visible.

### Motor local (siempre disponible, sin red)

- Construye un informe en español a partir de `IV.Indicators.analyze(candles)` de 1–3 marcos temporales (el actual y diario si se puede obtener con `IV.Market.candles(spec,'1d')`) y de `IV.Market.fundamentals(spec)`.
- Secciones: **Resumen ejecutivo**, **Tendencia y estructura**, **Momentum**, **Volatilidad y riesgo**, **Niveles clave** (soportes/resistencias con precios), **Plan sugerido** (entrada/stop/objetivos con R:R basados en ATR y niveles, indicando que es educativo), **Fundamental** (si hay datos), **Advertencias**.
- El chat local responde por palabras clave (tendencia, rsi, entrada, stop, riesgo, fundamental, resumen, comprar/vender) con datos concretos del snapshot. Si no reconoce la pregunta, muestra el resumen.
- Debe ser determinista y numérico: cita precios y valores reales del análisis.

### LLM opcional (config en `ctx.getSettings().ai`)

```js
{ provider:'none'|'openai'|'gemini'|'deepseek'|'openrouter'|'custom',
  baseUrl, apiKey, model, temperature:0.4, maxTokens:900 }
```

- `openai`/`deepseek`/`openrouter`/`custom`: `POST {baseUrl}/chat/completions` con `stream:true` y parseo SSE (`data: {...}`), `Authorization: Bearer`.
- `gemini`: `POST {baseUrl}/models/{model}:streamGenerateContent?alt=sse&key=...`, parseo SSE.
- Añadir a `baseUrl` `/chat/completions` solo si no lo incluye.
- System prompt en español: analista técnico/fundamental prudente, responde en markdown con secciones, cita números del contexto, no promete rentabilidades, incluye "esto es educativo".
- Contexto del usuario: JSON compacto con símbolo, marco, resumen de indicadores, niveles, últimos 20 cierres, fundamentales disponibles, alertas relevantes y posiciones de cartera del símbolo.
- Manejo de errores: 401/403 → "clave inválida"; error de red/CORS → mensaje con instrucciones (usar proveedor con CORS o un proxy); timeout 60 s; botón detener con `AbortController`.
- **Nunca** insertar la respuesta del modelo como HTML crudo: siempre `IV.util.md`.
- Si `provider === 'none'` los botones de informe usan el motor local y el chat también (sin llamar a red).

Estilos prefijados `ai-*` en `<style id="ai-css">`.

---

## 12. `IV.App` (Lead)

`IV.App.init()`, estado en `iv.state.v1`:

```js
{ symbolId:'BTCUSDT', interval:'1h',
  watchlist:['BTCUSDT','ETHUSDT',...],
  settings:{ theme:'dark', market:{...}, ai:{...}, alerts:{sound:true,notify:true} },
  indicators:['ema20','ema50'], pane:'rsi', tab:'ai',
  collapsed:{left:false, right:false} }
```

`app.js` también: watchlist con precios en vivo, búsqueda de símbolos (modal), selector de marcos e indicadores, barra de estilo de dibujos, atajos, tema, exportar/importar, gestión de errores globales y barra de estado.

---

## 13. Diseño visual y CSS

### Variables CSS (definidas en `css/app.css`)

```
--bg, --bg-1, --bg-2, --bg-3, --bg-4, --border, --border-2,
--text, --text-2, --text-3, --accent, --accent-2, --accent-soft,
--up, --down, --warn, --info, --radius, --radius-sm, --shadow,
--chart-bg, --chart-grid, --chart-text, --chart-text-2, --chart-up,
--chart-down, --chart-crosshair, --chart-watermark
```

Tema oscuro por defecto (`html[data-theme="dark"]`), claro en `html[data-theme="light"]`.

### Clases utilitarias globales (usar en los paneles)

`.card`, `.card-head`, `.card-title`, `.card-body`
`.btn`, `.btn.primary`, `.btn.ghost`, `.btn.danger`, `.btn.icon`, `.btn.sm`, `.btn.active`
`.input`, `.select`, `.textarea`, `.field`, `.field > label`, `.hint`
`.row`, `.row.between`, `.row.center`, `.col`, `.grid2`, `.grid3`, `.grow`
`.badge`, `.badge.up`, `.badge.down`, `.badge.warn`, `.badge.info`, `.badge.muted`
`.muted`, `.small`, `.mono`, `.num`, `.up`, `.down`, `.warn`, `.ta-r`, `.ta-c`
`.divider`, `.empty`, `.section-title`, `.table`, `.kv`, `.pill`, `.hidden`, `.scroll`
`.md` (contenedor markdown), `.switch`, `.donut`

No redefinir estas clases globales: los módulos añaden solo sus clases prefijadas (`al-`, `pf-`, `ai-`).

### Responsive

- ≥ 1440 px: panel izq. 268 px, der. 380 px.
- 1100–1439: 240 / 340.
- < 1100: panel izquierdo colapsable (botón); < 900: panel derecho superpuesto/colapsable.
- El layout nunca debe generar scroll horizontal en 1280 px.

---

## 14. Verificación

No hay navegador automatizado fiable en este entorno. Por eso:

1. **Sintaxis:** `node --check js/<archivo>.js` con el Node incluido:
   `C:\Users\Raymond\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe`
2. **Lógica pura:** cada módulo con lógica testeable debe incluir `tests/<modulo>.test.js` que se ejecute con node, sin DOM, con `assert` y salida clara (`OK n pruebas`), y no depender de red.
3. **Revisión defensiva:** asumir que el DOM puede estar vacío, que las velas pueden faltar, que `ctx` puede no tener datos; nunca lanzar excepciones no capturadas desde callbacks de eventos.
4. No simular resultados: si algo no se pudo probar, decirlo en el reporte.

Formato de reporte final al Lead:

```
ESTADO: listo | bloqueado | parcial
ARCHIVOS: <rutas>
API: <implementada tal cual | desviaciones concretas>
VERIFICACIÓN: <comandos ejecutados + resultado>
PENDIENTE/RIESGOS: <lista o "ninguno">
```

---

## 15. Notas de integración

- `app.js` crea el `Chart` en `#chartHost`, luego llama `IV.Drawings.init({chart, container: chartHost})`, después `IV.AI.mount(...)`, `IV.Portfolio.mount(...)`, `IV.Alerts.mount(...)`.
- El cambio de símbolo/marco: `app` pide velas a `IV.Market.candles`, llama `chart.setData`, `chart.setTimeframe`, `IV.Drawings.setSymbol(id)`, y emite `app:symbol`.
- Los módulos **no** deben asumir el orden de inicialización de los demás; usar `IV.util.bus` y comprobar existencia (`if (IV.Drawings) ...`).
- En `file://` no hay service worker ni `import`; no usarlos.
- Los datos de mercado se piden desde el navegador del usuario: los proveedores deben tolerar CORS (Binance/CoinGecko/Twelve Data sí; Yahoo solo vía proxy).
- Cualquier duda de contrato: preguntar al Lead antes de inventar una API distinta.

---

## 16. Criterios de aceptación por módulo

- **indicators:** todas las funciones devuelven series coherentes y `analyze()` con datos reales; pruebas en node.
- **market:** carga velas reales de BTCUSDT y ETHUSDT; watchlist se actualiza sola; demo funciona sin red; catálogo amplio; sin bucles de reintento infinitos.
- **chart:** gráfico fluido, zoom/pan correctos, geometry exacta; sin errores al redimensionar; snapshot PNG.
- **drawings:** crear/editar/borrar cada herramienta; persistencia por símbolo; ninguna interferencia con pan/zoom salvo con la herramienta activa.
- **alerts:** crear alerta y verla dispararse con datos demo (y con reales), con sonido/notificación/historial.
- **portfolio:** altas/bajas de posiciones, P&L correcto y actualizado, persistencia y exportación.
- **ai:** informe local completo y numérico sin red; LLM cuando hay clave; errores claros; markdown seguro.
- **app:** todo lo anterior integrado, atajos, tema, ajustes, exportar/importar, sin errores de consola.

---

## 17. Perfiles de usuario y almacenamiento aislado (`js/util.js` — Lead)

Objetivo: que en un mismo navegador varias personas (o varias carteras) tengan **datos independientes** y que la app publicada en GitHub Pages no comparta nada entre visitantes (cada navegador tiene su propio `localStorage`).

### 17.1 Scoping transparente

`IV.util.storage` mantiene su API pública (`get/set/remove/rawKeys/exportAll/importAll/clearAll`) pero **todas las claves se guardan con el prefijo del perfil activo**:

```
iv.p.<profileId>.<clave lógica>     // p. ej. iv.p.p1.drawings.BTCUSDT
iv.__profiles.v1                     // registro global: {activeId, list:[{id,name,createdAt,color}]}
```

- El registro `profiles` es la única clave global.
- `rawKeys()` devuelve las claves **lógicas** del perfil activo (sin prefijo).
- `clearAll()` borra solo las claves del perfil activo.
- `exportAll()` devuelve `{app,version,exportedAt,profile:{id,name},data:{<claves lógicas>}}`.
- `importAll(payload)` escribe en el perfil activo aceptando `{data:{...}}` o un objeto plano.
- Migración automática la primera vez: si no existe el registro, se crea el perfil `p1` ("Mi perfil") y se **copian** las claves antiguas `iv.*` (state.v1, portfolio.v1, alerts.*, drawings.*) a `iv.p.p1.*`. Las claves antiguas no se borran (compatibilidad), pero el resto de la app ya no las lee.
- Nunca debe lanzar si `localStorage` no está disponible.

### 17.2 API `IV.util.profiles`

```js
list() -> [{id, name, createdAt, color}]      // copia
active() -> {id, name, createdAt, color}     // perfil activo
activeId() -> string
currentName() -> string                      // "Mi perfil" si no hay
create(name) -> profile                      // crea sin cambiar el activo
rename(id, name) -> boolean
remove(id) -> boolean                        // no puede quedar 0 perfiles; si era el activo, activa el primero
switchTo(id) -> boolean                      // persiste activeId; emite 'profiles:changed'
exportData({includeSecrets=false}) -> payload // ver §19
importData(payload, {mode:'replace'|'new', name}) -> {ok, profileId, count, error?}
initials(name) -> string                     // hasta 2 letras
palette                                      // colores de avatar
```

- `exportData()` usa `storage.rawKeys()` + `storage.get()`, y **elimina `state.v1.settings.ai.apiKey`** salvo `includeSecrets: true`.
- `importData` valida el payload, filtra claves permitidas (`state.v1`, `portfolio.v1`, `alerts.v1`, `alerts.history.v1`, `alerts.prefs.v1`, `drawings.*`), y en modo `new` crea un perfil y lo deja activo. En modo `replace` limpia los datos actuales del perfil activo antes de escribir. Devuelve `count`.
- Tras `switchTo`/`create`+activación, `app.js` recarga la página (`location.reload()`): es la forma segura de que todos los módulos recarguen sus datos.

---

## 18. Comentarios con autor (`js/drawings.js` + `js/notes.js` + `js/chart.js`)

Un comentario es una **marca en el gráfico** con texto y autor, independiente por perfil. Se persiste con los dibujos del símbolo.

### 18.1 Modelo y API en `IV.Drawings`

```js
// drawing tipo 'comment'
{ id, type:'comment', points:[{t, price}], text, author, created, updated,
  color, width, style }   // width/style no se usan para pintar el pin

// Herramienta nueva en tools (y en la toolbar):
{ id:'comment', name:'Comentario', key:'C', points:1,
  hint:'Haz clic en el gráfico para colocar un comentario' }

createComment({t, price, text, author}) -> drawing|null  // texto vacío -> null
getComments(symbolId?) -> [{id, t, price, text, author, created, updated}]  // símbolo activo si se omite
updateComment(id, {text, author}) -> boolean
deleteComment(id) -> boolean
```

- Al usar la herramienta `comment`: un clic en el gráfico pide el texto con `IV.util.prompt` (multilínea, obligatorio); si se cancela no se crea nada. `author` = `IV.util.profiles.currentName()`.
- Pintado del pin: círculo relleno con borde y un icono/`…`; etiqueta a la derecha con **autor · fecha relativa** y el texto truncado (máx. ~2 líneas / 240 px) sobre chip translúcido. Debe ser legible en tema claro y oscuro y no tapar el crosshair.
- Doble clic sobre un comentario con la herramienta `cursor` lo edita (`prompt`); `Supr` lo borra; arrastrarlo mueve el ancla.
- **Evento de bus:** `IV.util.bus.emit('drawings:changed', {symbolId, count})` en cualquier alta/baja/edición/persistencia (los demás módulos lo usan para refrescar).

### 18.2 `chart.centerOn(time, price?)`

```js
chart.centerOn(time, price, {minBars}) -> boolean
```

- Centra en el gráfico la vela cuyo `t` es el más cercano a `time` (búsqueda binaria; si queda fuera de la serie, acerca el borde). Mantiene el zoom actual (mínimo 20 velas) y no altera la escala de precio. Devuelve `true` si pudo moverse.

### 18.3 Pestaña "Notas" (`js/notes.js` → `IV.Notes`)

```js
IV.Notes.mount(el, ctx)     // construye la pestaña completa
IV.Notes.refresh()
```

- Cabecera: `Comentarios · <símbolo>` con contador; botón **"Comentar en el gráfico"** (activa `IV.Drawings.setTool('comment')` y `ctx.toast('Haz clic en el gráfico…')`) y formulario rápido (textarea + "Añadir en la última vela": usa el cierre y la hora de la última vela de `ctx.getCandles()`).
- Lista ordenada por fecha desc: autor (iniciales/color de perfil), fecha (`fmt.dateTime`), precio, texto, acciones **Ir** (`chart.centerOn(t)` + `IV.Drawings.select(id)`), **Editar** (`prompt`), **Eliminar** (confirmación).
- Estado vacío con explicación y botón para comentar.
- Se actualiza al escuchar `drawings:changed` y `app:symbol`. Estilos prefijados `nt-*` inyectados una vez en `<style id="notes-css">`.
- No depende del orden de inicialización; comprueba existencia de `IV.Drawings`, `IV.Chart` y `IV.util.profiles`.

---

## 19. Abrir/Guardar `.json` (`js/app.js` + `js/util.js`)

Formato de archivo (extensión `.json`):

```json
{
  "format": "invertrack.profile",
  "version": 1,
  "exportedAt": "2026-12-03T16:20:00.000Z",
  "profile": { "name": "Raymond" },
  "data": {
    "state.v1": { "symbolId": "BTCUSDT", "watchlist": [], "settings": { } },
    "drawings.BTCUSDT": [ { "type": "comment", "text": "…", "author": "Raymond" } ],
    "portfolio.v1": { "cash": 0, "positions": [] },
    "alerts.v1": [],
    "alerts.history.v1": []
  }
}
```

- **Guardar:** botón en el menú de perfil y en Ajustes → "Guardar mi perfil en .json". Descarga `invertrack_<perfil>_<AAAA-MM-DD>.json` con `IV.util.profiles.exportData()` (sin `apiKey` por defecto). Debe indicar qué contiene (nº de símbolos con dibujos, comentarios, posiciones y alertas).
- **Abrir:** botón "Abrir .json…" (menú de perfil y Ajustes). Flujo:
  1. `IV.util.pickFile('.json')`.
  2. Validar JSON y normalizar (`format` nuevo o copia antigua de InverTrack); si no es válido, error claro.
  3. Modal de vista previa: nombre del perfil, fecha, nº de símbolos con dibujos, nº de comentarios, posiciones, alertas, ajustes; y elección:
     - **Reemplazar los datos de este perfil** (destructivo, pide confirmación explícita),
     - **Crear un perfil nuevo con estos datos** (recomendado; nombre editable).
  4. Aplicar con `IV.util.profiles.importData(...)` y recargar la página.
- Los datos NO viajan a ningún servidor: el archivo lo elige y lo guarda el usuario.
- En el menú de perfil: crear, cambiar, renombrar, eliminar, guardar `.json` y abrir `.json`. Chip de perfil en la barra superior con iniciales + nombre.

---

## 20. Publicación en GitHub Pages

- La app es un sitio estático: `index.html` + `css/` + `js/` funcionan en `https://<usuario>.github.io/<repo>/` porque todas las rutas son relativas.
- Añadir `.nojekyll` en la raíz para que GitHub no procese los archivos con Jekyll.
- No hay secretos en el repositorio (las claves de IA se guardan en el navegador del usuario).
- Documentar en `docs/GITHUB_PAGES.md`: crear repositorio, subir contenido, Settings → Pages → Deploy from a branch → `main` / `(root)`, esperar, abrir URL; cómo verificar (cambiar perfil, crear comentario, recargar y comprobar persistencia), y la advertencia de que los datos son locales por navegador (hacer copia `.json` para moverlos).
- Cada visitante tendrá sus propios datos y perfiles: el `localStorage` es por origen y navegador, y no se comparte entre usuarios.

---

## 21. Rayos editables y notas asociadas a dibujos

El usuario quiere una línea que nace en un punto y se extiende a la derecha (herramienta **Rayo**, ya existente), con dos mejoras:

### 21.1 Coordenadas exactas (`js/drawings.js` + `js/app.js`)

- API nueva: `IV.Drawings.updatePoints(id, points) -> boolean`.
  - `points`: array del mismo tamaño que el dibujo (`[{t, price}, …]`; `hline` usa solo `price`, `vline` solo `t`, `comment`/`text` un punto, `ray` dos, `position` tres).
  - Valida finitos y normaliza con la misma precisión que el resto del módulo; actualiza `updated`, persiste y emite `drawings:changed`; devuelve `false` si el id no existe, el tamaño no coincide o hay valores inválidos.
- UI en `app.js`: al seleccionar un dibujo, la barra de estilo muestra **«Coordenadas»**. Abre un modal con una fila por punto:
  - **fecha** (`input type=date`), **hora** (`input type=time`) y **precio** (`input type=number`, paso libre). Para `hline` solo precio; para `vline` solo fecha/hora.
  - Prellena los valores actuales (hora local). Permite escribir una ubicación exacta aunque el punto esté fuera de la vista.
  - Para `ray`: texto de ayuda «El rayo se extiende hacia la derecha desde el origen; el segundo punto define la dirección/pendiente».
  - Guarda con `updatePoints`; si el rayo tiene ambos puntos iguales, muestra error y no guarda.
- La herramienta Rayo mantiene su comportamiento y su atajo `R`; se actualiza su `hint` para mencionar la edición de coordenadas.

### 21.2 Notas/comentarios en cualquier dibujo

- API nueva:
  - `IV.Drawings.setNote(id, text) -> boolean`: vacío elimina la nota; si no, guarda `d.note = {text, author, createdAt, updatedAt}` con `author = IV.util.profiles.currentName()`. Persiste, emite `drawings:changed` y devuelve `false` si el dibujo no existe.
  - `IV.Drawings.getNotes(symbolId?) -> [{drawingId, drawingType, t, price, text, author, createdAt, updatedAt}]`:
    - incluye los **comentarios sueltos** (tipo `comment`, usando su `text/author/created`) y
    - las **notas asociadas** a cualquier otro dibujo (rayo, línea, rectángulo, fibonacci…), usando el primer punto como ancla.
- Pintado (`chart.layers.draw`): todo dibujo con `note` muestra un pequeño **pin de nota** (círculo con icono) en su ancla, legible en tema claro/oscuro y sin tapar el crosshair; al seleccionarlo se muestra un chip con el texto de la nota (2 líneas máx.) y autor. No debe alterar el hit-test principal del dibujo.
- UI en `app.js`: la barra de estilo muestra **«Comentar»** (o **«Nota»** si ya tiene) → `IV.util.prompt` multilínea; texto vacío elimina la nota. Para dibujos tipo `comment` se mantiene «Editar texto».
- Pestaña **Notas** (`js/notes.js`): además de los comentarios sueltos, lista las notas asociadas a dibujos, indicando el tipo («Nota en rayo», etc.), con acciones **Ir**, **Editar** y **Quitar nota** (no borra el dibujo). El contador/badge incluye ambos tipos.
- Todo se persiste con los dibujos del símbolo y se exporta en el `.json` del perfil.

### 21.3 Verificación

- Tests de `drawings`: `updatePoints` (rayo/hline/vline, tamaños inválidos, valores no finitos), `setNote` (alta/edición/vacío/borrado/autor) y `getNotes` (comentarios + notas asociadas y su formato).
- Tests de `notes`: lista combinada, etiqueta por tipo y acciones (sin ejecutar UI real).
- Smoke: API nueva presente y funcional; pestaña Notas muestra una nota asociada sembrada; barra de estilo con «Coordenadas»/«Comentar» al seleccionar un rayo (si es viable en el DOM simulado).
- Capturas: escenario con un rayo con nota y el modal de coordenadas abierto.

---

## 22. Rangos de la gráfica: 1 año, 3 años, 5 años y Todo

### 22.1 `IV.Market` (data-dev)

- `candles(specOrId, interval, {limit, force})` admite `limit` hasta **12000** (antes 1200). Estrategias por proveedor:
  - **Binance**: paginar hacia atrás con `endTime` (máx. 1000 velas/petición) hasta cubrir `limit` o agotar el histórico; como máximo ~14 peticiones, resultados únicos y ordenados; cachear la serie.
  - **Demo**: ampliar topes por intervalo (`1d` ≈ 6000, `1w` ≈ 2000) para que "Todo" tenga sentido; determinista.
  - **Twelve Data**: `outputsize` hasta 5000 (si pide más, recortar a 5000).
  - **Yahoo**: usar `period1`/`period2` para cubrir exactamente la ventana pedida (limit × duración del intervalo), con `interval` válido; `period2 = ahora`.
  - **Finnhub/Alpha Vantage**: recortar a lo que permita su plan (`from`/`to` o 5000).
- No rechazar por falta de histórico: devolver lo disponible (marcar `error: null` si hay velas).
- La caché y la deduplicación incluyen `limit`.

### 22.2 `IV.Chart` (chart-dev)

- `fitAll()`: muestra **todas** las velas cargadas (from=0, to=n), respetando el mínimo de 20 y el nuevo máximo de barras visibles (hasta 12000); emite `chart:visible` y repinta.
- **Modo comprimido**: si `barSpacing < 1.6`, dibujar la serie como **línea de cierre** (y banda de máximos/mínimos sutil) en lugar de velas individuales ilegibles; la línea de último precio, ejes y volumen siguen funcionando. Al hacer zoom se vuelve al modo velas.
- `setPaneRatio(ratio)`: fija la proporción del oscilador (clamp 0.12–0.5), recalcula geometría y repinta. Si hay oscilador, arrastrar el **divisor** entre precio y oscilador (±5 px) cambia la proporción y emite `chart:paneRatio` con `{ratio}`; el arrastre no debe activar pan ni dibujos.
- `fitContent()` sigue igual; `fitAll()` se usa al elegir un rango.

### 22.3 `js/app.js` (Lead)

- Barra de rangos junto a los marcos temporales: **1A · 3A · 5A · Todo**.
  - 1A/3A/5A: marco `1d` y `limit` 400/1200/1900 respectivamente.
  - Todo: marco `1d` y `limit` 12000 (si el proveedor limita, se muestra lo disponible).
  - Tras cargar, `chart.fitAll()` y toast «Rango: …». El botón de rango queda activo.
  - Cambiar de marco temporal a mano desactiva el rango (`range='auto'`, carga habitual de 900 velas).
  - Estado en `settings/state`: `range` (`'auto'|'1A'|'3A'|'5A'|'all'`), persistido por perfil.

---

## 23. Más fuentes gratuitas de acciones e índices

### 23.1 `IV.Market` (data-dev)

Añadir proveedores opcionales con clave gratuita, además de Twelve Data/Yahoo/demo:

- **Finnhub** (`stockProvider:'finnhub'`, `config.finnhubKey`): `/quote` (precio/24h), `/stock/candle` (velas), `/stock/metric?metric=all` + `/stock/profile2` (fundamentales: marketCap, P/E, EPS, dividendo, beta, 52 semanas, sector/industria). Gratis con límites (60/min aprox.).
- **Alpha Vantage** (`stockProvider:'alphavantage'`, `config.alphaVantageKey`): `GLOBAL_QUOTE`, `TIME_SERIES_*`, `OVERVIEW` (fundamentales). Gratis 25 peticiones/día.
- **Frankfurter** (sin clave, divisas): histórico diario para pares FX cuando el proveedor elegido/Auto lo permita (CORS permitido), como respaldo gratuito.
- Orden de `auto`: Twelve Data (si clave) → Finnhub (si clave) → Alpha Vantage (si clave) → Yahoo (proxies) → demo.
- `getStatus()`/`fundamentals()` incluyen la nueva fuente; `fundamentals` fusiona datos de Finnhub/Alpha Vantage cuando los haya.
- El catálogo añade `sources.finnhub`/`sources.alphavantage`/`sources.fx` donde aplique.
- Nunca romper si falta la clave: se ignora ese proveedor.

### 23.2 UI (`js/app.js` — Lead)

- Ajustes → Datos de mercado: opciones `finnhub`, `alphavantage` en el selector; campos «Clave de Finnhub (gratis)» y «Clave de Alpha Vantage (gratis)»; enlaces y límites gratuitos en el texto de ayuda. Botón «Probar acciones» sigue funcionando.
- README: tabla de proveedores gratuitos con límites y claves.

---

## 24. Paneles y oscilador redimensionables (horizontal y vertical)

- **Horizontal:** divisores arrastrables entre el panel izquierdo y el gráfico, y entre el gráfico y el panel derecho. Ancho mínimo/máximo por panel (izq. 180–420 px, der. 260–560 px), doble clic restablece, se guarda en `state.layout {left, right}` y se aplica al cargar; `chart.resize()` al soltar. Ocultos en vista móvil o con panel colapsado.
- **Vertical:** arrastrar el divisor del oscilador (ver §22.2) redimensiona la altura del panel RSI/MACD; `state.layout.paneRatio` se guarda y se aplica al iniciar/mostrar oscilador.
- Todo con pointer events y `pointer capture`; no debe interferir con el gráfico ni con los dibujos.

---

## 25. Rayos de entrada de las posiciones

- **Cartera** (`js/portfolio.js` — panels-dev):
  - Cada posición añade `showEntryRay:boolean` (por defecto `false`) y un botón/switch «Marcar en el gráfico» (con estado visible) en la fila.
  - `IV.Portfolio.entryLines(symbolId?) -> [{positionId, symbolId, t, price, qty, label, color}]` para las posiciones con `showEntryRay` (todas o del símbolo pedido); `t` = `openedAt/1000`, `price` = `avgPrice`, `label` p. ej. «Compra 0,42 @ 48.200,00 · 12 mar».
  - Al cambiar el toggle persiste y emite `portfolio:changed` (evento ya existente).
- **Dibujos** (`js/drawings.js` — comments-dev):
  - `syncPositionRays(entries) -> {created, updated, removed}`: mantiene un rayo horizontal por posición (`type:'ray'`, pendiente 0, `source:'position'`, `positionId`, `style:'dashed'`, `width:1`, `label`), desde `t` hacia la derecha. Crea/actualiza/elimina sin tocar otros dibujos ni las notas/comentarios ya asociados; conserva `note` si existe. Emite `drawings:changed` si hubo cambios.
  - Pinta la etiqueta del rayo de entrada (chip pequeño en el origen, color legible) y respeta el zoom/pan.
- **App (Lead):** tras cargar un símbolo y al recibir `portfolio:changed`, llamar `IV.Drawings.syncPositionRays(IV.Portfolio.entryLines(state.symbolId))`.
- Persisten con el perfil y se exportan en el `.json`; al desactivar el toggle desaparece el rayo.

---

## 26. Escalas ajustables con barras de eje (vertical y horizontal)

- **Escala vertical (precio)**: arrastrar la **barra del eje de precio** (derecha) con el ratón cambia el rango visible de precios (escala manual), manteniendo el anclaje bajo el cursor y pudiendo estirar/comprimir verticalmente. Cursor `ns-resize`, realce del eje al pasar/arrastrar y grip visual. Doble clic en el eje vuelve a **autoescala**.
- **Escala horizontal (tiempo)**: arrastrar la **barra del eje de tiempo** (abajo) a izquierda/derecha ajusta el zoom horizontal (separación de velas) anclado al punto de arrastre. Cursor `ew-resize`, realce y doble clic restablece la vista (`fitContent`).
- API: `chart.resetScales()` (autoescala + ajuste horizontal) y `chart.setPriceScaleMode('auto'|'manual', {min,max}?)`; eventos `chart:priceScale` y `chart:visible` al cambiar. El arrastre de ejes no debe iniciar pan, selección de dibujos ni crosshair pegado; los ejes siguen mostrando etiquetas coherentes con el rango visible.
- Ayuda: botón «Reset escalas» en la barra del gráfico (app) y texto en la barra de estado.
- Debe funcionar en tema claro/oscuro y con `4h`/rangos comprimidos.

---

## 27. Auditoría matemática de la cartera (corrección)

Hallazgos de la auditoría `tools/audit-portfolio.js` (471 comprobaciones, 8 fallos):

1. **Cotización no válida** (`quote.price` ≤ 0 o no finito): debe tratarse como **sin cotización** (estimada con precio medio). Hoy `price=0` produce valor 0 y P&L −100 %.
2. **P&L del día incoherente**: si llega `changePct` sin `change`, `dayPnl` queda 0 pero se muestra el %; si llega `change` sin `changePct`, la fila muestra `—` aunque el total calcula %. Debe derivarse el dato que falta (precio anterior = precio/(1+pct/100); pct = cambio/(precio−cambio)×100) y, si no hay datos, ambos neutros (`dayPnl=0`, `dayPct=null`).
3. **`openedAt` en segundos**: normalizar a milisegundos en `sanitizePosition` (10 dígitos ≈ s → ×1000) para que `entryLines`/rayos de entrada no acaben en 1970.
4. **Efectivo negativo importado**: `sanitizeData` debe corregirlo a `>= 0` (mismo criterio que el formulario).
5. **Posiciones duplicadas del mismo símbolo**: `allocation`/`concentration` deben **agregar por símbolo** (suma de valor) para que el donut y la concentración no muestren dos porciones del mismo activo ni subestimen el riesgo; los pesos deben seguir sumando 100 %.
6. **Etiqueta de concentración**: aclarar que el % es sobre el valor de las posiciones (sin efectivo) o incluir efectivo; texto sin ambigüedad.
7. Invariantes que deben cumplirse siempre (tests + auditoría): por fila `pnl = value − invested`, `pnlPct = pnl/invested×100`; totales `pnl = marketValue − invested`, `dayPct = dayPnl/(marketValue−dayPnl)×100`; estimadas `pnl=0`, `value=invested`; suma de pesos 100 %; sin `NaN`/`Infinity` con entradas raras.
8. `tools/audit-portfolio.js` debe quedar en verde y ejecutarse en `check-all`.

---

## 28. Marca del último toque del precio de compra

El usuario quiere, además del rayo de entrada desde la compra, un **punto y línea a la derecha justo donde el precio de compra coincidió por última vez** con el mercado.

- **App (`js/app.js` — Lead):** tras cargar velas, para cada `entryLine` de una posición marcada calcular:
  - `lastTouchT` = tiempo (segundos) de la **vela más reciente** con `t >= openedAt` cuyo rango `[low, high]` incluye el precio de compra (tolerancia numérica 1e-9); si no hay ninguna, `null`.
  - `lastTouchLabel` = fecha corta («03 dic»). Pasa ambos campos a `IV.Drawings.syncPositionRays(entries)` (además de los campos actuales). Recalcular al cambiar símbolo, intervalo o rango (cada `loadSymbol`).
  - Exponer `IV.App.computeLastTouches(lines, candles)` puro para pruebas.
- **Dibujos (`js/drawings.js` — comments-dev):**
  - `syncPositionRays` guarda `lastTouchT`/`lastTouchLabel` en el rayo (`source:'position'`), actualiza si cambian y los elimina si dejan de venir; `cleanDrawing`/`serialize`/`deserialize` los conservan; no altera `note`/comentarios.
  - Pintado: además del rayo discontinuo desde la compra y su etiqueta, si `lastTouchT` está dentro de la vista, dibujar en `(xForTime(lastTouchT), yForPrice(precio))`:
    - un **punto** relleno del color de la entrada (radio ~4, borde del tema),
    - una **línea sólida** desde ese punto hasta el borde derecho del área de precio (más marcada que el rayo base),
    - una etiqueta pequeña «Últ. toque · <fecha>» (10 px, fondo del tema, recortada al plot), sin tapar la etiqueta de compra ni comentarios/notas.
  - Si no hay toque o queda fuera de la vista, no se pinta el punto/segmento (el rayo base sigue).
- Persistencia: los campos viajan en los dibujos del símbolo y en el `.json`; son datos derivados y se recalculan en cada carga.
- Tests: `computeLastTouches` (coincidencia exacta por high/low, última tras la compra, sin toques, velas malformadas), `syncPositionRays` con `lastTouchT/label` (alta/edición/borrado, persistencia, nota intacta) y smoke del arnés.

---

## 29. IA gratuita que funcione y buscador de modelos (gratis / más baratos)

Problema del usuario: «los modelos gratuitos no funcionan, siempre me envía al modelo local»; quiere **buscar el modelo gratuito disponible o el de pago más barato**.

Causas: el modelo por defecto de OpenRouter caduca (404 → fallback local), varios proveedores «gratis» exigen clave y su catálogo estático queda obsoleto, y algunos bloquean CORS. Solución:

### 29.1 Proveedor gratuito sin clave: Pollinations (`js/ai.js`)

- Nuevo proveedor `pollinations` (`tier:'free'`, `noKey:true`, `model:'openai'`):
  - Endpoint OpenAI-compatible **sin streaming**: `POST https://text.pollinations.ai/openai` con `{model, messages, stream:false}`; respuesta JSON estándar (`choices[0].message.content`), se emite como un único delta. CORS verificado desde `file://`.
  - `probeProvider` específico (POST mínimo) y `GET https://text.pollinations.ai/models` para la lista de modelos.
  - Nota de servicio público/gratuito con límites; el modelo por defecto debe funcionar sin configurar nada.
- En la UI se ofrece como primera opción **«Gratis sin clave»** con un botón para activarla en un clic.

### 29.2 Buscador de modelos (`IV.AI.listModels`)

- `listModels(providerId, config, opts) -> Promise<{ok, models, source, cached, error, note}>`, con `force` y caché ~10 min.
- Normalizadores puros (expuestos en `_internal` para tests):
  - **OpenRouter** (`GET https://openrouter.ai/api/v1/models`, público, sin clave): `{id, name, provider, context, promptPrice, completionPrice, pricePer1M, free}`; solo modelos de texto; **gratis primero** y luego **los más económicos** por precio combinado (prompt+completion por 1M tokens). Es la fuente principal para «gratis» y «de pago más barato» de todos los proveedores.
  - **Pollinations** (`GET /models`): modelos gratuitos sin clave.
  - **Gemini/Groq/OpenAI/Anthropic/Mistral/Cerebras/GitHub**: `GET .../models` con la clave del usuario; sin precio fiable (mostrar «según proveedor»), error claro si falta la clave.
- **Auto-fallback OpenRouter**: si el chat devuelve 400/404 por modelo/endpoint no disponible, se consulta el catálogo (cacheado) y se reintenta **una vez** con el primer modelo gratuito disponible; se avisa con un toast («modelo anterior no disponible; usando X»).
- Errores accionables: CORS/red ⇒ explicar que el proveedor bloquea el navegador y recomendar **Pollinations (sin clave)** u OpenRouter; modelo inexistente ⇒ recomendar el buscador.

### 29.3 UI (`js/app.js` — Lead)

- Ajustes → IA:
  - Tarjeta «Empieza gratis (recomendado)» con **Pollinations (sin clave)** primero y botón «Usar»; aviso «Gratis sin configurar».
  - Botón **«Buscar modelos gratis y económicos»** (`#btnModelBrowser`) junto al campo Modelo; abre un modal con:
    - selector de fuente (OpenRouter público, Pollinations, y proveedores con clave configurada),
    - buscador de texto,
    - lista **Gratis** (precio 0, badge) y **Los más económicos** (precio por 1M tokens, orden ascendente), con botón **Usar** en cada fila (fija proveedor + modelo).
    - enlace para crear la clave gratuita del proveedor y nota de que el catálogo cambia.
  - Si se elige un modelo de OpenRouter sin clave, avisar de que hace falta la clave gratuita.
  - `testAi` debe permitir probar proveedores `noKey` (Pollinations/Ollama).
- El chat, al fallar, debe mostrar el error con sugerencias (sin ocultar el fallback local actual, que sigue disponible).

---

## 30. Coinbase en los datos de mercado

El usuario pide incluir Coinbase porque también ofrece mercado de acciones. Verificado:

- **Coinbase Exchange API** (`https://api.exchange.coinbase.com`): CORS permitido; `/products` (cripto), `/products/{id}/ticker`, `/products/{id}/stats`, `/products/{id}/candles?granularity=60|300|900|3600|21600|86400` (máx. ~300/350 por petición).
- **Coinbase Advanced API** (`https://api.coinbase.com/api/v3/brokerage/market/...`): sin CORS directo (requiere proxy); incluye productos `product_type=EQUITY` y velas, pero la disponibilidad de acciones depende de región/cuenta (en la verificación `AAPL-USD` no está expuesto).

### 30.1 `IV.Market` (data-dev)

- `config.cryptoSource`: `'auto'` (Binance y, si falla, Coinbase), `'binance'`, `'coinbase'`.
- Cripto: mapear `BTCUSDT → BTC-USD` (usar `/products` para elegir el par USD/USDC disponible), quotes con ticker+stats (`change = last-open`, `changePct`), velas con paginación hacia atrás para `limit` grandes, `4h` agregando desde `1h` y `1w` desde `1d`, caché/dedupe; `getStatus()` y catálogo con `coinbase`; `sources.coinbase` en los specs.
- Acciones/ETF (`stockProvider:'coinbase'`, mejor esfuerzo): Advanced API vía `corsProxies`; candidatos `TICKER-USD`/`TICKER-USDC`, quote del producto y velas `ONE_*` (1w agregando 1d). Si 404/403, error claro «Coinbase no expone acciones en tu región/cuenta»; en `auto` seguir con Twelve Data→Finnhub→Alpha Vantage→Yahoo→demo.
- No rompe si Coinbase no responde; se comporta como proveedor opcional.

### 30.2 UI (`js/app.js` — Lead)

- Ajustes → Datos de mercado: selector **«Proveedor de criptomonedas»** (`#cryptoSel`): Automático / Binance / Coinbase.
- Selector de acciones incluye **«Coinbase (acciones; según región/cuenta, vía proxy)»**.
- Texto claro de que Coinbase es gratuito y sin clave para cripto, y que el catálogo de acciones depende de la región/cuenta.

---

## 31. Parseo numérico localizado (cartera) y fracciones

El usuario reporta que con `.00005 BTC @ $49000` el rayo de entrada sale «casi en cero» y el P&L aparece en ganancias con BTC bajista. Causa reproducida: `toNum('49.000')` devuelve **49** (no 49000), porque solo se trataban los puntos como separador de miles si había coma. Eso guarda `avgPrice=49` y produce P&L ≈ +85.000 %.

- **`toNum` (js/portfolio.js)** debe aceptar formatos español e inglés:
  - `49.000` → 49000; `49,000` → 49000; `1.234,56` → 1234.56; `1,234.56` → 1234.56.
  - `.00005` → 0.00005; `0,00005` → 0.00005; `0.001`/`0,001` → 0.001; `49000.5` → 49000.5.
  - Reglas: si hay ambos separadores, el último es decimal y el otro de miles; si solo hay puntos y encajan en `^\d{1,3}(\.\d{3})+$` (y no empiezan por 0) → miles; si solo hay comas con grupos de 3 y no empiezan por 0 → miles; en otro caso, separador decimal.
  - Mantener validaciones `qty > 0`, `avgPrice > 0` y el resto del contrato.
- **Efecto esperado:** posición `qty=0.00005`, `avg=49000`, precio 42000 → `pnl = -0,35`, `pnlPct = -14,2857 %`; `entryLines()[0].price = 49000`; el rayo se pinta en 49.000 y la etiqueta muestra 0,00005.
- **UI del formulario:** añadir una pista de formato («49.000 o 49000 · 0,00005 o .00005») y, si el precio medio es sospechosamente pequeño frente a la cotización (p. ej. < 1/1000 del precio actual en cripto), mostrar una **advertencia no bloqueante** de posible error de formato.
- Tests: tabla de formatos válidos, P&L firmado con fracciones, entryLines con 49000, advertencia, y no regresión de stocks (precios enteros).

---

## 32. Chat de IA: más visibilidad y lenguaje natural

- **Visibilidad:** el registro del chat (`ai-chat-log`) hoy tiene `max-height:92px`. Debe crecer y ocupar el espacio disponible; burbujas con fuente 13 px y line-height ~1.55, ancho completo, scroll automático y botón **«⤢ Ampliar»** en la cabecera del chat que activa `ai-chat-focus` (oculta tarjetas/informe temporalmente y deja el chat ocupando la pestaña; `Esc`/botón vuelve). El botón debe tener `aria-pressed` y título.
- **Lenguaje natural:** prompt exclusivo del chat (`CHAT_SYSTEM_PROMPT`) con instrucciones: conversación en español cercana y clara, responder directamente a la pregunta, frases cortas, explicar sin jerga, no volcar el JSON ni tablas salvo que se pidan, citar pocas cifras clave, si faltan datos decirlo y cerrar con aviso educativo breve. El prompt de informes (`SYSTEM_PROMPT`) se mantiene.
- **Sugerencias** más conversacionales: «¿Qué está pasando con BTC?», «Explícamelo como si empezara», «¿Qué riesgo ves?», «Resumen en 3 frases».
- Opcional: botón «Copiar» del último mensaje y estado «Pensando…» con puntos animados.
- Tests: `CHAT_SYSTEM_PROMPT` incluye naturalidad/anti-JSON; mount incluye `#aiChatExpand`; clic alterna `ai-chat-focus`; no romper envío/historial/fallback local.

---

## 33. Pestaña IA con sub-pestañas (Chat, Resumen, Técnico, Fundamental, Cartera)

Problema: las tarjetas de análisis, los botones de informes y el chat compiten por el espacio y se solapan; el usuario quiere **pestañas nuevas** para los análisis y **el chat maximizado**, todo dentro del panel derecho.

- Barra de sub-pestañas dentro de `#tab-ai` (visible siempre):
  **Chat · Resumen · Técnico · Fundamental · Cartera** (`data-ai-tab`, `role=tab`, `aria-selected`).
  - **Chat** (por defecto): solo estado + barra + chat; el chat ocupa todo el alto restante (sin tarjetas ni salida). El botón «⤢ Ampliar» sigue disponible para ocultar también estado/barra/recomendación (`ai-chat-focus`) y maximizar al 100 %.
  - **Resumen**: tarjetas actuales (veredicto, tendencia, RSI, MACD, ATR, soporte, patrón) + botón «Informe completo» y su salida.
  - **Técnico / Fundamental / Cartera**: explicación breve, botón «Generar informe …» y **salida propia** de esa pestaña.
- **Salidas separadas por pestaña**: `state.outputs = {technical, fundamental, full, portfolio}`; cada pestaña muestra su markdown guardado (no se mezclan), con placeholder propio si aún no se generó. `Copiar` copia la salida de la pestaña activa. Generar un informe cambia a su pestaña y transmite en streaming solo si está activa.
- Al cambiar de símbolo se limpian las salidas (las tarjetas se recalculan); el chat conserva su historial.
- La barra de acciones global desaparece (sustituida por el botón de cada pestaña). No romper `runReport`, «Detener», «Copiar», `ai-chat-focus`, estado del proveedor ni `refresh`.
- API de UI: `api.setTab(name)` y `_internal.setAiTab(name)` para pruebas; `state.aiTab`.
- Tests: 5 pestañas con roles/aria; por defecto Chat visible y tarjetas/salida ocultas; clic en Resumen muestra tarjetas; Técnico/Fundamental/Cartera muestran su botón y salida (ocultas las demás); los outputs no se mezclan (simulado con `_internal.setOutput` si aplica); «Ampliar» sigue funcionando; no regresión de chat.

---

## 34. Precio de pre-mercado y post-mercado (acciones/ETF)

- **Datos (`js/market.js` — data-dev):** nueva API pública `IV.Market.extendedQuote(spec) -> Promise<{ok, source:'yahoo', marketState:'pre'|'regular'|'post'|'closed', pre:{price,changePct}|null, post:{price,changePct}|null, ts, error?}>`.
  - Solo para acciones/ETF/índices (no cripto/FX/demo); usa Yahoo chart `v8/finance/chart/{symbol}?interval=1m&range=1d&includePrePost=true` a través de los `corsProxies` (cache ~60 s; nunca lanza; si no hay proxies/devuelve error silencioso).
  - Con `meta.currentTradingPeriod` (pre/regular/post en timestamps) y arrays `timestamp/closes`: `preMarketPrice` = último cierre dentro de la ventana pre; `postMarketPrice` = último cierre dentro de post; `changePct` respecto a `chartPreviousClose`; `marketState` según ahora vs ventanas.
  - Helper puro `parseExtendedQuote(meta, timestamps, closes, nowSec)` expuesto en `_internal` para tests (pre, post, estados PRE/REGULAR/POST/CLOSED, sin datos, arrays malformados, timezone por timestamps).
- **UI (`js/app.js` — Lead):**
  - `#topExtended` en el topbar junto al precio/cambio del símbolo activo: p. ej. «Pre 350,12 +0,62 %» o «Post 348,90 −0,12 %» con color y tooltip; se actualiza al cambiar de símbolo y con las cotizaciones; si no hay datos, oculto.
  - En la watchlist, una línea compacta bajo la fila para acciones/ETF con «Pre/Post precio %» cuando exista; actualizar sin re-render completo.
  - El precio principal y los cálculos de cartera siguen usando el precio regular; el extendido es informativo.
  - CSS de `.top-ext`, `.watch-ext`; texto claro «pre»/«post» y fuente Yahoo.
- Tests: parser puro, API con fetch simulado, UI con datos simulados (se muestra/oculta), no romper cripto.

---

## 35. «Ampliar» en los informes de IA (Resumen incluido)

El informe completo en Resumen queda debajo de las tarjetas y apenas se lee; reutilizar el patrón de «Ampliar» del chat.

- Botón **`#aiOutputExpand`** «⤢ Ampliar» en la cabecera de la tarjeta de salida (visible en Resumen/Técnico/Fundamental/Cartera). Activa `.ai-root.ai-output-focus`: oculta estado, sub-pestañas, tarjetas, chat, recomendación y ayudas; la tarjeta de salida ocupa todo el panel y su markdown hace scroll interno. Texto alternativo «⤡ Restaurar», `aria-pressed`, Esc restaura.
- **Al generar el informe completo desde Resumen**, activar automáticamente `ai-output-focus` para que el informe se lea de inmediato; el usuario puede restaurar para volver a las tarjetas.
- `ai-output-focus` y `ai-chat-focus` son mutuamente excluyentes (entrar en uno desactiva el otro); cambiar de pestaña o de símbolo restaura la vista normal (las salidas se conservan/limpian según §33).
- API `api.setOutputFocus(on)` / `_internal.setOutputFocus` para pruebas; tests: botón presente, alterna clase/aria, Esc restaura, foco exclusivo con chat, auto-foco al generar `full`, no romper scroll/copiar/detener.

---

## 36. Panel izquierdo con pestañas: Símbolos / Dibujos

El usuario quiere la barra de herramientas de dibujo dentro del panel izquierdo, en una pestaña aparte de los símbolos, para ganar espacio en el gráfico (y poder ocultar todo el panel).

- **Estructura (`index.html`)**: el panel izquierdo tiene un `.left-head` con pestañas **Símbolos · Dibujos** (`#leftTabs`, `role=tablist`, botones `data-left-tab`, aria-selected) y los botones ＋/ocultar. Debajo, `.left-panes` con `#leftPaneWatch` (watch-head + watchlist + panel-foot) y `#leftPaneDraw` (`#drawToolbar` + ayuda). La barra vertical `.draw-toolbar` **sale de `.chart-wrap`**: el gráfico usa todo el ancho; `chart-wrap` ya no reserva 54 px ni `.draw-stylebar` deja hueco.
- **Dibujos**: `#drawToolbar` se renderiza como **cuadrícula de 2 columnas** con icono, nombre y atajo (`.draw-btn-label`, `.draw-key`), separador full-width y estado activo; scroll si no cabe. Se mantiene el `hint` y el estilo al seleccionar dibujos.
- **Comportamiento (`js/app.js`)**: `state.leftTab` (`'watch'|'draw'`) persistido por perfil; `openLeftTab(tab)` alterna aria/paneles y oculta el botón ＋ en Dibujos. Por defecto Símbolos. ＋ vuelve a Símbolos y abre el buscador. Al colapsar el panel izquierdo se recupera con la pestaña de borde como antes; el gráfico se mantiene.
- **Móvil/tableta**: las pestañas funcionan en el panel superpuesto; no se muestran ambas barras a la vez. El estilo antiguo `.draw-toolbar` vertical deja de usarse.
- Tests de arnés: pestañas, paneles, `#drawToolbar` dentro de `#leftPaneDraw` y no de `#chartWrap`, botones con nombre/atajo, persistencia y ＋; smoke 19/19.

