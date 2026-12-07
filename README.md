# InverTrack

**InverTrack** es una aplicación web de análisis de inversiones tipo *TradingView*, pensada para llevar tus posiciones, dibujar sobre el gráfico, crear alertas en tiempo real y apoyarte en una IA que analiza los datos técnicos y fundamentales. Está hecha en **HTML + CSS + JavaScript puro**, sin instalaciones, sin servidores y sin librerías externas: se abre con doble clic en el navegador.

Cada usuario tiene **perfiles independientes** (marcas, comentarios firmados, cartera y alertas propios) y puede **guardar o abrir su trabajo en un archivo `.json`**. Es apta para publicarse gratis en **GitHub Pages** ([guía paso a paso](docs/GITHUB_PAGES.md)).

> ⚠️ InverTrack es una herramienta **educativa**. No es asesoría financiera ni recomendación de inversión. Los datos pueden tener retrasos o errores; verifica siempre con tu bróker.

![Vista principal de InverTrack](tools/shots/main.png)

| Análisis con IA | Dibujos y niveles |
|---|---|
| ![Pestaña IA](tools/shots/ai.png) | ![Pestaña Dibujos](tools/shots/draw-tab.png) |

| Notas y comentarios firmados | Perfiles independientes y copias `.json` |
|---|---|
| ![Notas](tools/shots/notes.png) | ![Perfiles](tools/shots/profiles.png) |

| Rayo con nota asociada | Coordenadas exactas (fecha/hora/precio) |
|---|---|
| ![Rayo con nota](tools/shots/ray-note.png) | ![Coordenadas](tools/shots/coords.png) |

| Rangos 1A/3A/5A/Todo (histórico comprimido) | Entrada de posición marcada en el gráfico |
|---|---|
| ![Rango 5 años](tools/shots/range-5a.png) | ![Entrada de posición](tools/shots/entry-ray.png) |

| Paneles redimensionables | Nuevas fuentes gratuitas de acciones |
|---|---|
| ![Paneles](tools/shots/resized.png) | ![Proveedores](tools/shots/stock-providers.png) |

| Escalas arrastrables (eje de precio) | Cartera auditada (duplicados agregados) |
|---|---|
| ![Escalas](tools/shots/scales.png) | ![Cartera auditada](tools/shots/portfolio-math.png) |

| Último toque del precio de compra | Entrada de posición con rayo |
|---|---|
| ![Último toque](tools/shots/entry-touch.png) | ![Entrada](tools/shots/entry-ray.png) |

| IA gratis sin clave (Pollinations) | Buscador de modelos gratis / más baratos |
|---|---|
| ![IA gratis](tools/shots/ai-free.png) | ![Buscador de modelos](tools/shots/ai-model-browser.png) |

| Coinbase como fuente de cripto |
|---|
| ![Coinbase](tools/shots/coinbase.png) |

| Posición fraccionaria (0,00005 BTC a 49.000) | Chat de IA ampliado y natural |
|---|---|
| ![Fracción](tools/shots/fractional.png) | ![Chat IA](tools/shots/ai-chat.png) |

| IA por sub-pestañas (Chat maximizado) | Análisis técnico en su pestaña |
|---|---|
| ![Sub-pestañas IA](tools/shots/ai-tabs.png) | ![Técnico](tools/shots/ai-tabs-technical.png) |

| Pre/post mercado en acciones | Informe completo ampliado |
|---|---|
| ![Pre-market](tools/shots/stock-premarket.png) | ![Informe ampliado](tools/shots/ai-output-expand.png) |

| Vista tableta (forzada) | Vista móvil (automática) |
|---|---|
| ![Tableta](tools/shots/tablet.png) | ![Móvil](tools/shots/mobile.png) |

---

## 1. Cómo abrirla

Tienes dos opciones:

| Opción | Archivo | Cuándo usarla |
|---|---|---|
| **Recomendada** | `InverTrack.html` | Un único archivo autocontenido. Doble clic y listo. Es el que puedes copiar a otra carpeta, a un pendrive o enviar por correo. |
| Desarrollo | `index.html` | Igual de funcional, pero carga `css/app.css` y `js/*.js` por separado. Útil si vas a modificar el código. |

Abre el archivo con **Chrome, Edge, Firefox o Safari** actualizados. No hace falta servidor local: la app funciona desde `file://` y habla directamente con las APIs de datos desde tu navegador.

> Si algún día quieres servirla localmente (por ejemplo, para evitar restricciones muy raras de `file://`), cualquier servidor estático sirve: `python -m http.server` desde la carpeta del proyecto y abre `http://localhost:8000`.

