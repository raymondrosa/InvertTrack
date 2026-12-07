/*!
 * InverTrack · js/ai.js
 * Pestaña "✦ IA": motor local de análisis técnico/fundamental (reglas, sin red)
 * y LLM opcional OpenAI-compatible / Gemini con streaming SSE.
 * Expone `IV.AI`. Rol: ai-dev · 2025-12-03.
 * Sin dependencias externas. Script clásico (compatible con file://).
 *
 * API pública:
 *   IV.AI.mount(el, ctx)                      -> construye la pestaña "✦ IA"
 *   IV.AI.buildReport(opts) -> Promise<obj>   -> informe local reutilizable/testeable
 *   IV.AI.localAnswer(pregunta, datos)        -> respuesta local por palabras clave
 *   IV.AI.refresh() / IV.AI.destroy()         -> refrescar / desmontar la pestaña
 *
 * DESVIACIÓN (documentada): además del contrato del SPEC se exponen
 * `localAnswer` y `_internal` (este último solo para pruebas en node, sin UI),
 * y buildReport devuelve metadatos extra (cards, plan, analysisOk, source...).
 * El proveedor 'custom' puede usarse sin apiKey (proxies/locales sin auth).
 * El fetch del marco diario se intenta solo en los modos technical/full y el
 * de fundamentales solo en fundamental/full, para no pedir datos innecesarios.
 */