---

## 2. Primeros pasos

1. Al abrir, verás el gráfico de **BTC/USDT en 1 h** con la lista de seguimiento a la izquierda.
2. Cambia de símbolo con el botón del nombre (arriba a la izquierda) o con **Ctrl + K**. Puedes buscar cripto (`ETH`, `SOL`), acciones (`AAPL`, `NVDA`), índices (`^GSPC`, `^IXIC`) o divisas (`EUR/USD`).
3. Cambia el marco temporal en la barra superior del gráfico: `1m · 5m · 15m · 30m · 1h · 4h · 1d · 1w`.
4. Usa los botones de **rango** `1A · 3A · 5A · Todo` para ver un año, tres, cinco o todo el histórico disponible (carga velas diarias y ajusta la vista).
5. Arrastra el gráfico para desplazarte, usa la rueda para hacer zoom y haz doble clic para reiniciar la vista. Arrastra los **divisores** entre paneles para ajustar el ancho del gráfico y el divisor del oscilador para su altura.
5. El panel izquierdo tiene pestañas **Símbolos** y **Dibujos**: cambia a *Dibujos* para elegir la herramienta y vuelve a *Símbolos* para la lista. Puedes ocultar todo el panel con `‹` (se recupera con la pestaña del borde) para dejar más espacio al gráfico.
6. A la derecha tienes las pestañas **IA**, **Cartera**, **Avisos**, **Notas** y **Ajustes**.

La primera vez que entres en **Ajustes** verás el estado de los proveedores de datos. Las criptomonedas funcionan sin configurar nada; para acciones, índices y divisas reales necesitas una clave gratuita (ver §6).

---

## 3. El gráfico

- **Velas japonesas** con volumen, ejes de precio y tiempo, cuadrícula y línea de último precio.
- **Indicadores superpuestos** (menú *Indicadores*): EMA 20/50/200, SMA 20/50/200, Bandas de Bollinger 20 y VWAP. Se pueden combinar y se guardan en tu configuración.
- **Oscilador inferior** (menú *Oscilador*): RSI 14, MACD (12, 26, 9) o Estocástico (14, 3). También se guarda.
- **Crosshair** con lectura OHLC en la barra de estado.
- **Rangos rápidos**: `1A`, `3A`, `5A` y `Todo` cargan el histórico necesario y ajustan la vista; si la serie es muy larga, el gráfico se dibuja en modo comprimido (línea de cierre) y vuelve a velas al hacer zoom.
- **Panel de dibujo aparte**: las herramientas ya no ocupan una columna sobre el gráfico; viven en la pestaña *Dibujos* del panel izquierdo, que además puedes plegar por completo.
- **Paneles redimensionables**: arrastra los divisores laterales para cambiar el ancho de la lista y del panel derecho; arrastra el divisor del oscilador para cambiar su altura. Doble clic restablece.
- **Escalas arrastrables**: arrastra la **barra del eje de precio** (derecha) para estirar/comprimir la escala vertical y la **barra del eje de tiempo** (abajo) para ajustar el zoom horizontal. Doble clic en cada eje la restablece; el botón ↕ de la barra superior reinicia ambas.
- Botón **⛶** para ajustar la vista a las últimas velas y **⤓** para descargar una **captura PNG** del gráfico (incluye tus dibujos).
- Barra de estado inferior con fuente de datos, número de velas, actualización y aviso si estás en modo demo.

### Herramientas de dibujo

Están en el panel izquierdo, en la pestaña **Dibujos** (junto a **Símbolos**). Así el gráfico no pierde ancho. Los dibujos se guardan **automáticamente por símbolo** y siguen ahí cuando vuelves más tarde.

| Herramienta | Tecla | Qué hace |
|---|---|---|
| Seleccionar | `V` | Selecciona, arrastra y edita dibujos |
| Línea de tendencia | `T` | Segmento entre dos puntos |
| Rayo | `R` | Línea que nace en un punto y se prolonga hacia la derecha |
| Línea horizontal | `H` | Nivel de precio |
| Línea vertical | `J` | Marca temporal |
| Rectángulo | `B` | Zona resaltada |
| Retroceso de Fibonacci | `F` | Niveles 0 · 0.236 · 0.382 · 0.5 · 0.618 · 0.786 · 1 |
| Texto | `X` | Nota anclada a un punto |
| Comentario | `C` | Comentario firmado con tu perfil (pin en el gráfico) |
| Flecha | `A` | Señala un movimiento |
| Medir | `M` | Distancia en precio, % y barras |
| Posición | `P` | Entrada / stop / objetivo con caja verde-roja y R:R |

Al seleccionar un dibujo aparece una barra para cambiar **color, grosor y estilo** (sólido, discontinuo, punteado), eliminarlo o cerrar la selección. `Supr` borra, `Esc` cancela. Puedes activar un dibujo de nuevo desde el gráfico con doble clic para editarlo.

**Coordenadas exactas.** Al seleccionar cualquier dibujo (por ejemplo un rayo) pulsa **«Coordenadas»** en la barra de selección para escribir la **fecha, la hora y el precio exactos** de cada punto. En el rayo, el origen define dónde nace y el segundo punto la dirección/pendiente; la línea se prolonga a la derecha. Puedes teclear valores fuera de la vista actual y usar «Ir al punto» para centrar el gráfico en esa ubicación.

**Notas en los dibujos.** Con un dibujo seleccionado pulsa **«Comentar»** (o «Nota ✓» si ya tiene) para asociarle una nota firmada con tu perfil. Aparecerá un pin de nota en el gráfico y la nota en la pestaña **Notas**, desde donde puedes ir al dibujo, editarla o quitarla sin borrar el dibujo. Las notas se guardan con los dibujos y viajan en la copia `.json`.

**Comentarios firmados.** La herramienta `C` coloca un comentario en el punto del gráfico que elijas: se guarda con tu nombre de perfil y la fecha, se dibuja como un pin y queda listado en la pestaña **Notas**, desde donde puedes ir al punto exacto, editarlo o eliminarlo. Son independientes para cada perfil y se incluyen en la copia `.json`.

---

## 4. Alertas en tiempo real

Pestaña **Avisos** (o botón `＋ Aviso` / `Ctrl + Alt + A`).

- **Condiciones**: precio por encima / por debajo, cruce al alza / a la baja, variación % 24 h y **RSI** del símbolo activo.
- **Disparo**: notificación del navegador, sonido, aviso emergente y entrada en el **historial** (últimas 100). Las alertas de precio se dibujan como **líneas horizontales** sobre el gráfico.
- Se mantienen activas aunque estés en otra pestaña del navegador (mientras la app siga abierta).
- La primera vez el navegador pedirá permiso para notificaciones; si lo deniegas, seguirás viendo los avisos en pantalla y oyendo el sonido.
- Puedes silenciar el sonido o las notificaciones en **Ajustes → Alertas y notificaciones**.

---

## 5. Cartera

Pestaña **Cartera**.

- Añade posiciones con **símbolo, cantidad y precio medio de compra**. Cantidades fraccionarias permitidas (cripto).
- Calcula en vivo: **valor de mercado**, **capital invertido**, **P&L** absoluto y %, P&L del día, mejor y peor posición.
- **Donut de asignación** por activo y aviso si una posición supera el 40 % de la cartera (concentración).
- Puedes editar o eliminar posiciones en cualquier momento y añadir **efectivo** a la cartera.
- **Exportar** la cartera a CSV o JSON y **volver a importarla**. Si no hay cotización de un activo, se usa el precio medio y se marca como estimado.
- **Marcar entrada en el gráfico**: cada posición tiene un botón que dibuja un **rayo horizontal desde el día de la compra** (al precio medio) extendido a la derecha, con etiqueta de compra. Puedes comentarlo/editarlo como cualquier dibujo; al desactivarlo desaparece.
- **Último toque del precio de compra**: sobre ese rayo, el gráfico marca con un **punto y una línea sólida hacia la derecha** la última vela en la que el precio coincidió con tu precio medio, con la etiqueta «Últ. toque · fecha». Se recalcula al cambiar de símbolo, intervalo o rango (histórico disponible).
- **Formatos numéricos localizados**: acepta `49.000` o `49000`, `1.234,56` o `1,234.56`, y cantidades fraccionarias como `.00005` o `0,00005`. Si el precio medio parece escrito mal (por ejemplo, 1000 veces menor que la cotización en cripto) el formulario avisa sin bloquear.
- **Matemática verificada**: P&L por fila y total = valor − invertido, P&L del día coherente aunque el proveedor envíe solo cambio o solo porcentaje, precios sin cotización se marcan como estimados (no generan P&L falso), fechas de compra normalizadas y posiciones duplicadas del mismo activo se agregan para la asignación y la concentración. La auditoría se ejecuta en `check-all`.
- Todo se guarda en tu navegador; nada sale de tu equipo.

---

## 6. Datos de mercado