(function (global) {
  'use strict';

  const IV = global.IV || (global.IV = {});
  const U = IV.util || {};

  /* ============================================================
   * Constantes
   * ============================================================ */
  const STYLE_ID = 'ai-css';
  const MAX_CHAT = 12;            // mensajes guardados en el historial en memoria
  const MAX_CHAT_DOM = 40;        // burbujas máximas en el DOM
  const CTX_CLOSES = 20;          // últimos cierres incluidos en el contexto del LLM
  const LLM_TIMEOUT_MS = 60000;   // 60 s por petición al LLM
  const LOCAL_TITLE = 'IA local (motor de reglas)';
  const DISCLAIMER = 'Análisis educativo; no es asesoría financiera.';

  const TF_LABEL = {
    '1m': '1 minuto', '5m': '5 minutos', '15m': '15 minutos', '30m': '30 minutos',
    '1h': '1 hora', '4h': '4 horas', '1d': '1 día', '1w': '1 semana'
  };

  /* Tier del catálogo: local → gratis → pago barato → pago premium. */
  const TIER_ORDER = { local: 0, free: 1, cheap: 2, paid: 3, custom: 4 };

  /**
   * Catálogo público de proveedores de IA (ordenado: gratis/local primero y
   * después pago de más económico a más caro). Cada entrada documenta su
   * transporte (`kind`), precio aproximado y notas de CORS para la UI.
   */
  const PROVIDERS = [
    {
      id: 'none', label: 'Motor local (sin clave)', kind: 'local', tier: 'local', rank: 0,
      baseUrl: '', model: '', models: [], keyUrl: '', noKey: true,
      priceLabel: 'Gratis, siempre disponible',
      note: 'Análisis con reglas en el navegador: informes, tarjetas y chat sin conexión ni claves.',
      corsHint: 'No usa red.'
    },
    {
      id: 'pollinations', label: 'Pollinations (gratis, sin clave)', kind: 'pollinations', tier: 'free', rank: 0,
      baseUrl: 'https://text.pollinations.ai/openai', model: 'openai',
      models: ['openai', 'openai-fast', 'gpt-oss'],
      keyUrl: 'https://pollinations.ai', noKey: true,
      priceLabel: 'Gratis sin clave · 1 respuesta/45 s por IP',
      note: 'La opción más rápida para empezar: funciona sin clave ni configuración. Servicio público con límite de 1 respuesta cada 45 s por IP (HTTP 402 FREE_LIMIT); si necesitas más, usa OpenRouter con un modelo «:free» u Ollama local.',
      corsHint: 'CORS verificado desde el navegador (incluido file://). No usa streaming: la respuesta llega completa.'
    },
    {
      id: 'ollama', label: 'Ollama (modelos locales)', kind: 'openai', tier: 'free', rank: 1,
      baseUrl: 'http://localhost:11434/v1', model: 'llama3.2',
      models: ['llama3.2', 'qwen2.5', 'mistral', 'gemma2'],
      keyUrl: 'https://ollama.com/download', noKey: true,
      priceLabel: 'Gratis (se ejecuta en tu equipo)',
      note: 'Instala Ollama, ejecuta «ollama serve» y descarga un modelo («ollama pull llama3.2»). No envía datos a la nube.',
      corsHint: 'Arranca Ollama con OLLAMA_ORIGINS=* (o con el origen de InverTrack) para permitir peticiones del navegador.'
    },
    {
      id: 'openrouter', label: 'OpenRouter', kind: 'openai', tier: 'free', rank: 2,
      baseUrl: 'https://openrouter.ai/api/v1', model: 'baidu/ernie-5.5-flash-preview:free',
      models: [
        'baidu/ernie-5.5-flash-preview:free',
        'recursive/flint-v1.1:free',
        'liquid/lfm-3-1.7b:free',
        '~recursive/flint-latest:free'
      ],
      keyUrl: 'https://openrouter.ai/keys',
      priceLabel: 'Gratis con modelos «:free»; de pago muy barato en el resto',
      note: 'Un solo proveedor con muchísimos modelos. El catálogo cambia: el modelo por defecto puede caducar (InverTrack reintenta solo con otro gratuito). Usa «Buscar modelos» para ver los «:free» disponibles ahora.',
      corsHint: 'Permite CORS desde el navegador; añade HTTP-Referer/X-Title si quieres aparecer en su ranking.'
    },
    {
      id: 'groq', label: 'Groq', kind: 'openai', tier: 'free', rank: 3,
      baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile',
      models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'],
      keyUrl: 'https://console.groq.com/keys',
      priceLabel: 'Nivel gratuito con límite generoso; pago barato',
      note: 'Muy rápido (LPU). Perfecto para probar el chat y los informes sin gastar.',
      corsHint: 'Permite CORS desde el navegador.'
    },
    {
      id: 'gemini', label: 'Google Gemini', kind: 'gemini', tier: 'free', rank: 4,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash',
      models: ['gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'],
      keyUrl: 'https://aistudio.google.com/app/apikey',
      priceLabel: 'Nivel gratuito; de pago barato',
      note: 'Clave gratuita en Google AI Studio. Buena calidad general y ventana de contexto amplia.',
      corsHint: 'Permite CORS desde el navegador (la clave va en la URL).'
    },
    {
      id: 'github', label: 'GitHub Models', kind: 'openai', tier: 'free', rank: 5,
      baseUrl: 'https://models.inference.ai.azure.com', model: 'gpt-4o-mini',
      models: ['gpt-4o-mini', 'gpt-4o', 'Meta-Llama-3.1-70B-Instruct'],
      keyUrl: 'https://github.com/settings/tokens',
      priceLabel: 'Gratis con tu cuenta de GitHub (límite diario)',
      note: 'Usa un token personal de GitHub como clave. Ideal para pruebas; el límite se renueva a diario.',
      corsHint: 'Permite CORS desde el navegador (Azure AI Inference).'
    },
    {
      id: 'mistral', label: 'Mistral AI', kind: 'openai', tier: 'free', rank: 6,
      baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small-latest',
      models: ['mistral-small-latest', 'open-mistral-nemo', 'mistral-large-latest'],
      keyUrl: 'https://console.mistral.ai/api-keys',
      priceLabel: 'Nivel gratuito limitado; de pago barato',
      note: 'Modelos europeos rápidos y económicos.',
      corsHint: 'Permite CORS desde el navegador.'
    },
    {
      id: 'cerebras', label: 'Cerebras', kind: 'openai', tier: 'free', rank: 7,
      baseUrl: 'https://api.cerebras.ai/v1', model: 'llama-3.3-70b',
      models: ['llama-3.3-70b', 'llama-3.1-8b', 'qwen-3-32b'],
      keyUrl: 'https://cloud.cerebras.ai',
      priceLabel: 'Nivel gratuito con límite; inferencia muy rápida',
      note: 'Resultados casi instantáneos; bueno para respuestas largas.',
      corsHint: 'Permite CORS desde el navegador.'
    },
    {
      id: 'deepseek', label: 'DeepSeek', kind: 'openai', tier: 'cheap', rank: 1,
      baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      keyUrl: 'https://platform.deepseek.com/api_keys',
      priceLabel: 'De pago: de los más económicos (aprox. 0,14–0,28 USD/M tokens)',
      note: 'Muy buena relación calidad/precio para análisis largos.',
      corsHint: 'Permite CORS desde el navegador.'
    },
    {
      id: 'openai', label: 'OpenAI (ChatGPT)', kind: 'openai', tier: 'cheap', rank: 2,
      baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
      models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1', 'o4-mini'],
      keyUrl: 'https://platform.openai.com/api-keys',
      priceLabel: 'gpt-4o-mini es barato; los modelos grandes cuestan más',
      note: 'El clásico. Empieza con gpt-4o-mini y sube de modelo si necesitas más calidad.',
      corsHint: 'Permite CORS desde el navegador; si falla, usa un proxy.'
    },
    {
      id: 'xai', label: 'xAI Grok', kind: 'openai', tier: 'cheap', rank: 3,
      baseUrl: 'https://api.x.ai/v1', model: 'grok-3-mini',
      models: ['grok-3-mini', 'grok-3', 'grok-2-1212'],
      keyUrl: 'https://console.x.ai',
      priceLabel: 'Grok mini es barato; grok-3 cuesta más',
      note: 'Modelos Grok (xAI) compatibles con la API de OpenAI.',
      corsHint: 'Permite CORS desde el navegador; si falla, usa un proxy.'
    },
    {
      id: 'anthropic', label: 'Anthropic Claude', kind: 'anthropic', tier: 'cheap', rank: 4,
      baseUrl: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest',
      models: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest', 'claude-3-7-sonnet-latest'],
      keyUrl: 'https://console.anthropic.com/settings/keys',
      priceLabel: 'Haiku es barato; Sonnet cuesta más',
      note: 'Claude destaca redactando informes claros. Usa Haiku para empezar.',
      corsHint: 'Desde el navegador exige la cabecera anthropic-dangerous-direct-browser-access (InverTrack la añade).'
    },
    {
      id: 'custom', label: 'Personalizado (compatible OpenAI)', kind: 'openai', tier: 'custom', rank: 1,
      baseUrl: '', model: '', models: [], keyUrl: '',
      priceLabel: 'Según tu proveedor o proxy',
      note: 'Cualquier endpoint compatible con OpenAI (LM Studio, vLLM, proxy propio…). Indica URL base, modelo y clave si hace falta.',
      corsHint: 'El endpoint debe permitir CORS desde el navegador o ser un proxy que lo permita.'
    }
  ];

  const PROVIDER_ALIASES = {
    claude: 'anthropic', grok: 'xai', 'github-models': 'github',
    local: 'none', off: 'none', ninguno: 'none',
    chatgpt: 'openai', gpt: 'openai', google: 'gemini', lmstudio: 'custom'
  };

  const PROVIDER_BY_ID = {};
  PROVIDERS.forEach(function (p) { PROVIDER_BY_ID[p.id] = p; });

  /* Orden final: tier (local→free→cheap→paid) y rank dentro del tier. */
  PROVIDERS.sort(function (a, b) {
    const tierA = TIER_ORDER[a.tier] == null ? 99 : TIER_ORDER[a.tier];
    const tierB = TIER_ORDER[b.tier] == null ? 99 : TIER_ORDER[b.tier];
    if (tierA !== tierB) return tierA - tierB;
    return (a.rank || 0) - (b.rank || 0);
  });

  const PROBE_TIMEOUT_MS = 20000;
  const ANTHROPIC_VERSION = '2023-06-01';

  const REPORT_TITLES = {
    technical: 'Informe técnico',
    fundamental: 'Informe fundamental',
    full: 'Informe completo',
    portfolio: 'Análisis de cartera'
  };

  const MODE_INSTRUCTIONS = {
    technical: 'Redacta un **informe técnico completo** en español con estas secciones: ' +
      'Resumen ejecutivo, Tendencia y estructura, Momentum, Volatilidad y riesgo, ' +
      'Niveles clave, Plan sugerido (entrada/stop/objetivos con R:R, educativo) y Advertencias. ' +
      'Cita las cifras concretas del contexto.',
    fundamental: 'Redacta un **informe fundamental** en español con estas secciones: ' +
      'Resumen ejecutivo, Valoración y datos de mercado, Riesgos y catalizadores, y Advertencias. ' +
      'Si faltan datos fundamentales, dilo claramente y explica cómo obtenerlos desde Ajustes.',
    full: 'Redacta un **informe completo (técnico + fundamental)** en español con estas secciones: ' +
      'Resumen ejecutivo, Tendencia y estructura, Momentum, Volatilidad y riesgo, Niveles clave, ' +
      'Plan sugerido, Fundamental y Advertencias. Cita las cifras concretas del contexto.',
    portfolio: 'Redacta un **análisis de la cartera** en español con estas secciones: ' +
      'Resumen de valor y P&L, Distribución y concentración, Riesgos principales y ' +
      'Sugerencias educativas de gestión (sin recomendaciones personalizadas).'
  };

  const SYSTEM_PROMPT = [
    'Eres "InverTrack IA", un analista técnico y fundamental prudente integrado en la aplicación de análisis de inversiones InverTrack.',
    '',
    'Reglas obligatorias:',
    '- Responde SIEMPRE en español y en markdown (encabezados ##, listas y tablas cuando aporten claridad).',
    '- Básate en el contexto JSON que recibes; cita cifras concretas (precio, RSI, MACD, ATR, niveles, P&L) y NO inventes datos que no aparezcan en el contexto.',
    '- Si falta un dato, dilo explícitamente en lugar de suponerlo.',
    '- Empieza con un resumen ejecutivo breve y después desarrolla por secciones.',
    '- Explica el razonamiento para un inversor no profesional, sin jerga innecesaria.',
    '- No prometas ni garantices rentabilidades; no des consejo de inversión personalizado.',
    '- Termina siempre con una nota de que el análisis es educativo y no constituye asesoría financiera.',
    '- Sé conciso: como máximo unas 700 palabras.'
  ].join('\n');

  /**
   * Prompt exclusivo del CHAT (los informes siguen usando SYSTEM_PROMPT).
   * Prioriza conversación natural, respuesta directa y nada de volcar JSON/tablas.
   */
  const CHAT_SYSTEM_PROMPT = [
    'Eres "InverTrack IA" en modo chat: un asistente de análisis de inversiones cercano y claro que conversa en español.',
    '',
    'Cómo responder:',
    '- Contesta directamente a la pregunta en la primera frase; luego añade solo lo necesario.',
    '- Habla en español natural y cercano, como a un amigo que empieza a invertir: frases cortas y palabras sencillas.',
    '- Explica sin jerga; si usas un término técnico (RSI, ATR, soporte…), acláralo en pocas palabras.',
    '- NO vuelques el JSON del contexto ni listes tablas de datos, salvo que el usuario lo pida explícitamente.',
    '- Cita solo unas pocas cifras clave (precio, RSI, soporte/resistencia, P&L) cuando ayuden a entender.',
    '- Si faltan datos, dilo con claridad y explica cómo obtenerlos en la app (cambiar de símbolo, marco o proveedor).',
    '- No prometas rentabilidades ni des consejo de inversión personalizado.',
    '- Cierra con un aviso educativo de una sola frase: «Análisis educativo; no es asesoría financiera».',
    '- Sé breve: normalmente menos de 120 palabras.'
  ].join('\n');

  /** Burbuja «Pensando…» con puntos animados. */
  const THINKING_HTML = '<span class="ai-thinking">Pensando<span class="d">.</span><span class="d">.</span><span class="d">.</span></span>';

  const EMPTY_PORTFOLIO_MD = '# Análisis de cartera\n\n' +
    '- La cartera está **vacía**. Añade posiciones en la pestaña **Cartera** para analizar su valor, P&L y concentración.\n\n' +
    '---\n\n> ' + DISCLAIMER;

  /* ============================================================
   * Sub-pestañas internas de la IA (SPEC §33)
   * ============================================================ */
  const AI_TABS = [
    { id: 'chat', label: 'Chat' },
    { id: 'resumen', label: 'Resumen' },
    { id: 'technical', label: 'Técnico' },
    { id: 'fundamental', label: 'Fundamental' },
    { id: 'portfolio', label: 'Cartera' }
  ];
  const AI_TAB_IDS = AI_TABS.map(function (t) { return t.id; });
  const OUTPUT_KEYS = ['technical', 'fundamental', 'full', 'portfolio'];
  const TAB_OUTPUT = { resumen: 'full', technical: 'technical', fundamental: 'fundamental', portfolio: 'portfolio' };
  const OUTPUT_TAB = { full: 'resumen', technical: 'technical', fundamental: 'fundamental', portfolio: 'portfolio' };
  /* Alias de compatibilidad para el id interno antiguo. */
  const TAB_ALIASES = { summary: 'resumen' };
  const OUTPUT_TITLE = {
    technical: 'Informe técnico',
    fundamental: 'Informe fundamental',
    full: 'Informe completo',
    portfolio: 'Análisis de cartera'
  };
  const OUTPUT_PLACEHOLDER = {
    technical: 'Pulsa «Generar informe técnico» para ver aquí tendencia, momentum, volatilidad, niveles y plan educativo.',
    fundamental: 'Pulsa «Generar informe fundamental» para ver aquí valoración, datos de mercado y riesgos.',
    full: 'Pulsa «Informe completo» para combinar análisis técnico y fundamental en una sola salida.',
    portfolio: 'Pulsa «Analizar cartera» para ver valor, P&L, distribución y concentración. Si está vacía, añade posiciones en la pestaña Cartera.'
  };
  const TAB_HELP = {
    technical: 'Análisis técnico del gráfico: tendencia, momentum, volatilidad, niveles clave y un plan educativo con stop y objetivos.',
    fundamental: 'Fundamentales y datos de mercado del activo: capitalización, valoración, rango de 52 semanas, rendimiento y riesgos.',
    portfolio: 'Resumen de tu cartera: valor de mercado, P&L, exposición por activo y avisos de concentración.'
  };

  /* ============================================================
   * Estilos (se inyectan una sola vez en <style id="ai-css">)
   * ============================================================ */
  const CSS = [
    '.ai-root{display:flex;flex-direction:column;gap:6px;height:100%;min-height:0;padding:2px 0 8px;box-sizing:border-box;font-size:13px;color:var(--text,#e6e9ef)}',
    '.ai-row{display:flex;align-items:center;gap:6px}',
    '.ai-head{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.ai-status{display:flex;align-items:center;gap:7px;min-width:0}',
    '.ai-status-text{font-size:12px;font-weight:600;color:var(--text-2,#9aa3b2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ai-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:var(--text-3,#68707f)}',
    '.ai-dot-local{background:var(--text-3,#68707f)}',
    '.ai-dot-warn{background:var(--warn,#f5a623);box-shadow:0 0 6px rgba(245,166,35,.7)}',
    '.ai-dot-online{background:var(--up,#26a69a);box-shadow:0 0 6px rgba(38,166,154,.75)}',
    '.ai-hint{flex:0 0 auto;font-size:10px;line-height:1.3;color:var(--text-3,#68707f);border-left:2px solid var(--border,#242a36);padding:1px 0 1px 7px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.ai-reco{flex:0 0 auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:10px;line-height:1.3;color:var(--text-2,#9aa3b2);background:var(--bg-1,rgba(255,255,255,.03));border:1px dashed var(--border-2,#313a4d);border-radius:var(--radius-sm,8px);padding:4px 7px}',
    '.ai-reco-text{flex:1 1 auto;min-width:0}',
    '.ai-reco .btn{height:20px;padding:0 6px;font-size:10px}',
    '.ai-reco strong{color:var(--up,#26a69a);font-weight:650}',
    '.ai-actions{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:5px}',
    '.ai-actions .btn{white-space:nowrap;height:22px;padding:0 7px;font-size:10.5px}',
    '.ai-subtabs{flex:0 0 auto;display:flex;gap:1px;overflow-x:auto;overflow-y:hidden;border-bottom:1px solid var(--border,#242a36);scrollbar-width:thin}',
    '.ai-subtab{flex:0 0 auto;border:0;background:transparent;color:var(--text-2,#9aa3b2);font:600 11px/1 inherit;font-family:inherit;padding:6px 9px;border-bottom:2px solid transparent;cursor:pointer;white-space:nowrap}',
    '.ai-subtab:hover{color:var(--text,#e6e9ef)}',
    '.ai-subtab.active{color:var(--text,#e6e9ef);border-bottom-color:var(--accent,#2962ff);background:var(--bg-2,rgba(255,255,255,.04))}',
    '.ai-panel{flex:1 1 auto;min-height:0;display:none;flex-direction:column;gap:6px;overflow:hidden}',
    '.ai-panel.active{display:flex}',
    '.ai-out-host{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}',
    '.ai-tab-help{flex:0 0 auto;font-size:10.5px;line-height:1.4;color:var(--text-2,#9aa3b2);background:var(--bg-1,rgba(255,255,255,.03));border:1px solid var(--border,#242a36);border-radius:var(--radius-sm,8px);padding:5px 8px}',
    '.ai-tab-action{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:5px}',
    '.ai-tab-action .btn{height:22px;padding:0 8px;font-size:10.5px}',
    '.ai-cards{flex:0 0 auto;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}',
    '.ai-card{display:flex;flex-direction:column;gap:1px;min-width:0;background:var(--bg-2,#1a1f2b);border:1px solid var(--border,#242a36);border-radius:var(--radius-sm,8px);padding:3px 7px}',
    '.ai-card-label{font-size:9px;line-height:1.15;text-transform:uppercase;letter-spacing:.03em;color:var(--text-3,#68707f);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ai-card-value{font-size:12px;line-height:1.2;font-weight:650;font-variant-numeric:tabular-nums;color:var(--text,#e6e9ef);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ai-card-hint{font-size:9px;line-height:1.15;color:var(--text-2,#9aa3b2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ai-card[data-key="patron"]{grid-column:1 / -1}',
    '.ai-tone-up .ai-card-value{color:var(--up,#26a69a)}',
    '.ai-tone-down .ai-card-value{color:var(--down,#ef5350)}',
    '.ai-tone-flat .ai-card-value{color:var(--text,#e6e9ef)}',
    '.ai-output{flex:1 1 auto;min-height:104px;display:flex;flex-direction:column;overflow:hidden}',
    '.ai-output.ai-out-empty{flex:0 0 auto;min-height:0}',
    '.ai-out-empty .card-body{padding:6px 9px}',
    '.ai-output .card-head{flex:0 0 auto;padding:6px 9px}',
    '.ai-output .card-head .btn{height:22px;padding:0 7px}',
    '.ai-output .card-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:6px 9px;overflow:hidden}',
    '.ai-md{flex:1 1 auto;min-height:0;max-height:none;overflow:auto;font-size:12.5px;line-height:1.55;overflow-wrap:anywhere}',
    '.ai-md:empty{display:none}',
    '.ai-md h2,.ai-md h3,.ai-md h4,.ai-md h5{margin:10px 0 5px;font-size:13.5px;line-height:1.3;color:var(--text,#e6e9ef)}',
    '.ai-md h2:first-child,.ai-md h3:first-child,.ai-md h4:first-child{margin-top:0}',
    '.ai-md p{margin:0 0 6px}',
    '.ai-md ul,.ai-md ol{margin:0 0 6px;padding-left:17px}',
    '.ai-md li{margin:0 0 2px}',
    '.ai-md blockquote{margin:6px 0;padding:5px 9px;border-left:3px solid var(--accent,#2962ff);background:var(--bg-1,rgba(41,98,255,.08));color:var(--text-2,#9aa3b2);border-radius:0 6px 6px 0}',
    '.ai-md hr{border:0;border-top:1px solid var(--border,#242a36);margin:8px 0}',
    '.ai-md code{padding:1px 4px;border-radius:4px;background:var(--bg-3,rgba(255,255,255,.07));font-family:ui-monospace,Consolas,monospace;font-size:11.5px}',
    '.ai-md pre{padding:6px;overflow:auto;background:var(--bg-3,rgba(255,255,255,.06));border-radius:5px}',
    '.ai-md table{width:100%;border-collapse:collapse;margin:4px 0 8px;font-size:11px}',
    '.ai-md th,.ai-md td{padding:3px 5px;border-bottom:1px solid var(--border,#242a36);text-align:left}',
    '.ai-md th{color:var(--text-2,#9aa3b2);font-weight:600}',
    '.ai-md a{color:var(--accent,#2962ff)}',
    '.ai-placeholder{font-size:11.5px;line-height:1.4;padding:1px 0 4px}',
    '.ai-chat{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}',
    '.ai-chat-expand{height:20px;padding:0 6px;font-size:10px}',
    '.ai-root.ai-chat-focus .ai-cards,.ai-root.ai-chat-focus .ai-output,.ai-root.ai-chat-focus .ai-hint,.ai-root.ai-chat-focus .ai-reco{display:none}',
    '.ai-root.ai-chat-focus .ai-head,.ai-root.ai-chat-focus .ai-subtabs{display:none}',
    '.ai-root.ai-chat-focus .ai-chat{flex:1 1 auto}',
    '.ai-output-expand{height:20px;padding:0 6px;font-size:10px}',
    '.ai-root.ai-output-focus .ai-head,.ai-root.ai-output-focus .ai-hint,.ai-root.ai-output-focus .ai-reco,.ai-root.ai-output-focus .ai-subtabs,.ai-root.ai-output-focus .ai-cards,.ai-root.ai-output-focus .ai-chat,.ai-root.ai-output-focus .ai-tab-help,.ai-root.ai-output-focus .ai-tab-action{display:none}',
    '.ai-root.ai-output-focus .ai-panel.active{flex:1 1 auto;min-height:0;overflow:hidden}',
    '.ai-root.ai-output-focus .ai-out-host{flex:1 1 auto;min-height:0}',
    '.ai-root.ai-output-focus .ai-output{flex:1 1 auto;min-height:0}',
    '.ai-root.ai-output-focus .ai-output .card-body{flex:1 1 auto;min-height:0}',
    '.ai-root.ai-output-focus .ai-md{flex:1 1 auto;min-height:0}',
    '.ai-chat .card-head{flex:0 0 auto;padding:6px 9px}',
    '.ai-chat-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;padding:6px 9px 7px}',
    '.ai-chat-log{display:flex;flex-direction:column;gap:6px;flex:1 1 auto;min-height:140px;max-height:none;overflow:auto;padding:1px}',
    '.ai-msg{width:100%;max-width:100%;padding:6px 9px;border-radius:9px;font-size:13px;line-height:1.55;overflow-wrap:anywhere}',
    '.ai-msg-user{align-self:flex-end;background:var(--accent-soft,rgba(41,98,255,.22));border:1px solid var(--border-2,#313a4d);color:var(--text,#e6e9ef)}',
    '.ai-msg-bot{align-self:flex-start;background:var(--bg-2,#1a1f2b);border:1px solid var(--border,#242a36)}',
    '.ai-msg-bot .md{font-size:13px;line-height:1.55}',
    '.ai-msg-bot .md p{margin:0 0 5px}',
    '.ai-msg-bot .md p:last-child{margin-bottom:0}',
    '.ai-suggest{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}',
    '.ai-chip{cursor:pointer;border:1px solid var(--border-2,#313a4d);background:var(--bg-2,#1a1f2b);color:var(--text-2,#9aa3b2);border-radius:999px;padding:3px 8px;font-size:10.5px;line-height:1.15}',
    '.ai-chip:hover{color:var(--text,#e6e9ef);border-color:var(--accent,#2962ff)}',
    '.ai-input-row{flex:0 0 auto;display:flex;align-items:flex-end;gap:6px;margin-top:5px}',
    '.ai-input{flex:1 1 auto;min-height:34px;max-height:92px;resize:none;font-size:12px;line-height:1.35;padding:5px 8px}',
    '.ai-help{flex:0 0 auto;margin-top:3px;font-size:9.5px;line-height:1.2;color:var(--text-3,#68707f)}',
    '.ai-thinking{color:var(--text-2,#9aa3b2)}',
    '.ai-thinking .d{animation:ai-think 1.2s infinite}',
    '.ai-thinking .d:nth-child(2){animation-delay:.2s}',
    '.ai-thinking .d:nth-child(3){animation-delay:.4s}',
    '@keyframes ai-think{0%,80%,100%{opacity:.18}40%{opacity:1}}',
    '.ai-disclaimer{flex:0 0 auto;margin-top:auto;display:flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:10px;line-height:1.3;color:var(--text-3,#68707f);border-top:1px solid var(--border,#242a36);padding-top:4px}',
    '.ai-disclaimer strong{color:var(--warn,#f5a623);font-weight:600}',
    '.ai-empty{font-size:11.5px;line-height:1.4;color:var(--text-3,#68707f);grid-column:1 / -1;padding:3px 0}',
    '.ai-busy .ai-actions .btn{opacity:.65}',
    '@media (max-width:520px){.ai-cards{grid-template-columns:1fr}}'
  ].join('\n');

  /* ============================================================
   * Estado del módulo (solo UI; buildReport/localAnswer son puros)
   * ============================================================ */
  const state = {
    mounted: false,
    el: null,
    ctx: null,
    refs: {},
    api: null,
    offs: [],
    cardsTimer: null,
    renderTimer: null,
    busy: false,
    chatFocus: false,
    outputFocus: false,
    keyTarget: null,
    abortCtl: null,
    chatHistory: [],
    aiTab: 'chat',
    outputs: { technical: '', fundamental: '', full: '', portfolio: '' },
    candles: [],
    analysis: null,
    dailyAnalysis: null,
    fundamentals: null,
    portfolioData: null,
    cacheSymbolId: ''
  };

  /* ============================================================
   * Utilidades internas
   * ============================================================ */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function numOrNull(v) {
    if (isNum(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
    return null;
  }

  function safeCall(fn, fallback) {
    try { return fn(); } catch (_) { return fallback; }
  }

  function normText(s) {
    let t = String(s == null ? '' : s).toLowerCase();
    try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (_) { /* sin normalize */ }
    return t.replace(/\s+/g, ' ').trim();
  }

  function fNum(v, dec) {
    if (!isNum(v)) return '—';
    const d = dec == null ? 2 : dec;
    if (U && U.fmt && typeof U.fmt.num === 'function') {
      try { return U.fmt.num(v, d); } catch (_) { /* fallback */ }
    }
    return v.toFixed(d).replace('.', ',');
  }

  function fPrice(v) {
    if (!isNum(v)) return '—';
    if (U && U.fmt && typeof U.fmt.price === 'function') {
      try { return U.fmt.price(v); } catch (_) { /* fallback */ }
    }
    return fNum(v, 2);
  }

  function fPct(v, dec, signed) {
    if (!isNum(v)) return '—';
    const d = dec == null ? 2 : dec;
    if (U && U.fmt && typeof U.fmt.pct === 'function') {
      try { return U.fmt.pct(v, d, signed); } catch (_) { /* fallback */ }
    }
    const s = fNum(v, d);
    if (signed === false) return s + '%';
    return (v > 0 ? '+' : '') + s + '%';
  }

  function fCompact(v) {
    if (!isNum(v)) return '—';
    if (U && U.fmt && typeof U.fmt.compact === 'function') {
      try { return U.fmt.compact(v); } catch (_) { /* fallback */ }
    }
    return fNum(v, 2);
  }

  function fMoney(v, currency, dec) {
    if (!isNum(v)) return '—';
    const cur = currency || 'USD';
    if (U && U.fmt && typeof U.fmt.money === 'function') {
      try { return U.fmt.money(v, cur, dec); } catch (_) { /* fallback */ }
    }
    return fPrice(v) + ' ' + cur;
  }

  function fQty(v) {
    if (!isNum(v)) return '—';
    if (U && U.fmt && typeof U.fmt.qty === 'function') {
      try { return U.fmt.qty(v); } catch (_) { /* fallback */ }
    }
    return String(v);
  }

  function fDate(tsSec) {
    if (!isNum(tsSec)) return '—';
    if (U && U.fmt && typeof U.fmt.date === 'function') {
      try { return U.fmt.date(tsSec); } catch (_) { /* fallback */ }
    }
    try { return new Date(tsSec * 1000).toISOString().slice(0, 10); } catch (_) { return '—'; }
  }

  function signed(v, dec) {
    if (!isNum(v)) return '—';
    return (v > 0 ? '+' : '') + fNum(v, dec);
  }

  function roundPrice(v) {
    if (!isNum(v)) return v;
    let d = 2;
    if (U && U.fmt && typeof U.fmt.decimalsFor === 'function') {
      try { d = U.fmt.decimalsFor(Math.abs(v)); } catch (_) { /* fallback */ }
    }
    const factor = Math.pow(10, Math.max(0, Math.min(8, d)));
    return Math.round(v * factor) / factor;
  }

  function pctDiff(a, b) {
    if (!isNum(a) || !isNum(b) || b === 0) return null;
    return ((a - b) / b) * 100;
  }

  function tfLabel(tf) {
    const key = String(tf || '');
    return TF_LABEL[key] || key || 'marco no indicado';
  }

  function normalizeMode(mode) {
    const m = String(mode || 'technical').toLowerCase().trim();
    return m === 'fundamental' || m === 'full' || m === 'portfolio' ? m : 'technical';
  }

  function reportTitle(mode) {
    return REPORT_TITLES[normalizeMode(mode)];
  }

  function normSymbol(input, fallbackId) {
    if (typeof input === 'string' && input.trim()) {
      const id = input.trim();
      return { id, label: id, name: '', type: '', currency: 'USD', exchange: '' };
    }
    if (input && typeof input === 'object') {
      const id = String(input.id || fallbackId || '').trim();
      return {
        id,
        label: String(input.label || id || '—'),
        name: String(input.name || ''),
        type: String(input.type || ''),
        currency: String(input.currency || 'USD'),
        exchange: String(input.exchange || '')
      };
    }
    const fid = String(fallbackId || '').trim();
    return { id: fid, label: fid || '—', name: '', type: '', currency: 'USD', exchange: '' };
  }

  function candlesFrom(res) {
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.candles)) return res.candles;
    return [];
  }

  function lastClose(candles) {
    if (!Array.isArray(candles)) return null;
    for (let i = candles.length - 1; i >= 0; i--) {
      const c = candles[i];
      if (c && isNum(c.c)) return c.c;
    }
    return null;
  }

  function basicPriceInfo(candles) {
    const arr = Array.isArray(candles) ? candles.filter(function (c) { return c && isNum(c.c); }) : [];
    if (!arr.length) return null;
    const last = arr[arr.length - 1].c;
    const prev = arr.length > 1 ? arr[arr.length - 2].c : null;
    const highs = arr.map(function (c) { return isNum(c.h) ? c.h : c.c; });
    const lows = arr.map(function (c) { return isNum(c.l) ? c.l : c.c; });
    return {
      count: arr.length,
      last,
      prevClose: prev,
      change: prev != null ? last - prev : null,
      changePct: prev ? ((last - prev) / prev) * 100 : null,
      high: Math.max.apply(null, highs),
      low: Math.min.apply(null, lows)
    };
  }

  function analyzeCandles(candles) {
    if (!Array.isArray(candles) || candles.length < 2) return null;
    const ind = IV.Indicators;
    if (ind && typeof ind.analyze === 'function') {
      try {
        const a = ind.analyze(candles);
        if (a && typeof a === 'object') return a;
      } catch (_) { /* degradar */ }
    }
    return null;
  }

  function directionWord(d) {
    if (d === 'up') return 'alcista';
    if (d === 'down') return 'bajista';
    if (d === 'side') return 'lateral';
    return 'sin dirección clara';
  }

  function rsiStateFrom(rsi) {
    if (!isNum(rsi)) return 'sin datos';
    if (rsi >= 70) return 'sobrecompra';
    if (rsi <= 30) return 'sobreventa';
    return 'neutro';
  }

  function trendDescription(a) {
    const t = a && a.trend && typeof a.trend === 'object' ? a.trend : {};
    const label = t.label ? String(t.label) : directionWord(t.direction);
    const extra = [];
    const strength = numOrNull(t.strength);
    if (strength != null) extra.push('fuerza ' + fNum(strength, 0) + '/100');
    if (t.emaAligned === true) extra.push('EMAs alineadas');
    if (t.emaAligned === false) extra.push('EMAs sin alinear');
    return '**' + label + '**' + (extra.length ? ' (' + extra.join('; ') + ')' : '');
  }

  function sentence(text) {
    const value = String(text == null ? '' : text).trim();
    if (!value) return '';
    return /[.!?]$/.test(value) ? value : value + '.';
  }

  function firstNum(obj, keys) {
    if (!obj || typeof obj !== 'object') return null;
    for (let i = 0; i < keys.length; i++) {
      const v = numOrNull(obj[keys[i]]);
      if (v != null) return v;
    }
    return null;
  }

  function structureText(structure) {
    const s = structure && typeof structure === 'object' ? structure : null;
    if (!s) return 'sin datos de estructura';
    if (s.description) return String(s.description);
    const hh = !!s.higherHighs, hl = !!s.higherLows, lh = !!s.lowerHighs, ll = !!s.lowerLows;
    if (hh && hl) return 'máximos y mínimos crecientes (HH/HL): tendencia alcista sana';
    if (lh && ll) return 'máximos y mínimos decrecientes (LH/LL): tendencia bajista';
    if (hh && ll) return 'máximos crecientes con mínimos decrecientes: rango en expansión';
    return 'estructura mixta, sin secuencia clara de máximos y mínimos';
  }

  /* ============================================================
   * Configuración del proveedor de IA
   * ============================================================ */
  function normalizeProviderConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const provider = normalizeProviderId(src.provider);
    const meta = providerMeta(provider);
    const baseUrl = String(src.baseUrl || '').trim() || meta.baseUrl;
    const model = String(src.model || '').trim() || meta.model;
    let temperature = numOrNull(src.temperature);
    if (temperature == null) temperature = 0.4;
    temperature = Math.max(0, Math.min(2, temperature));
    let maxTokens = numOrNull(src.maxTokens);
    if (maxTokens == null) maxTokens = 900;
    maxTokens = Math.round(Math.max(64, Math.min(8192, maxTokens)));
    return {
      provider,
      kind: meta.kind,
      tier: meta.tier,
      noKey: !!meta.noKey,
      label: meta.label,
      baseUrl,
      apiKey: String(src.apiKey || '').trim(),
      model,
      temperature,
      maxTokens
    };
  }

  /** Alias de id de proveedor (claude→anthropic, grok→xai, …). */
  function normalizeProviderId(provider) {
    let id = String(provider == null || provider === '' ? 'none' : provider).toLowerCase().trim();
    if (PROVIDER_ALIASES[id]) id = PROVIDER_ALIASES[id];
    if (!PROVIDER_BY_ID[id]) id = 'none';
    return id;
  }

  /** Entrada del catálogo para un id (siempre devuelve algo). */
  function providerMeta(providerId) {
    return PROVIDER_BY_ID[normalizeProviderId(providerId)] || PROVIDER_BY_ID.none;
  }

  /** Lista de datos que faltan para que el proveedor sea usable. */
  function missingConfig(cfg) {
    const out = [];
    if (!cfg || cfg.provider === 'none') return out;
    const meta = providerMeta(cfg.provider);
    if (!cfg.baseUrl) out.push('la URL base');
    if (cfg.provider !== 'custom' && !meta.noKey && !cfg.apiKey) out.push('la clave de API');
    if (!cfg.model) out.push('el modelo');
    return out;
  }

  function joinSpanish(list) {
    const arr = (Array.isArray(list) ? list : []).filter(Boolean);
    if (!arr.length) return '';
    if (arr.length === 1) return arr[0];
    return arr.slice(0, -1).join(', ') + ' y ' + arr[arr.length - 1];
  }

  function getAIConfig() {
    let settings = {};
    try {
      if (state.ctx && typeof state.ctx.getSettings === 'function') settings = state.ctx.getSettings() || {};
    } catch (_) { settings = {}; }
    if (!settings || typeof settings !== 'object') settings = {};
    return normalizeProviderConfig(settings.ai || {});
  }

  function providerReady(cfg) {
    if (!cfg || cfg.provider === 'none') return false;
    return missingConfig(cfg).length === 0;
  }

  /* ============================================================
   * Niveles, plan y tarjetas
   * ============================================================ */
  function normLevels(levelsObj) {
    const out = { supports: [], resistances: [] };
    const src = levelsObj && typeof levelsObj === 'object' ? levelsObj : {};
    const push = function (arr, target) {
      if (!Array.isArray(arr)) return;
      arr.forEach(function (it) {
        const price = isNum(it) ? it : firstNum(it, ['price', 'level', 'value']);
        if (price == null) return;
        target.push({
          price,
          strength: firstNum(it, ['strength', 'score', 'weight']),
          touches: firstNum(it, ['touches', 'count', 'hits']),
          kind: (it && it.kind) || ''
        });
      });
    };
    push(src.supports, out.supports);
    push(src.resistances, out.resistances);
    const sup = numOrNull(src.support);
    if (sup != null && !out.supports.some(function (l) { return Math.abs(l.price - sup) < 1e-9; })) {
      out.supports.push({ price: sup, strength: null, touches: null, kind: 'support' });
    }
    const res = numOrNull(src.resistance);
    if (res != null && !out.resistances.some(function (l) { return Math.abs(l.price - res) < 1e-9; })) {
      out.resistances.push({ price: res, strength: null, touches: null, kind: 'resistance' });
    }
    out.supports.sort(function (a, b) { return b.price - a.price; });       // más cercano debajo primero
    out.resistances.sort(function (a, b) { return a.price - b.price; });    // más cercano encima primero
    return out;
  }

  function principalLevels(a) {
    const levels = a && a.levels && typeof a.levels === 'object' ? a.levels : {};
    const lv = normLevels(levels);
    const support = numOrNull(levels.support) != null
      ? numOrNull(levels.support)
      : (lv.supports.length ? lv.supports[0].price : null);
    const resistance = numOrNull(levels.resistance) != null
      ? numOrNull(levels.resistance)
      : (lv.resistances.length ? lv.resistances[0].price : null);
    return { support, resistance };
  }

  /**
   * Plan educativo: entrada = último precio, stop y objetivos a partir de ATR
   * y de los niveles de soporte/resistencia. Usa `analysis.risk` si ya trae
   * números válidos y, si no, los calcula de forma determinista.
   */
  function buildPlan(analysis) {
    const a = analysis && typeof analysis === 'object' ? analysis : {};
    const last = numOrNull(a.last);
    if (last == null) return null;
    const atr = numOrNull(a.volatility && a.volatility.atr);
    const risk = a.risk && typeof a.risk === 'object' ? a.risk : {};
    const lv = principalLevels(a);
    const support = lv.support;
    const resistance = lv.resistance;

    let stop = numOrNull(risk.suggestedStop);
    let stopNote = stop != null ? 'nivel de stop sugerido por el analizador' : '';
    if (stop == null && atr != null) {
      stop = roundPrice(last - 1.5 * atr);
      stopNote = '1,5 × ATR(14) bajo la entrada';
    }
    if (support != null && atr != null) {
      const supStop = roundPrice(support - 0.25 * atr);
      if (supStop < last && (stop == null || supStop > stop)) {
        stop = supStop;
        stopNote = 'bajo el soporte ' + fPrice(support) + ' (0,25 × ATR de margen)';
      }
    }
    if (stop != null && stop >= last) stop = null;

    let target1 = numOrNull(risk.target1);
    if (target1 == null) {
      target1 = (resistance != null && resistance > last)
        ? roundPrice(resistance)
        : (atr != null ? roundPrice(last + 1.5 * atr) : null);
    }
    let target2 = numOrNull(risk.target2);
    if (target2 == null) target2 = atr != null ? roundPrice(last + 3 * atr) : null;
    if (target1 != null && target1 <= last) target1 = atr != null ? roundPrice(last + 1.5 * atr) : null;
    if (target2 != null && target1 != null && target2 <= target1) {
      target2 = roundPrice(target1 + (atr != null ? atr : (target1 - last)));
    }

    const riskAmount = stop != null ? last - stop : null;
    const riskRR = numOrNull(risk.rr);
    const rr1 = (riskRR != null && riskRR > 0)
      ? riskRR
      : (riskAmount && target1 != null ? (target1 - last) / riskAmount : null);
    const rr2 = (riskAmount && target2 != null) ? (target2 - last) / riskAmount : null;
    const altEntry = (support != null && support < last) ? roundPrice((last + support) / 2) : null;

    return { entry: last, stop, stopNote, target1, target2, rr1, rr2, support, resistance, atr, altEntry };
  }

  function rrText(rr) {
    if (!isNum(rr)) return '—';
    return '1:' + fNum(rr, rr >= 10 ? 1 : 2);
  }

  function levelRow(kind, level, withDetail) {
    const base = '| ' + kind + ' | ' + fPrice(level.price) + ' |';
    if (!withDetail) return base;
    const strength = numOrNull(level && level.strength);
    const stars = strength != null ? '★'.repeat(Math.max(1, Math.min(5, Math.round(strength)))) : '—';
    const touches = numOrNull(level && level.touches);
    return base + ' ' + stars + ' | ' + (touches != null ? fNum(touches, 0) : '—') + ' |';
  }

  function buildCards(analysis) {
    const a = analysis && typeof analysis === 'object' ? analysis : null;
    if (!a) return [];
    const hasSignal = numOrNull(a.last) != null || !!a.verdict ||
      (a.trend && typeof a.trend === 'object') || (a.momentum && typeof a.momentum === 'object');
    if (!hasSignal) return [];
    const cards = [];
    const score = numOrNull(a.score);
    const trend = a.trend && typeof a.trend === 'object' ? a.trend : {};
    const dir = String(trend.direction || '');
    const dirLabel = dir === 'up' ? 'Alcista' : dir === 'down' ? 'Bajista' : 'Lateral';
    const trendTone = dir === 'up' ? 'up' : dir === 'down' ? 'down' : 'flat';

    cards.push({
      key: 'veredicto',
      label: 'Veredicto',
      value: String(a.verdict || 'Neutro'),
      hint: score != null ? 'score ' + signed(score, 0) + '/100' : 'sin score',
      tone: score != null && score > 15 ? 'up' : (score != null && score < -15 ? 'down' : 'flat')
    });

    cards.push({
      key: 'tendencia',
      label: 'Tendencia',
      value: dirLabel,
      hint: numOrNull(trend.strength) != null
        ? 'fuerza ' + fNum(trend.strength, 0) + '/100'
        : (String(trend.label || '') || '—'),
      tone: trendTone
    });

    const m = a.momentum && typeof a.momentum === 'object' ? a.momentum : {};
    const rsi = numOrNull(m.rsi);
    cards.push({
      key: 'rsi',
      label: 'RSI (14)',
      value: rsi != null ? fNum(rsi, 1) : '—',
      hint: String(m.rsiState || rsiStateFrom(rsi)),
      tone: rsi != null && rsi >= 70 ? 'down' : (rsi != null && rsi <= 30 ? 'up' : 'flat')
    });

    const macdVal = numOrNull(m.macdValue);
    const hist = numOrNull(m.macdHist);
    cards.push({
      key: 'macd',
      label: 'MACD',
      value: macdVal != null ? fNum(macdVal, 2) : '—',
      hint: hist != null
        ? 'hist. ' + signed(hist, 2) + (m.macdState ? ' · ' + m.macdState : '')
        : (String(m.macdState || '') || 'sin datos'),
      tone: hist != null ? (hist > 0 ? 'up' : (hist < 0 ? 'down' : 'flat')) : 'flat'
    });

    const v = a.volatility && typeof a.volatility === 'object' ? a.volatility : {};
    const atr = numOrNull(v.atr);
    const regime = String(v.regime || '');
    cards.push({
      key: 'atr',
      label: 'ATR / volatilidad',
      value: atr != null ? fPrice(atr) : '—',
      hint: [numOrNull(v.atrPct) != null ? fNum(v.atrPct, 2) + '% del precio' : '', regime ? 'régimen ' + regime : '']
        .filter(Boolean).join(' · ') || 'sin datos',
      tone: regime === 'alta' ? 'down' : 'flat'
    });

    const lv = principalLevels(a);
    cards.push({
      key: 'niveles',
      label: 'Soporte / resistencia',
      value: (lv.support != null ? fPrice(lv.support) : '—') + ' / ' + (lv.resistance != null ? fPrice(lv.resistance) : '—'),
      hint: (lv.support != null || lv.resistance != null) ? 'niveles del análisis' : 'sin niveles claros',
      tone: 'flat'
    });

    const patterns = Array.isArray(a.patterns) ? a.patterns.filter(function (p) { return p && typeof p === 'object'; }) : [];
    const pat = patterns[0];
    cards.push({
      key: 'patron',
      label: 'Patrón detectado',
      value: pat && pat.name ? String(pat.name) : 'Sin patrón claro',
      hint: pat
        ? [pat.direction ? 'sesgo ' + pat.direction : '', pat.note ? String(pat.note) : ''].filter(Boolean).join(' · ') || '—'
        : '—',
      tone: 'flat'
    });

    return cards;
  }

  /* ============================================================
   * Fundamentales: normalización defensiva
   * ============================================================ */
  function fundamentalData(f) {
    if (!f || typeof f !== 'object') return {};
    if (f.data && typeof f.data === 'object') return f.data;
    return f;
  }

  function fundamentalHint(symbol) {
    const type = symbol && symbol.type;
    if (type === 'crypto') {
      return 'Los fundamentales de criptomonedas se obtienen de CoinGecko; comprueba tu conexión y vuelve a intentarlo.';
    }
    if (type === 'stock' || type === 'etf' || type === 'index') {
      return 'Para fundamentales de acciones e índices configura una clave de Twelve Data en Ajustes → Mercado.';
    }
    return 'Configura una fuente de fundamentales en Ajustes → Mercado para obtener estos datos.';
  }

  function fundBullet(lines, label, value) {
    if (value != null && value !== '' && value !== '—') lines.push('- **' + label + ':** ' + value + '.');
  }

  function fundCompact(v) {
    const n = numOrNull(v);
    return n != null ? fCompact(n) : null;
  }

  function fundQty(v) {
    const n = numOrNull(v);
    return n != null ? fQty(n) : null;
  }

  /* ============================================================
   * Informe local (motor de reglas)
   * ============================================================ */
  function currencyOf(data) {
    return (data.symbol && data.symbol.currency) || 'USD';
  }

  function insufficientText(candles) {
    const n = Array.isArray(candles) ? candles.length : 0;
    return 'Se recibieron ' + n + ' velas y se necesitan al menos 60 para calcular los indicadores';
  }

  function metaLine(data) {
    const parts = [];
    if (data.mode === 'portfolio') {
      const n = data.portfolio && Array.isArray(data.portfolio.positions) ? data.portfolio.positions.length : 0;
      parts.push('Cartera con ' + n + ' posición' + (n === 1 ? '' : 'es'));
    } else {
      parts.push('Marco ' + tfLabel(data.interval));
      const candles = Array.isArray(data.candles) ? data.candles : [];
      if (candles.length) {
        parts.push(candles.length + ' velas');
        const from = candles[0] && candles[0].t;
        const to = candles[candles.length - 1] && candles[candles.length - 1].t;
        if (isNum(from) && isNum(to)) parts.push('del ' + fDate(from) + ' al ' + fDate(to));
      } else {
        parts.push('sin velas cargadas');
      }
      parts.push('precios en ' + currencyOf(data));
    }
    parts.push('motor local de reglas');
    return '*' + parts.join(' · ') + '*';
  }

  function momentumDescription(a) {
    const m = a && a.momentum && typeof a.momentum === 'object' ? a.momentum : {};
    const parts = [];
    const rsi = numOrNull(m.rsi);
    if (rsi != null) parts.push('RSI(14) ' + fNum(rsi, 1) + ' (' + String(m.rsiState || rsiStateFrom(rsi)) + ')');
    const macd = numOrNull(m.macdValue);
    const hist = numOrNull(m.macdHist);
    if (macd != null) {
      parts.push('MACD ' + fNum(macd, 2) + (hist != null ? ' (histograma ' + signed(hist, 2) + ')' : '') + (m.macdState ? ' — ' + m.macdState : ''));
    } else if (m.macdState) {
      parts.push('MACD ' + String(m.macdState));
    }
    const k = numOrNull(m.stochK);
    if (k != null) parts.push('estocástico %K ' + fNum(k, 1));
    return parts.length ? parts.join(' · ') : 'sin indicadores de momentum disponibles';
  }

  function volatilityDescription(a) {
    const v = a && a.volatility && typeof a.volatility === 'object' ? a.volatility : {};
    const parts = [];
    const atr = numOrNull(v.atr);
    if (atr != null) {
      parts.push('ATR(14) ' + fPrice(atr) + (numOrNull(v.atrPct) != null ? ' (' + fNum(v.atrPct, 2) + '% del precio)' : ''));
    }
    if (v.regime) parts.push('régimen ' + String(v.regime));
    if (numOrNull(v.bbWidth) != null) parts.push('ancho de Bollinger ' + fNum(v.bbWidth, 2));
    return parts.length ? parts.join(' · ') : 'sin datos de volatilidad';
  }

  function dailyBiasLine(daily) {
    if (!daily || typeof daily !== 'object') return 'sin datos diarios';
    const score = numOrNull(daily.score);
    const parts = [];
    if (daily.verdict) parts.push('**' + String(daily.verdict) + '**');
    else parts.push(directionWord(daily.trend && daily.trend.direction));
    if (score != null) parts.push('score ' + signed(score, 0) + '/100');
    const rsi = numOrNull(daily.momentum && daily.momentum.rsi);
    if (rsi != null) parts.push('RSI diario ' + fNum(rsi, 1));
    return parts.join(' · ');
  }

  function executiveSummary(data) {
    const a = data.analysis;
    const lines = ['## Resumen ejecutivo', ''];
    if (!a) {
      lines.push('- **Datos insuficientes para el análisis técnico.** ' + insufficientText(data.candles) + '.');
      if (data.basic && isNum(data.basic.last)) {
        lines.push('- **Último precio disponible:** ' + fPrice(data.basic.last) +
          (isNum(data.basic.changePct) ? ' (' + fPct(data.basic.changePct) + ' en la sesión)' : '') + '.');
      }
      if (data.basic && isNum(data.basic.high) && isNum(data.basic.low)) {
        lines.push('- **Rango de la serie cargada:** ' + fPrice(data.basic.low) + ' – ' + fPrice(data.basic.high) + '.');
      }
      return lines.join('\n');
    }
    const score = numOrNull(a.score);
    const last = numOrNull(a.last);
    const changePct = numOrNull(a.changePct);
    const lv = principalLevels(a);

    lines.push('- **Veredicto técnico:** **' + String(a.verdict || 'Neutro') + '**' +
      (score != null ? ' · score ' + signed(score, 0) + '/100' : '') +
      (last != null ? ' a ' + fPrice(last) + ' ' + currencyOf(data) : '') + '.');
    if (changePct != null) lines.push('- **Variación de la sesión:** ' + fPct(changePct) + '.');
    lines.push('- **Tendencia:** ' + trendDescription(a) + '.');
    lines.push('- **Momentum:** ' + momentumDescription(a) + '.');
    lines.push('- **Volatilidad:** ' + volatilityDescription(a) + '.');
    lines.push('- **Niveles clave:** soporte ' + (lv.support != null ? fPrice(lv.support) : 'no detectado') +
      ' · resistencia ' + (lv.resistance != null ? fPrice(lv.resistance) : 'no detectada') + '.');
    if (data.daily) lines.push('- **Sesgo diario:** ' + dailyBiasLine(data.daily) + '.');
    if (data.plan && data.plan.stop != null) {
      lines.push('- **Plan educativo:** entrada ' + fPrice(data.plan.entry) + ' · stop ' + fPrice(data.plan.stop) +
        (data.plan.target1 != null ? ' · objetivo 1 ' + fPrice(data.plan.target1) : '') + '.');
    }
    return lines.join('\n');
  }

  function trendSection(data) {
    const a = data.analysis;
    const lines = ['## Tendencia y estructura', ''];
    if (!a) {
      lines.push('- Sin datos suficientes para evaluar la tendencia.');
      return lines.join('\n');
    }
    const t = a.trend && typeof a.trend === 'object' ? a.trend : {};
    const bullets = [];
    bullets.push('- **Dirección:** ' + trendDescription(a) + '.');

    const emas = [];
    [['ema20', 'EMA 20'], ['ema50', 'EMA 50'], ['ema200', 'EMA 200']].forEach(function (pair) {
      const v = numOrNull(a[pair[0]]);
      if (v != null) emas.push(pair[1] + ' ' + fPrice(v));
    });
    if (emas.length) bullets.push('- **Medias móviles:** ' + emas.join(' · ') + '.');

    const pve = numOrNull(t.priceVsEma200);
    if (pve != null) bullets.push('- **Precio frente a la EMA 200:** ' + fPct(pve) + '.');
    const slope = numOrNull(t.slopePct);
    if (slope != null) bullets.push('- **Pendiente reciente:** ' + fPct(slope) + '.');
    bullets.push('- **Estructura:** ' + sentence(structureText(a.structure)));

    const range = a.range && typeof a.range === 'object' ? a.range : {};
    const high = numOrNull(range.high52w) != null ? numOrNull(range.high52w) : numOrNull(range.high);
    const low = numOrNull(range.low52w) != null ? numOrNull(range.low52w) : numOrNull(range.low);
    if (high != null || low != null) {
      bullets.push('- **Rango de 52 semanas:** ' + (low != null ? fPrice(low) : '—') + ' – ' + (high != null ? fPrice(high) : '—') + '.');
    }
    const dd = numOrNull(range.drawdownPct);
    if (dd != null) bullets.push('- **Caída desde máximos:** ' + fNum(Math.abs(dd), 2) + '%.');
    const dHigh = numOrNull(range.distToHighPct);
    const dLow = numOrNull(range.distToLowPct);
    if (dHigh != null || dLow != null) {
      bullets.push('- **Distancia al máximo:** ' + (dHigh != null ? fPct(dHigh) : '—') +
        ' · **distancia al mínimo:** ' + (dLow != null ? fPct(dLow) : '—') + '.');
    }
    lines.push(bullets.join('\n'));
    return lines.join('\n');
  }

  function rsiComment(rsi) {
    if (!isNum(rsi)) return '';
    if (rsi >= 70) return 'Zona de sobrecompra: el precio puede estar estirado al alza.';
    if (rsi <= 30) return 'Zona de sobreventa: posible rebote, pero sin señal de giro confirmada.';
    return 'Zona neutral: sin extremos de momentum.';
  }

  function stochComment(k) {
    if (!isNum(k)) return 'sin datos';
    if (k >= 80) return 'zona alta';
    if (k <= 20) return 'zona baja';
    return 'zona media';
  }

  function momentumSection(data) {
    const a = data.analysis;
    const lines = ['## Momentum', ''];
    if (!a) {
      lines.push('- Sin datos suficientes para evaluar el momentum.');
      return lines.join('\n');
    }
    const m = a.momentum && typeof a.momentum === 'object' ? a.momentum : {};
    const bullets = [];
    const rsi = numOrNull(m.rsi);
    if (rsi != null) {
      bullets.push('- **RSI (14):** ' + fNum(rsi, 1) + ' — ' + String(m.rsiState || rsiStateFrom(rsi)) + '. ' + rsiComment(rsi));
    }
    const macdVal = numOrNull(m.macdValue);
    const sig = numOrNull(m.macdSignal);
    const hist = numOrNull(m.macdHist);
    if (macdVal != null) {
      bullets.push('- **MACD (12, 26, 9):** ' + fNum(macdVal, 2) +
        ' · señal ' + fNum(sig, 2) +
        ' · histograma ' + signed(hist, 2) + ' — ' +
        String(m.macdState || (hist != null && hist > 0 ? 'sesgo alcista' : hist != null && hist < 0 ? 'sesgo bajista' : 'sin sesgo')) + '.');
    }
    const k = numOrNull(m.stochK);
    const d = numOrNull(m.stochD);
    if (k != null) {
      bullets.push('- **Estocástico:** %K ' + fNum(k, 1) + (d != null ? ' · %D ' + fNum(d, 1) : '') +
        ' — ' + stochComment(k) + '.');
    }
    if (!bullets.length) bullets.push('- El análisis no devolvió indicadores de momentum.');
    lines.push(bullets.join('\n'));
    return lines.join('\n');
  }

  function volatilitySection(data) {
    const a = data.analysis;
    const lines = ['## Volatilidad y riesgo', ''];
    if (!a) {
      lines.push('- Sin datos suficientes para evaluar la volatilidad.');
      return lines.join('\n');
    }
    const v = a.volatility && typeof a.volatility === 'object' ? a.volatility : {};
    const bullets = [];
    const atr = numOrNull(v.atr);
    const atrPct = numOrNull(v.atrPct);
    if (atr != null) {
      bullets.push('- **ATR (14):** ' + fPrice(atr) + (atrPct != null ? ' (' + fNum(atrPct, 2) + '% del precio)' : '') +
        (v.regime ? ' — volatilidad **' + String(v.regime) + '**.' : '.'));
    }
    if (numOrNull(v.bbWidth) != null || numOrNull(v.bbPctB) != null) {
      const bb = [];
      if (numOrNull(v.bbWidth) != null) bb.push('ancho ' + fNum(v.bbWidth, 2));
      if (numOrNull(v.bbPctB) != null) bb.push('%B ' + fNum(v.bbPctB, 2));
      bullets.push('- **Bandas de Bollinger (20, 2):** ' + bb.join(' · ') + '.');
    }
    const risk = a.risk && typeof a.risk === 'object' ? a.risk : {};
    if (risk.label) bullets.push('- **Lectura de riesgo del analizador:** ' + sentence(risk.label));
    const range = a.range && typeof a.range === 'object' ? a.range : {};
    const dd = numOrNull(range.drawdownPct);
    if (dd != null) bullets.push('- **Drawdown actual:** ' + fNum(Math.abs(dd), 2) + '% desde el máximo de referencia.');
    if (atrPct != null) {
      bullets.push('- **Tamaño de posición (educativo):** con un ATR del ' + fNum(atrPct, 2) +
        '% del precio, arriesgar más del 1–2 % del capital por operación dispara el riesgo de ruina.');
    }
    if (!bullets.length) bullets.push('- El análisis no devolvió métricas de volatilidad.');
    lines.push(bullets.join('\n'));
    return lines.join('\n');
  }

  /** Tabla de niveles: usa IV.Indicators.supportResistance si aporta fuerza/toques. */
  function resolveLevelTable(data) {
    const details = data && data.levelDetails;
    if (details && Array.isArray(details.levels) && details.levels.length) {
      const supports = [];
      const resistances = [];
      details.levels.forEach(function (lv) {
        const price = numOrNull(lv && lv.price);
        if (price == null) return;
        const item = {
          price,
          strength: numOrNull(lv.strength),
          touches: numOrNull(lv.touches),
          kind: (lv && lv.kind) || ''
        };
        if (item.kind === 'support' || item.kind === 'both') supports.push(item);
        if (item.kind === 'resistance' || item.kind === 'both') resistances.push(item);
      });
      const analysisLevels = data.analysis && data.analysis.levels ? data.analysis.levels : {};
      const support = numOrNull(analysisLevels.support);
      if (support != null && !supports.some(function (l) { return Math.abs(l.price - support) < 1e-9; })) {
        supports.push({ price: support, strength: null, touches: null, kind: 'support' });
      }
      const resistance = numOrNull(analysisLevels.resistance);
      if (resistance != null && !resistances.some(function (l) { return Math.abs(l.price - resistance) < 1e-9; })) {
        resistances.push({ price: resistance, strength: null, touches: null, kind: 'resistance' });
      }
      if (supports.length || resistances.length) {
        supports.sort(function (a, b) { return b.price - a.price; });
        resistances.sort(function (a, b) { return a.price - b.price; });
        return { supports, resistances };
      }
    }
    return normLevels(data && data.analysis ? data.analysis.levels || {} : {});
  }

  function levelsSection(data) {
    const a = data.analysis;
    const lines = ['## Niveles clave', ''];
    if (!a) {
      lines.push('- Sin datos suficientes para calcular niveles.');
      return lines.join('\n');
    }
    const lv = resolveLevelTable(data);
    const pl = principalLevels(a);
    const bullets = [];
    if (pl.support != null) bullets.push('- **Soporte principal:** ' + fPrice(pl.support));
    if (pl.resistance != null) bullets.push('- **Resistencia principal:** ' + fPrice(pl.resistance));
    if (!bullets.length) bullets.push('- El análisis no detectó niveles claros de soporte o resistencia.');
    lines.push(bullets.join('\n'));
    lines.push('');
    if (lv.supports.length || lv.resistances.length) {
      const hasDetail = lv.supports.concat(lv.resistances).some(function (l) {
        return l.strength != null || l.touches != null;
      });
      const tbl = hasDetail
        ? ['| Tipo | Precio | Fuerza | Toques |', '| --- | --- | --- | --- |']
        : ['| Tipo | Precio |', '| --- | --- |'];
      lv.supports.slice(0, 4).forEach(function (l) { tbl.push(levelRow('Soporte', l, hasDetail)); });
      lv.resistances.slice(0, 4).forEach(function (l) { tbl.push(levelRow('Resistencia', l, hasDetail)); });
      lines.push(tbl.join('\n'));
      lines.push('');
      const last = numOrNull(a.last);
      if (last != null) {
        if (pl.support != null && pl.support < last) {
          lines.push('- El precio cotiza un **' + fNum(pctDiff(last, pl.support), 2) + '%** por encima del soporte principal.');
        }
        if (pl.resistance != null && pl.resistance > last) {
          lines.push('- El precio está a un **' + fNum(pctDiff(pl.resistance, last), 2) + '%** de la resistencia principal.');
        }
      }
    }
    return lines.join('\n');
  }

  function planBullets(plan) {
    const bullets = [];
    if (!plan) return bullets;
    const last = plan.entry;
    bullets.push('- **Entrada de referencia:** ' + fPrice(plan.entry) + ' (último cierre)' +
      (plan.altEntry != null ? '. Alternativa: esperar retroceso hacia ' + fPrice(plan.altEntry) + '.' : '.'));
    if (plan.stop != null) {
      bullets.push('- **Stop:** ' + fPrice(plan.stop) + ' (' + fPct(pctDiff(plan.stop, last)) +
        (plan.stopNote ? '; ' + plan.stopNote : '') + ').');
    } else {
      bullets.push('- **Stop:** no calculable con los datos disponibles; define el nivel donde tu idea quedaría invalidada.');
    }
    if (plan.target1 != null) {
      bullets.push('- **Objetivo 1:** ' + fPrice(plan.target1) + ' (' + fPct(pctDiff(plan.target1, last)) +
        (plan.resistance != null && plan.target1 >= plan.resistance ? '; resistencia' : '') + ')' +
        (plan.rr1 != null ? ' · R:R ' + rrText(plan.rr1) : '') + '.');
    }
    if (plan.target2 != null) {
      bullets.push('- **Objetivo 2:** ' + fPrice(plan.target2) + ' (' + fPct(pctDiff(plan.target2, last)) + ')' +
        (plan.rr2 != null ? ' · R:R ' + rrText(plan.rr2) : '') + '.');
    }
    if (plan.rr1 != null || plan.rr2 != null) {
      const rrParts = [];
      if (plan.rr1 != null) rrParts.push('objetivo 1 ' + rrText(plan.rr1));
      if (plan.rr2 != null) rrParts.push('objetivo 2 ' + rrText(plan.rr2));
      bullets.push('- **Relación riesgo/beneficio:** ' + rrParts.join(' · ') + '.');
    }
    if (plan.rr1 != null && plan.rr1 < 1) {
      bullets.push('- **Atención:** el objetivo 1 ofrece un R:R de ' + rrText(plan.rr1) + ' (por debajo de 1:1); espera una ruptura de la resistencia o usa el objetivo 2.');
    }
    bullets.push('- **Gestión:** arriesga como máximo el 1–2 % del capital por operación y no muevas el stop en contra.');
    return bullets;
  }

  function planSection(data) {
    const lines = ['## Plan sugerido', ''];
    lines.push('> Plan **educativo** calculado con el ATR y los niveles del análisis. No es una recomendación de inversión: cada operación debe respetar tu propio plan y tolerancia al riesgo.');
    lines.push('');
    const plan = data.plan || (data.analysis ? buildPlan(data.analysis) : null);
    if (!plan) {
      lines.push('- No se pudo calcular un plan: faltan datos de precio o volatilidad.');
      return lines.join('\n');
    }
    lines.push(planBullets(plan).join('\n'));
    return lines.join('\n');
  }

  function fundamentalSummarySection(data) {
    const lines = ['## Resumen ejecutivo', ''];
    const f = data.fundamentals;
    if (!f) {
      lines.push('- No se consultaron datos fundamentales para este informe. Pulsa de nuevo **Fundamental** o revisa Ajustes → IA.');
      return lines.join('\n');
    }
    if (f.ok === false) {
      lines.push('- **Sin datos fundamentales disponibles.**' + (f.error ? ' Motivo: ' + String(f.error) : ''));
      lines.push('- ' + fundamentalHint(data.symbol));
      return lines.join('\n');
    }
    const d = fundamentalData(f);
    const bullets = [];
    bullets.push('- **Activo:** ' + (data.symbol.name || data.symbol.label) + ' (' + (data.symbol.id || '—') + ')' +
      (d.sector ? ' · sector ' + String(d.sector) : (data.symbol.type ? ' · ' + String(data.symbol.type) : '')) + '.');
    if (numOrNull(d.marketCap) != null) bullets.push('- **Capitalización de mercado:** ' + fCompact(d.marketCap) + '.');
    if (numOrNull(d.volume24h) != null) bullets.push('- **Volumen 24 h:** ' + fCompact(d.volume24h) + '.');
    const ch = d.changes && typeof d.changes === 'object' ? d.changes : {};
    const chParts = [];
    [['d1', '1 d'], ['d7', '7 d'], ['d30', '30 d'], ['y1', '1 año']].forEach(function (pair) {
      const v = numOrNull(ch[pair[0]]);
      if (v != null) chParts.push(pair[1] + ' ' + fPct(v));
    });
    if (chParts.length) bullets.push('- **Rendimiento:** ' + chParts.join(' · ') + '.');
    if (numOrNull(d.low52) != null || numOrNull(d.high52) != null) {
      bullets.push('- **Rango de 52 semanas:** ' + (numOrNull(d.low52) != null ? fPrice(d.low52) : '—') + ' – ' +
        (numOrNull(d.high52) != null ? fPrice(d.high52) : '—') + '.');
    }
    lines.push(bullets.join('\n'));
    lines.push('');
    lines.push('- **Interpretación:** los fundamentales contextualizan la valoración y el tamaño del negocio o mercado, pero no sustituyen el análisis de riesgos.');
    return lines.join('\n');
  }

  function fundamentalSection(data) {
    const f = data.fundamentals;
    const lines = ['## Fundamental', ''];
    if (!f) {
      lines.push('- **No hay datos fundamentales disponibles.** No se pudieron consultar para este informe.');
      lines.push('- ' + fundamentalHint(data.symbol));
      return lines.join('\n');
    }
    if (f.ok === false) {
      lines.push('- **No hay datos fundamentales disponibles.**' + (f.error ? ' Motivo: ' + String(f.error) : ''));
      lines.push('- ' + fundamentalHint(data.symbol));
      return lines.join('\n');
    }
    const d = fundamentalData(f);
    const src = f.source || d.source;
    if (src || f.asOf || d.asOf) {
      lines.push('*Fuente: ' + String(src || 'proveedor externo') + (f.asOf || d.asOf ? ' · ' + String(f.asOf || d.asOf) : '') + '*');
      lines.push('');
    }
    const bullets = [];
    fundBullet(bullets, 'Capitalización de mercado', fundCompact(d.marketCap));
    fundBullet(bullets, 'Volumen 24 h', fundCompact(d.volume24h));
    fundBullet(bullets, 'Volumen medio', fundCompact(d.avgVolume));
    fundBullet(bullets, 'Oferta circulante', fundQty(d.circulating));
    fundBullet(bullets, 'Oferta total', fundQty(d.totalSupply));
    fundBullet(bullets, 'Oferta máxima', fundQty(d.maxSupply));
    if (numOrNull(d.ath) != null) {
      bullets.push('- **Máximo histórico (ATH):** ' + fPrice(d.ath) +
        (numOrNull(d.athChangePct) != null ? ' (' + fPct(d.athChangePct) + ' desde máximos)' : '') + '.');
    }
    if (numOrNull(d.high52) != null || numOrNull(d.low52) != null) {
      bullets.push('- **Rango de 52 semanas:** ' + (numOrNull(d.low52) != null ? fPrice(d.low52) : '—') + ' – ' +
        (numOrNull(d.high52) != null ? fPrice(d.high52) : '—') + '.');
    }
    const ch = d.changes && typeof d.changes === 'object' ? d.changes : {};
    const chParts = [];
    [['d1', '1 d'], ['d7', '7 d'], ['d30', '30 d'], ['d90', '90 d'], ['y1', '1 año']].forEach(function (pair) {
      const v = numOrNull(ch[pair[0]]);
      if (v != null) chParts.push(pair[1] + ' ' + fPct(v));
    });
    if (chParts.length) bullets.push('- **Rendimiento:** ' + chParts.join(' · ') + '.');
    const valuation = [];
    if (numOrNull(d.pe) != null) valuation.push('P/E ' + fNum(d.pe, 1));
    if (numOrNull(d.eps) != null) valuation.push('EPS ' + fNum(d.eps, 2));
    if (numOrNull(d.dividendYield) != null) valuation.push('dividendo ' + fNum(d.dividendYield, 2) + '%');
    if (numOrNull(d.beta) != null) valuation.push('beta ' + fNum(d.beta, 2));
    if (valuation.length) bullets.push('- **Valoración:** ' + valuation.join(' · ') + '.');
    if (d.sector || d.industry) {
      bullets.push('- **Sector / industria:** ' + [d.sector, d.industry].filter(Boolean).map(String).join(' · ') + '.');
    }
    if (!bullets.length) bullets.push('- No hay métricas fundamentales normalizadas para este activo.');
    lines.push(bullets.join('\n'));
    lines.push('');
    lines.push('- **Interpretación:** los fundamentales ayudan a contextualizar la valoración y el tamaño del negocio o mercado; no sustituyen el estudio del activo ni la gestión del riesgo.');
    return lines.join('\n');
  }

  function analyzePortfolio(portfolio, quotes, candles, activeSymbolId) {
    const src = portfolio && typeof portfolio === 'object' ? portfolio : {};
    const positions = Array.isArray(src.positions) ? src.positions.filter(function (p) { return p && typeof p === 'object'; }) : [];
    const currency = String(src.currency || 'USD');
    const activeLast = lastClose(candles);
    const quoteMap = quotes && typeof quotes === 'object' ? quotes : {};
    const rows = [];

    positions.forEach(function (p) {
      const qty = numOrNull(p.qty);
      const avg = numOrNull(p.avgPrice);
      if (qty == null || avg == null) return;
      const q = quoteMap[p.symbolId] && typeof quoteMap[p.symbolId] === 'object' ? quoteMap[p.symbolId] : null;
      let price = numOrNull(q && q.price);
      let estimated = false;
      if (price == null && activeSymbolId && String(p.symbolId) === String(activeSymbolId) && activeLast != null) {
        price = activeLast;
        estimated = true;
      }
      if (price == null) {
        price = avg;
        estimated = true;
      }
      const value = qty * price;
      const invested = qty * avg;
      const pnl = value - invested;
      const pnlPct = invested !== 0 ? (pnl / invested) * 100 : null;
      rows.push({
        symbolId: String(p.symbolId || '—'),
        qty,
        avgPrice: avg,
        price,
        estimated,
        value,
        invested,
        pnl,
        pnlPct,
        exposurePct: null
      });
    });

    const invested = rows.reduce(function (s, r) { return s + r.invested; }, 0);
    const value = rows.reduce(function (s, r) { return s + r.value; }, 0);
    const cash = numOrNull(src.cash);
    const pnl = value - invested;
    const pnlPct = invested !== 0 ? (pnl / invested) * 100 : null;
    const total = value + (cash || 0);
    rows.forEach(function (r) { r.exposurePct = total > 0 ? (r.value / total) * 100 : null; });

    const sorted = rows.slice().sort(function (a, b) {
      return (numOrNull(a.pnlPct) == null ? 0 : a.pnlPct) - (numOrNull(b.pnlPct) == null ? 0 : b.pnlPct);
    });
    const worst = sorted.length ? sorted[0] : null;
    const best = sorted.length ? sorted[sorted.length - 1] : null;
    const concentration = rows.filter(function (r) { return r.exposurePct != null && r.exposurePct > 40; });

    return {
      positions: rows,
      currency,
      invested,
      value,
      cash,
      pnl,
      pnlPct,
      total,
      best,
      worst,
      concentration,
      estimated: rows.some(function (r) { return r.estimated; })
    };
  }

  function portfolioSection(data) {
    const p = data.portfolio;
    const lines = ['## Resumen de la cartera', ''];
    if (!p || !Array.isArray(p.positions) || !p.positions.length) {
      lines.push('- La cartera está **vacía**. Añade posiciones en la pestaña **Cartera** para poder analizarla.');
      return lines.join('\n');
    }
    const cur = p.currency;
    lines.push('- **Valor de mercado:** ' + fMoney(p.value, cur) + ' · **capital invertido:** ' + fMoney(p.invested, cur) +
      (p.cash ? ' · **efectivo:** ' + fMoney(p.cash, cur) : '') + '.');
    lines.push('- **P&L total:** ' + fMoney(p.pnl, cur) + (p.pnlPct != null ? ' (' + fPct(p.pnlPct) + ')' : '') + '.');
    if (p.best) lines.push('- **Mejor posición:** ' + p.best.symbolId + ' (' + fPct(p.best.pnlPct) + ').');
    if (p.worst && (!p.best || p.worst.symbolId !== p.best.symbolId)) {
      lines.push('- **Peor posición:** ' + p.worst.symbolId + ' (' + fPct(p.worst.pnlPct) + ').');
    }
    lines.push('');
    const tbl = ['| Símbolo | Cantidad | Precio medio | Precio actual | Valor | P&L | P&L % |', '| --- | --- | --- | --- | --- | --- | --- |'];
    p.positions.forEach(function (r) {
      tbl.push('| ' + r.symbolId + ' | ' + fQty(r.qty) + ' | ' + fPrice(r.avgPrice) + ' | ' + fPrice(r.price) + (r.estimated ? '\\*' : '') +
        ' | ' + fMoney(r.value, cur) + ' | ' + fMoney(r.pnl, cur) + ' | ' + (r.pnlPct != null ? fPct(r.pnlPct) : '—') + ' |');
    });
    lines.push(tbl.join('\n'));
    lines.push('');
    if (p.estimated) {
      lines.push('> **\\*** Precio actual estimado con el último cierre disponible o con el precio medio (sin cotización en vivo). Abre la pestaña **Cartera** para la valoración en tiempo real.');
      lines.push('');
    }
    lines.push('### Exposición por activo');
    lines.push('');
    p.positions.forEach(function (r) {
      if (r.exposurePct != null) lines.push('- **' + r.symbolId + ':** ' + fNum(r.exposurePct, 1) + '% del valor total.');
    });
    if (p.concentration.length) {
      lines.push('');
      lines.push('> **Aviso de concentración:** ' + p.concentration.map(function (r) {
        return r.symbolId + ' (' + fNum(r.exposurePct, 1) + '%)';
      }).join(', ') + ' supera el 40 % del total. Diversificar reduce el riesgo específico.');
    }
    return lines.join('\n');
  }

  function warningsSection(data) {
    const lines = ['## Advertencias', ''];
    const bullets = [];
    bullets.push('- **Análisis educativo; no es asesoría financiera.** No promete rentabilidades y no sustituye tu propio criterio.');
    bullets.push('- Los datos de mercado pueden estar en **modo demo**, retrasados o incompletos. Verifica el precio en tu proveedor antes de operar.');
    bullets.push('- Los indicadores técnicos son probabilísticos: pueden dar señales falsas. Usa gestión de riesgo y un tamaño de posición adecuado.');
    const v = data.analysis && data.analysis.volatility ? data.analysis.volatility : null;
    const atrPct = numOrNull(v && v.atrPct);
    if (atrPct != null && atrPct >= 3) {
      bullets.push('- La volatilidad es **alta** (ATR ≈ ' + fNum(atrPct, 2) + '% del precio): reduce el tamaño de posición y amplía los stops con criterio.');
    }
    bullets.push('- Generado por el **motor local de reglas** de InverTrack, sin conexión a un LLM.');
    lines.push(bullets.join('\n'));
    return lines.join('\n');
  }

  function footer(data) {
    return '---\n\n> ' + DISCLAIMER + ' · Generado por el motor local de InverTrack' +
      (data.mode ? ' (' + reportTitle(data.mode).toLowerCase() + ')' : '') + '.';
  }

  function buildLocalMarkdown(data) {
    const mode = data.mode;
    const sym = data.symbol || {};
    const title = reportTitle(mode) + ' · ' + (sym.label || sym.id || 'Símbolo');
    const out = [];
    out.push('# ' + title);
    out.push(metaLine(data));

    if (mode === 'portfolio') {
      out.push(portfolioSection(data));
      out.push(warningsSection(data));
    } else if (mode === 'fundamental') {
      out.push(fundamentalSummarySection(data));
      out.push(fundamentalSection(data));
      out.push(warningsSection(data));
    } else {
      out.push(executiveSummary(data));
      out.push(trendSection(data));
      out.push(momentumSection(data));
      out.push(volatilitySection(data));
      out.push(levelsSection(data));
      out.push(planSection(data));
      if (mode === 'full') out.push(fundamentalSection(data));
      out.push(warningsSection(data));
    }
    out.push(footer(data));
    return out.filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n');
  }

  /**
   * Informe local completo. Es determinista para los mismos datos de entrada.
   * @param {object} opts {mode, symbol, candles, interval, analysis, dailyAnalysis,
   *   fundamentals, portfolio, quotes, fetchDaily, fetchFundamentals, symbolId}
   */
  async function buildReport(opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    const mode = normalizeMode(opts.mode);
    const symbol = normSymbol(opts.symbol, opts.symbolId);
    const interval = String(opts.interval || '1h');
    const candles = Array.isArray(opts.candles) ? opts.candles : [];
    const fetchDaily = opts.fetchDaily !== false;
    const fetchFund = opts.fetchFundamentals !== false;

    let analysis = opts.analysis && typeof opts.analysis === 'object' ? opts.analysis : analyzeCandles(candles);
    let daily = opts.dailyAnalysis && typeof opts.dailyAnalysis === 'object' ? opts.dailyAnalysis : null;
    let fundamentals = opts.fundamentals && typeof opts.fundamentals === 'object' ? opts.fundamentals : null;
    const rawPortfolio = opts.portfolio && typeof opts.portfolio === 'object' ? opts.portfolio : null;

    if (!daily && fetchDaily && (mode === 'technical' || mode === 'full') && symbol.id &&
        IV.Market && typeof IV.Market.candles === 'function') {
      try {
        const res = await IV.Market.candles(symbol.id, '1d', { limit: 400 });
        daily = analyzeCandles(candlesFrom(res));
      } catch (_) { daily = null; }
    }
    if (!fundamentals && fetchFund && (mode === 'fundamental' || mode === 'full') && symbol.id &&
        IV.Market && typeof IV.Market.fundamentals === 'function') {
      try {
        const f = await IV.Market.fundamentals(symbol.id);
        fundamentals = f && typeof f === 'object' ? f : null;
      } catch (_) { fundamentals = null; }
    }

    const portfolioData = rawPortfolio ? analyzePortfolio(rawPortfolio, opts.quotes, candles, symbol.id) : null;
    const plan = analysis ? buildPlan(analysis) : null;
    const cards = buildCards(analysis);
    const basic = analysis ? null : basicPriceInfo(candles);
    let levelDetails = null;
    if ((mode === 'technical' || mode === 'full') && candles.length >= 20 &&
        IV.Indicators && typeof IV.Indicators.supportResistance === 'function') {
      try {
        levelDetails = IV.Indicators.supportResistance(candles, { lookback: 180, tolerancePct: 0.6, maxLevels: 6 });
      } catch (_) { levelDetails = null; }
    }
    const data = { mode, symbol, interval, candles, analysis, daily, fundamentals, portfolio: portfolioData, plan, basic, levelDetails };
    const markdown = buildLocalMarkdown(data);

    return {
      ok: true,
      mode,
      symbolId: symbol.id,
      symbol,
      interval,
      markdown,
      cards,
      analysis,
      dailyAnalysis: daily,
      fundamentals,
      portfolio: portfolioData,
      plan,
      levelDetails,
      analysisOk: !!analysis,
      source: 'local',
      generatedAt: Date.now(),
      disclaimer: DISCLAIMER
    };
  }

  /* ============================================================
   * Contexto JSON para el LLM
   * ============================================================ */
  function relevantAlerts(symbolId) {
    try {
      if (IV.Alerts && typeof IV.Alerts.items === 'function') {
        return (IV.Alerts.items() || [])
          .filter(function (al) { return al && String(al.symbolId) === String(symbolId); })
          .slice(0, 8)
          .map(function (al) {
            return {
              tipo: al.kind,
              condicion: al.op,
              valor: numOrNull(al.value),
              nota: al.note || null,
              activa: !!al.enabled
            };
          });
      }
    } catch (_) { /* sin alertas */ }
    return [];
  }

  function relevantPositions(symbolId) {
    try {
      if (IV.Portfolio && typeof IV.Portfolio.positions === 'function') {
        return (IV.Portfolio.positions() || [])
          .filter(function (p) { return p && String(p.symbolId) === String(symbolId); })
          .slice(0, 5)
          .map(function (p) {
            return { cantidad: numOrNull(p.qty), precio_medio: numOrNull(p.avgPrice), nota: p.note || null };
          });
      }
    } catch (_) { /* sin cartera */ }
    return [];
  }

  function buildContextJSON(data) {
    data = data || {};
    const symbol = data.symbol || {};
    const a = data.analysis && typeof data.analysis === 'object' ? data.analysis : null;
    const closes = (Array.isArray(data.candles) ? data.candles : [])
      .slice(-CTX_CLOSES)
      .map(function (c) { return numOrNull(c && c.c); })
      .filter(function (n) { return n != null; });

    const obj = {
      simbolo: {
        id: String(symbol.id || ''),
        etiqueta: String(symbol.label || ''),
        nombre: String(symbol.name || ''),
        tipo: String(symbol.type || ''),
        moneda: String(symbol.currency || 'USD'),
        exchange: String(symbol.exchange || '')
      },
      marco: String(data.interval || '1h')
    };

    if (a) {
      const lv = normLevels(a.levels || {});
      const pl = principalLevels(a);
      obj.precio = { ultimo: numOrNull(a.last), variacion_sesion_pct: numOrNull(a.changePct) };
      obj.tendencia = {
        direccion: a.trend ? a.trend.direction : null,
        etiqueta: a.trend && a.trend.label,
        fuerza: numOrNull(a.trend && a.trend.strength),
        emas_alineadas: !!(a.trend && a.trend.emaAligned),
        precio_sobre_ema200_pct: numOrNull(a.trend && a.trend.priceVsEma200),
        pendiente_pct: numOrNull(a.trend && a.trend.slopePct)
      };
      obj.momentum = {
        rsi: numOrNull(a.momentum && a.momentum.rsi),
        rsi_estado: a.momentum && a.momentum.rsiState,
        macd: numOrNull(a.momentum && a.momentum.macdValue),
        senal: numOrNull(a.momentum && a.momentum.macdSignal),
        histograma: numOrNull(a.momentum && a.momentum.macdHist),
        estado_macd: a.momentum && a.momentum.macdState,
        estocastico_k: numOrNull(a.momentum && a.momentum.stochK),
        estocastico_d: numOrNull(a.momentum && a.momentum.stochD)
      };
      obj.volatilidad = {
        atr: numOrNull(a.volatility && a.volatility.atr),
        atr_pct: numOrNull(a.volatility && a.volatility.atrPct),
        ancho_bollinger: numOrNull(a.volatility && a.volatility.bbWidth),
        pct_b: numOrNull(a.volatility && a.volatility.bbPctB),
        regimen: a.volatility && a.volatility.regime
      };
      obj.volumen = {
        ultimo: numOrNull(a.volume && a.volume.last),
        media_20: numOrNull(a.volume && a.volume.avg20),
        ratio: numOrNull(a.volume && a.volume.ratio),
        estado: a.volume && a.volume.state
      };
      obj.niveles = {
        soporte: pl.support,
        resistencia: pl.resistance,
        soportes: lv.supports.slice(0, 4).map(function (l) { return l.price; }),
        resistencias: lv.resistances.slice(0, 4).map(function (l) { return l.price; })
      };
      obj.estructura = a.structure || null;
      obj.rango = a.range || null;
      obj.patrones = Array.isArray(a.patterns) ? a.patterns.slice(0, 5).map(function (p) {
        return { nombre: p && p.name, direccion: p && p.direction, nota: p && p.note };
      }) : [];
      obj.score = numOrNull(a.score);
      obj.veredicto = a.verdict || null;
      obj.riesgo = a.risk || null;
      obj.plan_calculado = buildPlan(a) || null;
    } else {
      const basic = basicPriceInfo(data.candles);
      obj.precio = basic ? { ultimo: basic.last, variacion_sesion_pct: basic.changePct } : null;
      obj.nota = 'No hay indicadores calculados (faltan velas o el módulo de indicadores no está disponible).';
    }

    obj.ultimos_cierres = closes;

    if (data.daily && typeof data.daily === 'object') {
      obj.diario = {
        veredicto: data.daily.verdict || null,
        score: numOrNull(data.daily.score),
        rsi: numOrNull(data.daily.momentum && data.daily.momentum.rsi),
        tendencia: data.daily.trend || null
      };
    }

    if (data.fundamentals && typeof data.fundamentals === 'object') {
      const f = data.fundamentals;
      if (f.ok === false) {
        obj.fundamentales = { error: String(f.error || 'sin datos fundamentales') };
      } else {
        const d = fundamentalData(f);
        obj.fundamentales = {
          fuente: f.source || d.source || null,
          capitalizacion: numOrNull(d.marketCap),
          volumen_24h: numOrNull(d.volume24h),
          oferta_circulante: numOrNull(d.circulating),
          oferta_maxima: numOrNull(d.maxSupply),
          ath: numOrNull(d.ath),
          ath_caida_pct: numOrNull(d.athChangePct),
          rango_52s: [numOrNull(d.low52), numOrNull(d.high52)],
          cambios: d.changes || null,
          pe: numOrNull(d.pe),
          eps: numOrNull(d.eps),
          dividendo_pct: numOrNull(d.dividendYield),
          beta: numOrNull(d.beta),
          sector: d.sector || null,
          industria: d.industry || null
        };
      }
    }

    const alerts = relevantAlerts(symbol.id);
    if (alerts.length) obj.alertas = alerts;
    const positions = relevantPositions(symbol.id);
    if (positions.length) obj.posiciones = positions;

    try {
      return JSON.stringify(obj);
    } catch (_) {
      try { return JSON.stringify({ simbolo: obj.simbolo, marco: obj.marco }); } catch (e) { return '{}'; }
    }
  }

  /* ============================================================
   * Chat local por palabras clave
   * ============================================================ */
  function ensurePortfolioAnalysis(data) {
    const p = data.portfolio;
    if (!p || typeof p !== 'object' || !Array.isArray(p.positions) || !p.positions.length) return null;
    const first = p.positions[0];
    if (typeof p.invested === 'number' && first && typeof first.value === 'number') return p;
    return analyzePortfolio(p, data.quotes || null, data.candles || [], data.symbol && data.symbol.id);
  }

  function localGreeting(data) {
    const a = data.analysis;
    const symbol = normSymbol(data.symbol);
    const name = symbol.label || symbol.id || 'el activo';
    const lines = [
      'Hola 👋 Soy el **motor local de InverTrack** (sin conexión).',
      '',
      'Puedo responder sobre **' + name + '** (' + tfLabel(data.interval) + '):',
      '- tendencia y estructura',
      '- momentum (RSI, MACD, estocástico)',
      '- volatilidad y riesgo (ATR, Bollinger)',
      '- niveles de soporte y resistencia',
      '- plan educativo de entrada/stop/objetivos',
      '- fundamentales y cartera'
    ];
    if (a) {
      lines.push('');
      lines.push('Ahora mismo el veredicto es **' + String(a.verdict || 'Neutro') + '** y el RSI(14) está en ' +
        fNum(numOrNull(a.momentum && a.momentum.rsi), 1) + '.');
    }
    return lines.join('\n');
  }

  function localTrend(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) return 'No hay datos suficientes de **' + name + '** para evaluar la tendencia: ' + insufficientText(data.candles) + '.';
    const lines = ['**Tendencia de ' + name + '** (' + tfLabel(data.interval) + ')', ''];
    lines.push('- Dirección: ' + trendDescription(a) + '.');
    const emas = [];
    [['ema20', 'EMA20'], ['ema50', 'EMA50'], ['ema200', 'EMA200']].forEach(function (pair) {
      const v = numOrNull(a[pair[0]]);
      if (v != null) emas.push(pair[1] + ' ' + fPrice(v));
    });
    if (emas.length) lines.push('- Medias: ' + emas.join(' · ') + '.');
    const pve = numOrNull(a.trend && a.trend.priceVsEma200);
    if (pve != null) lines.push('- Precio frente a la EMA200: ' + fPct(pve) + '.');
    lines.push('- Estructura: ' + sentence(structureText(a.structure)));
    if (data.daily) lines.push('- Sesgo diario: ' + dailyBiasLine(data.daily) + '.');
    return lines.join('\n');
  }

  function localMomentum(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) return 'No hay datos suficientes de **' + name + '** para evaluar el momentum.';
    const lines = ['**Momentum de ' + name + '** (' + tfLabel(data.interval) + ')', ''];
    const m = a.momentum && typeof a.momentum === 'object' ? a.momentum : {};
    const rsi = numOrNull(m.rsi);
    if (rsi != null) {
      lines.push('- RSI(14): **' + fNum(rsi, 1) + '** — ' + String(m.rsiState || rsiStateFrom(rsi)) + '. ' + rsiComment(rsi));
    }
    const macd = numOrNull(m.macdValue);
    const sig = numOrNull(m.macdSignal);
    const hist = numOrNull(m.macdHist);
    if (macd != null) {
      lines.push('- MACD: ' + fNum(macd, 2) + ' · señal ' + fNum(sig, 2) + ' · histograma ' + signed(hist, 2) +
        (m.macdState ? ' — ' + String(m.macdState) : '') + '.');
    }
    const k = numOrNull(m.stochK);
    if (k != null) lines.push('- Estocástico: %K ' + fNum(k, 1) + ' (' + stochComment(k) + ').');
    if (lines.length === 2) lines.push('- El análisis no devolvió indicadores de momentum.');
    return lines.join('\n');
  }

  function localVolatility(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) return 'No hay datos suficientes de **' + name + '** para evaluar la volatilidad.';
    const lines = ['**Volatilidad y riesgo de ' + name + '**', ''];
    const v = a.volatility && typeof a.volatility === 'object' ? a.volatility : {};
    const atr = numOrNull(v.atr);
    const atrPct = numOrNull(v.atrPct);
    if (atr != null) {
      lines.push('- ATR(14): **' + fPrice(atr) + '**' + (atrPct != null ? ' (' + fNum(atrPct, 2) + '% del precio)' : '') +
        (v.regime ? ' — régimen ' + String(v.regime) : '') + '.');
    }
    const dd = numOrNull(a.range && a.range.drawdownPct);
    if (dd != null) lines.push('- Caída desde máximos: ' + fNum(Math.abs(dd), 2) + '%.');
    if (numOrNull(v.bbWidth) != null) lines.push('- Ancho de Bollinger: ' + fNum(v.bbWidth, 2) + '.');
    if (atrPct != null) {
      lines.push('- Con esta volatilidad, un stop razonable ronda 1–2 ATR del precio: ' +
        fPrice(atr != null ? atr : 0) + ' por ATR.');
    }
    lines.push('- Recuerda: los indicadores son probabilísticos; usa tamaño de posición acorde al riesgo.');
    return lines.join('\n');
  }

  function localLevels(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) return 'No hay datos suficientes de **' + name + '** para calcular niveles.';
    const pl = principalLevels(a);
    const lv = normLevels(a.levels || {});
    const lines = ['**Niveles de ' + name + '**', ''];
    lines.push('- Soporte principal: **' + (pl.support != null ? fPrice(pl.support) : 'no detectado') + '**.');
    lines.push('- Resistencia principal: **' + (pl.resistance != null ? fPrice(pl.resistance) : 'no detectada') + '**.');
    if (lv.supports.length > 1) {
      lines.push('- Otros soportes: ' + lv.supports.slice(0, 3).map(function (l) { return fPrice(l.price); }).join(', ') + '.');
    }
    if (lv.resistances.length > 1) {
      lines.push('- Otras resistencias: ' + lv.resistances.slice(0, 3).map(function (l) { return fPrice(l.price); }).join(', ') + '.');
    }
    const last = numOrNull(a.last);
    if (last != null && pl.support != null && pl.support < last) {
      lines.push('- El precio está a ' + fNum(pctDiff(last, pl.support), 2) + '% sobre el soporte.');
    }
    if (last != null && pl.resistance != null && pl.resistance > last) {
      lines.push('- El precio está a ' + fNum(pctDiff(pl.resistance, last), 2) + '% bajo la resistencia.');
    }
    return lines.join('\n');
  }

  function localPlan(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) return 'No hay datos suficientes de **' + name + '** para proponer un plan.';
    const plan = buildPlan(a);
    if (!plan) return 'No se pudo calcular un plan para **' + name + '** con los datos actuales.';
    const lines = ['**Plan educativo para ' + name + '** (' + tfLabel(data.interval) + ')', ''];
    lines.push(planBullets(plan).join('\n'));
    lines.push('');
    lines.push('> ' + DISCLAIMER + ' Esto no es una recomendación de compra o venta.');
    return lines.join('\n');
  }

  function localFundamental(data) {
    const name = normSymbol(data.symbol).label || 'el activo';
    const f = data.fundamentals;
    if (!f) {
      return 'No tengo **datos fundamentales** cargados para ' + name + ' en esta sesión. ' +
        'Pulsa el botón **Fundamental** para consultarlos; ' + fundamentalHint(data.symbol);
    }
    if (f.ok === false) {
      return 'No hay datos fundamentales disponibles para **' + name + '**.' +
        (f.error ? ' Motivo: ' + String(f.error) + '.' : '') + '\n\n' + fundamentalHint(data.symbol);
    }
    const d = fundamentalData(f);
    const lines = ['**Fundamentales de ' + name + '**', ''];
    const fundLines = [];
    fundBullet(fundLines, 'Capitalización', fundCompact(d.marketCap));
    fundBullet(fundLines, 'Volumen 24 h', fundCompact(d.volume24h));
    fundBullet(fundLines, 'Oferta circulante', fundQty(d.circulating));
    fundBullet(fundLines, 'Oferta máxima', fundQty(d.maxSupply));
    if (numOrNull(d.ath) != null) fundLines.push('- ATH ' + fPrice(d.ath) + (numOrNull(d.athChangePct) != null ? ' (' + fPct(d.athChangePct) + ')' : ''));
    if (numOrNull(d.high52) != null || numOrNull(d.low52) != null) {
      fundLines.push('- Rango 52 semanas: ' + fPrice(d.low52) + ' – ' + fPrice(d.high52));
    }
    const ch = d.changes && typeof d.changes === 'object' ? d.changes : {};
    const chParts = [];
    [['d7', '7 d'], ['d30', '30 d'], ['y1', '1 año']].forEach(function (pair) {
      const v = numOrNull(ch[pair[0]]);
      if (v != null) chParts.push(pair[1] + ' ' + fPct(v));
    });
    if (chParts.length) fundLines.push('- Rendimiento: ' + chParts.join(' · '));
    const val = [];
    if (numOrNull(d.pe) != null) val.push('P/E ' + fNum(d.pe, 1));
    if (numOrNull(d.eps) != null) val.push('EPS ' + fNum(d.eps, 2));
    if (numOrNull(d.dividendYield) != null) val.push('dividendo ' + fNum(d.dividendYield, 2) + '%');
    if (val.length) fundLines.push('- Valoración: ' + val.join(' · '));
    if (d.sector || d.industry) fundLines.push('- Sector: ' + [d.sector, d.industry].filter(Boolean).map(String).join(' · '));
    if (!fundLines.length) fundLines.push('- No hay métricas fundamentales normalizadas para este activo.');
    lines.push(fundLines.join('\n'));
    if (f.source || d.source) lines.push('');
    if (f.source || d.source) lines.push('*Fuente: ' + String(f.source || d.source) + '*');
    return lines.join('\n');
  }

  function localPortfolio(data) {
    const p = ensurePortfolioAnalysis(data);
    if (!p || !p.positions.length) {
      return 'La cartera está **vacía**. Añade posiciones en la pestaña **Cartera** para poder analizarla.';
    }
    const cur = p.currency;
    const lines = ['**Cartera actual**', ''];
    lines.push('- Valor de mercado: **' + fMoney(p.value, cur) + '** · invertido: ' + fMoney(p.invested, cur) + '.');
    lines.push('- P&L total: **' + fMoney(p.pnl, cur) + '**' + (p.pnlPct != null ? ' (' + fPct(p.pnlPct) + ')' : '') + '.');
    if (p.best) lines.push('- Mejor posición: **' + p.best.symbolId + '** ' + fPct(p.best.pnlPct) + '.');
    if (p.worst && (!p.best || p.worst.symbolId !== p.best.symbolId)) {
      lines.push('- Peor posición: **' + p.worst.symbolId + '** ' + fPct(p.worst.pnlPct) + '.');
    }
    if (p.concentration.length) {
      lines.push('- Concentración: ' + p.concentration.map(function (r) {
        return '**' + r.symbolId + '** ' + fNum(r.exposurePct, 1) + '%';
      }).join(', ') + ' del total (aviso > 40 %).');
    }
    lines.push('');
    lines.push('Abre la pestaña **Cartera** para editar posiciones o ver la valoración en vivo.');
    return lines.join('\n');
  }

  function localSummary(data) {
    const a = data.analysis;
    const symbol = normSymbol(data.symbol);
    const name = symbol.label || symbol.id || 'el activo';
    if (!a) {
      return 'No tengo suficientes datos de **' + name + '** para resumir: ' + insufficientText(data.candles) + '.';
    }
    const pl = principalLevels(a);
    const plan = buildPlan(a);
    const lines = ['**Resumen de ' + name + '** (' + tfLabel(data.interval) + ')', ''];
    lines.push('- Veredicto: **' + String(a.verdict || 'Neutro') + '**' +
      (numOrNull(a.score) != null ? ' · score ' + signed(a.score, 0) + '/100' : '') + '.');
    lines.push('- Tendencia: ' + trendDescription(a) + '.');
    lines.push('- RSI(14): ' + fNum(numOrNull(a.momentum && a.momentum.rsi), 1) +
      ' · ATR(14): ' + fPrice(numOrNull(a.volatility && a.volatility.atr)) + '.');
    lines.push('- Soporte ' + (pl.support != null ? fPrice(pl.support) : '—') +
      ' · resistencia ' + (pl.resistance != null ? fPrice(pl.resistance) : '—') + '.');
    if (plan && plan.stop != null) {
      lines.push('- Plan: stop ' + fPrice(plan.stop) +
        (plan.target1 != null ? ' · objetivo 1 ' + fPrice(plan.target1) : '') + '.');
    }
    return lines.join('\n');
  }

  function localFallback(data) {
    const a = data.analysis;
    const name = normSymbol(data.symbol).label || 'el activo';
    if (!a) {
      return 'No tengo suficientes datos de **' + name + '** para responder con números. ' +
        'Abre un símbolo con velas cargadas e inténtalo de nuevo.\n\n' +
        'Mientras tanto puedo ayudarte con dudas sobre **tendencia**, **RSI**, **ATR**, **niveles**, **fundamentales** o **cartera**.';
    }
    const pl = principalLevels(a);
    const lines = ['**Resumen rápido de ' + name + '** (' + tfLabel(data.interval) + ')', ''];
    lines.push('- Veredicto: **' + String(a.verdict || 'Neutro') + '**' +
      (numOrNull(a.score) != null ? ' · score ' + signed(a.score, 0) + '/100' : '') + '.');
    lines.push('- Tendencia: ' + trendDescription(a) + '.');
    lines.push('- RSI(14): ' + fNum(numOrNull(a.momentum && a.momentum.rsi), 1) +
      ' · ATR(14): ' + fPrice(numOrNull(a.volatility && a.volatility.atr)) + '.');
    lines.push('- Soporte ' + (pl.support != null ? fPrice(pl.support) : '—') +
      ' · resistencia ' + (pl.resistance != null ? fPrice(pl.resistance) : '—') + '.');
    lines.push('');
    lines.push('Puedes preguntarme por la **tendencia**, el **momentum**, la **volatilidad**, los **niveles**, ' +
      'el **plan de stop/objetivos**, los **fundamentales** o la **cartera**.');
    return lines.join('\n');
  }

  /**
   * Respuesta del motor local según palabras clave. Determinista y numérica.
   * @param {string} question
   * @param {object} data {symbol, interval, candles, analysis, daily, fundamentals, portfolio, quotes}
   * @returns {string} markdown
   */
  function localAnswer(question, data) {
    data = data && typeof data === 'object' ? data : {};
    const q = normText(question);
    if (!q) return localFallback(data);
    if (/^(hola|buenas|hey|saludos|que tal)\b/.test(q) || /\b(hola|buenas|saludos)\b/.test(q)) return localGreeting(data);
    if (/\b(cartera|posicion|posiciones|pnl|p&l|exposicion|asignacion)\b/.test(q)) return localPortfolio(data);
    if (/\b(stop|entrada|objetivo|objetivos|comprar|compra|vender|venta|salir|plan|riesgo-beneficio)\b/.test(q)) {
      if (/\b(volatilidad|riesgo)\b/.test(q) && !/\b(stop|entrada|objetivo|comprar|vender)\b/.test(q)) return localVolatility(data);
      return localPlan(data);
    }
    if (/\b(tendencia|direccion|estructura|alcista|bajista|lateral)\b/.test(q)) return localTrend(data);
    if (/\b(rsi|momentum|macd|sobrecompra|sobreventa|estocastico)\b/.test(q)) return localMomentum(data);
    if (/\b(atr|volatilidad|riesgo|bollinger|drawdown|caida)\b/.test(q)) return localVolatility(data);
    if (/\b(soporte|resistencia|niveles|nivel)\b/.test(q)) return localLevels(data);
    if (/\b(fundamental|fundamentales|per|capitalizacion|market cap|dividendo|sector|valoracion)\b/.test(q)) return localFundamental(data);
    if (/\b(resumen|informe|analisis|panorama|como esta)\b/.test(q)) return localSummary(data);
    return localFallback(data);
  }

  /* ============================================================
   * LLM: errores, SSE y petición
   * ============================================================ */
  function makeLLMError(kind, message, status) {
    const err = new Error(message);
    err.ivKind = kind || 'error';
    if (status != null) err.status = status;
    return err;
  }

  function shortDetail(detail) {
    let s = String(detail == null ? '' : detail).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (s.length > 200) s = s.slice(0, 200) + '…';
    return s;
  }

  /** ¿El cuerpo del error indica el límite gratuito de Pollinations (FREE_LIMIT)? */
  function isFreeLimitMessage(text) {
    const t = String(text == null ? '' : text).toLowerCase();
    return /free_limit|free limit|rate.?limit|too many requests|1 (reply|request) every|45 ?(s|sec|seconds)/.test(t);
  }

  function httpLLMError(status, detail) {
    let msg;
    if (status === 401 || status === 403) {
      msg = 'Clave de API inválida o sin permisos (HTTP ' + status + '). Revisa la clave y el modelo en Ajustes → IA.';
    } else if (status === 402) {
      msg = isFreeLimitMessage(detail)
        ? 'El proveedor limita las peticiones gratuitas (HTTP 402): has alcanzado el cupo temporal.'
        : 'La cuenta del proveedor no tiene saldo o crédito (HTTP 402).';
    } else if (status === 404) {
      msg = 'Modelo o URL no encontrados (HTTP 404). Revisa «model» y «baseUrl» en Ajustes → IA.';
    } else if (status === 429) {
      msg = 'Límite de peticiones o cuota agotada (HTTP 429). Espera unos segundos y reintenta.';
    } else if (status >= 500) {
      msg = 'El proveedor de IA está fallando (HTTP ' + status + '). Reintenta más tarde.';
    } else {
      msg = 'El proveedor de IA respondió con un error (HTTP ' + status + ').';
    }
    const snippet = shortDetail(detail);
    if (snippet) msg += ' Detalle: ' + snippet;
    return makeLLMError('http', msg, status);
  }

  function llmErrorMarkdown(err) {
    const kind = (err && err.ivKind) || 'error';
    const status = err && err.status;
    const title = '**No se pudo generar la respuesta con el LLM.**';
    if (kind === 'abort') return '_Generación detenida._';
    if (kind === 'timeout') {
      return title + '\n\n- La petición superó el límite de **60 segundos**. Reintenta o usa un modelo más rápido.\n' +
        '- Si el proveedor es lento, prueba **Pollinations (gratis, sin clave)** u **OpenRouter con un modelo «:free»**.\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'network') {
      return title + '\n\n- El navegador no pudo conectar («Failed to fetch»): el proveedor puede estar **bloqueando CORS** o no hay red.\n' +
        '- Prueba **Pollinations (gratis, sin clave)** u **OpenRouter con un modelo «:free»**: permiten CORS desde el navegador.\n' +
        '- También puedes usar un proxy CORS con el proveedor **Personalizado**.\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'config') {
      return title + '\n\n- ' + String((err && err.message) || 'Configura el proveedor en Ajustes → IA.') + '\n' +
        '- Si no quieres configurar nada, elige **Pollinations (gratis, sin clave)** en Ajustes → IA.\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'http' && status === 402 && isFreeLimitMessage((err && err.message) || '')) {
      return title + '\n\n- **Pollinations limita a 1 respuesta cada 45 s por IP** (HTTP 402, FREE_LIMIT).\n' +
        '- Espera unos segundos y vuelve a intentarlo, o usa **OpenRouter con un modelo «:free»** u **Ollama** (gratis, en local).\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'http' && status === 402) {
      return title + '\n\n- ' + String((err && err.message) || 'La cuenta no tiene saldo o crédito (HTTP 402).') + '\n' +
        '- Revisa la facturación del proveedor o usa una opción gratuita (**OpenRouter «:free»** u **Ollama**).\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'http' && (status === 400 || status === 404)) {
      return title + '\n\n- ' + String((err && err.message) || 'El modelo o la URL no existen.') + '\n' +
        '- Abre **Ajustes → IA → Buscar modelos** y elige uno disponible: primero los **gratis** y luego los **más económicos**.\n' +
        '- En **OpenRouter**, un modelo terminado en «:free» no cuesta nada (InverTrack reintenta una vez con otro gratuito si el elegido ya no existe).\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'http' && (status === 401 || status === 403)) {
      return title + '\n\n- ' + String((err && err.message) || 'Clave de API inválida.') + '\n' +
        '- Revisa la clave en Ajustes → IA o cambia de proveedor. **Pollinations** funciona sin clave.\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    if (kind === 'http' && status === 429) {
      return title + '\n\n- ' + String((err && err.message) || 'Límite de peticiones alcanzado.') + '\n' +
        '- Espera un momento o usa un modelo gratuito con otra cuota (**Pollinations** u **OpenRouter «:free»**).\n' +
        '- El **motor local** sigue disponible sin conexión.';
    }
    return title + '\n\n- ' + String((err && err.message) || 'Error desconocido del proveedor.') + '\n' +
      '- Prueba **Pollinations (gratis, sin clave)** u **OpenRouter con un modelo «:free»**.\n' +
      '- El **motor local** sigue disponible sin conexión.';
  }

  function trimBaseUrl(value) {
    return String(value == null ? '' : value).trim().replace(/\/+$/, '');
  }

  /**
   * Normaliza la URL base de un proveedor: admite el host pelado y completa la
   * ruta por defecto del catálogo (p. ej. «https://api.openai.com» → «…/v1»).
   * Acepta también bases que ya terminen en /v1 o en /chat/completions.
   */
  function normalizeBaseUrl(providerId, rawBaseUrl) {
    const meta = providerMeta(providerId);
    const raw = trimBaseUrl(rawBaseUrl);
    if (!raw || typeof URL !== 'function') return raw;
    let parsed = null;
    try { parsed = new URL(raw); } catch (_) { return raw; }
    const path = String(parsed.pathname || '');
    if (path && path !== '/') return raw;
    let defPath = '';
    try {
      const def = new URL(meta.baseUrl || '');
      defPath = String(def.pathname || '').replace(/\/+$/, '');
    } catch (_) { defPath = ''; }
    if (!defPath || defPath === '/') return parsed.origin;
    return parsed.origin + defPath;
  }

  /** Endpoint OpenAI-compatible (/chat/completions) a partir de la base. */
  function completionsUrl(baseUrl) {
    const u = trimBaseUrl(baseUrl);
    if (!u) return '';
    if (/\/chat\/completions(\?|$)/i.test(u)) return u;
    return u + '/chat/completions';
  }

  /** Endpoint OpenAI-compatible NO streaming de Pollinations. */
  function pollinationsUrl(baseUrl) {
    const u = trimBaseUrl(baseUrl);
    if (!u) return 'https://text.pollinations.ai/openai';
    if (/\/openai$/i.test(u)) return u;
    return u + '/openai';
  }

  function geminiUrl(cfg) {
    const base = normalizeBaseUrl('gemini', cfg.baseUrl);
    const model = encodeURIComponent(cfg.model || 'gemini-2.0-flash');
    const key = encodeURIComponent(cfg.apiKey || '');
    if (!base) return '';
    const prefix = /\/models$/i.test(base) ? base : base + '/models';
    return prefix + '/' + model + ':streamGenerateContent?alt=sse&key=' + key;
  }

  /** Endpoint Anthropic Messages (/v1/messages) a partir de la base. */
  function anthropicUrl(baseUrl) {
    let u = normalizeBaseUrl('anthropic', baseUrl);
    if (!u) return '';
    if (/\/v1\/messages$/i.test(u)) return u;
    u = u.replace(/\/messages$/i, '');
    u = u.replace(/\/v1$/i, '');
    return trimBaseUrl(u) + '/v1/messages';
  }

  /** Mensajes para Anthropic: roles user/assistant alternos y sin rol system. */
  function anthropicMessages(messages) {
    const out = [];
    (Array.isArray(messages) ? messages : []).forEach(function (m) {
      if (!m || !m.content) return;
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const text = String(m.content);
      const last = out[out.length - 1];
      if (last && last.role === role) { last.content += '\n\n' + text; return; }
      if (!out.length && role !== 'user') return;
      out.push({ role, content: text });
    });
    return out;
  }

  function extractAnthropicDelta(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const type = String(obj.type || '');
    if (type === 'content_block_delta') {
      const delta = obj.delta && typeof obj.delta === 'object' ? obj.delta : null;
      if (delta && typeof delta.text === 'string') return delta.text;
      return '';
    }
    if (type === 'content_block_start') {
      const block = obj.content_block && typeof obj.content_block === 'object' ? obj.content_block : null;
      if (block && typeof block.text === 'string') return block.text;
      return '';
    }
    if (type === 'message_stop' || type === 'message_start' || type === 'message_delta' ||
        type === 'content_block_stop' || type === 'ping') return '';
    return '';
  }

  function geminiContents(messages) {
    const out = [];
    (Array.isArray(messages) ? messages : []).forEach(function (m) {
      if (!m || !m.content) return;
      const role = m.role === 'assistant' ? 'model' : 'user';
      const text = String(m.content);
      const last = out[out.length - 1];
      if (last && last.role === role) last.parts[0].text += '\n\n' + text;
      else out.push({ role, parts: [{ text }] });
    });
    return out;
  }

  /* ============================================================
   * Proveedores: petición de prueba ("Probar IA" de Ajustes)
   * ============================================================ */
  /** Acepta {config}, {id} o los ajustes ai completos (incluso sin argumentos). */
  function resolveProbeConfig(configOrId, aiSettings) {
    const settings = aiSettings && typeof aiSettings === 'object' ? aiSettings : {};
    if (typeof configOrId === 'string') return Object.assign({}, settings, { provider: configOrId });
    if (configOrId && typeof configOrId === 'object') return Object.assign({}, settings, configOrId);
    if (configOrId == null) {
      if (settings.provider) return Object.assign({}, settings);
      if (state.ctx && typeof state.ctx.getSettings === 'function') {
        try {
          const all = state.ctx.getSettings();
          if (all && all.ai) return Object.assign({}, all.ai);
        } catch (_) { /* sin ajustes */ }
      }
    }
    return {};
  }

  function geminiProbeUrl(cfg) {
    const base = normalizeBaseUrl('gemini', cfg.baseUrl);
    if (!base) return '';
    const prefix = /\/models$/i.test(base) ? base : base + '/models';
    return prefix + '/' + encodeURIComponent(cfg.model || 'gemini-2.0-flash') +
      ':generateContent?key=' + encodeURIComponent(cfg.apiKey || '');
  }

  /** URL, cabeceras y cuerpo mínimos (sin streaming) para probar un proveedor. */
  function probeRequestSpec(cfg, meta) {
    if (meta.kind === 'pollinations') {
      return {
        url: pollinationsUrl(cfg.baseUrl),
        headers: { 'Content-Type': 'application/json' },
        body: {
          model: cfg.model || 'openai',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 8,
          temperature: 0,
          stream: false
        }
      };
    }
    if (meta.kind === 'anthropic') {
      return {
        url: anthropicUrl(cfg.baseUrl),
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: {
          model: cfg.model,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'ping' }],
          temperature: 0,
          stream: false
        }
      };
    }
    if (meta.kind === 'gemini') {
      return {
        url: geminiProbeUrl(cfg),
        headers: { 'Content-Type': 'application/json' },
        body: {
          contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 }
        }
      };
    }
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
    if (cfg.provider === 'openrouter') headers['X-Title'] = 'InverTrack';
    return {
      url: completionsUrl(normalizeBaseUrl(cfg.provider, cfg.baseUrl)),
      headers,
      body: {
        model: cfg.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
        temperature: 0,
        stream: false
      }
    };
  }

  function probeResponseText(kind, obj) {
    if (!obj || typeof obj !== 'object') return '';
    if (kind === 'anthropic') {
      return (Array.isArray(obj.content) ? obj.content : []).map(function (c) {
        return c && typeof c.text === 'string' ? c.text : '';
      }).join(' ').trim();
    }
    if (kind === 'gemini') {
      const cands = Array.isArray(obj.candidates) ? obj.candidates : [];
      const parts = cands[0] && cands[0].content && cands[0].content.parts;
      return (Array.isArray(parts) ? parts : []).map(function (p) {
        return p && typeof p.text === 'string' ? p.text : '';
      }).join(' ').trim();
    }
    const choices = Array.isArray(obj.choices) ? obj.choices : [];
    const msg = choices[0] && choices[0].message;
    if (msg && typeof msg.content === 'string') return msg.content;
    if (msg && Array.isArray(msg.content)) {
      return msg.content.map(function (part) {
        return part && typeof part.text === 'string' ? part.text : '';
      }).join('').trim();
    }
    if (choices[0] && typeof choices[0].text === 'string') return choices[0].text;
    return '';
  }

  function probeHttpMessage(status, detail, meta) {
    const snippet = shortDetail(detail);
    const keyHint = meta && meta.keyUrl ? ' Revisa o consigue tu clave en ' + meta.keyUrl + '.' : '';
    if (status === 401 || status === 403) {
      return 'Clave de API inválida o sin permisos (HTTP ' + status + ').' + keyHint;
    }
    if (status === 402) {
      if (isFreeLimitMessage(detail)) {
        return 'Pollinations limita a 1 respuesta cada 45 s por IP (HTTP 402, FREE_LIMIT). Espera unos segundos y vuelve a probar, o usa OpenRouter «:free» u Ollama.';
      }
      return 'La cuenta no tiene saldo o crédito (HTTP 402). Revisa la facturación del proveedor.';
    }
    if (status === 404) {
      return 'Modelo o URL no encontrados (HTTP 404). Revisa «model» y «baseUrl» en Ajustes → IA.';
    }
    if (status === 429) {
      return 'Límite de peticiones o cuota agotada (HTTP 429). Espera un momento o cambia de modelo.';
    }
    if (status === 400) {
      return 'Solicitud rechazada (HTTP 400).' + (snippet ? ' Detalle: ' + snippet : ' Revisa el modelo elegido.');
    }
    if (status >= 500) {
      return 'El proveedor está fallando (HTTP ' + status + '). Reintenta más tarde.';
    }
    return 'El proveedor respondió con un error (HTTP ' + status + ').' +
      (snippet ? ' Detalle: ' + snippet : '');
  }

  /**
   * Prueba rápida de un proveedor de IA (botón "Probar IA" de Ajustes).
   * Hace una petición mínima SIN streaming (max_tokens 8, "ping") con ~20 s
   * de timeout. Nunca rechaza: resuelve {ok, status, ms, message, model, provider}.
   * @param {string|object} configOrId id del catálogo o configuración ai
   * @param {object} [aiSettings] ajustes ai para completar la configuración
   * @param {object} [opts] {fetchImpl, timeoutMs} (solo pruebas)
   */
  async function probeProvider(configOrId, aiSettings, opts) {
    const started = Date.now();
    const safeOpts = opts && typeof opts === 'object' ? opts : {};
    const finish = function (patch) {
      return Object.assign({
        ok: false,
        status: 0,
        ms: Date.now() - started,
        message: '',
        model: '',
        provider: ''
      }, patch || {});
    };
    try {
      const cfg = normalizeProviderConfig(resolveProbeConfig(configOrId, aiSettings));
      if (cfg.provider === 'none') {
        return finish({
          ok: true,
          provider: 'none',
          model: LOCAL_TITLE,
          message: 'Motor local activo: no necesita clave ni conexión.'
        });
      }
      const meta = providerMeta(cfg.provider);
      const missing = missingConfig(cfg);
      if (missing.length) {
        return finish({
          provider: cfg.provider,
          model: cfg.model,
          message: 'Falta configurar ' + joinSpanish(missing) + ' en Ajustes → IA.'
        });
      }
      const fetchFn = safeOpts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
      if (!fetchFn) {
        return finish({ provider: cfg.provider, model: cfg.model, message: 'Este navegador no permite peticiones fetch.' });
      }
      const spec = probeRequestSpec(cfg, meta);
      if (!spec.url) {
        return finish({ provider: cfg.provider, model: cfg.model, message: 'Falta la URL base del proveedor en Ajustes → IA.' });
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeoutMs = numOrNull(safeOpts.timeoutMs) != null ? Math.max(50, safeOpts.timeoutMs) : PROBE_TIMEOUT_MS;
      let timedOut = false;
      const timer = controller ? setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignorar */ }
      }, timeoutMs) : null;
      try {
        const res = await fetchFn(spec.url, {
          method: 'POST',
          headers: spec.headers,
          body: JSON.stringify(spec.body),
          signal: controller ? controller.signal : undefined
        });
        const status = res && typeof res.status === 'number' ? res.status : 0;
        let raw = '';
        try { raw = typeof res.text === 'function' ? await res.text() : ''; } catch (_) { raw = ''; }
        let data = null;
        if (raw) { try { data = JSON.parse(raw); } catch (_) { data = null; } }
        if (res && res.ok === true) {
          const text = probeResponseText(meta.kind, data);
          let message = 'Conexión correcta con ' + meta.label + ' (HTTP ' + status + ').';
          if (text) message += ' El modelo respondió: «' + String(text).slice(0, 80) + '».';
          return finish({ ok: true, status, provider: cfg.provider, model: cfg.model, message });
        }
        return finish({
          status,
          provider: cfg.provider,
          model: cfg.model,
          message: probeHttpMessage(status, raw, meta)
        });
      } catch (err) {
        if (timedOut) {
          return finish({
            provider: cfg.provider,
            model: cfg.model,
            message: 'El proveedor no respondió en ' + Math.round(timeoutMs / 1000) +
              ' s. Revisa tu conexión o prueba otro modelo.'
          });
        }
        if (err && err.name === 'AbortError') {
          return finish({ provider: cfg.provider, model: cfg.model, message: 'Prueba cancelada.' });
        }
        return finish({
          provider: cfg.provider,
          model: cfg.model,
          message: 'No se pudo conectar con ' + meta.label + ' (red o CORS). ' +
            (meta.corsHint || '') + ' También puede ser un bloqueo del navegador: prueba un proveedor con CORS o un proxy.'
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      return finish({ message: 'No se pudo probar el proveedor: ' + String((err && err.message) || err) });
    }
  }

  function extractOpenAIDelta(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const choices = obj.choices;
    if (!Array.isArray(choices) || !choices.length) return '';
    const ch = choices[0];
    if (!ch) return '';
    const delta = ch.delta && typeof ch.delta === 'object' ? ch.delta : {};
    if (typeof delta.content === 'string') return delta.content;
    if (Array.isArray(delta.content)) {
      return delta.content.map(function (p) {
        return p && typeof p === 'object' && typeof p.text === 'string' ? p.text : '';
      }).join('');
    }
    if (typeof ch.text === 'string') return ch.text;
    return '';
  }

  function extractGeminiDelta(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const cands = obj.candidates;
    if (!Array.isArray(cands) || !cands.length) return '';
    const cand = cands[0];
    const parts = cand && cand.content && cand.content.parts;
    if (!Array.isArray(parts)) return '';
    return parts.map(function (p) {
      return p && typeof p === 'object' && typeof p.text === 'string' ? p.text : '';
    }).join('');
  }

  function handleSSELine(line, extract, emit) {
    const t = String(line || '').trim();
    if (!t || t.charAt(0) === ':') return;
    if (t.slice(0, 5) !== 'data:') return;
    const payload = t.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let obj = null;
    try { obj = JSON.parse(payload); } catch (_) { return; }
    const piece = extract(obj);
    if (piece) emit(piece);
  }

  async function pumpSSE(res, extract, emit) {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder ? new TextDecoder('utf-8') : null;
      let buf = '';
      while (true) {
        const chunk = await reader.read();
        if (!chunk || chunk.done) break;
        const value = chunk.value;
        if (value) {
          buf += decoder ? decoder.decode(value, { stream: true }) : String.fromCharCode.apply(null, Array.prototype.slice.call(value));
        }
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          let line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.charAt(line.length - 1) === '\r') line = line.slice(0, -1);
          handleSSELine(line, extract, emit);
          nl = buf.indexOf('\n');
        }
      }
      if (buf.trim()) handleSSELine(buf, extract, emit);
      return;
    }
    const text = await res.text();
    String(text || '').split('\n').forEach(function (line) { handleSSELine(line, extract, emit); });
  }

  function normalizeChatMessage(m) {
    if (!m || typeof m !== 'object' || !m.content) return null;
    return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) };
  }

  /**
   * Petición al LLM con streaming SSE. Acepta inyección de fetch/controller
   * y timeout para poder probarse en node sin red.
   * @param {object} opts {config, userMessages|messages, system, onDelta, controller,
   *   fetchImpl, timeoutMs}
   * @returns {Promise<{text:string, provider:string, model:string}>}
   */
  async function requestLLM(opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    const cfg = normalizeProviderConfig(opts.config);
    if (cfg.provider === 'none') {
      throw makeLLMError('config', 'El proveedor de IA está desactivado («none»): se usa el motor local.');
    }
    if (!providerReady(cfg)) {
      const missing = missingConfig(cfg);
      throw makeLLMError('config', 'Falta configurar ' +
        (missing.length ? joinSpanish(missing) : 'el proveedor') + ' en Ajustes → IA.');
    }
    const fetchFn = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) throw makeLLMError('network', 'Este navegador no permite peticiones fetch.');
    const controller = opts.controller || (typeof AbortController === 'function' ? new AbortController() : null);
    if (!controller) throw makeLLMError('network', 'Este navegador no soporta AbortController.');
    const signal = controller.signal;
    const emit = typeof opts.onDelta === 'function' ? opts.onDelta : function () {};
    const system = String(opts.system || SYSTEM_PROMPT);
    const messages = (Array.isArray(opts.messages) ? opts.messages : []).map(normalizeChatMessage).filter(Boolean);
    const timeoutMs = numOrNull(opts.timeoutMs) != null ? Math.max(10, opts.timeoutMs) : LLM_TIMEOUT_MS;
    let timedOut = false;
    const timer = setTimeout(function () {
      timedOut = true;
      try { controller.abort(); } catch (_) { /* ignorar */ }
    }, timeoutMs);

    let text = '';
    try {
      const meta = providerMeta(cfg.provider);
      let url = '';
      const headers = { 'Content-Type': 'application/json' };
      let body = null;
      let extract = extractOpenAIDelta;

      if (meta.kind === 'anthropic') {
        url = anthropicUrl(cfg.baseUrl);
        if (!url) throw makeLLMError('config', 'Falta la URL base de Anthropic en Ajustes → IA.');
        headers['x-api-key'] = cfg.apiKey;
        headers['anthropic-version'] = ANTHROPIC_VERSION;
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
        body = {
          model: cfg.model,
          max_tokens: cfg.maxTokens,
          system,
          messages: anthropicMessages(messages),
          temperature: cfg.temperature,
          stream: true
        };
        extract = extractAnthropicDelta;
      } else if (meta.kind === 'gemini') {
        url = geminiUrl(cfg);
        if (!url) throw makeLLMError('config', 'Falta la URL base de Gemini en Ajustes → IA.');
        body = {
          systemInstruction: { role: 'system', parts: [{ text: system }] },
          contents: geminiContents(messages),
          generationConfig: { temperature: cfg.temperature, maxOutputTokens: cfg.maxTokens }
        };
        extract = extractGeminiDelta;
      } else if (meta.kind === 'pollinations') {
        url = pollinationsUrl(cfg.baseUrl);
        if (!url) throw makeLLMError('config', 'Falta la URL base de Pollinations en Ajustes → IA.');
        body = {
          model: cfg.model || 'openai',
          messages: [{ role: 'system', content: system }].concat(messages),
          temperature: cfg.temperature,
          max_tokens: cfg.maxTokens,
          stream: false
        };
      } else {
        url = completionsUrl(normalizeBaseUrl(cfg.provider, cfg.baseUrl));
        if (!url) throw makeLLMError('config', 'Falta la URL base del proveedor en Ajustes → IA.');
        if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
        if (cfg.provider === 'openrouter') headers['X-Title'] = 'InverTrack';
        body = {
          model: cfg.model,
          messages: [{ role: 'system', content: system }].concat(messages),
          temperature: cfg.temperature,
          max_tokens: cfg.maxTokens,
          stream: true
        };
      }

      const res = await fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal
      });

      if (!res || res.ok !== true) {
        const status = res && typeof res.status === 'number' ? res.status : 0;
        let detail = '';
        try { detail = await res.text(); } catch (_) { detail = ''; }
        if (cfg.provider === 'openrouter' && (status === 400 || status === 404) && !opts.__fallbackTried) {
          const fallback = await findOpenRouterFallback(cfg, opts);
          if (fallback) {
            toast('Modelo «' + cfg.model + '» no disponible; usando «' + fallback + '» (gratis).', 'warn');
            return await requestLLM(Object.assign({}, opts, {
              config: Object.assign({}, cfg, { model: fallback }),
              __fallbackTried: true
            }));
          }
        }
        throw httpLLMError(status, detail);
      }

      if (meta.kind === 'pollinations') {
        let raw = '';
        try { raw = typeof res.text === 'function' ? await res.text() : ''; } catch (_) { raw = ''; }
        let data = null;
        if (raw) { try { data = JSON.parse(raw); } catch (_) { data = null; } }
        let content = probeResponseText('openai', data);
        if (!content && data && data.error) {
          throw makeLLMError('http', 'Pollinations: ' +
            shortDetail(typeof data.error === 'string' ? data.error : JSON.stringify(data.error)));
        }
        if (!content) {
          throw makeLLMError('http', 'Pollinations devolvió una respuesta vacía. Reintenta o elige otro modelo.');
        }
        text = content;
        emit(content);
        return { text, provider: cfg.provider, model: cfg.model };
      }

      await pumpSSE(res, extract, function (piece) {
        text += piece;
        emit(piece);
      });

      return { text, provider: cfg.provider, model: cfg.model };
    } catch (err) {
      if (err && err.ivKind) throw err;
      if (timedOut) throw makeLLMError('timeout', 'La petición superó el límite de 60 segundos.');
      if (err && (err.name === 'AbortError' || err.code === 20)) {
        throw makeLLMError('abort', 'Generación detenida por el usuario.');
      }
      throw makeLLMError('network', 'No se pudo conectar con el proveedor de IA (red o CORS).');
    } finally {
      clearTimeout(timer);
    }
  }

  /* ============================================================
   * Buscador de modelos: IV.AI.listModels (gratis / más baratos)
   * ============================================================ */
  const MODEL_CACHE_MS = 10 * 60 * 1000;
  const MODELS_TIMEOUT_MS = 12000;
  const MODEL_CACHE = Object.create(null);

  function clearModelCache() {
    Object.keys(MODEL_CACHE).forEach(function (k) { delete MODEL_CACHE[k]; });
  }

  function priceNumber(value) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && isFinite(Number(value))) return Number(value);
    return null;
  }

  /** Descarta modelos que no producen texto (embeddings, imagen, audio, etc.). */
  function isNonTextModel(id) {
    return /embedding|whisper|tts|dall-e|davinci|moderation|audio|image|vision-ocr|transcribe|rerank|realtime|sora|veo|imagen|stable-diffusion|clip|guard/i
      .test(String(id || ''));
  }

  /** OpenRouter: gratis primero y luego por precio combinado por 1M de tokens. */
  function normalizeOpenRouterModels(payload) {
    const list = payload && Array.isArray(payload.data) ? payload.data : (Array.isArray(payload) ? payload : []);
    const models = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const id = String(item.id || '').trim();
      if (!id || isNonTextModel(id)) return;
      const arch = item.architecture && typeof item.architecture === 'object' ? item.architecture : {};
      const outMods = Array.isArray(arch.output_modalities) ? arch.output_modalities : [];
      const modality = String(arch.modality || '').replace(/\s+/g, '');
      let textOut = true;
      if (outMods.length) {
        textOut = outMods.indexOf('text') >= 0 && outMods.every(function (m) { return m === 'text'; });
      } else if (modality) {
        textOut = modality.split('->').pop() === 'text';
      }
      if (!textOut) return;
      const pricing = item.pricing && typeof item.pricing === 'object' ? item.pricing : {};
      const promptPrice = priceNumber(pricing.prompt);
      const completionPrice = priceNumber(pricing.completion);
      const pricePer1M = (promptPrice != null || completionPrice != null)
        ? ((promptPrice || 0) + (completionPrice || 0)) * 1e6
        : null;
      const free = pricePer1M != null ? pricePer1M <= 0 : /:free$/i.test(id);
      models.push({
        id,
        name: String(item.name || id),
        provider: id.split('/')[0] || '',
        context: numOrNull(item.context_length),
        promptPrice,
        completionPrice,
        pricePer1M,
        free
      });
    });
    models.sort(function (a, b) {
      if (a.free !== b.free) return a.free ? -1 : 1;
      const pa = a.pricePer1M == null ? Infinity : a.pricePer1M;
      const pb = b.pricePer1M == null ? Infinity : b.pricePer1M;
      if (pa !== pb) return pa - pb;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    return models;
  }

  /** Pollinations: modelos gratuitos sin clave (incluye alias como «openai»). */
  function normalizePollinationsModels(payload) {
    const list = Array.isArray(payload) ? payload
      : (payload && Array.isArray(payload.data) ? payload.data
        : (payload && Array.isArray(payload.models) ? payload.models : []));
    const models = [];
    list.forEach(function (item) {
      let id = '';
      let name = '';
      let context = null;
      let aliases = [];
      if (typeof item === 'string') {
        id = item.trim();
        name = id;
      } else if (item && typeof item === 'object') {
        id = String(item.name || item.id || '').trim();
        name = String(item.description ? (item.name || item.id) : (item.name || item.id || '')).trim();
        context = numOrNull(item.context_length || item.context);
        aliases = Array.isArray(item.aliases) ? item.aliases : [];
        const out = Array.isArray(item.output_modalities) ? item.output_modalities : [];
        if (out.length && out.indexOf('text') < 0) return;
      }
      if (!id) return;
      const entry = { id, name: name || id, provider: 'pollinations', context, promptPrice: 0, completionPrice: 0, pricePer1M: 0, free: true };
      models.push(entry);
      aliases.forEach(function (alias) {
        const a = String(alias || '').trim();
        if (!a || a === id) return;
        if (models.some(function (m) { return m.id === a; })) return;
        models.push({ id: a, name: (name || id) + ' (alias)', provider: 'pollinations', context, promptPrice: 0, completionPrice: 0, pricePer1M: 0, free: true, alias: true });
      });
    });
    models.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
    return models;
  }

  function normalizeGeminiModels(payload) {
    const list = payload && Array.isArray(payload.models) ? payload.models
      : (payload && Array.isArray(payload.data) ? payload.data : (Array.isArray(payload) ? payload : []));
    const models = [];
    list.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : [];
      if (methods.length && methods.indexOf('generateContent') < 0) return;
      const id = String(item.name || item.id || '').replace(/^models\//, '').trim();
      if (!id || isNonTextModel(id)) return;
      models.push({
        id,
        name: String(item.displayName || item.display_name || id),
        provider: 'gemini',
        context: numOrNull(item.inputTokenLimit || item.context_length),
        promptPrice: null,
        completionPrice: null,
        pricePer1M: null,
        free: false
      });
    });
    models.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
    return models;
  }

  function normalizeGenericModels(payload, providerId) {
    const list = Array.isArray(payload) ? payload
      : (payload && Array.isArray(payload.data) ? payload.data
        : (payload && Array.isArray(payload.models) ? payload.models : []));
    const models = [];
    list.forEach(function (item) {
      if (!item) return;
      let id = '';
      let name = '';
      let context = null;
      if (typeof item === 'string') {
        id = item.trim();
        name = id;
      } else {
        id = String(item.id || item.name || item.model || '').replace(/^models\//, '').trim();
        name = String(item.display_name || item.displayName || item.name || item.id || '').trim();
        context = numOrNull(item.context_length || item.context_window || item.max_context_length || item.inputTokenLimit);
      }
      if (!id || isNonTextModel(id)) return;
      models.push({
        id,
        name: name || id,
        provider: providerId,
        context,
        promptPrice: null,
        completionPrice: null,
        pricePer1M: null,
        free: false
      });
    });
    models.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
    return models;
  }

  function normalizeModelsPayload(meta, payload) {
    if (!meta) return [];
    if (meta.id === 'openrouter') return normalizeOpenRouterModels(payload);
    if (meta.id === 'pollinations') return normalizePollinationsModels(payload);
    if (meta.id === 'gemini') return normalizeGeminiModels(payload);
    return normalizeGenericModels(payload, meta.id);
  }

  function getCurrentAiSettings() {
    if (state.ctx && typeof state.ctx.getSettings === 'function') {
      try {
        const all = state.ctx.getSettings();
        if (all && all.ai && typeof all.ai === 'object') return all.ai;
      } catch (_) { /* sin ajustes */ }
    }
    return null;
  }

  /** Config efectiva para listar modelos (no exige que sea el proveedor activo). */
  function resolveProviderConfig(providerId, config) {
    const meta = providerMeta(providerId);
    const src = config && typeof config === 'object' ? config : {};
    const srcProvider = src.provider ? normalizeProviderId(src.provider) : '';
    const srcMatches = srcProvider ? srcProvider === meta.id : true;
    const current = getCurrentAiSettings();
    const sameCurrent = !!(current && normalizeProviderId(current.provider) === meta.id);
    const pick = function (key) {
      if (srcMatches && src[key] != null && src[key] !== '') return src[key];
      if (sameCurrent && current[key] != null) return current[key];
      return '';
    };
    return normalizeProviderConfig({
      provider: meta.id,
      baseUrl: pick('baseUrl'),
      apiKey: pick('apiKey'),
      model: pick('model'),
      temperature: pick('temperature'),
      maxTokens: pick('maxTokens')
    });
  }

  function listModelsMissing(cfg, meta) {
    const out = [];
    if (!cfg.baseUrl) out.push('la URL base');
    const publicCatalog = meta.id === 'openrouter' || meta.id === 'pollinations';
    if (!publicCatalog && !meta.noKey && !cfg.apiKey) out.push('la clave de API');
    return out;
  }

  function modelsRequestFor(meta, cfg) {
    const base = normalizeBaseUrl(meta.id, cfg.baseUrl);
    const headers = {};
    let url = '';
    if (meta.id === 'openrouter') {
      url = 'https://openrouter.ai/api/v1/models';
    } else if (meta.id === 'pollinations') {
      url = 'https://text.pollinations.ai/models';
    } else if (meta.id === 'gemini') {
      url = base + '/models?key=' + encodeURIComponent(cfg.apiKey || '');
    } else if (meta.id === 'anthropic') {
      url = anthropicUrl(base).replace(/\/v1\/messages$/i, '/v1/models');
      headers['x-api-key'] = cfg.apiKey || '';
      headers['anthropic-version'] = ANTHROPIC_VERSION;
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else if (meta.id === 'ollama') {
      url = base.replace(/\/v1$/i, '') + '/api/tags';
    } else {
      url = base + '/models';
      if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
    }
    return { url, headers };
  }

  function modelsNote(meta) {
    if (!meta) return '';
    if (meta.id === 'openrouter') return 'Catálogo público de OpenRouter: gratis primero y luego el precio por 1M de tokens. Cambia a menudo.';
    if (meta.id === 'pollinations') return 'Modelos gratuitos sin clave de Pollinations (servicio público con límites).';
    if (meta.id === 'ollama') return 'Modelos instalados en tu Ollama local (gratis).';
    return 'Lista del proveedor; el precio depende de tu cuenta (consulta su web).';
  }

  function modelsHttpError(status, meta) {
    const label = meta && meta.label ? meta.label : 'el proveedor';
    const keyHint = meta && meta.keyUrl ? ' Consigue o revisa la clave en ' + meta.keyUrl + '.' : '';
    if (status === 401 || status === 403) return 'Clave de API inválida o sin permisos para listar los modelos de ' + label + '.' + keyHint;
    if (status === 404) return 'El proveedor no expone el listado de modelos en esa URL. Escribe el modelo a mano.';
    if (status === 429) return 'Límite de peticiones al consultar modelos (HTTP 429). Espera un momento.';
    if (status >= 500) return 'El proveedor está fallando al listar modelos (HTTP ' + status + '). Reintenta más tarde.';
    return 'No se pudieron listar los modelos de ' + label + ' (HTTP ' + status + ').';
  }

  /**
   * Lista modelos de un proveedor con caché de 10 min.
   * @param {string} providerId id del catálogo
   * @param {object} [config] configuración ai (o campos sueltos del proveedor)
   * @param {object} [opts] {force, fetchImpl, timeoutMs} (los dos últimos, solo tests)
   * @returns {Promise<{ok, models, source, cached, error, note}>}
   */
  async function listModels(providerId, config, opts) {
    const safeOpts = opts && typeof opts === 'object' ? opts : {};
    let meta = providerMeta(providerId);
    try {
      if (meta.id === 'none') {
        return { ok: true, models: [], source: 'local', cached: false, error: null, note: 'El motor local no usa modelos externos.' };
      }
      const cfg = resolveProviderConfig(meta.id, config);
      const missing = listModelsMissing(cfg, meta);
      if (missing.length) {
        return {
          ok: false, models: [], source: meta.id, cached: false,
          error: 'Falta configurar ' + joinSpanish(missing) + ' en Ajustes → IA para listar modelos.',
          note: modelsNote(meta)
        };
      }
      const cacheKey = meta.id + '|' + cfg.baseUrl;
      const hit = MODEL_CACHE[cacheKey];
      if (!safeOpts.force && hit && (Date.now() - hit.at) < MODEL_CACHE_MS) {
        return Object.assign({}, hit.value, { cached: true });
      }
      const fetchFn = safeOpts.fetchImpl || (typeof fetch === 'function' ? fetch : null);
      if (!fetchFn) {
        return { ok: false, models: [], source: meta.id, cached: false, error: 'Este navegador no permite peticiones fetch.', note: modelsNote(meta) };
      }
      const req = modelsRequestFor(meta, cfg);
      if (!req.url) {
        return { ok: false, models: [], source: meta.id, cached: false, error: 'Falta la URL base del proveedor.', note: modelsNote(meta) };
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeoutMs = numOrNull(safeOpts.timeoutMs) != null ? Math.max(100, safeOpts.timeoutMs) : MODELS_TIMEOUT_MS;
      let timedOut = false;
      const timer = controller ? setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (_) { /* ignorar */ }
      }, timeoutMs) : null;
      try {
        const res = await fetchFn(req.url, {
          method: 'GET',
          headers: req.headers,
          signal: controller ? controller.signal : undefined
        });
        const status = res && typeof res.status === 'number' ? res.status : 0;
        let raw = '';
        try { raw = typeof res.text === 'function' ? await res.text() : ''; } catch (_) { raw = ''; }
        if (!res || res.ok !== true) {
          return { ok: false, models: [], source: meta.id, cached: false, error: modelsHttpError(status, meta), note: modelsNote(meta) };
        }
        let payload = null;
        try { payload = JSON.parse(raw); } catch (_) { payload = null; }
        const models = normalizeModelsPayload(meta, payload);
        if (!models.length) {
          return { ok: false, models: [], source: meta.id, cached: false, error: 'El proveedor no devolvió modelos utilizables. Escribe el modelo a mano.', note: modelsNote(meta) };
        }
        const value = { ok: true, models, source: meta.id, cached: false, error: null, note: modelsNote(meta) };
        MODEL_CACHE[cacheKey] = { at: Date.now(), value };
        return value;
      } catch (err) {
        if (timedOut) {
          return { ok: false, models: [], source: meta.id, cached: false, error: 'El proveedor no respondió al listar modelos (timeout de ' + Math.round(timeoutMs / 1000) + ' s).', note: modelsNote(meta) };
        }
        return {
          ok: false, models: [], source: meta.id, cached: false,
          error: 'No se pudo consultar el catálogo de ' + meta.label + ' (red o CORS).' +
            (meta.corsHint ? ' ' + meta.corsHint : '') + ' Puedes escribir el modelo a mano.',
          note: modelsNote(meta)
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      return {
        ok: false, models: [], source: meta ? meta.id : String(providerId || ''), cached: false,
        error: 'Error inesperado al listar modelos: ' + String((err && err.message) || err),
        note: ''
      };
    }
  }

  /** Primer modelo gratuito del catálogo OpenRouter (para auto-fallback). */
  async function findOpenRouterFallback(cfg, opts) {
    try {
      const res = await listModels('openrouter', cfg, {
        fetchImpl: opts && opts.fetchImpl,
        timeoutMs: opts && opts.timeoutMs
      });
      if (!res || !res.ok || !Array.isArray(res.models)) return '';
      const current = String((cfg && cfg.model) || '');
      const pick = res.models.filter(function (m) { return m && m.id && m.id !== current && m.free; })[0] ||
        res.models.filter(function (m) { return m && m.id && m.id !== current; })[0];
      return pick ? String(pick.id) : '';
    } catch (_) {
      return '';
    }
  }

  /* ============================================================
   * Contexto de datos de la app (defensivo)
   * ============================================================ */
  function safeSymbol() {
    try {
      if (state.ctx && typeof state.ctx.getSymbol === 'function') {
        const s = state.ctx.getSymbol();
        if (s) return normSymbol(s);
      }
    } catch (_) { /* sin símbolo */ }
    return normSymbol(null);
  }

  function safeSymbolId() {
    try {
      if (state.ctx && typeof state.ctx.getSymbolId === 'function') return String(state.ctx.getSymbolId() || '');
    } catch (_) { /* ignore */ }
    return safeSymbol().id;
  }

  function safeInterval() {
    try {
      if (state.ctx && typeof state.ctx.getInterval === 'function') {
        return String(state.ctx.getInterval() || '1h');
      }
    } catch (_) { /* ignore */ }
    return '1h';
  }

  function safeCandles() {
    try {
      if (state.ctx && typeof state.ctx.getCandles === 'function') {
        const c = state.ctx.getCandles();
        if (Array.isArray(c)) return c;
      }
    } catch (_) { /* ignore */ }
    return [];
  }

  function portfolioSnapshot() {
    try {
      if (IV.Portfolio && typeof IV.Portfolio.positions === 'function') {
        const positions = IV.Portfolio.positions() || [];
        if (Array.isArray(positions) && positions.length) {
          return { currency: 'USD', positions };
        }
      }
    } catch (_) { /* sin cartera */ }
    return null;
  }

  function cacheFor(symbolId) {
    if (!symbolId || state.cacheSymbolId !== symbolId) return { daily: null, fundamentals: null };
    return { daily: state.dailyAnalysis || null, fundamentals: state.fundamentals || null };
  }

  async function gatherMarketData(mode, symbol, candles, base) {
    const out = {
      analysis: (base && base.analysis) || analyzeCandles(candles),
      daily: (base && base.daily) || null,
      fundamentals: (base && base.fundamentals) || null
    };
    if (!IV.Market || !symbol || !symbol.id) return out;
    if ((mode === 'technical' || mode === 'full') && !out.daily && typeof IV.Market.candles === 'function') {
      try {
        out.daily = analyzeCandles(candlesFrom(await IV.Market.candles(symbol.id, '1d', { limit: 400 })));
      } catch (_) { out.daily = null; }
    }
    if ((mode === 'fundamental' || mode === 'full') && !out.fundamentals && typeof IV.Market.fundamentals === 'function') {
      try {
        const f = await IV.Market.fundamentals(symbol.id);
        out.fundamentals = f && typeof f === 'object' ? f : null;
      } catch (_) { out.fundamentals = null; }
    }
    return out;
  }

  /* ============================================================
   * UI: helpers
   * ============================================================ */
  function mk(tag, props) {
    if (!U || typeof U.el !== 'function') return null;
    return U.el.apply(null, [tag, props].concat(Array.prototype.slice.call(arguments, 2)));
  }

  function injectStyle() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    try {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      const parent = document.head || document.documentElement || document.body;
      if (parent) parent.appendChild(style);
    } catch (_) { /* sin estilos: la pestaña sigue funcionando */ }
  }

  function toast(message, type) {
    try {
      if (state.ctx && typeof state.ctx.toast === 'function') return state.ctx.toast(message, type);
      if (U && typeof U.toast === 'function') return U.toast(message, type);
    } catch (_) { /* ignore */ }
    return null;
  }

  function mdToHtml(text) {
    if (!text) return '';
    if (U && typeof U.md === 'function') {
      try { return U.md(text); } catch (_) { /* fallback */ }
    }
    const esc = function (s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    return '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }

  function nearBottom(node) {
    if (!node) return true;
    try { return node.scrollHeight - node.scrollTop - node.clientHeight < 90; } catch (_) { return true; }
  }

  function cancelRenderTimer() {
    if (state.renderTimer) {
      clearTimeout(state.renderTimer);
      state.renderTimer = null;
    }
  }

  /** Normaliza el id de una sub-pestaña (acepta el alias antiguo «summary»). */
  function normalizeTabId(name) {
    let id = String(name == null ? '' : name).trim();
    if (TAB_ALIASES[id]) id = TAB_ALIASES[id];
    return AI_TAB_IDS.indexOf(id) >= 0 ? id : 'chat';
  }

  /** Pestaña interna activa (siempre un id válido). */
  function activeTabId() {
    return normalizeTabId(state.aiTab);
  }

  /** Clave de salida de la pestaña activa ('' en Chat). */
  function activeOutputKey() {
    return TAB_OUTPUT[activeTabId()] || '';
  }

  function getOutput(key) {
    return (state.outputs && state.outputs[key]) || '';
  }

  function emptyOutputs() {
    const out = {};
    OUTPUT_KEYS.forEach(function (k) { out[k] = ''; });
    return out;
  }

  /** Guarda el markdown de una pestaña y lo pinta solo si está activa. */
  function setOutput(key, markdown) {
    if (!state.outputs) state.outputs = emptyOutputs();
    state.outputs[key] = String(markdown == null ? '' : markdown);
    if (activeOutputKey() === key) renderMarkdown(false);
  }

  function appendOutput(key, piece) {
    if (!state.outputs) state.outputs = emptyOutputs();
    state.outputs[key] = (state.outputs[key] || '') + String(piece == null ? '' : piece);
    if (activeOutputKey() === key) scheduleRender();
  }

  function clearOutputKey(key) {
    cancelRenderTimer();
    if (!state.outputs) state.outputs = emptyOutputs();
    state.outputs[key] = '';
    if (activeOutputKey() === key) renderMarkdown(false);
  }

  function clearAllOutputs() {
    cancelRenderTimer();
    state.outputs = emptyOutputs();
    if (state.mounted) renderMarkdown(false);
  }

  /** Pinta la salida de la pestaña activa. `follow` autoscrollea si ya estaba abajo. */
  function renderMarkdown(follow) {
    const refs = state.refs || {};
    if (!refs.out) return;
    const key = activeOutputKey();
    const stick = follow === true && nearBottom(refs.out);
    try {
      refs.out.innerHTML = mdToHtml(key ? getOutput(key) : '');
      if (stick) refs.out.scrollTop = refs.out.scrollHeight;
    } catch (_) { /* ignore */ }
    syncOutputState();
  }

  function scheduleRender() {
    if (state.renderTimer) return;
    state.renderTimer = setTimeout(function () {
      state.renderTimer = null;
      renderMarkdown(true);
    }, 90);
  }

  function flushRender() {
    cancelRenderTimer();
    renderMarkdown(true);
  }

  /**
   * Fin de generación: deja la salida activa al principio (se lee desde arriba).
   * Si terminó en otra pestaña, solo sincroniza su estado.
   */
  function finishOutput(key) {
    cancelRenderTimer();
    if (!key || activeOutputKey() === key) {
      renderMarkdown(false);
      const out = state.refs && state.refs.out;
      if (out) { try { out.scrollTop = 0; } catch (_) { /* ignore */ } }
    } else {
      syncOutputState();
    }
  }

  /** Sincroniza título, placeholder y estado vacío de la salida activa. */
  function syncOutputState() {
    const refs = state.refs || {};
    const key = activeOutputKey();
    const text = key ? getOutput(key) : '';
    const empty = !text;
    if (refs.outCard) refs.outCard.classList.toggle('ai-out-empty', empty);
    if (refs.outEmpty) {
      refs.outEmpty.textContent = key ? (OUTPUT_PLACEHOLDER[key] || '') : '';
      refs.outEmpty.classList.toggle('hidden', !empty);
    }
    if (refs.outTitle) refs.outTitle.textContent = key ? (OUTPUT_TITLE[key] || 'Salida') : 'Salida del análisis';
    if (refs.btnCopy) refs.btnCopy.disabled = empty;
  }

  /**
   * Cambia de sub-pestaña: Chat, Resumen, Técnico, Fundamental o Cartera.
   * Mueve la tarjeta de salida a la pestaña correspondiente y pinta su markdown.
   */
  function setAiTab(name) {
    const id = normalizeTabId(name);
    state.aiTab = id;
    if (!state.mounted) return id;
    if (state.chatFocus) setChatFocus(false);
    if (state.outputFocus) setOutputFocus(false);
    const refs = state.refs || {};
    if (refs.tabBtns) {
      AI_TAB_IDS.forEach(function (tabId) {
        const btn = refs.tabBtns[tabId];
        if (!btn) return;
        const on = tabId === id;
        try { btn.classList.toggle('active', on); btn.setAttribute('aria-selected', on ? 'true' : 'false'); } catch (_) { /* ignore */ }
      });
    }
    if (refs.panels) {
      AI_TAB_IDS.forEach(function (tabId) {
        const panel = refs.panels[tabId];
        if (panel) panel.classList.toggle('active', tabId === id);
      });
    }
    const key = TAB_OUTPUT[id];
    if (key && refs.outCard && refs.outHosts && refs.outHosts[id]) {
      try { refs.outHosts[id].appendChild(refs.outCard); } catch (_) { /* ignore */ }
    }
    if (id === 'chat') {
      scrollChat();
    } else {
      syncOutputState();
      renderMarkdown(false);
    }
    return id;
  }

  function setBusy(busy) {
    state.busy = !!busy;
    const refs = state.refs || {};
    if (refs.btnStop) refs.btnStop.classList.toggle('hidden', !state.busy);
    if (refs.send) refs.send.disabled = state.busy;
    if (refs.tabActions) {
      refs.tabActions.forEach(function (b) {
        if (b) b.disabled = state.busy;
      });
    }
    if (refs.root) refs.root.classList.toggle('ai-busy', state.busy);
  }

  function scrollChat() {
    const log = state.refs && state.refs.chatLog;
    if (!log) return;
    try { log.scrollTop = log.scrollHeight; } catch (_) { /* ignore */ }
  }

  /**
   * Activa/desactiva el modo «chat a pantalla completa» de la pestaña:
   * oculta tarjetas, informe, recomendación y aviso para que el chat crezca.
   */
  function setChatFocus(focus) {
    const refs = state.refs || {};
    if (focus && state.aiTab !== 'chat') setAiTab('chat');
    if (focus && state.outputFocus) setOutputFocus(false);
    state.chatFocus = !!focus;
    if (refs.root) refs.root.classList.toggle('ai-chat-focus', state.chatFocus);
    if (refs.btnExpand) {
      try {
        refs.btnExpand.setAttribute('aria-pressed', state.chatFocus ? 'true' : 'false');
        refs.btnExpand.title = state.chatFocus ? 'Restaurar la pestaña (Esc)' : 'Ampliar el chat (Esc para restaurar)';
        refs.btnExpand.textContent = state.chatFocus ? '⤡ Restaurar' : '⤢ Ampliar';
      } catch (_) { /* ignore */ }
    }
    if (state.chatFocus) scrollChat();
    return state.chatFocus;
  }

  function toggleChatFocus() {
    return setChatFocus(!state.chatFocus);
  }

  /**
   * Activa/desactiva el modo «informe a pantalla completa» (SPEC §35):
   * oculta estado, pestañas, tarjetas y chat; la salida llena el panel.
   * Es exclusivo con ai-chat-focus.
   */
  function setOutputFocus(focus) {
    const refs = state.refs || {};
    const on = !!focus;
    if (on) {
      if (state.aiTab === 'chat') setAiTab('resumen');
      if (state.chatFocus) setChatFocus(false);
    }
    state.outputFocus = on;
    if (refs.root) refs.root.classList.toggle('ai-output-focus', state.outputFocus);
    if (refs.btnOutputExpand) {
      try {
        refs.btnOutputExpand.setAttribute('aria-pressed', state.outputFocus ? 'true' : 'false');
        refs.btnOutputExpand.title = state.outputFocus ? 'Restaurar la pestaña (Esc)' : 'Ampliar el informe (Esc para restaurar)';
        refs.btnOutputExpand.textContent = state.outputFocus ? '⤡ Restaurar' : '⤢ Ampliar';
      } catch (_) { /* ignore */ }
    }
    if (state.outputFocus) {
      renderMarkdown(false);
      const out = refs.out;
      if (out) { try { out.scrollTop = 0; } catch (_) { /* ignore */ } }
    }
    return state.outputFocus;
  }

  function toggleOutputFocus() {
    return setOutputFocus(!state.outputFocus);
  }

  function onDocKeydown(e) {
    if (!e || e.key !== 'Escape') return;
    if (state.chatFocus) { setChatFocus(false); return; }
    if (state.outputFocus) setOutputFocus(false);
  }

  /** Escucha Esc en document (burbuja); un modal abierto detiene la propagación. */
  function bindEscKey() {
    const target = (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function')
      ? document
      : ((typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') ? window : null);
    if (!target) return;
    state.keyTarget = target;
    target.addEventListener('keydown', onDocKeydown);
  }

  function unbindEscKey() {
    const target = state.keyTarget;
    state.keyTarget = null;
    if (target && typeof target.removeEventListener === 'function') {
      target.removeEventListener('keydown', onDocKeydown);
    }
  }

  /* ============================================================
   * UI: cabecera, tarjetas, chat
   * ============================================================ */
  function refreshStatus() {
    if (!state.mounted) return;
    const refs = state.refs || {};
    if (!refs.statusDot || !refs.statusText) return;
    const cfg = getAIConfig();
    const meta = providerMeta(cfg.provider);
    refs.statusDot.className = 'ai-dot';
    refreshRecommendation(cfg);
    if (cfg.provider === 'none') {
      refs.statusDot.classList.add('ai-dot-local');
      refs.statusText.textContent = meta.label;
      if (refs.hint) refs.hint.classList.add('hidden');
      return;
    }
    if (!providerReady(cfg)) {
      const missing = missingConfig(cfg);
      refs.statusDot.classList.add('ai-dot-warn');
      refs.statusText.textContent = meta.label + ' · falta configuración';
      if (refs.hint) {
        refs.hint.textContent = 'Falta ' + joinSpanish(missing) +
          ': se usa el motor local. Configúralo en Ajustes → IA.';
        refs.hint.classList.remove('hidden');
      }
      return;
    }
    refs.statusDot.classList.add('ai-dot-online');
    refs.statusText.textContent = 'IA conectada: ' + meta.label + (cfg.model ? ' · ' + cfg.model : '');
    if (refs.hint) refs.hint.classList.add('hidden');
  }

  /** Muestra la recomendación de opciones gratuitas solo con proveedor «none». */
  function refreshRecommendation(cfg) {
    const refs = state.refs || {};
    if (!refs.reco) return;
    refs.reco.classList.toggle('hidden', !cfg || cfg.provider !== 'none');
  }

  function renderCards(analysis) {
    const refs = state.refs || {};
    const host = refs.cards;
    if (!host || !U || typeof U.clear !== 'function') return;
    U.clear(host);
    const cards = buildCards(analysis);
    if (!cards.length) {
      host.appendChild(mk('div', {
        class: 'ai-empty',
        text: 'Cargando datos del gráfico… Si el símbolo no tiene velas, el análisis técnico no estará disponible.'
      }));
      return;
    }
    cards.forEach(function (c) {
      host.appendChild(mk('div', { class: 'ai-card ai-tone-' + (c.tone || 'flat'), dataset: { key: c.key } },
        mk('div', { class: 'ai-card-label', text: c.label }),
        mk('div', { class: 'ai-card-value', text: c.value }),
        mk('div', { class: 'ai-card-hint', text: c.hint || '' })
      ));
    });
  }

  function refreshPortfolioButton() {
    if (!state.mounted) return;
    const refs = state.refs || {};
    if (!refs.btnPortfolio) return;
    const snap = portfolioSnapshot();
    const has = !!(snap && snap.positions && snap.positions.length);
    refs.btnPortfolio.title = has ? 'Analizar la cartera con la IA' : 'Añade posiciones en la pestaña Cartera';
  }

  function refreshCards() {
    if (!state.mounted) return;
    const symbol = safeSymbol();
    if (state.cacheSymbolId !== symbol.id) {
      state.cacheSymbolId = symbol.id;
      state.dailyAnalysis = null;
      state.fundamentals = null;
      state.portfolioData = null;
    }
    const candles = safeCandles();
    state.candles = candles;
    state.analysis = analyzeCandles(candles);
    renderCards(state.analysis);
    refreshPortfolioButton();
  }

  function scheduleCardsRefresh() {
    if (state.cardsTimer) clearTimeout(state.cardsTimer);
    state.cardsTimer = setTimeout(function () {
      state.cardsTimer = null;
      refreshCards();
    }, 120);
  }

  function openSettings() {
    try {
      if (state.ctx && typeof state.ctx.openTab === 'function') {
        state.ctx.openTab('settings');
        return;
      }
    } catch (_) { /* ignore */ }
    toast('Abre la pestaña Ajustes → IA para configurar el proveedor.', 'info');
  }

  /* ============================================================
   * Chat (historial en memoria, máx 12 mensajes)
   * ============================================================ */
  function rememberMessage(role, content) {
    state.chatHistory.push({ role, content: String(content == null ? '' : content) });
    while (state.chatHistory.length > MAX_CHAT) state.chatHistory.shift();
  }

  function appendChatBubble(role, content) {
    const refs = state.refs || {};
    const log = refs.chatLog;
    if (!log) return null;
    const isUser = role === 'user';
    const node = mk('div', { class: 'ai-msg ' + (isUser ? 'ai-msg-user' : 'ai-msg-bot') });
    if (!node) return null;
    if (isUser) node.textContent = String(content == null ? '' : content);
    else node.innerHTML = mdToHtml(String(content == null ? '' : content));
    log.appendChild(node);
    while (log.children.length > MAX_CHAT_DOM) log.removeChild(log.firstChild);
    scrollChat();
    return node;
  }

  function buildChatData() {
    const symbol = safeSymbol();
    const candles = safeCandles();
    const cached = cacheFor(symbol.id);
    const rawPortfolio = portfolioSnapshot();
    return {
      symbol,
      interval: safeInterval(),
      candles,
      analysis: analyzeCandles(candles),
      daily: cached.daily,
      fundamentals: cached.fundamentals,
      portfolio: rawPortfolio ? analyzePortfolio(rawPortfolio, null, candles, symbol.id) : null
    };
  }

  async function sendChat() {
    if (!state.mounted) return;
    if (state.busy) {
      toast('Espera a que termine la generación actual.', 'warn');
      return;
    }
    const refs = state.refs || {};
    const input = refs.input;
    const text = input ? String(input.value || '').trim() : '';
    if (!text) {
      if (input) input.focus();
      return;
    }
    if (input) input.value = '';
    appendChatBubble('user', text);
    rememberMessage('user', text);

    const cfg = getAIConfig();
    const data = buildChatData();

    if (cfg.provider === 'none' || !providerReady(cfg)) {
      const answer = localAnswer(text, data);
      appendChatBubble('assistant', answer);
      rememberMessage('assistant', answer);
      if (cfg.provider !== 'none' && !providerReady(cfg)) {
        toast('IA sin configurar del todo: respuesta del motor local. Revisa Ajustes → IA.', 'info');
      }
      return;
    }

    setBusy(true);
    const bubble = appendChatBubble('assistant', '');
    if (bubble) bubble.innerHTML = THINKING_HTML;
    let acc = '';
    const controller = new AbortController();
    state.abortCtl = controller;
    try {
      const context = buildContextJSON(data);
      const history = state.chatHistory.slice(0, -1).slice(-8).map(function (m) {
        return { role: m.role, content: m.content };
      });
      history.push({
        role: 'user',
        content: 'Contexto actual del símbolo (JSON):\n' + context + '\n\nPregunta del usuario: ' + text
      });
      await requestLLM({
        config: cfg,
        system: CHAT_SYSTEM_PROMPT,
        messages: history,
        controller,
        onDelta: function (piece) {
          acc += piece;
          if (bubble) bubble.innerHTML = mdToHtml(acc);
          scrollChat();
        }
      });
      if (bubble && !acc) bubble.innerHTML = mdToHtml('_El modelo no devolvió contenido._');
      rememberMessage('assistant', acc);
    } catch (err) {
      if (err && err.ivKind === 'abort') {
        if (bubble) bubble.innerHTML = mdToHtml(acc || '_Generación detenida._');
        if (acc) rememberMessage('assistant', acc);
      } else {
        const local = localAnswer(text, data);
        if (bubble) {
          bubble.innerHTML = mdToHtml(llmErrorMarkdown(err) + '\n\n---\n\n**Respuesta del motor local:**\n\n' + local);
        }
        rememberMessage('assistant', llmErrorMarkdown(err) + '\n\n**Respuesta local:** ' + local);
        toast('La IA no respondió: respuesta del motor local.', 'warn');
      }
    } finally {
      state.abortCtl = null;
      setBusy(false);
      scrollChat();
    }
  }

  function onInputKey(e) {
    if (!e) return;
    const sends = e.key === 'Enter' && !e.shiftKey;
    if (!sends) return;
    e.preventDefault();
    sendChat();
  }

  /* ============================================================
   * Generación de informes
   * ============================================================ */
  async function buildLocalReport(mode, data) {
    const symbol = (data && data.symbol) || safeSymbol();
    const candles = data && Array.isArray(data.candles) ? data.candles : [];
    const cached = cacheFor(symbol.id);
    const gathered = await gatherMarketData(mode, symbol, candles, {
      analysis: analyzeCandles(candles),
      daily: cached.daily,
      fundamentals: cached.fundamentals
    });
    const report = await buildReport({
      mode,
      symbol,
      interval: (data && data.interval) || safeInterval(),
      candles,
      analysis: gathered.analysis,
      dailyAnalysis: gathered.daily,
      fundamentals: gathered.fundamentals,
      portfolio: data && data.portfolio ? data.portfolio : portfolioSnapshot(),
      fetchDaily: false,
      fetchFundamentals: false
    });
    if (state.mounted) {
      if (report.analysis) state.analysis = report.analysis;
      if (report.dailyAnalysis) state.dailyAnalysis = report.dailyAnalysis;
      if (report.fundamentals) state.fundamentals = report.fundamentals;
      if (report.portfolio) state.portfolioData = report.portfolio;
      state.cacheSymbolId = symbol.id;
      renderCards(state.analysis);
    }
    return report;
  }

  async function streamLLMReport(mode, data) {
    const symbol = data.symbol || safeSymbol();
    const cached = cacheFor(symbol.id);
    const ctxData = {
      symbol,
      interval: data.interval || safeInterval(),
      candles: Array.isArray(data.candles) ? data.candles : [],
      analysis: analyzeCandles(data.candles),
      daily: cached.daily,
      fundamentals: cached.fundamentals,
      portfolio: portfolioSnapshot()
    };
    const gathered = await gatherMarketData(mode, symbol, ctxData.candles, {
      analysis: ctxData.analysis,
      daily: ctxData.daily,
      fundamentals: ctxData.fundamentals
    });
    ctxData.analysis = gathered.analysis;
    ctxData.daily = gathered.daily;
    ctxData.fundamentals = gathered.fundamentals;
    if (state.mounted) {
      if (gathered.daily) state.dailyAnalysis = gathered.daily;
      if (gathered.fundamentals) state.fundamentals = gathered.fundamentals;
      state.cacheSymbolId = symbol.id;
    }
    const context = buildContextJSON(ctxData);
    const instruction = MODE_INSTRUCTIONS[mode] || MODE_INSTRUCTIONS.technical;
    const messages = [{
      role: 'user',
      content: 'Contexto actual del símbolo (JSON):\n' + context + '\n\n' + instruction
    }];
    const key = mode;
    const controller = new AbortController();
    state.abortCtl = controller;
    /* El spinner de runReport sigue visible hasta el primer token. El texto se
       guarda SIEMPRE en su salida y solo se pinta si su pestaña está activa. */
    await requestLLM({
      config: data.cfg,
      system: SYSTEM_PROMPT,
      messages,
      controller,
      onDelta: function (piece) {
        appendOutput(key, piece);
      }
    });
    if (activeOutputKey() === key) flushRender();
    if (state.mounted && state.analysis) renderCards(state.analysis);
  }

  async function runReport(mode) {
    if (!state.mounted) return null;
    mode = normalizeMode(mode);
    if (state.busy) {
      toast('Espera a que termine el análisis actual.', 'warn');
      return null;
    }
    const key = mode;
    const tabId = OUTPUT_TAB[key] || 'resumen';
    setAiTab(tabId);
    /* SPEC §35: al generar el informe completo desde Resumen, ampliarlo para leerlo. */
    if (mode === 'full') setOutputFocus(true);
    const symbol = safeSymbol();
    const interval = safeInterval();
    const candles = safeCandles();
    const portfolio = portfolioSnapshot();

    if (mode === 'portfolio' && (!portfolio || !portfolio.positions || !portfolio.positions.length)) {
      setOutput(key, EMPTY_PORTFOLIO_MD);
      finishOutput(key);
      return null;
    }

    setBusy(true);
    cancelRenderTimer();
    setOutput(key, '_⏳ Generando ' + reportTitle(mode).toLowerCase() + '…_');
    finishOutput(key);

    const cfg = getAIConfig();
    try {
      if (cfg.provider !== 'none' && providerReady(cfg)) {
        try {
          await streamLLMReport(mode, { symbol, interval, candles, cfg });
          finishOutput(key);
        } catch (err) {
          if (err && err.ivKind === 'abort') {
            setOutput(key, getOutput(key) + '\n\n_Generación detenida por el usuario._');
            finishOutput(key);
          } else {
            setOutput(key, llmErrorMarkdown(err));
            finishOutput(key);
            toast('La IA no respondió; se muestra el informe del motor local.', 'warn');
            const report = await buildLocalReport(mode, { symbol, interval, candles, portfolio });
            setOutput(key, getOutput(key) + '\n\n---\n\n' + report.markdown);
            finishOutput(key);
          }
        }
      } else {
        if (cfg.provider !== 'none' && !providerReady(cfg)) {
          toast('IA sin configurar del todo: informe del motor local. Revisa Ajustes → IA.', 'info');
        }
        const report = await buildLocalReport(mode, { symbol, interval, candles, portfolio });
        setOutput(key, report.markdown);
        finishOutput(key);
      }
    } catch (err) {
      setOutput(key, '**No se pudo generar el informe.**\n\n' + llmErrorMarkdown(err));
      finishOutput(key);
      toast('Error al generar el informe.', 'error');
    } finally {
      state.abortCtl = null;
      setBusy(false);
    }
    return null;
  }

  /* ============================================================
   * Acciones de la barra de salida
   * ============================================================ */
  function copyOutput() {
    const key = activeOutputKey();
    const text = key ? getOutput(key) : '';
    if (!key || !text) {
      toast('Esta pestaña no tiene una salida que copiar todavía.', 'warn');
      return;
    }
    const task = (U && typeof U.copyText === 'function')
      ? U.copyText(text)
      : Promise.resolve(false);
    Promise.resolve(task).then(function (ok) {
      toast(ok ? 'Salida copiada al portapapeles.' : 'No se pudo copiar automáticamente.', ok ? 'success' : 'warn');
    }, function () {
      toast('No se pudo copiar automáticamente.', 'warn');
    });
  }

  function stopGeneration() {
    if (state.abortCtl) {
      try { state.abortCtl.abort(); } catch (_) { /* ignore */ }
      toast('Generación detenida.', 'info');
      return;
    }
    toast('No hay ninguna generación en curso.', 'info');
  }

  /* ============================================================
   * Eventos del bus
   * ============================================================ */
  function bindBus() {
    const bus = (state.ctx && state.ctx.bus) || (U && U.bus) || null;
    if (!bus || typeof bus.on !== 'function') return;
    const add = function (evt, fn) {
      const off = bus.on(evt, function () {
        try { fn.apply(null, arguments); } catch (_) { /* nunca romper la app */ }
      });
      if (typeof off === 'function') state.offs.push(off);
    };
    add('app:symbol', function () {
      const symbol = safeSymbol();
      if (state.cacheSymbolId !== symbol.id) {
        state.cacheSymbolId = symbol.id;
        state.dailyAnalysis = null;
        state.fundamentals = null;
        state.portfolioData = null;
      }
      scheduleCardsRefresh();
      refreshPortfolioButton();
      if (!state.busy) {
        clearAllOutputs();
        setOutputFocus(false);
      }
    });
    add('app:settings', function () { refreshStatus(); });
    add('app:quotes', function () { refreshPortfolioButton(); });
    add('portfolio:changed', function () { refreshPortfolioButton(); });
  }

  /* ============================================================
   * Montaje de la pestaña
   * ============================================================ */
  function destroy() {
    if (state.abortCtl) {
      try { state.abortCtl.abort(); } catch (_) { /* ignore */ }
    }
    state.abortCtl = null;
    cancelRenderTimer();
    if (state.cardsTimer) {
      clearTimeout(state.cardsTimer);
      state.cardsTimer = null;
    }
    state.offs.forEach(function (off) { try { off(); } catch (_) { /* ignore */ } });
    state.offs = [];
    unbindEscKey();
    state.chatFocus = false;
    state.outputFocus = false;
    if (state.el && U && typeof U.clear === 'function') {
      try { U.clear(state.el); } catch (_) { /* ignore */ }
    }
    state.mounted = false;
    state.el = null;
    state.ctx = null;
    state.refs = {};
    state.api = null;
    state.chatHistory = [];
    state.outputs = emptyOutputs();
    state.aiTab = 'chat';
    state.candles = [];
    state.analysis = null;
    state.dailyAnalysis = null;
    state.fundamentals = null;
    state.portfolioData = null;
    state.cacheSymbolId = '';
    state.busy = false;
  }

  /**
   * Construye la pestaña "✦ IA" dentro de `el`.
   * @param {HTMLElement} el contenedor (p.ej. #tab-ai)
   * @param {object} ctx contexto de app.js (getSymbol, getCandles, getSettings...)
   * @returns {object|null} API de la instancia montada
   */
  function mount(el, ctx) {
    if (!el || typeof el.appendChild !== 'function') return null;
    if (typeof document === 'undefined') return null;
    if (!U || typeof U.el !== 'function') return null;
    if (state.mounted && state.el === el) {
      refreshStatus();
      refreshCards();
      return state.api;
    }
    destroy();
    injectStyle();

    state.el = el;
    state.ctx = ctx && typeof ctx === 'object' ? ctx : {};
    state.mounted = true;
    state.busy = false;

    try {
      if (typeof U.clear === 'function') U.clear(el);
    } catch (_) { /* ignore */ }

    const refs = { tabBtns: {}, panels: {}, outHosts: {}, tabActions: [] };
    state.refs = refs;

    const root = mk('div', { class: 'ai-root' });
    refs.root = root;

    /* --- Cabecera de estado --- */
    refs.statusDot = mk('span', { class: 'ai-dot ai-dot-local' });
    refs.statusText = mk('span', { class: 'ai-status-text', text: LOCAL_TITLE });
    refs.hint = mk('div', { class: 'ai-hint hidden' });
    const headActions = mk('div', { class: 'ai-row' },
      mk('button', {
        class: 'btn sm ghost',
        attrs: { type: 'button' },
        title: 'Abrir Ajustes → IA',
        on: { click: openSettings }
      }, 'Ajustes'));
    const head = mk('div', { class: 'ai-head' },
      mk('div', { class: 'ai-status' }, refs.statusDot, refs.statusText),
      headActions);
    root.appendChild(head);
    root.appendChild(refs.hint);
    refs.reco = mk('div', { class: 'ai-reco hidden' },
      mk('span', { class: 'ai-reco-text' },
        mk('strong', { text: 'Empieza gratis: ' }),
        'Pollinations (gratis sin clave, 1 respuesta/45 s), OpenRouter (modelos «:free») y Gemini/Groq (nivel gratuito).'),
      mk('button', {
        class: 'btn sm ghost',
        attrs: { type: 'button' },
        title: 'Abrir Ajustes → IA',
        on: { click: openSettings }
      }, 'Ver opciones'));
    root.appendChild(refs.reco);

    /* --- Barra de sub-pestañas (SPEC §33) --- */
    refs.tabBar = mk('div', { class: 'ai-subtabs', attrs: { role: 'tablist', 'aria-label': 'Secciones de la IA' } });
    AI_TABS.forEach(function (tab) {
      const btn = mk('button', {
        class: 'ai-subtab' + (tab.id === 'chat' ? ' active' : ''),
        attrs: {
          type: 'button', role: 'tab', id: 'aiTab-' + tab.id,
          'data-ai-tab': tab.id,
          'aria-selected': tab.id === 'chat' ? 'true' : 'false',
          'aria-controls': 'ai-panel-' + tab.id
        },
        on: { click: function () { setAiTab(tab.id); } }
      }, tab.label);
      refs.tabBtns[tab.id] = btn;
      refs.tabBar.appendChild(btn);
    });
    root.appendChild(refs.tabBar);

    /* --- Tarjeta de salida compartida (se mueve a la pestaña activa) --- */
    refs.outTitle = mk('div', { class: 'card-title', text: 'Salida del análisis' });
    refs.btnStop = mk('button', {
      class: 'btn sm danger hidden',
      attrs: { type: 'button' },
      title: 'Detener la generación',
      on: { click: stopGeneration }
    }, 'Detener');
    refs.btnCopy = mk('button', {
      class: 'btn sm ghost',
      attrs: { type: 'button' },
      title: 'Copiar la salida de esta pestaña en markdown',
      on: { click: copyOutput }
    }, 'Copiar');
    refs.btnOutputExpand = mk('button', {
      class: 'btn sm ghost ai-output-expand',
      attrs: { id: 'aiOutputExpand', type: 'button', 'aria-pressed': 'false' },
      title: 'Ampliar el informe (Esc para restaurar)',
      on: { click: function () { toggleOutputFocus(); } }
    }, '⤢ Ampliar');
    refs.out = mk('div', { class: 'md ai-md', attrs: { 'aria-live': 'polite' } });
    refs.outEmpty = mk('div', { class: 'ai-placeholder small muted' });
    refs.outCard = mk('div', { class: 'card ai-output ai-out-empty' },
      mk('div', { class: 'card-head row between center' },
        refs.outTitle,
        mk('div', { class: 'ai-row' }, refs.btnStop, refs.btnCopy, refs.btnOutputExpand)),
      mk('div', { class: 'card-body' }, refs.outEmpty, refs.out));

    function makePanel(id) {
      const panel = mk('div', {
        class: 'ai-panel' + (id === 'chat' ? ' active' : ''),
        attrs: {
          id: 'ai-panel-' + id, role: 'tabpanel',
          'data-ai-panel': id, 'aria-labelledby': 'aiTab-' + id
        }
      });
      refs.panels[id] = panel;
      return panel;
    }

    function makeOutHost(id) {
      const host = mk('div', { class: 'ai-out-host' });
      refs.outHosts[id] = host;
      return host;
    }

    function tabActionButton(label, mode, kind) {
      const btn = mk('button', {
        class: 'btn ' + (kind || 'sm ghost'),
        attrs: { type: 'button' },
        title: label,
        on: { click: function () { runReport(mode); } }
      }, label);
      if (btn) btn.dataset.mode = mode;
      refs.tabActions.push(btn);
      return btn;
    }

    /* --- Chat --- */
    refs.chatLog = mk('div', { class: 'ai-chat-log scroll', attrs: { role: 'log', 'aria-live': 'polite' } });
    const chatSymbol = safeSymbol();
    const chatSymbolLabel = chatSymbol.label || 'el activo';
    const suggestions = [
      '¿Qué está pasando con ' + chatSymbolLabel + '?',
      'Explícamelo como si empezara',
      '¿Qué riesgo ves?',
      'Resumen en 3 frases'
    ];
    const suggestRow = mk('div', { class: 'ai-suggest' });
    suggestions.forEach(function (q) {
      suggestRow.appendChild(mk('button', {
        class: 'ai-chip',
        attrs: { type: 'button' },
        on: {
          click: function () {
            if (refs.input) refs.input.value = q;
            sendChat();
          }
        }
      }, q));
    });
    refs.input = mk('textarea', {
      class: 'textarea ai-input',
      rows: 2,
      placeholder: 'Pregunta sobre el símbolo…',
      attrs: { 'aria-label': 'Pregunta para la IA' }
    });
    if (refs.input) refs.input.addEventListener('keydown', onInputKey);
    refs.send = mk('button', {
      class: 'btn primary sm',
      attrs: { type: 'button' },
      title: 'Enviar pregunta',
      on: { click: function () { sendChat(); } }
    }, 'Enviar');
    refs.btnExpand = mk('button', {
      class: 'btn sm ghost ai-chat-expand',
      attrs: { id: 'aiChatExpand', type: 'button', 'aria-pressed': 'false' },
      title: 'Ampliar el chat (Esc para restaurar)',
      on: { click: function () { toggleChatFocus(); } }
    }, '⤢ Ampliar');
    const chatCard = mk('div', { class: 'card ai-chat' },
      mk('div', { class: 'card-head row between center' },
        mk('div', { class: 'card-title', text: 'Chat de análisis' }),
        mk('div', { class: 'ai-row' },
          mk('span', { class: 'badge muted small', text: 'motor local' }),
          refs.btnExpand)),
      mk('div', { class: 'card-body ai-chat-body' },
        refs.chatLog,
        suggestRow,
        mk('div', { class: 'ai-input-row' }, refs.input, refs.send),
        mk('div', { class: 'ai-help', text: 'Enter envía · Shift+Enter salto de línea' })));
    const chatPanel = makePanel('chat');
    chatPanel.appendChild(chatCard);
    root.appendChild(chatPanel);

    /* --- Resumen: tarjetas + informe completo --- */
    refs.cards = mk('div', { class: 'ai-cards' });
    const summaryPanel = makePanel('resumen');
    summaryPanel.appendChild(refs.cards);
    summaryPanel.appendChild(mk('div', { class: 'ai-tab-action' },
      tabActionButton('Informe completo', 'full', 'sm primary')));
    summaryPanel.appendChild(makeOutHost('resumen'));
    root.appendChild(summaryPanel);

    /* --- Técnico --- */
    const technicalPanel = makePanel('technical');
    technicalPanel.appendChild(mk('div', { class: 'ai-tab-help', text: TAB_HELP.technical }));
    technicalPanel.appendChild(mk('div', { class: 'ai-tab-action' },
      tabActionButton('Generar informe técnico', 'technical', 'sm primary')));
    technicalPanel.appendChild(makeOutHost('technical'));
    root.appendChild(technicalPanel);

    /* --- Fundamental --- */
    const fundamentalPanel = makePanel('fundamental');
    fundamentalPanel.appendChild(mk('div', { class: 'ai-tab-help', text: TAB_HELP.fundamental }));
    fundamentalPanel.appendChild(mk('div', { class: 'ai-tab-action' },
      tabActionButton('Generar informe fundamental', 'fundamental', 'sm primary')));
    fundamentalPanel.appendChild(makeOutHost('fundamental'));
    root.appendChild(fundamentalPanel);

    /* --- Cartera --- */
    refs.btnPortfolio = tabActionButton('Analizar cartera', 'portfolio', 'sm primary');
    const portfolioPanel = makePanel('portfolio');
    portfolioPanel.appendChild(mk('div', { class: 'ai-tab-help', text: TAB_HELP.portfolio }));
    portfolioPanel.appendChild(mk('div', { class: 'ai-tab-action' }, refs.btnPortfolio));
    portfolioPanel.appendChild(makeOutHost('portfolio'));
    root.appendChild(portfolioPanel);

    /* La salida compartida vive inicialmente en Resumen (oculta hasta cambiar). */
    refs.outHosts.resumen.appendChild(refs.outCard);

    /* --- Aviso siempre visible --- */
    root.appendChild(mk('div', { class: 'ai-disclaimer small' },
      mk('strong', { text: '⚠ Análisis educativo;' }),
      mk('span', { text: ' no es asesoría financiera.' })));

    el.appendChild(root);

    const api = {
      el: root,
      refresh: function () {
        refreshStatus();
        refreshCards();
        refreshPortfolioButton();
      },
      run: function (mode) { return runReport(mode); },
      send: function (text) {
        if (refs.input && text != null) refs.input.value = String(text);
        return sendChat();
      },
      focusChat: setChatFocus,
      setOutputFocus: setOutputFocus,
      setTab: function (name) { return setAiTab(name); },
      destroy: destroy
    };
    state.api = api;

    refreshStatus();
    refreshCards();
    refreshPortfolioButton();
    renderCards(state.analysis);
    clearAllOutputs();
    setAiTab('chat');
    setBusy(false);
    bindBus();
    bindEscKey();

    return api;
  }

  /**
   * Refresca la pestaña montada (estado del proveedor y tarjetas).
   * `app.js` la llama opcionalmente al abrir la pestaña "✦ IA".
   */
  function refresh() {
    if (!state.mounted) return;
    refreshStatus();
    refreshCards();
    refreshPortfolioButton();
  }

  /* ============================================================
   * API pública
   * ============================================================ */
  IV.AI = {
    VERSION: '1.5.0',
    /** Catálogo ordenado de proveedores (gratis/local → pago barato → premium). */
    PROVIDERS: PROVIDERS,
    /** Entrada del catálogo para un id (con alias y fallback). */
    providerMeta: providerMeta,
    /** Prueba mínima de un proveedor: {ok, status, ms, message, model, provider}. */
    probeProvider: probeProvider,
    /** Lista modelos gratis/económicos: {ok, models, source, cached, error, note}. */
    listModels: listModels,
    mount: mount,
    buildReport: buildReport,
    localAnswer: localAnswer,
    refresh: refresh,
    destroy: destroy,
    /* Ganchos de prueba (sin UI ni red): no usar desde app.js */
    _internal: {
      SYSTEM_PROMPT: SYSTEM_PROMPT,
      CHAT_SYSTEM_PROMPT: CHAT_SYSTEM_PROMPT,
      THINKING_HTML: THINKING_HTML,
      setChatFocus: setChatFocus,
      toggleChatFocus: toggleChatFocus,
      setOutputFocus: setOutputFocus,
      toggleOutputFocus: toggleOutputFocus,
      setAiTab: setAiTab,
      activeTabId: activeTabId,
      activeOutputKey: activeOutputKey,
      getOutput: getOutput,
      setOutput: setOutput,
      clearAllOutputs: clearAllOutputs,
      AI_TABS: AI_TABS,
      AI_TAB_IDS: AI_TAB_IDS,
      OUTPUT_KEYS: OUTPUT_KEYS,
      OUTPUT_TAB: OUTPUT_TAB,
      TAB_OUTPUT: TAB_OUTPUT,
      OUTPUT_PLACEHOLDER: OUTPUT_PLACEHOLDER,
      LLM_TIMEOUT_MS: LLM_TIMEOUT_MS,
      PROBE_TIMEOUT_MS: PROBE_TIMEOUT_MS,
      ANTHROPIC_VERSION: ANTHROPIC_VERSION,
      MAX_CHAT: MAX_CHAT,
      PROVIDERS: PROVIDERS,
      providerMeta: providerMeta,
      normalizeProviderId: normalizeProviderId,
      normalizeProviderConfig: normalizeProviderConfig,
      missingConfig: missingConfig,
      joinSpanish: joinSpanish,
      normalizeBaseUrl: normalizeBaseUrl,
      completionsUrl: completionsUrl,
      geminiUrl: geminiUrl,
      geminiProbeUrl: geminiProbeUrl,
      anthropicUrl: anthropicUrl,
      anthropicMessages: anthropicMessages,
      extractOpenAIDelta: extractOpenAIDelta,
      extractGeminiDelta: extractGeminiDelta,
      extractAnthropicDelta: extractAnthropicDelta,
      probeProvider: probeProvider,
      probeRequestSpec: probeRequestSpec,
      probeResponseText: probeResponseText,
      requestLLM: requestLLM,
      listModels: listModels,
      clearModelCache: clearModelCache,
      findOpenRouterFallback: findOpenRouterFallback,
      MODEL_CACHE_MS: MODEL_CACHE_MS,
      MODELS_TIMEOUT_MS: MODELS_TIMEOUT_MS,
      normalizeOpenRouterModels: normalizeOpenRouterModels,
      normalizePollinationsModels: normalizePollinationsModels,
      normalizeModelsOpenRouter: normalizeOpenRouterModels,
      normalizeModelsPollinations: normalizePollinationsModels,
      normalizeModelsGemini: normalizeGeminiModels,
      normalizeModelsGeneric: normalizeGenericModels,
      normalizeGeminiModels: normalizeGeminiModels,
      normalizeGenericModels: normalizeGenericModels,
      normalizeModelsPayload: normalizeModelsPayload,
      resolveProviderConfig: resolveProviderConfig,
      modelsRequestFor: modelsRequestFor,
      modelsNote: modelsNote,
      modelsHttpError: modelsHttpError,
      priceNumber: priceNumber,
      isNonTextModel: isNonTextModel,
      isFreeLimitMessage: isFreeLimitMessage,
      pollinationsUrl: pollinationsUrl,
      llmErrorMarkdown: llmErrorMarkdown,
      buildCards: buildCards,
      buildPlan: buildPlan,
      normLevels: normLevels,
      principalLevels: principalLevels,
      analyzePortfolio: analyzePortfolio,
      buildContextJSON: buildContextJSON,
      buildLocalMarkdown: buildLocalMarkdown,
      normalizeMode: normalizeMode,
      state: state
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