| Clase de activo | Proveedor por defecto | ¿Necesita clave? | Tiempo real |
|---|---|---|---|
| **Criptomonedas** | Binance REST + WebSocket (o **Coinbase Exchange**) | No | Sí (Binance WebSocket; Coinbase por polling) |
| **Acciones, ETF** | Twelve Data / Finnhub / Alpha Vantage / Yahoo / **Coinbase** | Sí* | Polling cada 20 s |
| **Índices** | Twelve Data / Finnhub / Alpha Vantage / Yahoo | Sí* | Polling cada 20 s |
| **Divisas / materias primas** | Twelve Data / Yahoo / Frankfurter (FX, sin clave) | Sí* | Polling cada 20 s |
| **Fundamentales cripto** | CoinGecko | No | Bajo demanda |
| **Fundamentales acciones** | Twelve Data / Finnhub / Alpha Vantage | Sí* | Bajo demanda |

\* Sin clave, esos activos se muestran con **datos demo** claramente marcados. Las criptomonedas siguen siendo reales.

- **Pre-mercado y post-mercado (acciones/ETF):** cuando Yahoo devuelve datos extendidos, el precio actual muestra una insignia **«Pre …»** o **«Post …»** con su variación en el topbar y en la watchlist. Es informativo: el precio principal y la cartera siguen usando el precio regular. Requiere los proxies CORS de Yahoo configurados.

### Coinbase (cripto gratis y acciones según región)

- **Criptomonedas:** elige **Ajustes → Datos de mercado → Proveedor de criptomonedas → Coinbase**. Usa la API pública de Coinbase Exchange, **sin clave ni registro**, con velas y cotizaciones. En «Automático» se intenta Binance y, si falla, Coinbase.
- **Acciones/ETF:** Coinbase también comercializa acciones, pero su API pública de acciones **depende de tu región y cuenta** y requiere un proxy CORS; por eso se ofrece como opción de **mejor esfuerzo** (`Proveedor para acciones → Coinbase`). Si tu región no las expone, la app lo indica y continúa con Twelve Data/Finnhub/Alpha Vantage/Yahoo/demo.
- Las velas de Coinbase se paginan y se agregan para 4 h y 1 semana; el histórico corto nunca rompe el gráfico.

### Configurar acciones e índices reales (gratis)

1. Crea una cuenta gratuita en [twelvedata.com](https://twelvedata.com) y copia tu **API key**.
2. En InverTrack: **Ajustes → Datos de mercado → Clave de Twelve Data**.
3. Pega la clave y pulsa **Probar acciones/índices**.

Además de Twelve Data puedes configurar **varias fuentes gratuitas** en Ajustes → Datos de mercado (Auto usará la primera disponible):

- **Finnhub** (`finnhub.io`): plan gratuito (~60 peticiones/min) con cotizaciones, velas, perfil y métricas fundamentales (P/E, EPS, beta, 52 semanas, sector).
- **Alpha Vantage** (`alphavantage.co`): 25 peticiones/día gratis, con cotización, series diarias y resumen fundamental (`OVERVIEW`).
- **Yahoo Finance**: sin clave, mediante los proxies CORS configurables (útil como respaldo).
- **Frankfurter**: sin clave para divisas (histórico diario).

Consejo: configura Twelve Data y Finnhub a la vez; Auto elegirá el primero con clave. El plan gratuito de Twelve Data da 800 peticiones/día.

### Criptomonedas

- Se obtienen de **Binance** (klines + ticker + WebSocket). Si tu país bloquea `api.binance.com`, en Ajustes puedes cambiar a `data-api.binance.vision` o `api.binance.us`.
- El WebSocket da velas en tiempo real y actualiza la watchlist al instante.
- Puedes escribir pares personalizados en el buscador (por ejemplo `PEPEUSDT`).

### Modo demo

Si un proveedor falla o no está configurado, InverTrack puede generar **datos sintéticos realistas** para que puedas probar toda la app sin conexión (velas, cotizaciones, alertas, cartera e IA). Los datos demo se marcan con el aviso **«Datos demo»** en el gráfico y en la barra inferior. Puedes desactivarlo en Ajustes.

> Las APIs públicas tienen límites de peticiones y restricciones geográficas. Si ves "sin conexión" o datos demo, revisa tu red, el proveedor en Ajustes y los límites de tu clave.

---

## 7. La IA integrada

La pestaña **✦ IA** funciona **sin configurar nada**: incluye un **motor local de análisis** que calcula y redacta en español un informe técnico y fundamental con los datos reales que ya tiene el gráfico.

### Qué analiza el motor local

- **Tendencia y estructura**: alineación de EMAs/SMAs, precio frente a la media de 200, máximos y mínimos crecientes/decrecientes (enfoque multi-marco: actual + diario).
- **Momentum**: RSI, MACD, Estocástico.
- **Volatilidad y riesgo**: ATR, ancho de Bollinger, régimen de volatilidad, stop sugerido por ATR.
- **Niveles clave**: soportes y resistencias agrupados por toques, pivotes recientes y plan de operación con entrada/stop/objetivos y R:R.
- **Volumen**: media de 20 velas, volumen relativo.
- **Patrones** de velas detectados (martillo, envolvente, doji, tres soldados…).
- **Fundamental**: capitalización, volumen, oferta circulante/máxima, ATH, P/E, dividendo, beta, rango de 52 semanas, variaciones 7/30/90 días… según el activo.
- **Resumen y veredicto** con una puntuación de −100 a +100 y tono prudente.

También incluye un **chat contextual** ("¿cómo está la tendencia?", "¿dónde pongo el stop?", "riesgos del activo", "analiza mi cartera") que responde con los números del activo abierto.

### Proveedores de IA: gratis primero

El catálogo de Ajustes → IA está ordenado **de gratis a pago** y recomienda siempre las opciones sin coste:

| Nivel | Proveedores | Notas |
|---|---|---|
| **Gratis / local** | **Pollinations (sin clave)**, OpenRouter (modelos `:free`), Google Gemini, Groq, GitHub Models, Mistral, Cerebras, Ollama | No pagas nada (con límites). **Pollinations funciona en un clic sin configurar nada** (1 respuesta/45 s por IP). OpenRouter permite elegir entre muchos modelos gratuitos con la clave gratuita; Ollama funciona 100 % en tu equipo. |
| **Pago económico** | DeepSeek, OpenAI (`gpt-4o-mini`), xAI Grok (`grok-3-mini`), Anthropic Claude (`Haiku`) | De más barato a más caro; precios orientativos en la propia app. |
| **Personalizado** | Endpoint compatible OpenAI (proxy propio, LM Studio, vLLM…) | Útil si necesitas evitar CORS o usar un modelo propio. |

- **Sub-pestañas dentro de IA:** la pestaña se organiza en **Chat · Resumen · Técnico · Fundamental · Cartera**. El **Chat** es la vista por defecto y ocupa todo el alto del panel derecho; cada análisis tiene su propia pestaña con su botón y su salida, sin mezclarse. El botón **«⤢ Ampliar»** oculta también estado/barra y deja el chat al 100 % (Esc/«Restaurar» vuelve).
- **Leer los informes a pantalla completa:** la tarjeta de salida tiene su propio **«⤢ Ampliar»** (en Resumen, Técnico, Fundamental y Cartera). Oculta tarjetas, pestañas y estado, deja el informe ocupando todo el panel y con scroll interno; Esc/«Restaurar» vuelve. Al generar el **Informe completo** desde Resumen se amplía automáticamente para que se lea de inmediato.
- **Chat natural:** las respuestas del LLM usan un prompt conversacional (español cercano, frases cortas, sin volcar el JSON), con sugerencias como «¿Qué está pasando con BTC?».
- **Buscar modelos gratis / más baratos:** en Ajustes → IA pulsa **«Buscar modelos disponibles»**. Consulta el catálogo *en vivo* de OpenRouter (público, sin clave): muestra primero los **gratuitos** y luego **los de pago ordenados del más barato al más caro** (precio por 1M de tokens), con botón **Usar** para cada uno. El catálogo cambia a menudo; el buscador evita quedarse con un modelo caducado.
- **Fallback automático:** si el modelo configurado de OpenRouter ya no existe (404), la app consulta el catálogo y reintenta una vez con el primer modelo gratuito disponible, avisándote.
- Si un proveedor bloquea CORS o no tienes clave, **Pollinations** funciona sin clave (con su límite de 1 respuesta/45 s) y siempre queda el motor local.
- Puedes pulsar **Probar la conexión de IA** en Ajustes para verificar clave, modelo y CORS.
- **Privacidad:** la clave vive **solo en este navegador y en tu perfil**. Con «Guardar la clave en este navegador» desactivado, se mantiene únicamente en la pestaña actual y se olvida al cerrarla.

### Conectar un LLM (opcional)

Puedes conectar un modelo de lenguaje para informes y respuestas más ricos:

1. **Ajustes → Inteligencia artificial**.
2. Para empezar sin configurar nada pulsa **«Activar IA gratis (sin clave)»**: usa Pollinations y responde directamente (límite 1 respuesta/45 s).
3. O elige proveedor: **OpenRouter**, **Google Gemini**, **Groq**, **DeepSeek**, **OpenAI**, **Anthropic** u **Otro**.
4. Pega tu clave, y si quieres pulsa **Buscar modelos disponibles** para elegir un modelo gratuito o el más barato; también puedes escribir el modelo.
5. Vuelve a la pestaña IA. El estado mostrará "IA conectada".

Notas importantes:

- La clave se guarda **solo en el `localStorage` de tu navegador** y se envía únicamente al proveedor que elijas. No pasa por ningún servidor de InverTrack (no existe).
- Algunos proveedores bloquean peticiones directas desde el navegador por **CORS**. Si ves un error de red/CORS, usa **Pollinations** (sin clave), **OpenRouter** (gratis), un endpoint con CORS habilitado o tu propio proxy; la app te indica alternativas en el propio error.
- OpenRouter exige una clave gratuita pero tiene muchos modelos `:free`; usa el buscador para elegir el disponible en cada momento.
- Sin clave, todo el análisis local sigue funcionando **sin internet**.

---

## 8. Ajustes, perfiles y copias de seguridad

### Perfiles de usuario independientes

El botón con tu **avatar** (arriba a la derecha) abre el gestor de perfiles:

- **Crear perfil**: cada perfil guarda sus propios dibujos, comentarios, cartera, alertas y ajustes. Útil si compartes el navegador.
- **Usar / Renombrar / Eliminar**: cambia de perfil cuando quieras (la app recarga con tus datos). El nombre se usa para **firmar los comentarios**.
- Los datos de cada perfil se guardan por separado en el navegador (`localStorage`). En una web publicada, **cada visitante tiene sus propios perfiles**; no se comparte nada entre usuarios.

### Guardar y abrir `.json`

- **Guardar mi perfil (.json)**: descarga un archivo con tus ajustes, dibujos, comentarios, cartera y alertas. Por seguridad, **no incluye las claves de API** salvo que lo marques explícitamente.
- **Abrir un .json…**: muestra un resumen del archivo (símbolos, comentarios, posiciones, alertas) y permite:
  - **Crear un perfil nuevo** con esos datos (recomendado; no toca tu perfil actual), o
  - **Reemplazar** los datos del perfil activo (pide confirmación).
- Atajos: `Ctrl + Shift + S` guardar, `Ctrl + Shift + O` abrir.

### Otros ajustes

- **Apariencia**: tema oscuro (estilo TradingView) o claro, y **Modo de vista** (Automático, Escritorio, Tableta, Móvil). El automático se adapta al tamaño de la pantalla y se guarda en tu perfil.
- **Datos de mercado**: servidor de Binance, proveedor de acciones e índices (Twelve Data, Finnhub, Alpha Vantage, Yahoo, demo), claves gratuitas opcionales, proxies CORS, frecuencia de actualización y modo demo. Botones para **probar** cripto y acciones.
- **Alertas**: sonido y notificaciones.
- **Mis datos**: guardar/abrir `.json`, gestionar perfiles, borrar dibujos o borrar los datos del perfil activo.
- **Paneles ocultos**: si ocultas los paneles con ‹ / ›, aparecen **pestañas en los bordes** de la pantalla para volver a mostrarlos.
- **Acerca de**: versión, fuentes y aviso legal.

Todo se guarda en el `localStorage` de tu navegador. Si limpias los datos del sitio, borras el perfil local: guarda un `.json` de vez en cuando.

---

## 9. Atajos de teclado

| Atajo | Acción |
|---|---|
| `Ctrl + K` | Buscar símbolo |
| `Ctrl + Alt + A` | Nueva alerta |
| `Ctrl + Shift + S` | Guardar mi perfil en `.json` |
| `Ctrl + Shift + O` | Abrir un perfil desde `.json` |
| `V` | Cursor / seleccionar |
| `T` | Línea de tendencia |
| `R` | Rayo |
| `H` | Línea horizontal |
| `J` | Línea vertical |
| `B` | Rectángulo |
| `F` | Retroceso de Fibonacci |
| `X` | Texto |
| `C` | Comentario firmado |
| `A` | Flecha |
| `M` | Medir |
| `P` | Posición (entrada/stop/objetivo) |
| `Supr` | Eliminar dibujo seleccionado |
| `Esc` | Cancelar / cerrar |
| Rueda | Zoom |
| Arrastrar | Desplazar |
| Doble clic | Reiniciar vista |

---

## 10. Problemas frecuentes

**No aparecen precios reales, todo está en modo demo.**
Comprueba tu conexión y, en Ajustes, pulsa *Probar datos de cripto*. Si Binance está bloqueado en tu red, cambia el servidor (`data-api.binance.vision` o `api.binance.us`). Para acciones/índices configura la clave de Twelve Data.

**Las acciones muestran datos demo.**
Es lo esperado sin clave. Twelve Data es gratis; no necesitas tarjeta para el plan básico.

**La IA dice "clave inválida" o error CORS.**
Revisa que la clave esté bien pegada, que la URL base corresponda al proveedor y que el modelo exista en tu cuenta. Si es CORS, prueba otro proveedor (DeepSeek/OpenRouter/Gemini suelen permitirlo) o tu propio proxy.

**No llegan notificaciones del navegador.**
Debes conceder el permiso al pulsar *Activar notificaciones* en la pestaña Avisos. Si lo denegaste, restablécelo en la configuración del sitio del navegador.

**He cambiado de navegador / equipo y no tengo mis datos.**
Los datos viven en el navegador y son independientes por usuario. En el equipo original: avatar → **Guardar mi perfil (.json)**. En el nuevo: avatar → **Abrir un .json…** → *Crear un perfil nuevo*.

**Varias personas usan la misma página / el mismo navegador.**
Cada una puede crear su propio **perfil** con el botón del avatar: los dibujos, comentarios, cartera y alertas quedan aislados. En una web publicada, además, cada navegador es independiente por defecto.

**¿Puedo publicarlo en GitHub Pages?**
Sí. Es un sitio estático que funciona en `https://tu-usuario.github.io/tu-repo/`. Instrucciones paso a paso en [docs/GITHUB_PAGES.md](docs/GITHUB_PAGES.md). Cada visitante conserva sus datos en su propio navegador; el repositorio no almacena marcas ni comentarios.

**Oculté los paneles laterales y no sé cómo volver.**
Pulsa las pestañas `›` / `‹` que aparecen en los bordes izquierdo y derecho de la pantalla, o ve a **Ajustes → Mis datos → Gestionar perfiles** / cambia el **Modo de vista**.

**¿Qué IA gratuita me recomiendas?**
En **Ajustes → IA** las opciones gratis aparecen primero: **OpenRouter** (modelos `:free`), **Google Gemini** y **Groq** son las más cómodas; también GitHub Models, Mistral, Cerebras y Ollama (local). Si necesitas más calidad, abajo están las de pago ordenadas de la más económica a la más cara.

**¿Cómo veo varios años de histórico?**
Usa los botones **1A / 3A / 5A / Todo** junto a los marcos temporales. Cargan velas diarias hasta donde permita el proveedor y ajustan la vista; si el histórico es muy largo el gráfico se comprime en línea (vuelve a velas al hacer zoom). En proveedores con límites (p. ej. Alpha Vantage) puede que solo se cargue una parte.

**¿Puedo ver más datos gratuitos de acciones?**
Sí: configura **Finnhub** y/o **Alpha Vantage** en Ajustes → Datos de mercado (claves gratuitas) además de Twelve Data. Auto probará Twelve Data → Finnhub → Alpha Vantage → Yahoo → demo. Los fundamentales se enriquecen con la fuente disponible.

**El gráfico se ve raro en pantallas muy pequeñas.**
InverTrack está pensada para escritorio/tablet. En móvil funciona, pero los paneles se convierten en superposiciones; se recomienda horizontal.

---

## 11. Estructura del proyecto (para desarrollo)

```
index.html            Shell de la app y orden de carga de scripts
css/app.css           Tema, layout y componentes globales
js/util.js            Utilidades: DOM, formato, storage con perfiles, bus, markdown
js/indicators.js      Indicadores técnicos y snapshot de análisis
js/market.js          Catálogo, proveedores (Binance/Twelve Data/Yahoo/demo), tiempo real
js/chart.js           Motor de gráfico canvas (velas, zoom, pan, indicadores, oscilador)
js/drawings.js        Herramientas de dibujo, comentarios y persistencia
js/notes.js           Pestaña Notas: comentarios firmados con autor
js/portfolio.js       Cartera, P&L y asignación
js/alerts.js          Alertas, notificaciones e historial
js/ai.js              Motor local de análisis + cliente LLM (streaming)
js/app.js             Integración, estado, perfiles, .json, watchlist y atajos
InverTrack.html       Build de un solo archivo (generado)
build.ps1             Empaqueta css+js dentro de InverTrack.html
tools/                Arnés de verificación (DOM simulado, smoke test, check-all, capturas)
tools/shots/          Capturas reales de la interfaz (Edge headless)
tests/                Pruebas unitarias de lógica pura
docs/GITHUB_PAGES.md  Guía para publicar en GitHub Pages
.nojekyll             Evita que GitHub Pages procese el sitio con Jekyll
SPEC.md               Contratos técnicos entre módulos (para desarrollo)
```

### Comandos

```powershell
# Empaquetar el archivo único
powershell -ExecutionPolicy Bypass -File .\build.ps1

# Verificación completa (sintaxis + tests + smoke test sin navegador)
powershell -ExecutionPolicy Bypass -File .\tools\check-all.ps1

# Capturas de la interfaz con Edge headless (opcional, requiere Edge instalado)
powershell -ExecutionPolicy Bypass -File .\tools\shots.ps1
```

Los scripts se cargan como **scripts clásicos** (no módulos ES) para que la app funcione desde `file://`. No hay build tools, ni `node_modules`, ni dependencias: todo el JavaScript es propio.

### Publicar en GitHub Pages

1. Crea un repositorio y sube el contenido de esta carpeta (con `.nojekyll`).
2. **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
3. Abre `https://TU_USUARIO.github.io/TU_REPO/` en 1–2 minutos.

Guía completa con verificación y solución de problemas: **[docs/GITHUB_PAGES.md](docs/GITHUB_PAGES.md)**.

Cada visitante guarda sus propias marcas, comentarios y cartera en su navegador (y puede tener varios perfiles); para mover datos entre equipos se usa el `.json`. El repositorio no almacena datos de usuarios.

### Verificación

Este proyecto se validó en tres niveles:

1. **Tests unitarios** de lógica pura (`tests/*.test.js`): indicadores (3.444 comprobaciones), mercado (1.642), dibujos (80), gráfico (67), notas (13), cartera/alertas (62) e IA (37).
2. **Smoke test de integración sin navegador** (`tools/smoke.js`): arranca `index.html` completo sobre un DOM simulado y verifica **94 comprobaciones** (arranque, chart, watchlist, pestañas, datos demo, indicadores, dibujos, IA, cartera, alertas, perfiles, `.json`, comentarios, coordenadas, notas, rangos, fitAll, rayos de entrada, Coinbase, Pollinations, buscador de modelos y **formatos numéricos localizados**).
3. **Capturas reales con Edge headless** (`tools/shots.ps1`): 38 escenarios (vista principal, IA, dibujos, cartera, avisos, notas, perfiles, `.json`, ajustes, buscador, tema claro, diario, acciones demo, 1024 px, tableta, móvil, paneles colapsados, ajustes de IA, rayo con nota, coordenadas, rango 5 años, entrada de posición, paneles redimensionados, proveedores gratuitos, escalas ajustadas, cartera auditada, último toque de la compra, **Coinbase**, **IA gratis**, **buscador de modelos**, **posición fraccionaria**, **chat IA ampliado**, **IA por sub-pestañas**, **Técnico en pestaña**, **pre/post mercado**, **informe ampliado** y **pestaña Dibujos**) revisados visualmente.
4. **Auditoría matemática de la cartera** (`tools/audit-portfolio.js`, incluida en `check-all`): **471 comprobaciones** de invariantes (P&L = valor − invertido, P&L del día, pesos de asignación al 100 %, precios sin cotización, fechas y duplicados) — **0 fallos**.

Resultado final: **check-all en verde** (`tools/check-all.ps1`), arranque limpio (sin banner de error) y el archivo único `InverTrack.html` probado abriéndolo directamente desde disco.

### Añadir un símbolo al catálogo

En `js/market.js`, añade un objeto al catálogo:

```js
{ id: 'AAPL', label: 'AAPL', name: 'Apple Inc.', type: 'stock', currency: 'USD',
  exchange: 'NASDAQ', basePrice: 230, sources: { yahoo: 'AAPL', twelvedata: 'AAPL' } }
```

`basePrice` se usa para generar datos demo realistas.

---

## 12. Privacidad

- No hay backend ni telemetría. La app no envía nada a ningún servidor propio.
- Las peticiones de datos van directamente a los proveedores que configures (Binance, CoinGecko, Twelve Data, Yahoo o el LLM que elijas).
- Tus dibujos, cartera, alertas y ajustes se guardan en el almacenamiento local del navegador.
- Las claves de API se guardan en ese mismo almacenamiento. Si compartes el equipo, borra la clave al terminar.

---

## 13. Aviso legal

InverTrack se ofrece "tal cual", con fines educativos y de análisis personal. No garantiza la exactitud, disponibilidad ni puntualidad de los datos de mercado. **No es asesoría financiera.** Las decisiones de inversión y sus consecuencias son responsabilidad exclusiva del usuario.
