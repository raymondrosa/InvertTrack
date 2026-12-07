/*!
 * InverTrack · js/market.js
 * Datos de mercado: catálogo curado de símbolos, proveedores (Binance REST+WS,
 * Coinbase Exchange y Advanced, Twelve Data, Finnhub, Alpha Vantage, Yahoo vía
 * proxies CORS, Frankfurter para FX diario, CoinGecko), generador demo
 * determinista, rangos históricos de hasta 12000 velas, caché con TTL,
 * deduplicación de peticiones, suscripciones compartidas y fundamentales
 * fusionados. Expone `IV.Market`. Depende de `js/util.js` (IV.util).
 * Autor: data-dev · 2026-12-03
 *
 * Decisiones / DESVIACIONES documentadas:
 *  - `byId()` con id desconocido devuelve un spec sintético de tipo 'stock'
 *    (símbolo personalizado) para poder pedir datos por Twelve Data/Finnhub/
 *    Alpha Vantage/Yahoo/Coinbase.
 *  - Yahoo no soporta intervalo 4h: se pide 1h y se agrega en bloques de 4;
 *    la ventana se pide con `period1`/`period2` (SPEC §22.1).
 *  - Binance pagina hacia atrás con `endTime` (1000 velas/petición, máx. 14)
 *    para cubrir hasta 12000 velas; si el histórico se agota devuelve lo que hay.
 *  - Twelve Data recorta `outputsize` a 5000; Finnhub/Alpha Vantage recortan a
 *    la ventana/plan que permiten. Frankfurter solo aporta velas diarias (1d).
 *  - Cripto: `cryptoSource` = auto | binance | coinbase (auto: Binance y, si
 *    falla, Coinbase Exchange). Coinbase pagina candles con start/end (~300 por
 *    petición) y agrega 30m/4h/1w desde 15m/1h/1d; sus quotes usan
 *    /ticker + /stats y respetan el mapeo BTCUSDT → BTC-USD con /products.
 *  - Coinbase Advanced para acciones/ETF es "mejor esfuerzo": requiere un proxy
 *    CORS y depende de región/cuenta; si el producto no existe (404/403) se
 *    devuelve un error claro y se sigue con el resto de proveedores/demo.
 *  - Orden auto de acciones/índices/FX: Twelve Data → Finnhub → Alpha Vantage →
 *    Yahoo → Coinbase → (Frankfurter en FX 1d) → demo. Sin clave/proxy se omite.
 *  - La caché y la deduplicación incluyen el `limit` pedido; cuando el proveedor
 *    ya dio todo su histórico (`meta.capped`) se reutiliza la serie sin refetch.
 *  - CoinGecko solo se usa para fundamentales de cripto (su endpoint /ohlc no
 *    cubre los marcos del gráfico); las velas cripto vienen de Binance/Coinbase.
 *  - `candles()` intenta como máximo los proveedores configurados (y hosts de
 *    respaldo de Binance) con un presupuesto total de 16 s; nunca entra en
 *    bucles de reintento y nunca rechaza por histórico corto.
 *  - Extras públicos documentados: `shutdown()` (libera timers/WS/cachés, útil
 *    en tests), `intervalMap` (mapeos de intervalos por proveedor, solo lectura)
 *    y `_internal` (funciones puras de Coinbase y del parser pre/post para
 *    tests/arnés, SPEC §30 y §34).
 *  - `extendedQuote()` (SPEC §34): pre/post mercado de acciones/ETF/índices vía
 *    Yahoo chart 1m `includePrePost=true` a través de proxies CORS, con caché
 *    60 s y parser puro `parseExtendedQuote`; es informativo y nunca lanza.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  /* ============================================================
   * Constantes
   * ============================================================ */
  const DEFAULTS = {
    cryptoHost: 'api.binance.com',
    cryptoSource: 'auto',
    stockProvider: 'auto',
    twelveKey: '',
    finnhubKey: '',
    alphaVantageKey: '',
    coingeckoKey: '',
    corsProxies: ['https://api.allorigins.win/raw?url={url}'],
    demo: true,
    pollSec: 20
  };

  const CACHE_TTL = 45000;        // 45 s para velas/cotizaciones
  const FUND_TTL = 300000;        // 5 min para fundamentales
  const REQ_TIMEOUT = 12000;      // 12 s por petición HTTP
  const PROVIDER_BUDGET = 16000;  // presupuesto total por tanda de proveedores
  const MAX_CONCURRENT = 8;       // peticiones simultáneas máximas
  const MAX_WS_RETRIES = 3;       // reintentos WS (1 s, 2 s, 4 s)
  const WS_DISABLED_MS = 60000;   // pausa antes de volver a intentar WS
  const QUOTE_TTL = 45000;
  const EXTENDED_TTL = 60000;     // 60 s para cotización pre/post mercado (SPEC §34)
  const DEMO_TICK_MS = 1500;
  const YEAR_SEC = 365 * 86400;
  const MAX_LIMIT = 12000;        // máximo de velas por petición (SPEC §22.1)
  const BINANCE_PAGE = 1000;      // máximo de klines por petición de Binance
  const BINANCE_MAX_PAGES = 14;   // tope de paginación hacia atrás (SPEC §22.1)
  const TD_MAX_OUTPUT = 5000;     // outputsize máximo de Twelve Data
  const CRYPTO_SOURCES = ['auto', 'binance', 'coinbase'];
  const COINBASE_API = 'https://api.exchange.coinbase.com';
  const COINBASE_ADV_API = 'https://api.coinbase.com/api/v3/brokerage/market';
  // Granularidades válidas de Coinbase Exchange y factor de agregación por TF.
  const COINBASE_GRAN = { '1m': 60, '5m': 300, '15m': 900, '30m': 900, '1h': 3600, '4h': 3600, '1d': 86400, '1w': 86400 };
  const COINBASE_AGG = { '30m': 2, '4h': 4, '1w': 7 };
  const COINBASE_PAGE = 300;          // ~300 velas por petición (Exchange API)
  const COINBASE_MAX_PAGES = 40;      // tope de paginación (12000 velas fuente)
  const COINBASE_PRODUCTS_TTL = 600000; // 10 min para la lista /products
  const COINBASE_ADV_GRAN = {
    '1m': 'ONE_MINUTE', '5m': 'FIVE_MINUTE', '15m': 'FIFTEEN_MINUTE', '30m': 'THIRTY_MINUTE',
    '1h': 'ONE_HOUR', '4h': 'ONE_HOUR', '1d': 'ONE_DAY', '1w': 'ONE_DAY'
  };
  const COINBASE_ADV_AGG = { '4h': 4, '1w': 7 };
  const COINBASE_ADV_PAGE = 350;      // límite por petición de candles Advanced
  const COINBASE_ADV_MAX_PAGES = 30;

  const TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
  const BINANCE_TF = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '1w' };
  const TD_TF = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day', '1w': '1week' };
  const YAHOO_TF = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '4h': '60m', '1d': '1d', '1w': '1wk' };
  // Ventana máxima que Yahoo deja consultar por intervalo (segundos).
  const YAHOO_MAX_LOOKBACK = {
    '1m': 7 * 86400, '5m': 60 * 86400, '15m': 60 * 86400, '30m': 60 * 86400,
    '1h': 730 * 86400, '4h': 730 * 86400, '1d': 0, '1w': 0
  };
  const FINNHUB_RES = { '1m': '1', '5m': '5', '15m': '15', '30m': '30', '1h': '60', '4h': '60', '1d': 'D', '1w': 'W' };
  const AV_INTRADAY = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '60min', '4h': '60min' };
  const STOCK_PROVIDERS = ['auto', 'twelvedata', 'finnhub', 'alphavantage', 'yahoo', 'coinbase', 'frankfurter', 'demo'];
  const WS_BASES = {
    'api.binance.com': 'wss://stream.binance.com:9443',
    'data-api.binance.vision': 'wss://data-stream.binance.vision',
    'api.binance.us': 'wss://stream.binance.us:9443'
  };

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function toFloat(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
    return isNum(n) ? n : null;
  }
  function firstNum(obj, keys) {
    if (!obj || typeof obj !== 'object') return null;
    for (let i = 0; i < keys.length; i++) {
      const v = toFloat(obj[keys[i]]);
      if (v != null) return v;
    }
    return null;
  }
  function uniq(arr) {
    const out = [], seen = Object.create(null);
    for (let i = 0; i < arr.length; i++) {
      const k = String(arr[i]);
      if (!seen[k]) { seen[k] = 1; out.push(arr[i]); }
    }
    return out;
  }
  function normText(s) {
    let str = String(s == null ? '' : s).toLowerCase();
    try {
      if (typeof str.normalize === 'function') str = str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (_) { /* entorno sin normalize */ }
    return str;
  }
  function safeCall(fn, a, b) {
    try { fn(a, b); } catch (e) { U.log('market callback error', e); }
  }
  function cloneQuote(q) {
    if (!q) return null;
    return {
      id: q.id, price: q.price, change: q.change, changePct: q.changePct,
      high: q.high, low: q.low, volume: q.volume, ts: q.ts, source: q.source, demo: !!q.demo
    };
  }

  /* ============================================================
   * Catálogo curado (~200 símbolos)
   * ============================================================ */
  const CRYPTO_DATA = [
    ['BTCUSDT', 'BTC/USDT', 'Bitcoin', 97000, 'bitcoin'],
    ['ETHUSDT', 'ETH/USDT', 'Ethereum', 3500, 'ethereum'],
    ['BNBUSDT', 'BNB/USDT', 'BNB', 620, 'binancecoin'],
    ['SOLUSDT', 'SOL/USDT', 'Solana', 190, 'solana'],
    ['XRPUSDT', 'XRP/USDT', 'XRP', 2.2, 'ripple'],
    ['ADAUSDT', 'ADA/USDT', 'Cardano', 0.95, 'cardano'],
    ['DOGEUSDT', 'DOGE/USDT', 'Dogecoin', 0.32, 'dogecoin'],
    ['TRXUSDT', 'TRX/USDT', 'TRON', 0.24, 'tron'],
    ['AVAXUSDT', 'AVAX/USDT', 'Avalanche', 38, 'avalanche-2'],
    ['LINKUSDT', 'LINK/USDT', 'Chainlink', 24, 'chainlink'],
    ['DOTUSDT', 'DOT/USDT', 'Polkadot', 7.2, 'polkadot'],
    ['POLUSDT', 'POL/USDT', 'Polygon', 0.45, 'polygon-ecosystem-token'],
    ['LTCUSDT', 'LTC/USDT', 'Litecoin', 105, 'litecoin'],
    ['BCHUSDT', 'BCH/USDT', 'Bitcoin Cash', 480, 'bitcoin-cash'],
    ['SHIBUSDT', 'SHIB/USDT', 'Shiba Inu', 0.000022, 'shiba-inu'],
    ['TONUSDT', 'TON/USDT', 'Toncoin', 5.4, 'the-open-network'],
    ['UNIUSDT', 'UNI/USDT', 'Uniswap', 12.5, 'uniswap'],
    ['ATOMUSDT', 'ATOM/USDT', 'Cosmos', 6.8, 'cosmos'],
    ['XLMUSDT', 'XLM/USDT', 'Stellar', 0.42, 'stellar'],
    ['ETCUSDT', 'ETC/USDT', 'Ethereum Classic', 28, 'ethereum-classic'],
    ['FILUSDT', 'FIL/USDT', 'Filecoin', 5.5, 'filecoin'],
    ['APTUSDT', 'APT/USDT', 'Aptos', 9.2, 'aptos'],
    ['ARBUSDT', 'ARB/USDT', 'Arbitrum', 0.75, 'arbitrum'],
    ['OPUSDT', 'OP/USDT', 'Optimism', 1.8, 'optimism'],
    ['NEARUSDT', 'NEAR/USDT', 'NEAR Protocol', 5.4, 'near'],
    ['INJUSDT', 'INJ/USDT', 'Injective', 22, 'injective-protocol'],
    ['SUIUSDT', 'SUI/USDT', 'Sui', 3.4, 'sui'],
    ['SEIUSDT', 'SEI/USDT', 'Sei', 0.42, 'sei-network'],
    ['TIAUSDT', 'TIA/USDT', 'Celestia', 5.5, 'celestia'],
    ['LDOUSDT', 'LDO/USDT', 'Lido DAO', 1.9, 'lido-dao'],
    ['AAVEUSDT', 'AAVE/USDT', 'Aave', 280, 'aave'],
    ['MKRUSDT', 'MKR/USDT', 'Maker', 1400, 'maker'],
    ['CRVUSDT', 'CRV/USDT', 'Curve DAO', 0.55, 'curve-dao-token'],
    ['SNXUSDT', 'SNX/USDT', 'Synthetix', 2.1, 'synthetix-network-token'],
    ['COMPUSDT', 'COMP/USDT', 'Compound', 75, 'compound-governance-token'],
    ['GRTUSDT', 'GRT/USDT', 'The Graph', 0.18, 'the-graph'],
    ['SANDUSDT', 'SAND/USDT', 'The Sandbox', 0.42, 'the-sandbox'],
    ['MANAUSDT', 'MANA/USDT', 'Decentraland', 0.38, 'decentraland'],
    ['AXSUSDT', 'AXS/USDT', 'Axie Infinity', 5.2, 'axie-infinity'],
    ['GALAUSDT', 'GALA/USDT', 'Gala', 0.028, 'gala'],
    ['IMXUSDT', 'IMX/USDT', 'Immutable', 1.4, 'immutable-x'],
    ['RENDERUSDT', 'RENDER/USDT', 'Render', 6.5, 'render-token'],
    ['FETUSDT', 'FET/USDT', 'Artificial Superintelligence Alliance', 1.4, 'fetch-ai'],
    ['OCEANUSDT', 'OCEAN/USDT', 'Ocean Protocol', 0.55, 'ocean-protocol'],
    ['JUPUSDT', 'JUP/USDT', 'Jupiter', 0.9, 'jupiter-exchange-solana'],
    ['PYTHUSDT', 'PYTH/USDT', 'Pyth Network', 0.35, 'pyth-network'],
    ['WIFUSDT', 'WIF/USDT', 'dogwifhat', 2.2, 'dogwifcoin'],
    ['BONKUSDT', 'BONK/USDT', 'Bonk', 0.00003, 'bonk'],
    ['PEPEUSDT', 'PEPE/USDT', 'Pepe', 0.000018, 'pepe'],
    ['FLOKIUSDT', 'FLOKI/USDT', 'Floki', 0.00016, 'floki'],
    ['ENAUSDT', 'ENA/USDT', 'Ethena', 0.55, 'ethena'],
    ['WLDUSDT', 'WLD/USDT', 'Worldcoin', 2.4, 'worldcoin-wld'],
    ['ORDIUSDT', 'ORDI/USDT', 'ORDI', 30, 'ordinals'],
    ['JTOUSDT', 'JTO/USDT', 'Jito', 2.8, 'jito-governance-token'],
    ['DYDXUSDT', 'DYDX/USDT', 'dYdX', 1.4, 'dydx-chain'],
    ['STXUSDT', 'STX/USDT', 'Stacks', 1.7, 'blockstack'],
    ['RUNEUSDT', 'RUNE/USDT', 'THORChain', 4.5, 'thorchain'],
    ['KAVAUSDT', 'KAVA/USDT', 'Kava', 0.5, 'kava'],
    ['ZECUSDT', 'ZEC/USDT', 'Zcash', 38, 'zcash'],
    ['DASHUSDT', 'DASH/USDT', 'Dash', 32, 'dash'],
    ['NEOUSDT', 'NEO/USDT', 'Neo', 14, 'neo'],
    ['IOTAUSDT', 'IOTA/USDT', 'IOTA', 0.3, 'iota'],
    ['ALGOUSDT', 'ALGO/USDT', 'Algorand', 0.4, 'algorand'],
    ['VETUSDT', 'VET/USDT', 'VeChain', 0.045, 'vechain'],
    ['HBARUSDT', 'HBAR/USDT', 'Hedera', 0.28, 'hedera-hashgraph'],
    ['ICPUSDT', 'ICP/USDT', 'Internet Computer', 9.5, 'internet-computer'],
    ['ARUSDT', 'AR/USDT', 'Arweave', 18, 'arweave'],
    ['EGLDUSDT', 'EGLD/USDT', 'MultiversX', 30, 'elrond-erd-2'],
    ['FTMUSDT', 'FTM/USDT', 'Fantom', 0.8, 'fantom'],
    ['THETAUSDT', 'THETA/USDT', 'Theta Network', 1.6, 'theta-token'],
    ['CHZUSDT', 'CHZ/USDT', 'Chiliz', 0.07, 'chiliz'],
    ['ENJUSDT', 'ENJ/USDT', 'Enjin Coin', 0.2, 'enjincoin'],
    ['BATUSDT', 'BAT/USDT', 'Basic Attention Token', 0.24, 'basic-attention-token'],
    ['ZILUSDT', 'ZIL/USDT', 'Zilliqa', 0.018, 'zilliqa'],
    ['ONEUSDT', 'ONE/USDT', 'Harmony', 0.018, 'harmony'],
    ['RVNUSDT', 'RVN/USDT', 'Ravencoin', 0.02, 'ravencoin'],
    ['CELOUSDT', 'CELO/USDT', 'Celo', 0.65, 'celo'],
    ['KSMUSDT', 'KSM/USDT', 'Kusama', 32, 'kusama'],
    ['TRUMPUSDT', 'TRUMP/USDT', 'Official Trump', 30, 'official-trump'],
    ['AXLUSDT', 'AXL/USDT', 'Axelar', 0.7, 'axelar']
  ];

  const STOCK_DATA = [
    ['AAPL', 'Apple Inc.', 232, 'NASDAQ'],
    ['MSFT', 'Microsoft Corp.', 425, 'NASDAQ'],
    ['NVDA', 'NVIDIA Corp.', 138, 'NASDAQ'],
    ['TSLA', 'Tesla Inc.', 340, 'NASDAQ'],
    ['AMZN', 'Amazon.com Inc.', 210, 'NASDAQ'],
    ['GOOGL', 'Alphabet Inc. (Clase A)', 175, 'NASDAQ'],
    ['META', 'Meta Platforms Inc.', 590, 'NASDAQ'],
    ['AMD', 'Advanced Micro Devices', 125, 'NASDAQ'],
    ['JPM', 'JPMorgan Chase & Co.', 240, 'NYSE'],
    ['V', 'Visa Inc.', 310, 'NYSE'],
    ['MA', 'Mastercard Inc.', 520, 'NYSE'],
    ['KO', 'The Coca-Cola Company', 62, 'NYSE'],
    ['PEP', 'PepsiCo Inc.', 160, 'NASDAQ'],
    ['JNJ', 'Johnson & Johnson', 155, 'NYSE'],
    ['PG', 'Procter & Gamble', 170, 'NYSE'],
    ['UNH', 'UnitedHealth Group', 520, 'NYSE'],
    ['HD', 'The Home Depot', 410, 'NYSE'],
    ['DIS', 'The Walt Disney Company', 112, 'NYSE'],
    ['NFLX', 'Netflix Inc.', 900, 'NASDAQ'],
    ['INTC', 'Intel Corp.', 22, 'NASDAQ'],
    ['CSCO', 'Cisco Systems', 58, 'NASDAQ'],
    ['ORCL', 'Oracle Corp.', 175, 'NYSE'],
    ['CRM', 'Salesforce Inc.', 330, 'NYSE'],
    ['ADBE', 'Adobe Inc.', 500, 'NASDAQ'],
    ['AVGO', 'Broadcom Inc.', 170, 'NASDAQ'],
    ['QCOM', 'Qualcomm Inc.', 165, 'NASDAQ'],
    ['TXN', 'Texas Instruments', 200, 'NASDAQ'],
    ['MU', 'Micron Technology', 100, 'NASDAQ'],
    ['AMAT', 'Applied Materials', 175, 'NASDAQ'],
    ['LRCX', 'Lam Research', 75, 'NASDAQ'],
    ['INTU', 'Intuit Inc.', 640, 'NASDAQ'],
    ['IBM', 'IBM Corp.', 220, 'NYSE'],
    ['NOW', 'ServiceNow Inc.', 950, 'NYSE'],
    ['PYPL', 'PayPal Holdings', 80, 'NASDAQ'],
    ['XYZ', 'Block Inc.', 70, 'NYSE'],
    ['BAC', 'Bank of America', 45, 'NYSE'],
    ['WFC', 'Wells Fargo', 70, 'NYSE'],
    ['C', 'Citigroup', 65, 'NYSE'],
    ['GS', 'Goldman Sachs', 570, 'NYSE'],
    ['MS', 'Morgan Stanley', 130, 'NYSE'],
    ['AXP', 'American Express', 290, 'NYSE'],
    ['BLK', 'BlackRock Inc.', 1000, 'NYSE'],
    ['SCHW', 'Charles Schwab', 75, 'NYSE'],
    ['PLD', 'Prologis Inc.', 110, 'NYSE'],
    ['XOM', 'Exxon Mobil', 115, 'NYSE'],
    ['CVX', 'Chevron Corp.', 155, 'NYSE'],
    ['COP', 'ConocoPhillips', 105, 'NYSE'],
    ['SLB', 'Schlumberger', 42, 'NYSE'],
    ['CAT', 'Caterpillar Inc.', 380, 'NYSE'],
    ['DE', 'Deere & Company', 420, 'NYSE'],
    ['BA', 'Boeing Company', 180, 'NYSE'],
    ['GE', 'GE Aerospace', 180, 'NYSE'],
    ['LMT', 'Lockheed Martin', 520, 'NYSE'],
    ['RTX', 'RTX Corp.', 115, 'NYSE'],
    ['NOC', 'Northrop Grumman', 480, 'NYSE'],
    ['MMM', '3M Company', 130, 'NYSE'],
    ['HON', 'Honeywell International', 210, 'NASDAQ'],
    ['UPS', 'United Parcel Service', 130, 'NYSE'],
    ['FDX', 'FedEx Corp.', 280, 'NYSE'],
    ['UNP', 'Union Pacific', 240, 'NYSE'],
    ['DAL', 'Delta Air Lines', 55, 'NYSE'],
    ['UAL', 'United Airlines', 95, 'NASDAQ'],
    ['F', 'Ford Motor Company', 11, 'NYSE'],
    ['GM', 'General Motors', 50, 'NYSE'],
    ['T', 'AT&T Inc.', 22, 'NYSE'],
    ['VZ', 'Verizon Communications', 42, 'NYSE'],
    ['TMUS', 'T-Mobile US', 240, 'NASDAQ'],
    ['CMCSA', 'Comcast Corp.', 42, 'NASDAQ'],
    ['SBUX', 'Starbucks Corp.', 95, 'NASDAQ'],
    ['MCD', "McDonald's Corp.", 290, 'NYSE'],
    ['NKE', 'Nike Inc.', 75, 'NYSE'],
    ['LULU', 'Lululemon Athletica', 340, 'NASDAQ'],
    ['WMT', 'Walmart Inc.', 90, 'NYSE'],
    ['COST', 'Costco Wholesale', 940, 'NASDAQ'],
    ['TGT', 'Target Corp.', 140, 'NYSE'],
    ['LOW', "Lowe's Companies", 260, 'NYSE'],
    ['PFE', 'Pfizer Inc.', 26, 'NYSE'],
    ['MRK', 'Merck & Co.', 100, 'NYSE'],
    ['ABBV', 'AbbVie Inc.', 180, 'NYSE'],
    ['LLY', 'Eli Lilly and Company', 800, 'NYSE'],
    ['BMY', 'Bristol-Myers Squibb', 55, 'NYSE'],
    ['AMGN', 'Amgen Inc.', 280, 'NASDAQ'],
    ['GILD', 'Gilead Sciences', 90, 'NASDAQ'],
    ['VRTX', 'Vertex Pharmaceuticals', 450, 'NASDAQ'],
    ['REGN', 'Regeneron Pharmaceuticals', 750, 'NASDAQ'],
    ['COIN', 'Coinbase Global', 260, 'NASDAQ'],
    ['MSTR', 'MicroStrategy Inc.', 300, 'NASDAQ'],
    ['MRVL', 'Marvell Technology', 90, 'NASDAQ'],
    ['ADI', 'Analog Devices', 220, 'NASDAQ'],
    ['FCX', 'Freeport-McMoRan', 42, 'NYSE']
  ];

  // [id, label, yahoo, twelvedata, basePrice, currency]
  const INDEX_DATA = [
    ['SPX', 'S&P 500', '^GSPC', 'SPX', 5800, 'USD'],
    ['NDX', 'Nasdaq 100', '^NDX', 'NDX', 20500, 'USD'],
    ['IXIC', 'Nasdaq Composite', '^IXIC', 'IXIC', 19000, 'USD'],
    ['DJI', 'Dow Jones', '^DJI', 'DJI', 43000, 'USD'],
    ['RUT', 'Russell 2000', '^RUT', 'RUT', 2300, 'USD'],
    ['VIX', 'Índice de volatilidad VIX', '^VIX', 'VIX', 15, 'USD'],
    ['DAX', 'DAX 40', '^GDAXI', 'DAX', 19500, 'EUR'],
    ['FTSE', 'FTSE 100', '^FTSE', 'FTSE', 8200, 'GBP'],
    ['N225', 'Nikkei 225', '^N225', 'N225', 39000, 'JPY'],
    ['HSI', 'Hang Seng', '^HSI', 'HSI', 19500, 'HKD'],
    ['IBEX', 'IBEX 35', '^IBEX', 'IBEX', 11700, 'EUR'],
    ['SX5E', 'Euro Stoxx 50', '^STOXX50E', 'STOXX50E', 4900, 'EUR'],
    ['TSX', 'S&P/TSX Composite', '^GSPTSE', 'GSPTSE', 24000, 'CAD'],
    ['KOSPI', 'KOSPI Composite', '^KS11', 'KS11', 2600, 'KRW'],
    ['AXJO', 'S&P/ASX 200', '^AXJO', 'AXJO', 8400, 'AUD']
  ];

  // [id, label, name, basePrice, twelve, yahoo]
  const FX_DATA = [
    ['EURUSD', 'EUR/USD', 'Euro / Dólar estadounidense', 1.08, 'EUR/USD', 'EURUSD=X'],
    ['GBPUSD', 'GBP/USD', 'Libra esterlina / Dólar', 1.27, 'GBP/USD', 'GBPUSD=X'],
    ['USDJPY', 'USD/JPY', 'Dólar / Yen japonés', 150, 'USD/JPY', 'USDJPY=X'],
    ['USDCHF', 'USD/CHF', 'Dólar / Franco suizo', 0.88, 'USD/CHF', 'USDCHF=X'],
    ['USDCAD', 'USD/CAD', 'Dólar / Dólar canadiense', 1.38, 'USD/CAD', 'USDCAD=X'],
    ['AUDUSD', 'AUD/USD', 'Dólar australiano / Dólar', 0.66, 'AUD/USD', 'AUDUSD=X'],
    ['NZDUSD', 'NZD/USD', 'Dólar neozelandés / Dólar', 0.61, 'NZD/USD', 'NZDUSD=X'],
    ['EURGBP', 'EUR/GBP', 'Euro / Libra esterlina', 0.85, 'EUR/GBP', 'EURGBP=X'],
    ['EURJPY', 'EUR/JPY', 'Euro / Yen japonés', 162, 'EUR/JPY', 'EURJPY=X'],
    ['GBPJPY', 'GBP/JPY', 'Libra esterlina / Yen', 191, 'GBP/JPY', 'GBPJPY=X'],
    ['EURCHF', 'EUR/CHF', 'Euro / Franco suizo', 0.95, 'EUR/CHF', 'EURCHF=X'],
    ['AUDJPY', 'AUD/JPY', 'Dólar australiano / Yen', 99, 'AUD/JPY', 'AUDJPY=X'],
    ['USDSGD', 'USD/SGD', 'Dólar / Dólar de Singapur', 1.34, 'USD/SGD', 'USDSGD=X'],
    ['USDMXN', 'USD/MXN', 'Dólar / Peso mexicano', 17.5, 'USD/MXN', 'USDMXN=X'],
    ['USDZAR', 'USD/ZAR', 'Dólar / Rand sudafricano', 18.2, 'USD/ZAR', 'USDZAR=X']
  ];

  const COMMODITY_DATA = [
    ['XAUUSD', 'Oro (XAU/USD)', 'Oro spot', 2650, 'XAU/USD', 'GC=F'],
    ['XAGUSD', 'Plata (XAG/USD)', 'Plata spot', 31, 'XAG/USD', 'SI=F'],
    ['XPTUSD', 'Platino (XPT/USD)', 'Platino spot', 960, 'XPT/USD', 'PL=F'],
    ['WTIUSD', 'Petróleo WTI', 'Petróleo crudo WTI', 69, 'WTI/USD', 'CL=F'],
    ['BRENTUSD', 'Petróleo Brent', 'Petróleo crudo Brent', 73, 'BRENT/USD', 'BZ=F'],
    ['NATGAS', 'Gas natural', 'Gas natural Henry Hub', 3.2, 'NG/USD', 'NG=F'],
    ['COPPER', 'Cobre', 'Cobre (HG)', 4.2, 'HG/USD', 'HG=F'],
    ['CORN', 'Maíz', 'Maíz (CBOT)', 4.5, 'CORN', 'ZC=F']
  ];

  const ETF_DATA = [
    ['SPY', 'SPDR S&P 500 ETF', 580, 'NYSE Arca'],
    ['QQQ', 'Invesco QQQ Trust', 500, 'NASDAQ'],
    ['IWM', 'iShares Russell 2000 ETF', 230, 'NYSE Arca'],
    ['DIA', 'SPDR Dow Jones Industrial ETF', 430, 'NYSE Arca'],
    ['GLD', 'SPDR Gold Shares', 245, 'NYSE Arca'],
    ['SLV', 'iShares Silver Trust', 30, 'NYSE Arca']
  ];

  function cryptoSpec(row) {
    const sym = row[0], label = row[1], name = row[2], base = row[3], cg = row[4];
    const baseSym = sym.replace(/USDT$/, '');
    return {
      id: sym, label: label, name: name, type: 'crypto', currency: 'USD', exchange: 'Binance',
      basePrice: base,
      sources: {
        binance: sym,
        coinbase: baseSym + '-USD',
        coingecko: cg,
        twelvedata: baseSym + '/USD',
        yahoo: baseSym + '-USD'
      }
    };
  }
  function stockSpec(row) {
    return {
      id: row[0], label: row[0], name: row[1], type: 'stock', currency: 'USD', exchange: row[3] || 'NASDAQ',
      basePrice: row[2],
      sources: {
        twelvedata: row[0], yahoo: row[0], finnhub: row[0], alphavantage: row[0],
        coinbase: row[0] + '-USD'
      }
    };
  }
  function indexSpec(row) {
    return {
      id: row[0], label: row[1], name: 'Índice ' + row[1], type: 'index', currency: row[5] || 'USD',
      exchange: 'Índices globales', basePrice: row[4],
      sources: { yahoo: row[2], twelvedata: row[3], finnhub: row[2] }
    };
  }
  function fxSpec(row) {
    return {
      id: row[0], label: row[1], name: row[2], type: 'fx', currency: row[0].slice(0, 3),
      exchange: 'Forex', basePrice: row[3],
      sources: {
        twelvedata: row[4], yahoo: row[5],
        fx: { base: row[0].slice(0, 3), quote: row[0].slice(3, 6) }
      }
    };
  }
  function commoditySpec(row) {
    return {
      id: row[0], label: row[1], name: row[2], type: 'commodity', currency: 'USD',
      exchange: 'Materias primas', basePrice: row[3], sources: { twelvedata: row[4], yahoo: row[5] }
    };
  }
  function etfSpec(row) {
    return {
      id: row[0], label: row[0], name: row[1], type: 'etf', currency: 'USD', exchange: row[3] || 'NYSE Arca',
      basePrice: row[2],
      sources: {
        twelvedata: row[0], yahoo: row[0], finnhub: row[0], alphavantage: row[0],
        coinbase: row[0] + '-USD'
      }
    };
  }

  const catalog = []
    .concat(CRYPTO_DATA.map(cryptoSpec))
    .concat(STOCK_DATA.map(stockSpec))
    .concat(INDEX_DATA.map(indexSpec))
    .concat(FX_DATA.map(fxSpec))
    .concat(COMMODITY_DATA.map(commoditySpec))
    .concat(ETF_DATA.map(etfSpec));

  const catalogMap = new Map();
  const catalogLower = new Map();
  for (let i = 0; i < catalog.length; i++) {
    catalogMap.set(catalog[i].id, catalog[i]);
    catalogLower.set(catalog[i].id.toLowerCase(), catalog[i]);
  }

  const searchIndex = catalog.map(function (spec) {
    return {
      spec: spec,
      id: String(spec.id).toLowerCase(),
      label: String(spec.label).toLowerCase(),
      name: String(spec.name || '').toLowerCase(),
      norm: normText(spec.id + ' ' + spec.label + ' ' + spec.name + ' ' + spec.exchange)
    };
  });

  function syntheticSpec(id) {
    const raw = String(id == null ? '' : id).trim();
    const clean = raw.toUpperCase().replace(/[^A-Z0-9._^=\/-]/g, '').slice(0, 24) || 'CUSTOM';
    return {
      id: raw || 'CUSTOM',
      label: raw || 'Personalizado',
      name: 'Símbolo personalizado',
      type: 'stock',
      currency: 'USD',
      exchange: 'Personalizado',
      basePrice: 100,
      sources: { twelvedata: clean, yahoo: clean, finnhub: clean, alphavantage: clean, coinbase: clean + '-USD' },
      custom: true
    };
  }

  function byId(id) {
    if (id && typeof id === 'object') {
      if (id.id && (id.type || id.sources)) return id;
      return byId(id.id);
    }
    const key = String(id == null ? '' : id).trim();
    if (!key) return syntheticSpec('');
    const hit = catalogMap.get(key) || catalogLower.get(key.toLowerCase());
    return hit || syntheticSpec(key);
  }

  function search(query, limit) {
    const q = normText(query == null ? '' : String(query).trim());
    const max = clamp(Math.floor(Number(limit)) || 12, 1, 100);
    if (!q) return catalog.slice(0, max);
    const scored = [];
    for (let i = 0; i < searchIndex.length; i++) {
      const item = searchIndex[i];
      let score = -1;
      if (item.id === q) score = 0;
      else if (item.label === q) score = 1;
      else if (item.id.indexOf(q) === 0) score = 2;
      else if (item.label.indexOf(q) === 0) score = 3;
      else if (item.name.indexOf(q) === 0) score = 4;
      else if (item.norm.indexOf(q) >= 0) score = 5;
      if (score >= 0) scored.push({ score: score, spec: item.spec });
    }
    scored.sort(function (a, b) {
      if (a.score !== b.score) return a.score - b.score;
      return String(a.spec.label).localeCompare(String(b.spec.label));
    });
    return scored.slice(0, max).map(function (x) { return x.spec; });
  }

  /* ============================================================
   * Estado interno
   * ============================================================ */
  let config = Object.assign({}, DEFAULTS);

  const state = {
    cache: new Map(),
    inflight: new Map(),
    quotes: new Map(),
    extended: new Map(),      // caché de extendedQuote (60 s, SPEC §34)
    failures: new Map(),
    fundamentals: new Map(),
    coinbaseProducts: null,   // {at, ids:Set} de /products (Exchange API)
    coinbaseProductsInflight: null,
    quoteSubs: new Set(),
    klineSubs: new Map(),
    poller: null,
    pollBusy: false,
    demoTimer: null,
    ws: null,
    wsReady: false,
    wsNames: [],
    wsStreamInfo: null,
    wsAttempts: 0,
    wsTimer: null,
    wsSyncTimer: null,
    wsDisabledUntil: 0,
    networkOk: false,
    status: null,
    lastStatusSnap: '',
    listenersAttached: false
  };

  function freshStatus() {
    return {
      online: false,
      provider: 'demo',
      demo: config.demo !== false,
      lastError: null,
      crypto: { connected: false, host: config.cryptoHost, source: config.cryptoSource || 'auto' },
      stocks: { provider: config.stockProvider || 'auto', ok: false },
      ts: Date.now()
    };
  }
  state.status = freshStatus();

  /* ============================================================
   * Estado público (eventos market:status)
   * ============================================================ */
  function statusSnapshot() {
    const s = state.status;
    return JSON.stringify({
      online: !!s.online,
      provider: s.provider,
      demo: !!s.demo,
      lastError: s.lastError || null,
      crypto: { connected: !!s.crypto.connected, host: s.crypto.host, source: s.crypto.source || 'auto' },
      stocks: { provider: s.stocks.provider, ok: !!s.stocks.ok }
    });
  }

  function getStatus() {
    const s = state.status;
    return {
      online: !!s.online,
      provider: s.provider,
      demo: !!s.demo,
      lastError: s.lastError || null,
      crypto: { connected: !!s.crypto.connected, host: s.crypto.host, source: s.crypto.source || 'auto' },
      stocks: { provider: s.stocks.provider, ok: !!s.stocks.ok },
      ts: s.ts
    };
  }

  function emitStatus(force) {
    const snap = statusSnapshot();
    if (!force && snap === state.lastStatusSnap) return;
    state.lastStatusSnap = snap;
    state.status.ts = Date.now();
    try { U.bus.emit('market:status', getStatus()); } catch (_) { /* bus nunca debe romper */ }
  }

  function commitStatus(mutator) {
    const before = statusSnapshot();
    try { if (mutator) mutator(state.status); } catch (_) { /* ignore */ }
    if (statusSnapshot() !== before) {
      state.status.ts = Date.now();
      state.lastStatusSnap = statusSnapshot();
      try { U.bus.emit('market:status', getStatus()); } catch (_) { /* ignore */ }
    }
  }

  function markNetwork(ok) {
    state.networkOk = !!ok;
    commitStatus(function (s) { s.online = !!ok && s.provider !== 'demo'; });
  }

  function noteProviderSuccess(spec, source, opts) {
    opts = opts || {};
    state.failures.delete(spec.id);
    commitStatus(function (s) {
      s.online = true;
      s.provider = source;
      s.demo = false;
      s.lastError = null;
      if (spec.type === 'crypto') {
        if (opts.ws) s.crypto.connected = true;
        s.crypto.host = opts.host || config.cryptoHost;
      } else {
        s.stocks = { provider: source, ok: true };
      }
    });
  }

  function noteProviderFailure(spec, error) {
    const prev = state.failures.get(spec.id);
    state.failures.set(spec.id, {
      count: (prev ? prev.count : 0) + 1,
      at: Date.now(),
      error: String(error || 'Sin datos')
    });
    commitStatus(function (s) {
      s.lastError = String(error || 'Sin datos');
      if (spec && spec.type === 'crypto' && !state.wsReady) s.crypto.connected = false;
      if (spec && spec.type !== 'crypto') s.stocks = { provider: s.stocks.provider, ok: false };
      if (config.demo !== false) { s.demo = true; s.provider = 'demo'; }
    });
  }

  function isDemoAllowed() { return config.demo !== false; }

  /* ============================================================
   * HTTP con límite de concurrencia, timeout y AbortController
   * ============================================================ */
  let activeRequests = 0;
  const waitQueue = [];

  function acquireSlot() {
    return new Promise(function (resolve) {
      if (activeRequests < MAX_CONCURRENT) { activeRequests++; resolve(); }
      else waitQueue.push(resolve);
    });
  }
  function releaseSlot() {
    activeRequests--;
    const next = waitQueue.shift();
    if (next) { activeRequests++; next(); }
  }
  function withSlot(fn) {
    return acquireSlot().then(function () {
      let result;
      try { result = Promise.resolve(fn()); }
      catch (e) { releaseSlot(); return Promise.reject(e); }
      return result.then(function (v) { releaseSlot(); return v; }, function (e) { releaseSlot(); throw e; });
    });
  }

  function getFetch() {
    if (typeof fetch === 'function') return fetch;
    if (global && typeof global.fetch === 'function') return global.fetch;
    return null;
  }
  function getWebSocket() {
    if (typeof WebSocket !== 'undefined') return WebSocket;
    if (global && typeof global.WebSocket !== 'undefined') return global.WebSocket;
    return null;
  }
  function getAbortController() {
    if (typeof AbortController !== 'undefined') return AbortController;
    if (global && typeof global.AbortController !== 'undefined') return global.AbortController;
    return null;
  }

  function netErrorText(err) {
    const msg = String((err && err.message) || err || 'error desconocido');
    if (/abort/i.test(msg)) return 'tiempo de espera agotado (12 s)';
    if (/failed to fetch|networkerror|network error|load failed/i.test(msg)) {
      return 'No se pudo conectar con el proveedor (red o CORS bloqueado).';
    }
    return 'Fallo de red: ' + msg;
  }

  function httpJson(url, opts) {
    opts = opts || {};
    return withSlot(function () {
      return new Promise(function (resolve) {
        const fetchFn = getFetch();
        if (!fetchFn) {
          resolve({ ok: false, status: 0, data: null, error: 'fetch no disponible en este navegador' });
          return;
        }
        let settled = false;
        let timer = null;
        let ctrl = null;
        const AC = getAbortController();
        if (AC) { try { ctrl = new AC(); } catch (_) { ctrl = null; } }
        function done(res) {
          if (settled) return;
          settled = true;
          if (timer) { clearTimeout(timer); timer = null; }
          resolve(res);
        }
        timer = setTimeout(function () {
          if (ctrl) { try { ctrl.abort(); } catch (_) { /* ignore */ } }
          markNetwork(false);
          done({ ok: false, status: 0, data: null, error: 'tiempo de espera agotado (12 s)' });
        }, REQ_TIMEOUT);
        let req;
        try {
          req = fetchFn(url, {
            method: opts.method || 'GET',
            headers: opts.headers || {},
            signal: ctrl ? ctrl.signal : undefined,
            cache: 'no-store'
          });
        } catch (e) {
          markNetwork(false);
          done({ ok: false, status: 0, data: null, error: netErrorText(e) });
          return;
        }
        Promise.resolve(req).then(function (res) {
          const status = res && res.status != null ? res.status : 0;
          const okStatus = !!(res && (res.ok === true || (status >= 200 && status < 300)));
          markNetwork(true);
          let bodyPromise;
          if (res && typeof res.text === 'function') bodyPromise = Promise.resolve(res.text());
          else if (res && typeof res.json === 'function') bodyPromise = Promise.resolve(res.json());
          else bodyPromise = Promise.resolve(null);
          return Promise.resolve(bodyPromise).then(function (body) {
            let data = body;
            if (typeof body === 'string') {
              if (!body.length) data = null;
              else { try { data = JSON.parse(body); } catch (_) { data = null; } }
            }
            if (!okStatus) {
              const extra = data && (data.message || data.error) ? ': ' + (data.message || data.error) : '';
              done({ ok: false, status: status, data: data, error: 'HTTP ' + status + extra });
              return;
            }
            if (data && data.status === 'error') {
              done({ ok: false, status: status, data: data, error: String(data.message || data.error || 'Error del proveedor') });
              return;
            }
            done({ ok: true, status: status, data: data, error: null });
          }).catch(function (err) {
            done({ ok: false, status: status, data: null, error: 'Respuesta no válida: ' + (err && err.message || err) });
          });
        }, function (err) {
          markNetwork(false);
          done({ ok: false, status: 0, data: null, error: netErrorText(err) });
        });
      });
    });
  }

  /* ============================================================
   * Caché y deduplicación
   * ============================================================ */
  /**
   * Lee de caché. `minCandles`: si se indica, un hit más corto que esa longitud
   * se considera fallo (permite pedir series más largas que las cacheadas),
   * salvo que el proveedor ya devolviera todo su histórico (`meta.capped`).
   */
  function cacheGet(key, minCandles) {
    const hit = state.cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL) { state.cache.delete(key); return null; }
    if (minCandles && hit.payload && (hit.payload.candles || []).length < minCandles) {
      const capped = hit.payload.meta && hit.payload.meta.capped;
      if (!capped) return null;
    }
    return hit.payload;
  }
  /**
   * Guarda en caché. Una serie MÁS CORTA no sustituye a una más larga del
   * mismo tipo (los sondeos internos con limit pequeño no deben degradar la
   * serie del gráfico). Los datos reales sí pueden sustituir a un demo/error.
   */
  function cacheSet(key, payload) {
    if (!payload) return;
    const prev = state.cache.get(key);
    const prevFresh = prev && (Date.now() - prev.at <= CACHE_TTL);
    const prevLen = prevFresh && prev.payload ? (prev.payload.candles || []).length : -1;
    const newLen = (payload.candles || []).length;
    if (prevLen >= newLen && prevLen > 0) {
      const prevDemo = !!prev.payload.demo;
      const newDemo = !!payload.demo;
      const prevFailed = !!prev.payload.error;
      const newFailed = !!payload.error;
      // Misma clase de dato (o el anterior falló y el nuevo no) => no encoger.
      if (prevDemo === newDemo && !(prevFailed && !newFailed)) return;
    }
    state.cache.set(key, { at: Date.now(), payload: payload });
    if (state.cache.size > 300) {
      const it = state.cache.keys();
      for (let i = 0; i < 50; i++) {
        const k = it.next();
        if (k.done) break;
        state.cache.delete(k.value);
      }
    }
  }
  function withDedupe(key, factory) {
    const running = state.inflight.get(key);
    if (running) return running;
    const p = Promise.resolve().then(factory).then(function (res) {
      state.inflight.delete(key);
      return res;
    }, function (err) {
      state.inflight.delete(key);
      throw err;
    });
    state.inflight.set(key, p);
    return p;
  }

  /* ============================================================
   * Utilidades de velas y cotizaciones
   * ============================================================ */
  function normalizeInterval(tf) {
    return TFS.indexOf(tf) >= 0 ? tf : '1h';
  }

  function sanitizeCandles(list, limit) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c) continue;
      const t = Number(c.t), o = Number(c.o), h = Number(c.h), l = Number(c.l), cl = Number(c.c);
      const v = c.v == null ? 0 : Number(c.v);
      if (!isNum(t) || !isNum(o) || !isNum(h) || !isNum(l) || !isNum(cl)) continue;
      if (o <= 0 || h <= 0 || l <= 0 || cl <= 0) continue;
      out.push({ t: t, o: o, h: Math.max(h, o, cl), l: Math.min(l, o, cl), c: cl, v: isNum(v) && v >= 0 ? v : 0 });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    const uniqOut = [];
    for (let i = 0; i < out.length; i++) {
      if (uniqOut.length && uniqOut[uniqOut.length - 1].t === out[i].t) uniqOut[uniqOut.length - 1] = out[i];
      else uniqOut.push(out[i]);
    }
    const lim = clamp(Math.floor(Number(limit)) || 600, 1, MAX_LIMIT);
    return uniqOut.length > lim ? uniqOut.slice(uniqOut.length - lim) : uniqOut;
  }

  function metaFor(spec, tf, provider, count, host, extra) {
    return Object.assign({
      provider: provider,
      symbol: spec.id,
      interval: tf,
      count: count,
      host: host || null,
      cached: false,
      generatedAt: Date.now()
    }, extra || {});
  }

  function cloneResult(payload, cached, limit) {
    let candles = (payload.candles || []).map(function (c) {
      return { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v };
    });
    if (limit && candles.length > limit) candles = candles.slice(candles.length - limit);
    const meta = Object.assign({}, payload.meta || {}, { cached: !!cached });
    if (limit) meta.count = candles.length;
    return {
      candles: candles,
      source: payload.source || null,
      demo: !!payload.demo,
      error: payload.error || null,
      meta: meta
    };
  }

  function quoteFromCandles(spec, candles, source, demo) {
    if (!Array.isArray(candles) || candles.length < 2) return null;
    const last = candles[candles.length - 1];
    const target = last.t - 86400;
    let ref = null, high = -Infinity, low = Infinity, volume = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (c.t > target) {
        if (c.h > high) high = c.h;
        if (c.l < low) low = c.l;
        volume += c.v;
      } else {
        // Serie ascendente: el cierre más reciente que aún es de hace ≥24 h.
        ref = c.c;
      }
    }
    if (ref == null) ref = candles[candles.length - 2].c;
    const price = last.c;
    const change = ref ? price - ref : null;
    return {
      id: spec.id,
      price: price,
      change: change,
      changePct: ref ? (change / ref) * 100 : null,
      high: isFinite(high) ? high : null,
      low: isFinite(low) ? low : null,
      volume: volume,
      ts: Date.now(),
      source: source || null,
      demo: !!demo
    };
  }

  /* ============================================================
   * Generador DEMO determinista (GBM sembrado por símbolo + intervalo)
   * ============================================================ */
  const DEMO_SIGMA = { crypto: 0.75, stock: 0.32, index: 0.20, fx: 0.10, commodity: 0.28, etf: 0.25 };
  // Topes de histórico demo por intervalo (SPEC §22.1: "Todo" tenga sentido).
  const DEMO_MAX_BARS = {
    '1m': 2000, '5m': 3000, '15m': 4000, '30m': 4000,
    '1h': 6000, '4h': 4000, '1d': 6000, '1w': 2000
  };
  const DEMO_VOL = { crypto: 800, stock: 3000000, index: 0, fx: 0, commodity: 50000, etf: 2000000 };

  function demoRnd(seed, barIdx, salt) {
    let h = (seed ^ Math.imul(barIdx | 0, 0x45d9f3b) ^ Math.imul(salt | 0, 0x27d4eb2d)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
    h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function demoNormal(seed, barIdx, salt) {
    const u1 = Math.max(1e-9, demoRnd(seed, barIdx, salt));
    const u2 = demoRnd(seed, barIdx, salt + 101);
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  function tickDecimals(ref) {
    const a = Math.abs(ref);
    if (!isFinite(a) || a === 0) return 2;
    if (a >= 1) return 2;
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 4;
    if (a >= 0.001) return 5;
    if (a >= 0.0001) return 6;
    return 8;
  }
  function roundTick(v, ref) {
    if (!isNum(v)) return v;
    const f = Math.pow(10, tickDecimals(ref));
    return Math.round(v * f) / f;
  }

  /** Velas demo deterministas hasta la vela en curso (GBM anclado a basePrice). */
  function demoCandles(spec, tf, limit) {
    tf = normalizeInterval(tf);
    const stepMs = U.intervalMs(tf);
    const step = Math.floor(stepMs / 1000);
    const nowMs = Date.now();
    const curBar = Math.floor(nowMs / stepMs);
    const cap = DEMO_MAX_BARS[tf] || 600;
    const wanted = Math.max(2, Math.min(Math.floor(Number(limit)) || 600, cap));
    const seed = U.hashCode(spec.id + '|' + tf);
    const yearSec = YEAR_SEC;
    const sigma = (DEMO_SIGMA[spec.type] || 0.3) * Math.sqrt(step / yearSec);
    const base = isNum(spec.basePrice) && spec.basePrice > 0 ? spec.basePrice : 100;
    const vBase = DEMO_VOL[spec.type] == null ? 1000 : DEMO_VOL[spec.type];
    const typeSkew = spec.type === 'crypto' ? 1.35 : spec.type === 'stock' ? 1 : 1.1;

    const closes = new Array(wanted);
    closes[wanted - 1] = base;
    for (let k = wanted - 2; k >= 0; k--) {
      const barIdx = curBar - (wanted - 1 - k) + 1; // incremento ligado al índice absoluto de vela
      const z = demoNormal(seed, barIdx, 1);
      const eps = sigma * z - 0.5 * sigma * sigma;
      closes[k] = closes[k + 1] * Math.exp(-eps);
    }

    const out = [];
    for (let k = 0; k < wanted; k++) {
      const bar = curBar - (wanted - 1 - k);
      const t = bar * step;
      const c = closes[k];
      const o = k > 0 ? closes[k - 1] : c * Math.exp(-sigma * 0.4 * demoNormal(seed, bar, 7));
      const wickUp = Math.abs(demoNormal(seed, bar, 11)) * sigma * 0.9 + 0.0004;
      const wickDown = Math.abs(demoNormal(seed, bar, 13)) * sigma * 0.9 + 0.0004;
      let h = Math.max(o, c) * (1 + wickUp);
      let l = Math.min(o, c) * (1 - wickDown);
      const ret = o ? Math.abs(c - o) / o : 0;
      let v = vBase * (0.35 + 1.1 * demoRnd(seed, bar, 17)) * (1 + ret * 35) * typeSkew;
      if (k === wanted - 1) {
        const frac = clamp((nowMs - curBar * stepMs) / stepMs, 0.04, 1);
        v *= frac;
      }
      const ref = base;
      const ro = roundTick(o, ref), rc = roundTick(c, ref);
      h = Math.max(roundTick(h, ref), ro, rc);
      l = Math.min(roundTick(l, ref), ro, rc);
      v = Math.round(v * 1e4) / 1e4;
      out.push({ t: t, o: ro, h: h, l: l > 0 ? l : rc * 0.99, c: rc, v: v });
    }
    return out;
  }

  /**
   * Cotización DEMO coherente con la serie demo del propio símbolo (sin
   * aleatoriedad independiente):
   *  - price = último cierre de demoCandles(spec,'1h',48). Es el mismo cierre
   *    que devuelve candles(spec, tf) para cualquier intervalo, porque la serie
   *    demo se ancla al `basePrice` en la vela actual.
   *  - change/changePct = vs cierre de 24 velas 1h antes (24 h exactas: el
   *    cierre de len-25 es el límite temporal de inicio de la ventana).
   *  - high/low/volume = de las últimas 24 velas 1h (ventana de 24 h).
   * Determinista dentro de la vela; el volumen de la vela en curso crece con
   * el tiempo (igual que en demoCandles).
   */
  function demoQuote(spec) {
    const cs = demoCandles(spec, '1h', 48);
    const last = cs[cs.length - 1];
    const price = last.c;
    const ref = cs.length > 24 ? cs[cs.length - 25].c : cs[0].c;
    const from = Math.max(0, cs.length - 24);
    let high = -Infinity, low = Infinity, volume = 0;
    for (let i = from; i < cs.length; i++) {
      if (cs[i].h > high) high = cs[i].h;
      if (cs[i].l < low) low = cs[i].l;
      volume += cs[i].v;
    }
    const change = price - ref;
    return {
      id: spec.id,
      price: price,
      change: change,
      changePct: ref ? (change / ref) * 100 : null,
      high: isFinite(high) ? high : null,
      low: isFinite(low) ? low : null,
      volume: volume,
      ts: Date.now(),
      source: 'demo',
      demo: true
    };
  }

  /* ============================================================
   * Proveedores: Binance REST
   * ============================================================ */
  function binanceHosts() {
    return uniq([config.cryptoHost, 'data-api.binance.vision', 'api.binance.us'].filter(function (h) {
      return h && typeof h === 'string';
    }));
  }

  /**
   * Klines de Binance con paginación hacia atrás (SPEC §22.1):
   * máx. 1000 velas por petición, `endTime` para pedir el tramo anterior,
   * hasta cubrir `limit` o agotar el histórico (~14 peticiones).
   * Devuelve lo disponible sin rechazar si el histórico es corto.
   */
  function binanceKlines(symbol, tf, limit, host, deadline) {
    const map = BINANCE_TF[tf] || '1h';
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    let collected = [];
    let pages = 0;
    let endTime = null;
    let lastError = null;

    function finish() {
      if (Date.now() > deadline && !collected.length) {
        return { error: 'Binance (' + host + '): presupuesto de espera agotado' };
      }
      if (!collected.length) {
        return { error: lastError || ('Binance (' + host + '): sin velas para ' + symbol) };
      }
      const candles = sanitizeCandles(collected, want);
      return {
        candles: candles,
        source: 'binance',
        host: host,
        meta: { pages: pages, partial: candles.length < want }
      };
    }

    function page() {
      if (collected.length >= want || pages >= BINANCE_MAX_PAGES) return Promise.resolve(finish());
      if (Date.now() > deadline) return Promise.resolve(finish());
      const perPage = Math.min(BINANCE_PAGE, want - collected.length);
      let url = 'https://' + host + '/api/v3/klines?symbol=' + encodeURIComponent(symbol) +
        '&interval=' + map + '&limit=' + perPage;
      if (endTime != null) url += '&endTime=' + endTime;
      return httpJson(url).then(function (res) {
        if (!res.ok) {
          lastError = 'Binance (' + host + '): ' + (res.error || 'sin respuesta');
          return finish();
        }
        if (!Array.isArray(res.data) || !res.data.length) {
          lastError = 'Binance (' + host + '): sin más histórico para ' + symbol;
          return finish();
        }
        const rows = [];
        for (let i = 0; i < res.data.length; i++) {
          const row = res.data[i];
          if (!Array.isArray(row)) continue;
          const c = { t: Number(row[0]) / 1000, o: +row[1], h: +row[2], l: +row[3], c: +row[4], v: +row[5] };
          if (!isNum(c.t) || !isNum(c.o) || !isNum(c.h) || !isNum(c.l) || !isNum(c.c)) continue;
          rows.push(c);
        }
        if (!rows.length) return finish();
        // Una página llega ascendente; se antepone a lo ya recopilado.
        collected = rows.concat(collected);
        pages++;
        if (rows.length < perPage) return finish(); // histórico agotado
        const oldest = rows[0].t;
        const nextEnd = oldest * 1000 - 1;
        if (endTime != null && nextEnd >= endTime) return finish(); // sin progreso
        endTime = nextEnd;
        return page();
      }, function (err) {
        lastError = 'Binance (' + host + '): ' + (err && err.message ? err.message : err);
        return finish();
      });
    }
    return page();
  }

  function binanceTickers(symbols, host) {
    let url;
    if (symbols.length === 1) {
      url = 'https://' + host + '/api/v3/ticker/24hr?symbol=' + encodeURIComponent(symbols[0]);
    } else {
      url = 'https://' + host + '/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(symbols));
    }
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Binance (' + host + '): ' + (res.error || 'sin respuesta') };
      const rows = Array.isArray(res.data) ? res.data : [res.data];
      const out = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !row.symbol) continue;
        const price = toFloat(row.lastPrice);
        if (price == null) continue;
        const change = toFloat(row.priceChange);
        let pct = toFloat(row.priceChangePercent);
        if (pct == null && change != null && price - change !== 0) {
          pct = (change / (price - change)) * 100;
        }
        out.push({
          symbol: String(row.symbol).toUpperCase(),
          quote: {
            id: null,
            price: price,
            change: change,
            changePct: pct,
            high: toFloat(row.highPrice),
            low: toFloat(row.lowPrice),
            volume: toFloat(row.volume),
            ts: toFloat(row.closeTime) || Date.now(),
            source: 'binance',
            demo: false
          }
        });
      }
      if (!out.length) return { error: 'Binance (' + host + '): ticker vacío' };
      return { quotes: out, source: 'binance' };
    });
  }

  /* ============================================================
   * Proveedores: Twelve Data
   * ============================================================ */
  function parseDatetime(s) {
    if (s == null) return NaN;
    if (typeof s === 'number') return s;
    const str = String(s).trim();
    if (/^\d{9,10}$/.test(str)) return parseInt(str, 10);
    let ms = NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) ms = Date.parse(str + 'T00:00:00Z');
    else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?/.test(str)) {
      ms = Date.parse(str.replace(' ', 'T') + (/Z$|[+-]\d{2}:?\d{2}$/.test(str) ? '' : 'Z'));
    } else ms = Date.parse(str);
    return isNaN(ms) ? NaN : Math.floor(ms / 1000);
  }

  function twelvedataCandles(symbol, tf, limit) {
    const interval = TD_TF[tf] || '1h';
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const outputsize = Math.min(want, TD_MAX_OUTPUT); // SPEC §22.1: hasta 5000
    const url = 'https://api.twelvedata.com/time_series?symbol=' + encodeURIComponent(symbol) +
      '&interval=' + interval + '&outputsize=' + outputsize +
      '&timezone=UTC&order=ASC&apikey=' + encodeURIComponent(config.twelveKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Twelve Data: ' + (res.error || 'sin respuesta') };
      const data = res.data;
      if (!data || !Array.isArray(data.values)) {
        return { error: 'Twelve Data: ' + ((data && data.message) || 'respuesta inesperada') };
      }
      const candles = [];
      for (let i = 0; i < data.values.length; i++) {
        const row = data.values[i];
        const t = parseDatetime(row.datetime);
        if (!isNum(t)) continue;
        const c = { t: t, o: toFloat(row.open), h: toFloat(row.high), l: toFloat(row.low), c: toFloat(row.close), v: toFloat(row.volume) || 0 };
        if (c.o == null || c.h == null || c.l == null || c.c == null) continue;
        candles.push(c);
      }
      if (!candles.length) return { error: 'Twelve Data: sin velas para ' + symbol };
      const out = sanitizeCandles(candles, want);
      return {
        candles: out,
        source: 'twelvedata',
        meta: { outputsize: outputsize, partial: want > TD_MAX_OUTPUT || out.length < want }
      };
    });
  }

  function twelvedataQuote(symbol) {
    const url = 'https://api.twelvedata.com/quote?symbol=' + encodeURIComponent(symbol) +
      '&apikey=' + encodeURIComponent(config.twelveKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Twelve Data: ' + (res.error || 'sin respuesta') };
      const d = res.data;
      const price = toFloat(d && d.close);
      if (price == null) return { error: 'Twelve Data: cotización vacía' };
      const change = toFloat(d.change);
      const pct = toFloat(d.percent_change);
      return {
        quote: {
          id: null,
          price: price,
          change: change,
          changePct: pct,
          high: toFloat(d.high),
          low: toFloat(d.low),
          volume: toFloat(d.volume),
          ts: (parseDatetime(d.datetime) || Math.floor(Date.now() / 1000)) * 1000,
          source: 'twelvedata',
          demo: false
        }
      };
    });
  }

  /* ============================================================
   * Proveedores: Yahoo Finance (solo vía proxy CORS configurado)
   * ============================================================ */
  function hasProxies() {
    return !!(config.corsProxies && config.corsProxies.length);
  }
  function proxyUrls(targetUrl) {
    const out = [];
    const proxies = config.corsProxies || [];
    for (let i = 0; i < proxies.length; i++) {
      const tpl = proxies[i];
      if (!tpl || typeof tpl !== 'string' || tpl.indexOf('{url}') < 0) continue;
      out.push(tpl.replace('{url}', encodeURIComponent(targetUrl)));
    }
    out.push(targetUrl); // último intento directo (por si el navegador/proxy lo permite)
    return uniq(out);
  }

  /**
   * URL de Yahoo con ventana exacta (SPEC §22.1): `period1`/`period2` cubren
   * `limit × duración del intervalo`, limitado al máximo que permite el
   * intervalo en Yahoo; `period2` = ahora.
   */
  function yahooChartUrl(symbol, tf, limit) {
    const interval = YAHOO_TF[tf] || '1d';
    const tfSec = Math.floor(U.intervalMs(tf) / 1000);
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const maxLookback = YAHOO_MAX_LOOKBACK[tf] || 0;
    let windowSec = want * tfSec;
    if (maxLookback) windowSec = Math.min(windowSec, maxLookback);
    const period2 = Math.floor(Date.now() / 1000);
    const period1 = period2 - Math.max(windowSec, tfSec * 2);
    return 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) +
      '?interval=' + interval + '&period1=' + period1 + '&period2=' + period2 +
      '&includePrePost=false&events=div%2Csplit';
  }

  function parseYahooChart(data) {
    const chart = data && data.chart;
    if (!chart || chart.error) {
      return { error: 'Yahoo: ' + ((chart && chart.error && chart.error.description) || 'respuesta inválida') };
    }
    const result = chart.result && chart.result[0];
    if (!result) return { error: 'Yahoo: sin resultados para el símbolo' };
    const ts = result.timestamp || [];
    const q = result.indicators && result.indicators.quote && result.indicators.quote[0];
    if (!q) return { error: 'Yahoo: sin serie de cotizaciones' };
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
      const o = toFloat(q.open && q.open[i]);
      const h = toFloat(q.high && q.high[i]);
      const l = toFloat(q.low && q.low[i]);
      const c = toFloat(q.close && q.close[i]);
      if (o == null || h == null || l == null || c == null) continue;
      candles.push({ t: Number(ts[i]), o: o, h: h, l: l, c: c, v: toFloat(q.volume && q.volume[i]) || 0 });
    }
    if (!candles.length) return { error: 'Yahoo: sin velas para el símbolo' };
    return { candles: candles, meta: result.meta || null };
  }

  /* ============================================================
   * Cotización extendida pre/post mercado (Yahoo chart 1m, SPEC §34)
   * ============================================================ */
  /**
   * Función PURA: normaliza la respuesta intradía de Yahoo
   * (`meta.currentTradingPeriod`, `timestamp[]`, `close[]`) y calcula el
   * último precio de pre-mercado y post-mercado, su cambio % respecto a
   * `chartPreviousClose` y el estado del mercado según `nowSec`.
   *
   * Ventanas (segundos Unix, del propio Yahoo):
   *  - pre:     [pre.start, regular.start)  (o [pre.start, pre.end))
   *  - post:    [post.start, post.end]      (o (regular.end, …) si falta post)
   * `timestamps` van en SEGUNDOS (como los devuelve Yahoo).
   */
  function parseExtendedQuote(meta, timestamps, closes, nowSec) {
    function failure(state, error) {
      return {
        ok: false,
        marketState: state || 'closed',
        hasPrePost: false,
        pre: null,
        post: null,
        prevClose: null,
        ts: isNum(Number(nowSec)) ? Number(nowSec) * 1000 : Date.now(),
        error: error || null
      };
    }
    try {
      const now = Number(nowSec);
      if (!isNum(now)) return failure('closed', 'nowSec inválido');
      if (!meta || typeof meta !== 'object') return failure('closed', 'Sin metadatos de Yahoo');
      const period = meta.currentTradingPeriod;
      if (!period || typeof period !== 'object') return failure('closed', 'Sin currentTradingPeriod');
      function win(name) {
        const w = period[name];
        if (!w || typeof w !== 'object') return null;
        const start = Number(w.start);
        const end = Number(w.end);
        if (!isNum(start) || !isNum(end) || end <= start) return null;
        return { start: start, end: end };
      }
      const preWin = win('pre');
      const regWin = win('regular');
      const postWin = win('post');
      let marketState = 'closed';
      if (regWin && now >= regWin.start && now < regWin.end) marketState = 'regular';
      else if (preWin && now >= preWin.start && now < preWin.end) marketState = 'pre';
      else if (postWin && now >= postWin.start && now <= postWin.end) marketState = 'post';

      const prevClose = toFloat(meta.chartPreviousClose) != null
        ? toFloat(meta.chartPreviousClose)
        : toFloat(meta.previousClose);
      const preEnd = regWin ? regWin.start : (preWin ? preWin.end : null);
      const prePrices = [];
      const postPrices = [];
      const tsArr = Array.isArray(timestamps) ? timestamps : [];
      const clArr = Array.isArray(closes) ? closes : [];
      const n = Math.min(tsArr.length, clArr.length);
      for (let i = 0; i < n; i++) {
        const t = Number(tsArr[i]);
        const c = toFloat(clArr[i]);
        if (!isNum(t) || c == null) continue;
        if (preWin && preEnd != null && t >= preWin.start && t < preEnd) prePrices.push({ t: t, c: c });
        if (postWin) {
          if (t >= postWin.start && t <= postWin.end) postPrices.push({ t: t, c: c });
        } else if (regWin && t > regWin.end) {
          postPrices.push({ t: t, c: c });
        }
      }
      function lastPrice(list) {
        if (!list.length) return null;
        let best = list[0];
        for (let i = 1; i < list.length; i++) if (list[i].t >= best.t) best = list[i];
        const changePct = (prevClose != null && prevClose !== 0)
          ? ((best.c - prevClose) / prevClose) * 100
          : null;
        return { price: best.c, changePct: changePct };
      }
      const pre = lastPrice(prePrices);
      const post = lastPrice(postPrices);
      const hasPrePost = !!meta.hasPrePostMarketData || !!(pre || post);
      return {
        ok: true,
        marketState: marketState,
        hasPrePost: hasPrePost,
        pre: pre,
        post: post,
        prevClose: prevClose,
        ts: now * 1000,
        error: null
      };
    } catch (e) {
      return failure('closed', 'No se pudo parsear la cotización extendida: ' + ((e && e.message) || e));
    }
  }
  /** Alias documentado del parser puro (SPEC §34). */
  const parseYahooExtendedQuote = parseExtendedQuote;

  function aggregateCandles(candles, bucketSec, limit) {
    const map = new Map();
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const b = Math.floor(c.t / bucketSec) * bucketSec;
      const cur = map.get(b);
      if (!cur) map.set(b, { t: b, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
      else {
        cur.h = Math.max(cur.h, c.h);
        cur.l = Math.min(cur.l, c.l);
        cur.c = c.c;
        cur.v += c.v;
      }
    }
    const out = Array.from(map.values()).sort(function (a, b) { return a.t - b.t; });
    return out.length > limit ? out.slice(out.length - limit) : out;
  }

  /** Paso (segundos) más habitual entre velas (mediana de diferencias). */
  function medianStepSec(candles) {
    if (!Array.isArray(candles) || candles.length < 2) return 0;
    const diffs = [];
    for (let i = 1; i < candles.length; i++) {
      const d = candles[i].t - candles[i - 1].t;
      if (isNum(d) && d > 0) diffs.push(d);
    }
    if (!diffs.length) return 0;
    diffs.sort(function (a, b) { return a - b; });
    const mid = Math.floor(diffs.length / 2);
    return diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
  }

  /**
   * Agrupa `factor` velas consecutivas a partir del paso real de la serie:
   * 4h desde 1h (factor 4), 1w desde 1d (factor 7). Función pura.
   */
  function aggregateCandlesByFactor(candles, factor) {
    const cs = sanitizeCandles(candles, MAX_LIMIT);
    const f = Math.max(2, Math.floor(Number(factor)) || 2);
    if (cs.length < 2) return cs.slice();
    const step = medianStepSec(cs);
    if (!step) return cs.slice();
    return aggregateCandles(cs, step * f, MAX_LIMIT);
  }

  function yahooCandles(symbol, tf, limit, deadline) {
    if (!hasProxies()) {
      return Promise.resolve({ error: 'Yahoo requiere un proxy CORS configurado (Ajustes → Mercado).', noNetwork: true });
    }
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const urls = proxyUrls(yahooChartUrl(symbol, tf, want));
    let lastError = 'Yahoo: sin respuesta';
    function attempt(i) {
      if (i >= urls.length || Date.now() > deadline) {
        return Promise.resolve({ error: lastError });
      }
      return httpJson(urls[i]).then(function (res) {
        if (!res.ok) { lastError = 'Yahoo: ' + (res.error || 'sin respuesta'); return attempt(i + 1); }
        const parsed = parseYahooChart(res.data);
        if (!parsed.candles) { lastError = parsed.error; return attempt(i + 1); }
        let candles;
        if (tf === '4h') candles = aggregateCandles(sanitizeCandles(parsed.candles, MAX_LIMIT), 4 * 3600, want);
        else candles = sanitizeCandles(parsed.candles, want);
        if (!candles.length) { lastError = 'Yahoo: sin velas para el símbolo'; return attempt(i + 1); }
        return {
          candles: candles,
          source: 'yahoo',
          meta: Object.assign({ partial: candles.length < want }, parsed.meta || {})
        };
      });
    }
    return attempt(0);
  }

  function yahooQuote(symbol, deadline) {
    if (!hasProxies()) {
      return Promise.resolve({ error: 'Yahoo requiere un proxy CORS configurado.', noNetwork: true });
    }
    const urls = proxyUrls('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + '?interval=1d&range=5d');
    let lastError = 'Yahoo: sin respuesta';
    function attempt(i) {
      if (i >= urls.length || Date.now() > deadline) return Promise.resolve({ error: lastError });
      return httpJson(urls[i]).then(function (res) {
        if (!res.ok) { lastError = 'Yahoo: ' + (res.error || 'sin respuesta'); return attempt(i + 1); }
        const result = res.data && res.data.chart && res.data.chart.result && res.data.chart.result[0];
        if (!result) { lastError = 'Yahoo: sin resultados'; return attempt(i + 1); }
        const meta = result.meta || {};
        const price = toFloat(meta.regularMarketPrice);
        if (price == null) { lastError = 'Yahoo: sin precio de mercado'; return attempt(i + 1); }
        const prev = toFloat(meta.chartPreviousClose) != null ? toFloat(meta.chartPreviousClose) : toFloat(meta.previousClose);
        const change = prev != null ? price - prev : null;
        return {
          quote: {
            id: null,
            price: price,
            change: change,
            changePct: prev ? (change / prev) * 100 : null,
            high: toFloat(meta.regularMarketDayHigh),
            low: toFloat(meta.regularMarketDayLow),
            volume: toFloat(meta.regularMarketVolume),
            ts: (toFloat(meta.regularMarketTime) || Math.floor(Date.now() / 1000)) * 1000,
            source: 'yahoo',
            demo: false
          }
        };
      });
    }
    return attempt(0);
  }

  /* ============================================================
   * Proveedores: Finnhub (clave gratuita, SPEC §23.1)
   * ============================================================ */
  function finnhubBase() { return 'https://finnhub.io/api/v1'; }

  function finnhubCandles(symbol, tf, limit, deadline) {
    if (!config.finnhubKey) {
      return Promise.resolve({ error: 'Finnhub requiere una clave API gratuita (Ajustes → Mercado).', noNetwork: true });
    }
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const resolution = FINNHUB_RES[tf] || 'D';
    const tfSec = Math.floor(U.intervalMs(tf) / 1000);
    const to = Math.floor(Date.now() / 1000);
    const windowSec = Math.min(want * tfSec, 20 * 365 * 86400);
    const from = to - Math.max(windowSec, tfSec * 4);
    const url = finnhubBase() + '/stock/candle?symbol=' + encodeURIComponent(symbol) +
      '&resolution=' + resolution + '&from=' + from + '&to=' + to +
      '&token=' + encodeURIComponent(config.finnhubKey);
    return httpJson(url).then(function (res) {
      if (Date.now() > deadline) return { error: 'Finnhub: presupuesto de espera agotado' };
      if (!res.ok) return { error: 'Finnhub: ' + (res.error || 'sin respuesta') };
      const d = res.data;
      if (!d || d.s !== 'ok' || !Array.isArray(d.t)) {
        return { error: 'Finnhub: ' + ((d && (d.error || d.message)) || 'sin datos para ' + symbol) };
      }
      const raw = [];
      for (let i = 0; i < d.t.length; i++) {
        const t = Number(d.t[i]);
        const o = toFloat(d.o && d.o[i]);
        const h = toFloat(d.h && d.h[i]);
        const l = toFloat(d.l && d.l[i]);
        const c = toFloat(d.c && d.c[i]);
        if (!isNum(t) || o == null || h == null || l == null || c == null) continue;
        raw.push({ t: t, o: o, h: h, l: l, c: c, v: toFloat(d.v && d.v[i]) || 0 });
      }
      if (!raw.length) return { error: 'Finnhub: sin velas para ' + symbol };
      const candles = tf === '4h'
        ? aggregateCandles(sanitizeCandles(raw, MAX_LIMIT), 4 * 3600, want)
        : sanitizeCandles(raw, want);
      if (!candles.length) return { error: 'Finnhub: sin velas para ' + symbol };
      return {
        candles: candles,
        source: 'finnhub',
        meta: { resolution: resolution, partial: candles.length < want }
      };
    });
  }

  function finnhubQuote(symbol) {
    if (!config.finnhubKey) {
      return Promise.resolve({ error: 'Finnhub requiere una clave API gratuita.', noNetwork: true });
    }
    const url = finnhubBase() + '/quote?symbol=' + encodeURIComponent(symbol) +
      '&token=' + encodeURIComponent(config.finnhubKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Finnhub: ' + (res.error || 'sin respuesta') };
      const d = res.data;
      const price = toFloat(d && d.c);
      if (price == null) return { error: 'Finnhub: cotización vacía para ' + symbol };
      let change = toFloat(d.d);
      let pct = toFloat(d.dp);
      const prev = toFloat(d.pc);
      if (change == null && prev) change = price - prev;
      if (pct == null && prev) pct = ((price - prev) / prev) * 100;
      return {
        quote: {
          id: null,
          price: price,
          change: change,
          changePct: pct,
          high: toFloat(d.h),
          low: toFloat(d.l),
          volume: null,
          ts: (toFloat(d.t) || Math.floor(Date.now() / 1000)) * 1000,
          source: 'finnhub',
          demo: false
        }
      };
    });
  }

  /* ============================================================
   * Proveedores: Alpha Vantage (clave gratuita, SPEC §23.1)
   * ============================================================ */
  function alphaVantageBase() { return 'https://www.alphavantage.co/query'; }

  function alphaVantageCandles(symbol, tf, limit) {
    if (!config.alphaVantageKey) {
      return Promise.resolve({ error: 'Alpha Vantage requiere una clave API gratuita (Ajustes → Mercado).', noNetwork: true });
    }
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    let fn, extra = '';
    if (tf === '1d') fn = 'TIME_SERIES_DAILY';
    else if (tf === '1w') fn = 'TIME_SERIES_WEEKLY';
    else {
      fn = 'TIME_SERIES_INTRADAY';
      extra = '&interval=' + (AV_INTRADAY[tf] || '60min');
    }
    const outputsize = want > 100 ? '&outputsize=full' : '';
    const url = alphaVantageBase() + '?function=' + fn + '&symbol=' + encodeURIComponent(symbol) +
      extra + outputsize + '&apikey=' + encodeURIComponent(config.alphaVantageKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Alpha Vantage: ' + (res.error || 'sin respuesta') };
      const d = res.data;
      if (!d) return { error: 'Alpha Vantage: respuesta vacía' };
      if (d['Error Message']) return { error: 'Alpha Vantage: ' + d['Error Message'] };
      if (d['Note']) return { error: 'Alpha Vantage (límite): ' + d['Note'] };
      if (d['Information']) return { error: 'Alpha Vantage: ' + d['Information'] };
      let seriesKey = null;
      Object.keys(d).forEach(function (k) { if (!seriesKey && k.indexOf('Time Series') >= 0) seriesKey = k; });
      if (!seriesKey) return { error: 'Alpha Vantage: sin serie para ' + symbol };
      const series = d[seriesKey];
      const raw = [];
      Object.keys(series).forEach(function (dateStr) {
        const row = series[dateStr] || {};
        const t = parseDatetime(dateStr);
        if (!isNum(t)) return;
        const o = firstNum(row, ['1. open', 'open']);
        const h = firstNum(row, ['2. high', 'high']);
        const l = firstNum(row, ['3. low', 'low']);
        const c = firstNum(row, ['4. close', 'close']);
        if (o == null || h == null || l == null || c == null) return;
        raw.push({ t: t, o: o, h: h, l: l, c: c, v: firstNum(row, ['5. volume', 'volume']) || 0 });
      });
      if (!raw.length) return { error: 'Alpha Vantage: sin velas para ' + symbol };
      const candles = tf === '4h'
        ? aggregateCandles(sanitizeCandles(raw, MAX_LIMIT), 4 * 3600, want)
        : sanitizeCandles(raw, want);
      if (!candles.length) return { error: 'Alpha Vantage: sin velas para ' + symbol };
      return {
        candles: candles,
        source: 'alphavantage',
        meta: { series: seriesKey, partial: candles.length < want }
      };
    });
  }

  function alphaVantageQuote(symbol) {
    if (!config.alphaVantageKey) {
      return Promise.resolve({ error: 'Alpha Vantage requiere una clave API gratuita.', noNetwork: true });
    }
    const url = alphaVantageBase() + '?function=GLOBAL_QUOTE&symbol=' + encodeURIComponent(symbol) +
      '&apikey=' + encodeURIComponent(config.alphaVantageKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return { error: 'Alpha Vantage: ' + (res.error || 'sin respuesta') };
      const d = res.data;
      if (!d) return { error: 'Alpha Vantage: respuesta vacía' };
      if (d['Error Message']) return { error: 'Alpha Vantage: ' + d['Error Message'] };
      if (d['Note'] || d['Information']) return { error: 'Alpha Vantage (límite): ' + (d['Note'] || d['Information']) };
      const gq = d['Global Quote'] || d;
      const price = firstNum(gq, ['05. price', 'price']);
      if (price == null) return { error: 'Alpha Vantage: cotización vacía para ' + symbol };
      const pctRaw = gq['10. change percent'] != null ? String(gq['10. change percent']).replace('%', '') : null;
      const tradeDay = parseDatetime(gq['07. latest trading day']);
      return {
        quote: {
          id: null,
          price: price,
          change: firstNum(gq, ['09. change', 'change']),
          changePct: toFloat(pctRaw),
          high: firstNum(gq, ['03. high', 'high']),
          low: firstNum(gq, ['04. low', 'low']),
          volume: firstNum(gq, ['06. volume', 'volume']),
          ts: (isNum(tradeDay) ? tradeDay : Math.floor(Date.now() / 1000)) * 1000,
          source: 'alphavantage',
          demo: false
        }
      };
    });
  }

  /* ============================================================
   * Proveedores: Frankfurter (FX diario sin clave, SPEC §23.1)
   * ============================================================ */
  function frankfurterPair(spec) {
    const s = (spec && spec.sources) || {};
    if (s.fx && s.fx.base && s.fx.quote) {
      return { base: String(s.fx.base).toUpperCase(), quote: String(s.fx.quote).toUpperCase() };
    }
    const m = /^([A-Z]{3})([A-Z]{3})$/.exec(String((spec && spec.id) || '').toUpperCase());
    return m ? { base: m[1], quote: m[2] } : null;
  }
  function isoDate(d) { return d.toISOString().slice(0, 10); }
  function frankfurterTimeseries(base, quote, startDate, endDate) {
    const urls = [
      'https://api.frankfurter.app/' + startDate + '..' + endDate + '?from=' + encodeURIComponent(base) + '&to=' + encodeURIComponent(quote),
      'https://api.frankfurter.dev/v1/' + startDate + '..' + endDate + '?from=' + encodeURIComponent(base) + '&to=' + encodeURIComponent(quote)
    ];
    let lastError = 'Frankfurter: sin respuesta';
    function attempt(i) {
      if (i >= urls.length) return Promise.resolve({ error: lastError });
      return httpJson(urls[i]).then(function (res) {
        if (!res.ok) { lastError = 'Frankfurter: ' + (res.error || 'sin respuesta'); return attempt(i + 1); }
        const d = res.data;
        if (!d || !d.rates) { lastError = 'Frankfurter: respuesta inválida'; return attempt(i + 1); }
        return { rates: d.rates, base: base, quote: quote };
      });
    }
    return attempt(0);
  }
  function frankfurterCandles(spec, tf, limit) {
    const pair = frankfurterPair(spec);
    if (!pair) return Promise.resolve({ error: 'Frankfurter: par FX desconocido.', noNetwork: true });
    if (tf !== '1d') {
      return Promise.resolve({ error: 'Frankfurter solo ofrece histórico diario (1d).', noNetwork: true });
    }
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const end = isoDate(new Date());
    const start = isoDate(new Date(Date.now() - (Math.min(want, 5000) + 10) * 86400000));
    return frankfurterTimeseries(pair.base, pair.quote, start, end).then(function (res) {
      if (res.error) return { error: res.error };
      const dates = Object.keys(res.rates).sort();
      const raw = [];
      for (let i = 0; i < dates.length; i++) {
        const rate = toFloat(res.rates[dates[i]] && res.rates[dates[i]][pair.quote]);
        const t = parseDatetime(dates[i]);
        if (rate == null || !isNum(t)) continue;
        raw.push({ t: t, o: rate, h: rate, l: rate, c: rate, v: 0 });
      }
      if (!raw.length) return { error: 'Frankfurter: sin datos para ' + pair.base + '/' + pair.quote };
      const candles = sanitizeCandles(raw, want);
      return {
        candles: candles,
        source: 'frankfurter',
        meta: { pair: pair.base + '/' + pair.quote, partial: candles.length < want }
      };
    });
  }
  function frankfurterQuote(spec) {
    const pair = frankfurterPair(spec);
    if (!pair) return Promise.resolve({ error: 'Frankfurter: par FX desconocido.', noNetwork: true });
    const end = isoDate(new Date());
    const start = isoDate(new Date(Date.now() - 10 * 86400000));
    return frankfurterTimeseries(pair.base, pair.quote, start, end).then(function (res) {
      if (res.error) return { error: res.error };
      const dates = Object.keys(res.rates).sort();
      const rates = [];
      for (let i = 0; i < dates.length; i++) {
        const r = toFloat(res.rates[dates[i]] && res.rates[dates[i]][pair.quote]);
        if (r != null) rates.push(r);
      }
      if (!rates.length) return { error: 'Frankfurter: sin cotización para ' + pair.base + '/' + pair.quote };
      const price = rates[rates.length - 1];
      const prev = rates.length > 1 ? rates[rates.length - 2] : null;
      const change = prev != null ? price - prev : null;
      let high = price, low = price;
      for (let i = 0; i < rates.length; i++) {
        if (rates[i] > high) high = rates[i];
        if (rates[i] < low) low = rates[i];
      }
      return {
        quote: {
          id: null,
          price: price,
          change: change,
          changePct: prev ? (change / prev) * 100 : null,
          high: high,
          low: low,
          volume: 0,
          ts: Date.now(),
          source: 'frankfurter',
          demo: false
        }
      };
    });
  }

  /* ============================================================
   * Proveedores: Coinbase Exchange API (cripto directo, CORS OK)
   * https://api.exchange.coinbase.com · SPEC §30
   * ============================================================ */
  function coinbaseTimeMs(v) {
    if (v == null) return Date.now();
    const n = Number(v);
    if (isNum(n) && n > 0) return n > 1e12 ? n : n * 1000;
    const ms = Date.parse(String(v));
    return isNaN(ms) ? Date.now() : ms;
  }

  /** BTCUSDT → BTC-USD; respeta guiones/barras y pares USDC. Función pura. */
  function coinbaseProductId(symbol) {
    const raw = String(symbol == null ? '' : symbol).trim().toUpperCase();
    if (!raw) return '';
    if (raw.indexOf('-') >= 0) return raw;               // ya es BTC-USD
    if (raw.indexOf('/') >= 0) return raw.replace('/', '-');
    let m = /^([A-Z0-9]{2,12})USDT$/.exec(raw);          // BTCUSDT → BTC-USD
    if (m) return m[1] + '-USD';
    m = /^([A-Z0-9]{2,12})USDC$/.exec(raw);              // BTCUSDC → BTC-USDC
    if (m) return m[1] + '-USDC';
    m = /^([A-Z0-9]{2,12})USD$/.exec(raw);               // BTCUSD → BTC-USD
    if (m) return m[1] + '-USD';
    if (/^[A-Z0-9]{2,12}$/.test(raw)) return raw + '-USD';
    return raw;
  }

  /** Producto Coinbase del spec (BTCUSDT → BTC-USD; respeta pares con guion). */
  function coinbaseDerivedProduct(spec) {
    const sources = (spec && spec.sources) || {};
    if (sources.coinbase && typeof sources.coinbase === 'string') return sources.coinbase.toUpperCase();
    return coinbaseProductId(spec && spec.id);
  }

  /** Filas de /candles de Coinbase Exchange: [t, low, high, open, close, volume] DESC → ASC. */
  function parseCoinbaseCandles(rows) {
    const out = [];
    if (!Array.isArray(rows)) return out;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!Array.isArray(r) || r.length < 6) continue;
      const t = Number(r[0]);
      const o = toFloat(r[3]);
      const h = toFloat(r[2]);
      const l = toFloat(r[1]);
      const c = toFloat(r[4]);
      const v = toFloat(r[5]);
      if (!isNum(t) || o == null || h == null || l == null || c == null) continue;
      out.push({ t: t, o: o, h: h, l: l, c: c, v: v == null || v < 0 ? 0 : v });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    const uniqOut = [];
    for (let i = 0; i < out.length; i++) {
      if (uniqOut.length && uniqOut[uniqOut.length - 1].t === out[i].t) uniqOut[uniqOut.length - 1] = out[i];
      else uniqOut.push(out[i]);
    }
    return uniqOut;
  }

  /** Velas de Coinbase Advanced: [{start, low, high, open, close, volume}] → ASC. */
  function parseCoinbaseAdvancedCandles(list) {
    const rows = [];
    if (!Array.isArray(list)) return rows;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!r) continue;
      rows.push([Number(r.start), r.low, r.high, r.open, r.close, r.volume]);
    }
    return parseCoinbaseCandles(rows);
  }

  /** Producto Advanced → campos de cotización normalizados (puro). */
  function parseCoinbaseProduct(data) {
    if (!data || typeof data !== 'object') return null;
    const price = toFloat(data.price);
    if (price == null) return null;
    const pct = toFloat(data.price_percentage_change_24h);
    let change = null;
    if (pct != null && (100 + pct) !== 0) change = (price * pct) / (100 + pct);
    return {
      price: price,
      change: change,
      changePct: pct,
      high: toFloat(data.high_24h),
      low: toFloat(data.low_24h),
      volume: toFloat(data.volume_24h)
    };
  }

  function coinbaseProductCandidates(spec) {
    const primary = coinbaseDerivedProduct(spec);
    const parts = primary.split('-');
    const base = parts[0];
    const quote = parts[1] || 'USD';
    const out = [primary];
    if (quote === 'USDT') out.push(base + '-USD', base + '-USDC');
    else if (quote === 'USD') out.push(base + '-USDC');
    else if (quote === 'USDC') out.push(base + '-USD');
    return uniq(out);
  }

  /** Lista /products cacheada 10 min (para elegir BTC-USD/BTC-USDC/...). */
  function coinbaseProductsList() {
    const hit = state.coinbaseProducts;
    if (hit && (Date.now() - hit.at) < COINBASE_PRODUCTS_TTL) return Promise.resolve(hit.ids);
    if (state.coinbaseProductsInflight) return state.coinbaseProductsInflight;
    const p = httpJson(COINBASE_API + '/products').then(function (res) {
      let ids = null;
      if (res.ok && Array.isArray(res.data)) {
        ids = new Set();
        for (let i = 0; i < res.data.length; i++) {
          const row = res.data[i];
          const id = row && (row.id || row.product_id);
          if (id) ids.add(String(id).toUpperCase());
        }
      }
      state.coinbaseProductsInflight = null;
      if (ids && ids.size) state.coinbaseProducts = { at: Date.now(), ids: ids };
      return ids;
    }, function () {
      state.coinbaseProductsInflight = null;
      return null;
    });
    state.coinbaseProductsInflight = p;
    return p;
  }

  function coinbaseResolveCandidates(spec) {
    return coinbaseProductsList().then(function (ids) {
      const candidates = coinbaseProductCandidates(spec);
      if (!ids || !ids.size) return { candidates: candidates };
      const existing = candidates.filter(function (c) { return ids.has(c.toUpperCase()); });
      if (existing.length) return { candidates: existing };
      const base = candidates[0].split('-')[0];
      const byBase = [];
      ids.forEach(function (id) {
        if (id.split('-')[0] === base && byBase.length < 4) byBase.push(id);
      });
      if (byBase.length) return { candidates: byBase };
      return { candidates: [], error: 'Coinbase no tiene el producto ' + candidates.join(' / ') + '.' };
    });
  }

  /**
   * Velas Coinbase Exchange: arrays [t, low, high, open, close, volume] DESC,
   * ~300 por petición → paginación hacia atrás con start/end; 30m/4h/1w se
   * agregan desde 15m/1h/1d respectivamente.
   */
  function coinbaseExchangeCandles(product, tf, limit, deadline) {
    const gran = COINBASE_GRAN[tf] || 3600;
    const factor = COINBASE_AGG[tf] || 1;
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const wantSrc = Math.min(want * factor, COINBASE_PAGE * COINBASE_MAX_PAGES);
    let collected = [];
    let pages = 0;
    let end = Math.floor(Date.now() / 1000);
    let lastError = null;

    function finish() {
      if (!collected.length) return { error: lastError || ('Coinbase: sin velas para ' + product) };
      let candles = sanitizeCandles(collected, COINBASE_PAGE * COINBASE_MAX_PAGES);
      if (factor > 1) candles = aggregateCandles(candles, gran * factor, want);
      candles = candles.slice(Math.max(0, candles.length - want));
      return {
        candles: candles,
        source: 'coinbase',
        meta: { product: product, granularity: gran, pages: pages, partial: candles.length < want, aggregated: factor > 1 }
      };
    }

    function page() {
      if (collected.length >= wantSrc || pages >= COINBASE_MAX_PAGES) return Promise.resolve(finish());
      if (Date.now() > deadline) { lastError = 'Coinbase: presupuesto de espera agotado'; return Promise.resolve(finish()); }
      const windowSize = Math.min(COINBASE_PAGE, wantSrc - collected.length);
      const start = end - windowSize * gran;
      const startIso = new Date(start * 1000).toISOString();
      const endIso = new Date(end * 1000).toISOString();
      const url = COINBASE_API + '/products/' + encodeURIComponent(product) + '/candles?granularity=' + gran +
        '&start=' + encodeURIComponent(startIso) + '&end=' + encodeURIComponent(endIso);
      return httpJson(url).then(function (res) {
        if (!res.ok) { lastError = 'Coinbase: ' + (res.error || 'sin respuesta'); return finish(); }
        if (!Array.isArray(res.data) || !res.data.length) { lastError = 'Coinbase: sin más histórico'; return finish(); }
        const rows = parseCoinbaseCandles(res.data);
        if (!rows.length) { lastError = 'Coinbase: velas no parseables'; return finish(); }
        collected = rows.concat(collected);
        pages++;
        const oldest = rows[0].t;
        if (oldest >= end) { lastError = 'Coinbase: sin progreso'; return finish(); }
        end = oldest - gran;
        return page();
      }, function (err) {
        lastError = 'Coinbase: ' + (err && err.message ? err.message : err);
        return finish();
      });
    }
    return page();
  }

  function coinbaseCandles(spec, tf, limit, deadline) {
    return coinbaseResolveCandidates(spec).then(function (resolved) {
      if (resolved.error) return { error: resolved.error };
      const candidates = resolved.candidates || [];
      let lastError = 'Coinbase: sin respuesta';
      function attempt(i) {
        if (i >= candidates.length || Date.now() > deadline) return Promise.resolve({ error: lastError });
        return coinbaseExchangeCandles(candidates[i], tf, limit, deadline).then(function (r) {
          if (r && r.candles && r.candles.length) return r;
          lastError = (r && r.error) || lastError;
          return attempt(i + 1);
        });
      }
      return attempt(0);
    });
  }

  /** Cotización cripto Coinbase: /ticker (precio) + /stats (open/high/low/vol). */
  function coinbaseQuote(spec, deadline) {
    return coinbaseResolveCandidates(spec).then(function (resolved) {
      if (resolved.error) return { error: resolved.error };
      const candidates = resolved.candidates || [];
      let lastError = 'Coinbase: sin cotización';
      function attempt(i) {
        if (i >= candidates.length || Date.now() > deadline) return Promise.resolve({ error: lastError });
        const product = candidates[i];
        const baseUrl = COINBASE_API + '/products/' + encodeURIComponent(product);
        return Promise.all([
          httpJson(baseUrl + '/stats'),
          httpJson(baseUrl + '/ticker')
        ]).then(function (results) {
          const stats = results[0] && results[0].ok ? results[0].data : null;
          const ticker = results[1] && results[1].ok ? results[1].data : null;
          if (!stats && !ticker) { lastError = 'Coinbase: sin datos para ' + product; return attempt(i + 1); }
          const tickerPrice = toFloat(ticker && ticker.price);
          const price = tickerPrice != null ? tickerPrice : toFloat(stats && stats.last);
          if (price == null) { lastError = 'Coinbase: sin precio para ' + product; return attempt(i + 1); }
          const open = toFloat(stats && stats.open);
          const change = open != null ? price - open : null;
          let volume = toFloat(stats && stats.volume);
          if (volume == null) volume = toFloat(ticker && ticker.volume);
          return {
            quote: {
              id: null,
              price: price,
              change: change,
              changePct: open ? (change / open) * 100 : null,
              high: toFloat(stats && stats.high),
              low: toFloat(stats && stats.low),
              volume: volume,
              ts: coinbaseTimeMs(ticker && ticker.time),
              source: 'coinbase',
              demo: false
            }
          };
        });
      }
      return attempt(0);
    });
  }

  /* ============================================================
   * Proveedores: Coinbase Advanced API (acciones/ETF, mejor esfuerzo)
   * Requiere proxy CORS (api.coinbase.com no permite CORS directo).
   * Productos tipo TICKER-USD / TICKER-USDC; disponibilidad depende de
   * región y cuenta (404/403 => error claro).
   * ============================================================ */
  const COINBASE_ADV_STEP = {
    ONE_MINUTE: 60, FIVE_MINUTE: 300, FIFTEEN_MINUTE: 900, THIRTY_MINUTE: 1800,
    ONE_HOUR: 3600, TWO_HOUR: 7200, SIX_HOUR: 21600, ONE_DAY: 86400
  };

  function coinbaseAdvancedCandidates(spec) {
    const out = [];
    const sources = (spec && spec.sources) || {};
    if (sources.coinbase && typeof sources.coinbase === 'string') out.push(sources.coinbase.toUpperCase());
    const id = String((spec && spec.id) || '').toUpperCase();
    out.push(id + '-USD', id + '-USDC');
    return uniq(out);
  }

  function coinbaseAdvancedJson(path, deadline) {
    if (!hasProxies()) {
      return Promise.resolve({ error: 'Coinbase Advanced requiere un proxy CORS configurado (Ajustes → Mercado).', noNetwork: true });
    }
    const urls = proxyUrls(COINBASE_ADV_API + path);
    let lastError = 'Coinbase: sin respuesta';
    let region = false;
    function attempt(i) {
      if (i >= urls.length || Date.now() > deadline) return Promise.resolve({ error: lastError, region: region });
      return httpJson(urls[i]).then(function (res) {
        if (!res.ok) {
          if (res.status === 404 || res.status === 403) region = true;
          lastError = 'Coinbase: ' + (res.error || 'sin respuesta');
          return attempt(i + 1);
        }
        return { data: res.data, region: region };
      });
    }
    return attempt(0);
  }

  function coinbaseAdvancedCandlesForProduct(product, tf, gran, factor, want, deadline) {
    const step = COINBASE_ADV_STEP[gran] || 86400;
    const wantSrc = Math.min(want * factor, COINBASE_ADV_PAGE * COINBASE_ADV_MAX_PAGES);
    let collected = [];
    let pages = 0;
    let end = Math.floor(Date.now() / 1000);
    let lastError = null;
    let region = false;

    function finish() {
      if (!collected.length) return { error: lastError || ('Coinbase: sin velas para ' + product), region: region };
      let candles = sanitizeCandles(collected, COINBASE_ADV_PAGE * COINBASE_ADV_MAX_PAGES);
      if (factor > 1) candles = aggregateCandles(candles, step * factor, want);
      candles = candles.slice(Math.max(0, candles.length - want));
      return {
        candles: candles,
        source: 'coinbase',
        meta: { product: product, granularity: gran, pages: pages, partial: candles.length < want, aggregated: factor > 1 }
      };
    }

    function page() {
      if (collected.length >= wantSrc || pages >= COINBASE_ADV_MAX_PAGES) return Promise.resolve(finish());
      if (Date.now() > deadline) { lastError = 'Coinbase: presupuesto de espera agotado'; return Promise.resolve(finish()); }
      const windowSize = Math.min(COINBASE_ADV_PAGE, wantSrc - collected.length);
      const start = end - windowSize * step;
      const path = '/products/' + encodeURIComponent(product) + '/candles?start=' +
        encodeURIComponent(new Date(start * 1000).toISOString()) + '&end=' +
        encodeURIComponent(new Date(end * 1000).toISOString()) + '&granularity=' + gran + '&limit=' + windowSize;
      return coinbaseAdvancedJson(path, deadline).then(function (res) {
        if (res.error) {
          lastError = res.error;
          region = region || !!res.region;
          return finish();
        }
        const list = res.data && Array.isArray(res.data.candles) ? res.data.candles : null;
        if (!list || !list.length) { lastError = 'Coinbase: sin más histórico'; return finish(); }
        const rows = parseCoinbaseAdvancedCandles(list);
        if (!rows.length) { lastError = 'Coinbase: velas no parseables'; return finish(); }
        collected = rows.concat(collected);
        pages++;
        const oldest = rows[0].t;
        if (oldest >= end) { lastError = 'Coinbase: sin progreso'; return finish(); }
        end = oldest - step;
        return page();
      }).catch(function (err) {
        lastError = 'Coinbase: ' + (err && err.message ? err.message : err);
        return finish();
      });
    }
    return page();
  }

  function coinbaseAdvancedCandles(spec, tf, limit, deadline) {
    const gran = COINBASE_ADV_GRAN[tf] || 'ONE_DAY';
    const factor = COINBASE_ADV_AGG[tf] || 1;
    const want = clamp(Math.floor(Number(limit)) || 600, 5, MAX_LIMIT);
    const candidates = coinbaseAdvancedCandidates(spec);
    let regionHit = false;
    function attempt(i) {
      if (i >= candidates.length) {
        return Promise.resolve({
          error: regionHit
            ? 'Coinbase no expone acciones en tu región/cuenta (' + spec.id + ').'
            : 'Coinbase: sin datos para ' + spec.id + '.',
          region: regionHit
        });
      }
      return coinbaseAdvancedCandlesForProduct(candidates[i], tf, gran, factor, want, deadline).then(function (r) {
        if (r && r.candles && r.candles.length) return r;
        if (r && r.region) regionHit = true;
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function coinbaseAdvancedQuote(spec, deadline) {
    const candidates = coinbaseAdvancedCandidates(spec);
    let regionHit = false;
    function attempt(i) {
      if (i >= candidates.length) {
        return Promise.resolve({
          error: regionHit
            ? 'Coinbase no expone acciones en tu región/cuenta (' + spec.id + ').'
            : 'Coinbase: sin cotización para ' + spec.id + '.'
        });
      }
      return coinbaseAdvancedJson('/products/' + encodeURIComponent(candidates[i]), deadline).then(function (res) {
        if (res.error) {
          if (res.region) regionHit = true;
          return attempt(i + 1);
        }
        const parsed = parseCoinbaseProduct(res.data);
        if (!parsed) return attempt(i + 1);
        return {
          quote: {
            id: null,
            price: parsed.price,
            change: parsed.change,
            changePct: parsed.changePct,
            high: parsed.high,
            low: parsed.low,
            volume: parsed.volume,
            ts: Date.now(),
            source: 'coinbase',
            demo: false
          }
        };
      });
    }
    return attempt(0);
  }

  /* ============================================================
   * Resolución de proveedores
   * ============================================================ */
  /* ============================================================
   * Orden y disponibilidad de proveedores (SPEC §23.1)
   * ============================================================ */
  function providerAvailable(name, spec, tf) {
    const sources = (spec && spec.sources) || {};
    if (name === 'twelvedata') return !!config.twelveKey && !!sources.twelvedata;
    if (name === 'finnhub') return !!config.finnhubKey && !!sources.finnhub;
    if (name === 'alphavantage') return !!config.alphaVantageKey && !!sources.alphavantage;
    if (name === 'yahoo') return !!sources.yahoo; // el proxy se valida dentro (falla rápido)
    if (name === 'frankfurter') return spec.type === 'fx' && !!frankfurterPair(spec) && tf === '1d';
    if (name === 'binance') return spec.type === 'crypto' && !!sources.binance;
    // Coinbase Advanced (acciones/ETF) es "mejor esfuerzo": sin proxy no se intenta.
    if (name === 'coinbase') {
      if (spec.type !== 'stock' && spec.type !== 'etf' && spec.type !== 'index') return false;
      return hasProxies();
    }
    return false;
  }

  /** Orden auto: Twelve Data → Finnhub → Alpha Vantage → Yahoo → Coinbase → demo. */
  function providerOrder(spec, tf) {
    const provider = String(config.stockProvider || 'auto');
    if (provider === 'demo') return [];
    const order = [];
    if (provider === 'auto') {
      order.push('twelvedata', 'finnhub', 'alphavantage', 'yahoo', 'coinbase');
      if (spec.type === 'fx' && tf === '1d') order.push('frankfurter');
    } else {
      order.push(provider);
      // Frankfurter es respaldo libre para FX diario aunque se elija otro proveedor.
      if (spec.type === 'fx' && tf === '1d' && provider !== 'frankfurter') order.push('frankfurter');
    }
    return order;
  }

  function providerCandleRun(name, spec, tf, limit, deadline) {
    const sources = spec.sources || {};
    if (name === 'twelvedata') {
      return function () { return twelvedataCandles(sources.twelvedata, tf, limit); };
    }
    if (name === 'finnhub') {
      return function () { return finnhubCandles(sources.finnhub, tf, limit, deadline); };
    }
    if (name === 'alphavantage') {
      return function () { return alphaVantageCandles(sources.alphavantage, tf, limit); };
    }
    if (name === 'yahoo') {
      return function () { return yahooCandles(sources.yahoo, tf, limit, deadline); };
    }
    if (name === 'frankfurter') {
      return function () { return frankfurterCandles(spec, tf, limit); };
    }
    if (name === 'coinbase') {
      return function () { return coinbaseAdvancedCandles(spec, tf, limit, deadline); };
    }
    return null;
  }

  function providerQuoteRun(name, spec, deadline) {
    const sources = spec.sources || {};
    if (name === 'twelvedata') return function () { return twelvedataQuote(sources.twelvedata); };
    if (name === 'finnhub') return function () { return finnhubQuote(sources.finnhub); };
    if (name === 'alphavantage') return function () { return alphaVantageQuote(sources.alphavantage); };
    if (name === 'yahoo') return function () { return yahooQuote(sources.yahoo, deadline); };
    if (name === 'frankfurter') return function () { return frankfurterQuote(spec); };
    if (name === 'coinbase') return function () { return coinbaseAdvancedQuote(spec, deadline); };
    return null;
  }

  function buildCandleAttempts(spec, tf, limit) {
    const attempts = [];
    const deadline = Date.now() + PROVIDER_BUDGET;
    const sources = spec.sources || {};

    if (spec.type === 'crypto') {
      const cryptoSource = String(config.cryptoSource || 'auto');
      const wantBinance = cryptoSource === 'auto' || cryptoSource === 'binance';
      const wantCoinbase = cryptoSource === 'auto' || cryptoSource === 'coinbase';
      if (wantBinance) {
        const sym = sources.binance || spec.id;
        binanceHosts().forEach(function (host) {
          attempts.push({
            source: 'binance',
            run: function () { return binanceKlines(sym, tf, limit, host, deadline); }
          });
        });
      }
      if (wantCoinbase) {
        attempts.push({
          source: 'coinbase',
          run: function () { return coinbaseCandles(spec, tf, limit, deadline); }
        });
      }
      return attempts;
    }

    const order = providerOrder(spec, tf);
    order.forEach(function (name) {
      if (!providerAvailable(name, spec, tf)) return;
      const run = providerCandleRun(name, spec, tf, limit, deadline);
      if (run) attempts.push({ source: name, run: run });
    });
    return attempts;
  }

  function noProviderError(spec, tf) {
    if (spec.type === 'crypto') {
      const cryptoSource = String(config.cryptoSource || 'auto');
      if (cryptoSource === 'binance') {
        return 'No se pudo obtener datos de Binance (hosts: ' + binanceHosts().join(', ') + ').';
      }
      if (cryptoSource === 'coinbase') {
        return 'No se pudo obtener datos de Coinbase para ' + spec.id + '.';
      }
      return 'No se pudo obtener datos de Binance ni Coinbase para ' + spec.id + '.';
    }
    const provider = String(config.stockProvider || 'auto');
    if (provider === 'twelvedata' && !config.twelveKey) {
      return 'Twelve Data requiere una clave API gratuita (Ajustes → Mercado).';
    }
    if (provider === 'finnhub' && !config.finnhubKey) {
      return 'Finnhub requiere una clave API gratuita (Ajustes → Mercado).';
    }
    if (provider === 'alphavantage' && !config.alphaVantageKey) {
      return 'Alpha Vantage requiere una clave API gratuita (Ajustes → Mercado).';
    }
    if (provider === 'frankfurter' && !(spec.type === 'fx' && (tf || '1d') === '1d')) {
      return 'Frankfurter solo ofrece histórico diario de divisas (1d).';
    }
    if (provider === 'yahoo' && !hasProxies()) {
      return 'Yahoo requiere un proxy CORS configurado (Ajustes → Mercado).';
    }
    if (provider === 'coinbase' && !hasProxies()) {
      return 'Coinbase Advanced requiere un proxy CORS configurado (Ajustes → Mercado); Coinbase no expone acciones en tu región/cuenta sin él.';
    }
    if (provider === 'auto' && !config.twelveKey && !config.finnhubKey && !config.alphaVantageKey && !hasProxies()) {
      if (spec.type === 'fx') {
        return 'No se pudo obtener datos FX (Frankfurter sin respuesta; configura clave o proxy en Ajustes → Mercado).';
      }
      return 'Configure una clave (Twelve Data, Finnhub o Alpha Vantage) o un proxy CORS para Yahoo/Coinbase en Ajustes → Mercado.';
    }
    return 'Sin proveedor disponible para ' + spec.id + '.';
  }

  function demoOrEmpty(spec, tf, limit, error) {
    if (isDemoAllowed()) {
      const candles = demoCandles(spec, tf, limit);
      return {
        candles: candles,
        source: 'demo',
        demo: true,
        error: error || null,
        meta: metaFor(spec, tf, 'demo', candles.length, null, { notes: 'Datos sintéticos deterministas (modo demo).' })
      };
    }
    return {
      candles: [],
      source: null,
      demo: false,
      error: error || 'Sin datos',
      meta: metaFor(spec, tf, null, 0, null)
    };
  }

  function fetchCandles(spec, tf, limit) {
    const attempts = buildCandleAttempts(spec, tf, limit);
    const deadline = Date.now() + PROVIDER_BUDGET;
    let lastError = null;

    if (!attempts.length) {
      // Modo demo explícito: no es un fallo, es la configuración elegida.
      if (config.stockProvider === 'demo' && isDemoAllowed()) {
        commitStatus(function (s) { s.demo = true; s.provider = 'demo'; s.lastError = null; });
        return Promise.resolve(demoOrEmpty(spec, tf, limit, null));
      }
      const err = noProviderError(spec, tf);
      noteProviderFailure(spec, err);
      return Promise.resolve(demoOrEmpty(spec, tf, limit, err));
    }

    function attempt(index) {
      if (index >= attempts.length) {
        const err = lastError || noProviderError(spec, tf);
        noteProviderFailure(spec, err);
        return Promise.resolve(demoOrEmpty(spec, tf, limit, err));
      }
      if (Date.now() > deadline) {
        const err = 'Sin respuesta de los proveedores en 16 s. ' + (lastError || '');
        noteProviderFailure(spec, err);
        return Promise.resolve(demoOrEmpty(spec, tf, limit, err.trim()));
      }
      const att = attempts[index];
      return Promise.resolve().then(function () { return att.run(); }).then(function (res) {
        if (res && res.candles && res.candles.length) {
          const payload = {
            candles: res.candles,
            source: res.source || att.source,
            demo: false,
            error: null,
            meta: metaFor(spec, tf, res.source || att.source, res.candles.length, res.host || null, res.meta ? { providerMeta: res.meta } : null)
          };
          noteProviderSuccess(spec, payload.source, { host: res.host, ws: false });
          return payload;
        }
        lastError = (res && res.error) || ('Proveedor ' + att.source + ' sin datos.');
        if (res && res.noNetwork) lastError += ' (no se intentó la red)';
        return attempt(index + 1);
      }, function (err) {
        lastError = 'Error con ' + att.source + ': ' + (err && err.message ? err.message : err);
        return attempt(index + 1);
      });
    }
    return attempt(0);
  }

  /* ============================================================
   * candles() — nunca rechaza por fallo de proveedor
   * ============================================================ */
  function candles(specOrId, interval, opts) {
    opts = opts || {};
    let spec;
    try {
      spec = byId(specOrId);
    } catch (_) {
      spec = syntheticSpec('CUSTOM');
    }
    const tf = normalizeInterval(interval);
    const limit = clamp(Math.floor(Number(opts.limit)) || 600, 5, MAX_LIMIT);
    const force = !!opts.force;
    // `noCache:true` para sondeos internos (vela en curso, cotización derivada):
    // nunca leen ni escriben la caché del gráfico.
    const noCache = opts.noCache === true;
    const key = spec.id + '|' + tf;

    if (!force && !noCache) {
      const hit = cacheGet(key, limit); // un hit más corto que `limit` no sirve
      if (hit) return Promise.resolve(cloneResult(hit, true, limit));
    }
    // La deduplicación exige la MISMA petición: incluye limit y modo caché para
    // que un sondeo interno (12 velas, noCache) no se comparta con el gráfico.
    return withDedupe('candles:' + key + '|' + limit + (noCache ? '|nc' : ''), function () {
      return fetchCandles(spec, tf, limit).catch(function (err) {
        return demoOrEmpty(spec, tf, limit, 'Error interno: ' + (err && err.message ? err.message : err));
      });
    }).then(function (payload) {
      if (payload && payload.meta && (payload.candles || []).length < limit) {
        // El proveedor ya dio todo su histórico disponible: no refetchear.
        payload.meta.capped = true;
      }
      if (payload && !noCache) {
        cacheSet(key, {
          candles: payload.candles,
          source: payload.source,
          demo: payload.demo,
          error: payload.error,
          meta: payload.meta
        });
      }
      return cloneResult(payload, false);
    }).catch(function (err) {
      return demoOrEmpty(spec, tf, limit, 'Error interno: ' + (err && err.message ? err.message : err));
    });
  }

  /* ============================================================
   * Cotizaciones: obtención y reparto a suscriptores
   * ============================================================ */
  function deliverQuote(id, quote, source) {
    if (!quote) return;
    const q = cloneQuote(quote);
    q.id = id;
    if (source) q.source = source;
    state.quotes.set(id, { quote: q, at: Date.now() });
    const meta = { source: q.source, ts: q.ts || Date.now() };
    state.quoteSubs.forEach(function (entry) {
      if (!entry.ids.has(id)) return;
      const map = {};
      let any = false;
      entry.ids.forEach(function (sid) {
        const hit = state.quotes.get(sid);
        if (hit) { map[sid] = cloneQuote(hit.quote); any = true; }
      });
      if (any) safeCall(entry.cb, map, meta);
    });
  }

  function cachedQuote(id, maxAge) {
    const hit = state.quotes.get(id);
    if (!hit) return null;
    if (Date.now() - hit.at > (maxAge || QUOTE_TTL)) return null;
    return cloneQuote(hit.quote);
  }

  function buildQuoteAttempts(spec) {
    const attempts = [];
    const sources = spec.sources || {};
    const deadline = Date.now() + PROVIDER_BUDGET;

    if (spec.type === 'crypto') {
      const cryptoSource = String(config.cryptoSource || 'auto');
      const wantBinance = cryptoSource === 'auto' || cryptoSource === 'binance';
      const wantCoinbase = cryptoSource === 'auto' || cryptoSource === 'coinbase';
      if (wantBinance) {
        const sym = sources.binance || spec.id;
        binanceHosts().forEach(function (host) {
          attempts.push({
            source: 'binance',
            run: function () { return binanceTickers([sym], host); }
          });
        });
      }
      if (wantCoinbase) {
        attempts.push({
          source: 'coinbase',
          run: function () { return coinbaseQuote(spec, deadline); }
        });
      }
    } else {
      const order = providerOrder(spec, '1d');
      order.forEach(function (name) {
        if (!providerAvailable(name, spec, '1d')) return;
        const run = providerQuoteRun(name, spec, deadline);
        if (run) attempts.push({ source: name, run: run });
      });
    }

    // Último recurso: derivar la cotización de las propias velas del proveedor.
    attempts.push({
      source: 'candles',
      run: function () {
        return candles(spec, spec.type === 'crypto' ? '1h' : '1d', { limit: 30, force: true, noCache: true }).then(function (res) {
          if (!res || !res.candles || res.candles.length < 2) {
            return { error: (res && res.error) || 'Sin velas para derivar la cotización.' };
          }
          const q = quoteFromCandles(spec, res.candles, res.source, res.demo);
          if (!q) return { error: 'No se pudo derivar la cotización.' };
          return { quote: q };
        });
      }
    });
    return attempts;
  }

  function fetchQuote(spec) {
    const demoForced = feedKind(spec) === 'demo' && isDemoAllowed();
    if (demoForced) {
      const q = demoQuote(spec);
      commitStatus(function (s) { s.provider = 'demo'; s.demo = true; s.ts = Date.now(); });
      return Promise.resolve(q);
    }
    const attempts = buildQuoteAttempts(spec);
    let lastError = null;
    function attempt(i) {
      if (i >= attempts.length) {
        noteProviderFailure(spec, lastError || 'Sin cotización disponible.');
        if (isDemoAllowed()) {
          const q = demoQuote(spec);
          commitStatus(function (s) { s.provider = 'demo'; s.demo = true; });
          return Promise.resolve(q);
        }
        return Promise.resolve(null);
      }
      return Promise.resolve().then(function () { return attempts[i].run(); }).then(function (res) {
        let q = null;
        if (res && res.quote) q = res.quote;
        else if (res && res.quotes && res.quotes.length) q = res.quotes[0].quote;
        if (q && isNum(q.price)) {
          q.id = spec.id;
          noteProviderSuccess(spec, q.source || attempts[i].source, { ws: false });
          return q;
        }
        lastError = (res && res.error) || ('Proveedor ' + attempts[i].source + ' sin cotización.');
        return attempt(i + 1);
      }, function (err) {
        lastError = 'Error con ' + attempts[i].source + ': ' + (err && err.message ? err.message : err);
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function quote(specOrId) {
    let spec;
    try { spec = byId(specOrId); } catch (_) { spec = syntheticSpec('CUSTOM'); }
    const cached = cachedQuote(spec.id, QUOTE_TTL);
    if (cached) return Promise.resolve(cached);
    return withDedupe('quote:' + spec.id, function () { return fetchQuote(spec); })
      .then(function (q) {
        if (q) state.quotes.set(spec.id, { quote: cloneQuote(q), at: Date.now() });
        return q ? cloneQuote(q) : null;
      })
      .catch(function () { return null; });
  }

  /* ============================================================
   * extendedQuote(): pre-mercado / post-mercado (Yahoo, SPEC §34)
   * ============================================================ */
  function extendedError(error) {
    return {
      ok: false,
      source: 'yahoo',
      marketState: 'closed',
      hasPrePost: false,
      pre: null,
      post: null,
      ts: Date.now(),
      error: error || null
    };
  }

  function fetchExtendedQuote(spec) {
    const symbol = (spec.sources && spec.sources.yahoo) || spec.id;
    const target = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) +
      '?interval=1m&range=1d&includePrePost=true';
    const urls = proxyUrls(target);
    // Timeout corto (SPEC §34): no bloquea la UI por un proveedor lento.
    const deadline = Date.now() + 8000;
    let lastError = 'sin respuesta';
    function attempt(i) {
      if (i >= urls.length || Date.now() > deadline) {
        return Promise.resolve(extendedError('Yahoo: ' + lastError));
      }
      return httpJson(urls[i]).then(function (res) {
        if (!res.ok) { lastError = res.error || 'sin respuesta'; return attempt(i + 1); }
        const data = res.data;
        const chart = data && data.chart;
        if (!chart || chart.error || !chart.result || !chart.result[0]) {
          lastError = (chart && chart.error && chart.error.description) || 'respuesta inválida';
          return attempt(i + 1);
        }
        const result = chart.result[0];
        const quoteObj = result.indicators && result.indicators.quote && result.indicators.quote[0];
        const parsed = parseExtendedQuote(
          result.meta || null,
          result.timestamp || [],
          (quoteObj && quoteObj.close) || [],
          Math.floor(Date.now() / 1000)
        );
        return Object.assign({}, parsed, { source: 'yahoo' });
      }, function (err) {
        lastError = (err && err.message) || String(err);
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  /**
   * Cotización extendida para acciones/ETF/índices vía Yahoo (includePrePost).
   * Cache 60 s por símbolo y dedupe de peticiones en vuelo; nunca lanza.
   * `opts.force === true` ignora la caché.
   */
  function extendedQuote(specOrId, opts) {
    opts = opts || {};
    let spec;
    try { spec = byId(specOrId); } catch (_) { spec = syntheticSpec('CUSTOM'); }
    const id = spec.id;
    if (['stock', 'etf', 'index'].indexOf(spec.type) < 0) {
      return Promise.resolve(extendedError('La cotización extendida solo está disponible para acciones, ETF e índices.'));
    }
    const hit = state.extended.get(id);
    if (!opts.force && hit && (Date.now() - hit.at) < EXTENDED_TTL) {
      return Promise.resolve(Object.assign({}, hit.payload, { cached: true }));
    }
    if (!hasProxies()) {
      return Promise.resolve(extendedError('Yahoo requiere un proxy CORS configurado (Ajustes → Mercado).'));
    }
    return withDedupe('extended:' + id, function () { return fetchExtendedQuote(spec); })
      .then(function (payload) {
        // Se cachea también el "sin datos" para no martillear al proveedor 60 s.
        state.extended.set(id, { at: Date.now(), payload: payload });
        return payload;
      })
      .catch(function (err) {
        return extendedError('No se pudo obtener la cotización extendida: ' + ((err && err.message) || err));
      });
  }

  /* ============================================================
   * Modo de alimentación por símbolo (ws / rest / demo)
   * ============================================================ */
  function failureActive(spec) {
    const f = state.failures.get(spec.id);
    if (!f) return false;
    return f.count >= 2 && (Date.now() - f.at) < 300000;
  }

  function providerConfigured(name) {
    if (name === 'twelvedata') return !!config.twelveKey;
    if (name === 'finnhub') return !!config.finnhubKey;
    if (name === 'alphavantage') return !!config.alphaVantageKey;
    if (name === 'yahoo') return hasProxies();
    if (name === 'coinbase') return hasProxies(); // Advanced API exige proxy CORS
    if (name === 'frankfurter') return true; // sin clave
    return false;
  }

  function cryptoUsesWs() {
    return String(config.cryptoSource || 'auto') !== 'coinbase' && !!getWebSocket();
  }

  function feedKind(spec) {
    if (!spec) return 'demo';
    if (spec.type === 'crypto') {
      if (String(config.cryptoSource || 'auto') === 'coinbase') return 'rest';
      return getWebSocket() ? 'ws' : 'rest';
    }
    if (failureActive(spec)) return isDemoAllowed() ? 'demo' : 'rest';
    const provider = String(config.stockProvider || 'auto');
    if (provider === 'demo') return isDemoAllowed() ? 'demo' : 'rest';
    if (provider === 'auto') {
      if (config.twelveKey || config.finnhubKey || config.alphaVantageKey || hasProxies()) return 'rest';
      if (spec.type === 'fx') return 'rest'; // Frankfurter es libre (sin clave)
      return isDemoAllowed() ? 'demo' : 'rest';
    }
    if (provider === 'frankfurter') return spec.type === 'fx' ? 'rest' : (isDemoAllowed() ? 'demo' : 'rest');
    return providerConfigured(provider) ? 'rest' : (isDemoAllowed() ? 'demo' : 'rest');
  }

  /* ============================================================
   * WebSocket de Binance (una conexión compartida)
   * ============================================================ */
  function wsBaseUrl() {
    const host = String(config.cryptoHost || 'api.binance.com').toLowerCase();
    if (host === 'api.binance.com' || !host) return WS_BASES['api.binance.com'];
    return WS_BASES[host] || ('wss://' + host.replace(/^https?:\/\//, '').replace(/^api\./, 'stream.') + ':9443');
  }

  function quoteUnionIds() {
    const ids = [];
    state.quoteSubs.forEach(function (entry) {
      entry.ids.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    });
    return ids;
  }

  function binanceSymbolOf(spec) {
    return (spec.sources && spec.sources.binance) || (spec.type === 'crypto' ? spec.id : null);
  }

  function desiredStreams() {
    const map = new Map();
    if (!getWebSocket() || String(config.cryptoSource || 'auto') === 'coinbase') return map;
    state.klineSubs.forEach(function (entry) {
      if (entry.spec.type !== 'crypto') return;
      const sym = binanceSymbolOf(entry.spec);
      if (!sym) return;
      const stream = String(sym).toLowerCase() + '@kline_' + (BINANCE_TF[entry.tf] || '1h');
      map.set(stream, { kind: 'kline', id: entry.spec.id, tf: entry.tf, stream: stream, spec: entry.spec });
    });
    quoteUnionIds().forEach(function (id) {
      const spec = byId(id);
      if (spec.type !== 'crypto') return;
      if (feedKind(spec) === 'demo') return;
      const sym = binanceSymbolOf(spec);
      if (!sym) return;
      const stream = String(sym).toLowerCase() + '@miniTicker';
      if (!map.has(stream)) map.set(stream, { kind: 'quote', id: spec.id, stream: stream, spec: spec });
    });
    return map;
  }

  function needsWs() {
    if (!cryptoUsesWs()) return false;
    let need = false;
    state.klineSubs.forEach(function (entry) {
      if (need) return;
      if (entry.spec.type === 'crypto' && feedKind(entry.spec) !== 'demo') need = true;
    });
    if (!need) {
      quoteUnionIds().forEach(function (id) {
        if (need) return;
        const spec = byId(id);
        if (spec.type === 'crypto' && feedKind(spec) !== 'demo') need = true;
      });
    }
    return need;
  }

  function closeWs() {
    if (state.wsTimer) { clearTimeout(state.wsTimer); state.wsTimer = null; }
    if (state.wsSyncTimer) { clearTimeout(state.wsSyncTimer); state.wsSyncTimer = null; }
    const ws = state.ws;
    state.ws = null;
    state.wsReady = false;
    state.wsNames = [];
    state.wsStreamInfo = null;
    state.wsAttempts = 0;
    if (ws) {
      try {
        ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null;
        ws.close();
      } catch (_) { /* ignore */ }
    }
    commitStatus(function (s) { s.crypto.connected = false; });
  }

  function findStreamDesc(data) {
    if (!data || !state.wsStreamInfo) return null;
    const sym = String(data.s || '').toUpperCase();
    let found = null;
    state.wsStreamInfo.forEach(function (desc) {
      if (found) return;
      const binSym = String(binanceSymbolOf(desc.spec) || '').toUpperCase();
      if (binSym !== sym) return;
      if (desc.kind === 'kline') {
        if (data.e === 'kline' && data.k) {
          const tf = BINANCE_TF[desc.tf] || '1h';
          if (String(data.k.i) === tf) found = desc;
        }
      } else if (/MiniTicker/i.test(String(data.e || ''))) {
        found = desc;
      }
    });
    return found;
  }

  function quoteFromMiniTicker(spec, d) {
    const price = toFloat(d.c);
    if (price == null) return null;
    const open = toFloat(d.o);
    const change = open != null ? price - open : null;
    return {
      id: spec.id,
      price: price,
      change: change,
      changePct: open ? (change / open) * 100 : null,
      high: toFloat(d.h),
      low: toFloat(d.l),
      volume: toFloat(d.v),
      ts: toFloat(d.E) || Date.now(),
      source: 'binance-ws',
      demo: false
    };
  }

  function handleWsMessage(ev) {
    let payload;
    try {
      const raw = ev && ev.data !== undefined ? ev.data : ev;
      payload = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_) {
      return;
    }
    if (!payload) return;
    const data = payload.data || payload;
    let desc = payload.stream && state.wsStreamInfo ? state.wsStreamInfo.get(payload.stream) : null;
    if (!desc) desc = findStreamDesc(data);
    if (!desc) return;

    if (data.e === 'kline' && data.k) {
      const k = data.k;
      const candle = {
        t: Math.floor(Number(k.t) / 1000),
        o: toFloat(k.o), h: toFloat(k.h), l: toFloat(k.l), c: toFloat(k.c), v: toFloat(k.v) || 0
      };
      if (!isNum(candle.t) || candle.o == null || candle.h == null || candle.l == null || candle.c == null) return;
      dispatchKline(desc.id + '|' + desc.tf, candle, !!k.x, 'binance-ws', false);
      return;
    }
    if (/MiniTicker/i.test(String(data.e || ''))) {
      const q = quoteFromMiniTicker(desc.spec, data);
      if (q) deliverQuote(desc.id, q, 'binance-ws');
    }
  }

  function connectWs(names) {
    const WS = getWebSocket();
    if (!WS) { handleWsDown('WebSocket no disponible'); return; }
    const url = wsBaseUrl() + '/stream?streams=' + names.join('/');
    let ws;
    try {
      ws = new WS(url);
    } catch (e) {
      handleWsDown('no se pudo abrir la conexión');
      return;
    }
    state.ws = ws;
    state.wsNames = names;
    ws.onopen = function () {
      if (state.ws !== ws) return;
      state.wsReady = true;
      state.wsAttempts = 0;
      state.wsDisabledUntil = 0;
      commitStatus(function (s) {
        s.crypto.connected = true;
        s.crypto.host = config.cryptoHost;
        s.lastError = null;
      });
      syncEngines();
    };
    ws.onmessage = handleWsMessage;
    ws.onerror = function () { /* el cierre se gestiona en onclose */ };
    ws.onclose = function () {
      if (state.ws !== ws) return;
      state.ws = null;
      state.wsReady = false;
      commitStatus(function (s) { s.crypto.connected = false; });
      handleWsDown('conexión cerrada');
    };
  }

  function handleWsDown(reason) {
    if (!needsWs()) return;
    const attempt = state.wsAttempts || 0;
    if (attempt >= MAX_WS_RETRIES) {
      state.wsAttempts = 0;
      state.wsDisabledUntil = Date.now() + WS_DISABLED_MS;
      commitStatus(function (s) {
        s.crypto.connected = false;
        s.lastError = 'WebSocket no disponible (' + reason + '). Actualizando por REST cada ' + config.pollSec + ' s.';
      });
      syncEngines();
      return;
    }
    state.wsAttempts = attempt + 1;
    const delay = Math.min(15000, 1000 * Math.pow(2, attempt));
    if (state.wsTimer) clearTimeout(state.wsTimer);
    state.wsTimer = setTimeout(function () {
      state.wsTimer = null;
      if (!needsWs()) return;
      if (state.wsDisabledUntil && Date.now() < state.wsDisabledUntil) return;
      const desired = desiredStreams();
      const names = Array.from(desired.keys()).sort();
      if (!names.length) return;
      state.wsStreamInfo = desired;
      connectWs(names);
    }, delay);
  }

  function syncWsNow() {
    if (state.wsTimer) return; // reintento programado
    const desired = desiredStreams();
    const names = Array.from(desired.keys()).sort();
    if (!names.length) {
      if (state.ws) closeWs();
      return;
    }
    if (state.ws && state.wsReady) {
      if (state.wsNames.length === names.length && names.every(function (n) { return state.wsNames.indexOf(n) >= 0; })) return;
      closeWs();
    }
    if (state.ws) return; // conectando
    if (state.wsDisabledUntil && Date.now() < state.wsDisabledUntil) return;
    state.wsStreamInfo = desired;
    connectWs(names);
  }

  function applyWsConfig() {
    if (state.wsSyncTimer) return;
    state.wsSyncTimer = setTimeout(function () {
      state.wsSyncTimer = null;
      try { syncWsNow(); } catch (e) { U.log('ws sync error', e); }
    }, 120);
  }

  /* ============================================================
   * Polling REST (respaldo de WS + acciones/índices/FX)
   * ============================================================ */
  function ensurePoller() {
    if (state.poller) return;
    const ms = clamp(Math.floor(Number(config.pollSec)) || 20, 1, 300) * 1000;
    state.poller = setInterval(pollTick, ms);
    setTimeout(pollTick, 50);
  }
  function stopPoller() {
    if (state.poller) { clearInterval(state.poller); state.poller = null; }
    state.pollBusy = false;
  }

  function pollTick() {
    if (state.pollBusy) return;
    const ids = quoteUnionIds();
    if (!ids.length) return;
    const cryptoSpecs = [], restSpecs = [], demoSpecs = [];
    ids.forEach(function (id) {
      const spec = byId(id);
      const kind = feedKind(spec);
      if (kind === 'demo') demoSpecs.push(spec);
      else if (spec.type === 'crypto') {
        if (!state.wsReady) cryptoSpecs.push(spec);
      } else restSpecs.push(spec);
    });
    demoSpecs.forEach(function (spec) {
      if (isDemoAllowed()) deliverQuote(spec.id, demoQuote(spec), 'demo');
    });
    if (!cryptoSpecs.length && !restSpecs.length) return;
    state.pollBusy = true;

    let chain = Promise.resolve();
    if (cryptoSpecs.length) {
      chain = chain.then(function () {
        const cryptoSource = String(config.cryptoSource || 'auto');
        const wantBinance = cryptoSource === 'auto' || cryptoSource === 'binance';
        const wantCoinbase = cryptoSource === 'auto' || cryptoSource === 'coinbase';
        function deliverDemo() {
          if (isDemoAllowed()) cryptoSpecs.forEach(function (spec) { deliverQuote(spec.id, demoQuote(spec), 'demo'); });
          return null;
        }
        function coinbaseFallback() {
          if (!wantCoinbase) {
            cryptoSpecs.forEach(function (spec) { noteProviderFailure(spec, 'Sin cotización cripto disponible.'); });
            return deliverDemo();
          }
          let cbChain = Promise.resolve();
          cryptoSpecs.forEach(function (spec) {
            cbChain = cbChain.then(function () {
              return coinbaseQuote(spec, Date.now() + PROVIDER_BUDGET).then(function (res) {
                if (res && res.quote && isNum(res.quote.price)) {
                  res.quote.id = spec.id;
                  noteProviderSuccess(spec, 'coinbase', { ws: false });
                  deliverQuote(spec.id, res.quote, 'coinbase');
                  return;
                }
                noteProviderFailure(spec, (res && res.error) || 'Coinbase sin cotización.');
                if (isDemoAllowed()) deliverQuote(spec.id, demoQuote(spec), 'demo');
              });
            });
          });
          return cbChain;
        }
        if (!wantBinance) return coinbaseFallback();
        const symbols = cryptoSpecs.map(function (s) { return binanceSymbolOf(s); }).filter(Boolean);
        if (!symbols.length) return coinbaseFallback();
        let hostList = binanceHosts();
        let idx = 0;
        function attemptHost() {
          if (idx >= hostList.length) return coinbaseFallback();
          const host = hostList[idx++];
          return binanceTickers(symbols, host).then(function (res) {
            if (!res || !res.quotes) return attemptHost();
            res.quotes.forEach(function (item) {
              const spec = cryptoSpecs.find(function (s) { return String(binanceSymbolOf(s)).toUpperCase() === item.symbol; });
              if (spec) {
                noteProviderSuccess(spec, 'binance', { host: host, ws: state.wsReady });
                deliverQuote(spec.id, item.quote, 'binance');
              }
            });
            return null;
          });
        }
        return attemptHost();
      });
    }
    restSpecs.forEach(function (spec) {
      chain = chain.then(function () {
        return fetchQuote(spec).then(function (q) {
          if (q) deliverQuote(spec.id, q, q.source || 'rest');
        });
      });
    });
    chain.catch(function () { /* nunca propagar */ }).then(function () {
      state.pollBusy = false;
    });
  }

  /* ============================================================
   * Emisor demo de cotizaciones (~1,5 s)
   * ============================================================ */
  function ensureDemoTimer() {
    if (state.demoTimer) return;
    state.demoTimer = setInterval(function () {
      const ids = quoteUnionIds();
      ids.forEach(function (id) {
        const spec = byId(id);
        if (feedKind(spec) !== 'demo') return;
        if (!isDemoAllowed()) return;
        deliverQuote(spec.id, demoQuote(spec), 'demo');
      });
    }, DEMO_TICK_MS);
  }
  function stopDemoTimer() {
    if (state.demoTimer) { clearInterval(state.demoTimer); state.demoTimer = null; }
  }

  /* ============================================================
   * Motor de suscripciones
   * ============================================================ */
  function syncEngines() {
    try {
      const ids = quoteUnionIds();
      let needDemo = false, needWs = false, needPoll = false;
      ids.forEach(function (id) {
        const spec = byId(id);
        const kind = feedKind(spec);
        if (kind === 'demo') { if (isDemoAllowed()) needDemo = true; }
        else if (spec.type === 'crypto') {
          if (cryptoUsesWs()) needWs = true;
          else needPoll = true; // cryptoSource:'coinbase' → REST
        } else needPoll = true;
      });
      if (needWs && !state.wsReady) needPoll = true; // respaldo REST mientras conecta

      state.klineSubs.forEach(function (entry) {
        const mode = watchMode(entry.spec);
        if (mode === 'demo') { if (isDemoAllowed()) needDemo = true; }
        else if (mode === 'poll') needPoll = true;
        else needWs = true;
      });

      if (needDemo) ensureDemoTimer(); else stopDemoTimer();
      if (needPoll) ensurePoller(); else stopPoller();
      if (needWs) applyWsConfig();
      else if (state.ws) closeWs();
    } catch (e) {
      U.log('syncEngines', e);
    }
  }

  /* ============================================================
   * subscribeQuotes()
   * ============================================================ */
  function subscribeQuotes(specs, cb) {
    if (typeof cb !== 'function') return function () {};
    let list;
    try {
      list = (Array.isArray(specs) ? specs : [specs]).map(function (s) { return byId(s); });
    } catch (_) {
      list = [];
    }
    const ids = uniq(list.map(function (s) { return s.id; }));
    const entry = { ids: new Set(ids), cb: cb };
    state.quoteSubs.add(entry);

    // Primera respuesta con datos en caché (si existen).
    setTimeout(function () {
      if (!state.quoteSubs.has(entry)) return;
      const map = {};
      let any = false;
      entry.ids.forEach(function (id) {
        const hit = state.quotes.get(id);
        if (hit) { map[id] = cloneQuote(hit.quote); any = true; }
      });
      if (any) safeCall(entry.cb, map, { source: 'cache', ts: Date.now() });
    }, 0);

    syncEngines();

    return function unsubscribe() {
      state.quoteSubs.delete(entry);
      syncEngines();
    };
  }

  /* ============================================================
   * watchCandles()
   * ============================================================ */
  function watchMode(spec) {
    const kind = feedKind(spec);
    if (kind === 'demo') return isDemoAllowed() ? 'demo' : 'poll';
    if (spec.type === 'crypto') return cryptoUsesWs() ? 'ws' : 'poll';
    return 'poll';
  }

  function emitKline(entry, candle, meta) {
    entry.listeners.forEach(function (cb) { safeCall(cb, candle, meta); });
  }

  function pushCandle(entry, candle, meta) {
    if (!candle || !isNum(candle.t)) return;
    const src = (meta && meta.source) || 'demo';
    const demo = !!(meta && meta.demo);
    if (entry.lastT != null && candle.t < entry.lastT) return;
    if (entry.lastT != null && candle.t === entry.lastT) {
      entry.lastCandle = candle;
      emitKline(entry, candle, { closed: !!(meta && meta.closed), source: src, demo: demo });
      return;
    }
    if (entry.lastCandle != null) {
      emitKline(entry, entry.lastCandle, { closed: true, source: src, demo: demo });
    }
    entry.lastT = candle.t;
    entry.lastCandle = candle;
    emitKline(entry, candle, { closed: !!(meta && meta.closed), source: src, demo: demo });
  }

  function dispatchKline(key, candle, closed, source, demo) {
    const entry = state.klineSubs.get(key);
    if (!entry) return;
    const meta = { closed: !!closed, source: source || 'binance-ws', demo: !!demo };
    if (closed) {
      // Un cierre es importante: no se difiere.
      pushCandle(entry, candle, meta);
      return;
    }
    const now = Date.now();
    entry.pending = candle;
    const elapsed = now - (entry.lastEmitAt || 0);
    if (elapsed >= 250) {
      entry.lastEmitAt = now;
      entry.pending = null;
      pushCandle(entry, candle, meta);
    } else if (!entry.emitTimer) {
      entry.emitTimer = setTimeout(function () {
        entry.emitTimer = null;
        if (!state.klineSubs.get(key)) return;
        if (!entry.pending) return;
        const c = entry.pending;
        entry.pending = null;
        entry.lastEmitAt = Date.now();
        pushCandle(entry, c, meta);
      }, 250 - elapsed);
    }
  }

  /**
   * Vela demo en curso: sale de la MISMA serie que candles()/demoQuote(), sin
   * jitter independiente, para que el último precio del gráfico, la cotización
   * del topbar y la watchlist coincidan siempre. Solo el volumen crece dentro
   * de la vela (y cambia al rodar la hora).
   */
  function demoWatchTick(entry) {
    const cs = demoCandles(entry.spec, entry.tf, 3);
    const last = cs[cs.length - 1];
    pushCandle(entry, {
      t: last.t,
      o: last.o,
      h: last.h,
      l: last.l,
      c: last.c,
      v: last.v
    }, { closed: false, source: 'demo', demo: true });
  }

  function pollWatchTick(entry) {
    const spec = entry.spec;
    candles(spec, entry.tf, { limit: 12, force: true, noCache: true }).then(function (res) {
      if (!state.klineSubs.get(entry.key)) return;
      if (!res || !res.candles || !res.candles.length) return;
      const list = res.candles;
      const lastT = entry.lastT;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (lastT != null && c.t <= lastT) continue;
        pushCandle(entry, c, { closed: i < list.length - 1, source: res.source, demo: res.demo });
      }
      // Si no hubo velas nuevas, actualiza la última (vela en curso).
      if (list[list.length - 1].t === (lastT == null ? -1 : lastT)) {
        pushCandle(entry, list[list.length - 1], { closed: false, source: res.source, demo: res.demo });
      }
    }).catch(function () { /* silencioso */ });
  }

  function klineTick(entry) {
    if (!state.klineSubs.get(entry.key)) return;
    const mode = watchMode(entry.spec);
    if (mode === 'demo') { demoWatchTick(entry); return; }
    if (mode === 'ws') {
      // WS activo o conectando: no se pisan velas con respaldo REST.
      if (state.wsReady || state.ws || state.wsTimer) return;
      pollWatchTick(entry); // sin WS disponible: respaldo REST cada pollSec
      return;
    }
    pollWatchTick(entry);
  }

  function startWatching(entry) {
    const mode = watchMode(entry.spec);
    const every = mode === 'demo' ? 1000 : clamp(Math.floor(Number(config.pollSec)) || 20, 1, 300) * 1000;
    entry.timer = setInterval(function () {
      try { klineTick(entry); } catch (e) { U.log('watchCandles', e); }
    }, every);
    // Primer empujón con la vela en curso sin esperar al primer intervalo.
    // Para cripto con WS no se fuerza: el WS entrega las velas al conectar.
    if (mode === 'poll') {
      setTimeout(function () { if (state.klineSubs.get(entry.key)) { try { klineTick(entry); } catch (_) { /* ignore */ } } }, 60);
    }
  }

  function watchCandles(specOrId, interval, cb) {
    if (typeof cb !== 'function') return function () {};
    let spec;
    try { spec = byId(specOrId); } catch (_) { spec = syntheticSpec('CUSTOM'); }
    const tf = normalizeInterval(interval);
    const key = spec.id + '|' + tf;
    let entry = state.klineSubs.get(key);
    if (!entry) {
      entry = {
        key: key,
        spec: spec,
        tf: tf,
        listeners: new Set(),
        lastT: null,
        lastCandle: null,
        lastEmitAt: 0,
        pending: null,
        emitTimer: null,
        timer: null
      };
      state.klineSubs.set(key, entry);
      // Entrega inmediata si la caché ya tiene velas.
      const cached = state.cache.get(key);
      if (cached && cached.payload && cached.payload.candles.length) {
        const payload = cached.payload;
        const last = payload.candles[payload.candles.length - 1];
        entry.lastT = last.t;
        entry.lastCandle = last;
        setTimeout(function () {
          if (state.klineSubs.get(key) !== entry) return;
          entry.listeners.forEach(function (fn) {
            safeCall(fn, { t: last.t, o: last.o, h: last.h, l: last.l, c: last.c, v: last.v }, { closed: false, source: payload.source, demo: !!payload.demo });
          });
        }, 0);
      }
      startWatching(entry);
    }
    entry.listeners.add(cb);
    syncEngines();
    applyWsConfig();
    return function unsubscribe() {
      entry.listeners.delete(cb);
      if (!entry.listeners.size) {
        if (entry.timer) { clearInterval(entry.timer); entry.timer = null; }
        if (entry.emitTimer) { clearTimeout(entry.emitTimer); entry.emitTimer = null; }
        state.klineSubs.delete(key);
      }
      syncEngines();
      applyWsConfig();
    };
  }

  /* ============================================================
   * fundamentals()
   * ============================================================ */
  function fundamentalsCacheGet(id) {
    const hit = state.fundamentals.get(id);
    if (!hit) return null;
    if (Date.now() - hit.at > FUND_TTL) { state.fundamentals.delete(id); return null; }
    return hit.payload;
  }
  function fundamentalsCacheSet(id, payload) {
    state.fundamentals.set(id, { at: Date.now(), payload: payload });
    if (state.fundamentals.size > 120) state.fundamentals.clear();
  }

  function cryptoFundamentals(spec) {
    const cgId = (spec.sources && spec.sources.coingecko) || null;
    if (!cgId) {
      return Promise.resolve({ ok: false, source: null, data: null, error: 'Sin identificador de CoinGecko para ' + spec.id + '.' });
    }
    const cached = fundamentalsCacheGet(spec.id);
    if (cached) return Promise.resolve(Object.assign({}, cached, { cached: true }));
    const url = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' +
      encodeURIComponent(cgId) + '&price_change_percentage=7d,30d,1y&sparkline=false';
    const headers = {};
    if (config.coingeckoKey) headers['x-cg-demo-api-key'] = config.coingeckoKey;
    return httpJson(url, { headers: headers }).then(function (res) {
      if (!res.ok) {
        return { ok: false, source: 'coingecko', data: null, error: 'CoinGecko: ' + (res.error || 'sin respuesta') };
      }
      const rows = Array.isArray(res.data) ? res.data : [];
      const row = rows[0];
      if (!row) return { ok: false, source: 'coingecko', data: null, error: 'CoinGecko no devolvió datos para ' + spec.id + '.' };
      const d24 = firstNum(row, ['price_change_percentage_24h', 'price_change_percentage_24h_in_currency']);
      const d7 = firstNum(row, ['price_change_percentage_7d_in_currency', 'price_change_percentage_7d']);
      const d30 = firstNum(row, ['price_change_percentage_30d_in_currency', 'price_change_percentage_30d']);
      const y1 = firstNum(row, ['price_change_percentage_1y_in_currency', 'price_change_percentage_1y']);
      const data = {
        marketCap: firstNum(row, ['market_cap']),
        volume24h: firstNum(row, ['total_volume']),
        circulating: firstNum(row, ['circulating_supply']),
        totalSupply: firstNum(row, ['total_supply']),
        maxSupply: firstNum(row, ['max_supply']),
        ath: firstNum(row, ['ath']),
        athChangePct: firstNum(row, ['ath_change_percentage']),
        high52: null,
        low52: null,
        avgVolume: null,
        pe: null,
        eps: null,
        dividendYield: null,
        beta: null,
        sector: 'Criptomonedas',
        industry: null,
        changes: { d1: d24, d7: d7, d30: d30, d90: null, y1: y1 },
        source: 'coingecko',
        asOf: Date.now()
      };
      const payload = { ok: true, source: 'coingecko', data: data, error: null };
      fundamentalsCacheSet(spec.id, payload);
      return payload;
    }).catch(function (err) {
      return { ok: false, source: 'coingecko', data: null, error: 'CoinGecko: ' + (err && err.message ? err.message : err) };
    });
  }

  function emptyFundData() {
    return {
      marketCap: null, volume24h: null, circulating: null, totalSupply: null, maxSupply: null,
      ath: null, athChangePct: null, high52: null, low52: null, avgVolume: null,
      pe: null, eps: null, dividendYield: null, beta: null, sector: null, industry: null,
      changes: { d1: null, d7: null, d30: null, d90: null, y1: null }
    };
  }
  /** Fusiona fuentes: el primer valor no nulo gana (orden de proveedores). */
  function mergeFundData(target, src) {
    if (!src) return target;
    const scalar = ['marketCap', 'volume24h', 'circulating', 'totalSupply', 'maxSupply', 'ath',
      'athChangePct', 'high52', 'low52', 'avgVolume', 'pe', 'eps', 'dividendYield', 'beta', 'sector', 'industry'];
    for (let i = 0; i < scalar.length; i++) {
      const k = scalar[i];
      if ((target[k] == null) && src[k] != null) target[k] = src[k];
    }
    if (src.changes && target.changes) {
      Object.keys(target.changes).forEach(function (k) {
        if (target.changes[k] == null && src.changes[k] != null) target.changes[k] = src.changes[k];
      });
    }
    return target;
  }

  function tdFundamentals(spec) {
    const sym = spec.sources && spec.sources.twelvedata;
    if (!config.twelveKey || !sym) return Promise.resolve(null);
    const key = encodeURIComponent(config.twelveKey);
    const base = 'https://api.twelvedata.com';
    const profileP = httpJson(base + '/profile?symbol=' + encodeURIComponent(sym) + '&apikey=' + key);
    const statsP = httpJson(base + '/statistics?symbol=' + encodeURIComponent(sym) + '&apikey=' + key);
    const quoteP = httpJson(base + '/quote?symbol=' + encodeURIComponent(sym) + '&apikey=' + key);
    return Promise.all([profileP, statsP, quoteP]).then(function (results) {
      const profile = results[0] && results[0].ok ? results[0].data : null;
      const statsRoot = results[1] && results[1].ok ? results[1].data : null;
      const quoteData = results[2] && results[2].ok ? results[2].data : null;
      if (!profile && !statsRoot && !quoteData) {
        return {
          ok: false, source: 'twelvedata', data: null,
          error: 'Twelve Data no devolvió fundamentales para ' + spec.id + '.'
        };
      }
      const st = (statsRoot && statsRoot.statistics) || {};
      const val = st.valuations_metrics || {};
      const fin = st.financials || {};
      const priceSum = st.stock_price_summary || {};
      const stockStats = st.stock_statistics || {};
      const data = {
        marketCap: firstNum(val, ['market_capitalization', 'market_cap']) != null
          ? firstNum(val, ['market_capitalization', 'market_cap'])
          : firstNum(profile, ['market_cap']),
        volume24h: firstNum(quoteData, ['volume']),
        circulating: firstNum(profile, ['shares_outstanding']),
        totalSupply: null,
        maxSupply: null,
        ath: null,
        athChangePct: null,
        high52: firstNum(priceSum, ['fifty_two_week_high', 'fifty_two_weeks_high']) != null
          ? firstNum(priceSum, ['fifty_two_week_high', 'fifty_two_weeks_high'])
          : firstNum(st, ['fifty_two_week_high']),
        low52: firstNum(priceSum, ['fifty_two_week_low', 'fifty_two_weeks_low']) != null
          ? firstNum(priceSum, ['fifty_two_week_low', 'fifty_two_weeks_low'])
          : firstNum(st, ['fifty_two_week_low']),
        avgVolume: firstNum(stockStats, ['average_volume', 'average_volume_10d', 'average_volume_3m']),
        pe: firstNum(val, ['trailing_pe', 'forward_pe']),
        eps: firstNum(fin, ['earnings_per_share', 'basic_eps', 'diluted_eps']),
        dividendYield: firstNum(fin, ['dividend_yield']) != null ? firstNum(fin, ['dividend_yield']) : firstNum(val, ['dividend_yield']),
        beta: firstNum(stockStats, ['beta']) != null ? firstNum(stockStats, ['beta']) : firstNum(val, ['beta']),
        sector: (profile && profile.sector) || null,
        industry: (profile && profile.industry) || null,
        changes: {
          d1: firstNum(quoteData, ['percent_change']),
          d7: null, d30: null, d90: null, y1: null
        },
        source: 'twelvedata',
        asOf: Date.now()
      };
      return { source: 'twelvedata', data: data };
    }).catch(function () { return null; });
  }

  function finnhubFundamentals(spec) {
    const sym = spec.sources && spec.sources.finnhub;
    if (!config.finnhubKey || !sym) return Promise.resolve(null);
    const token = encodeURIComponent(config.finnhubKey);
    const metricP = httpJson(finnhubBase() + '/stock/metric?symbol=' + encodeURIComponent(sym) +
      '&metric=all&token=' + token);
    const profileP = httpJson(finnhubBase() + '/stock/profile2?symbol=' + encodeURIComponent(sym) +
      '&token=' + token);
    return Promise.all([metricP, profileP]).then(function (results) {
      const metricRaw = results[0] && results[0].ok ? results[0].data : null;
      const metric = metricRaw && metricRaw.metric ? metricRaw.metric : metricRaw;
      const profile = results[1] && results[1].ok ? results[1].data : null;
      if (!metric && !profile) return null;
      const m = metric || {};
      const mcMillions = firstNum(m, ['marketCapitalization']);
      const mcProfile = firstNum(profile, ['marketCapitalization']);
      const shares = firstNum(profile, ['shareOutstanding']);
      const avgVolMillions = firstNum(m, ['3MonthAverageTradingVolume', '10DayAverageTradingVolume']);
      const industry = (profile && (profile.finnhubIndustry || profile.industry)) || null;
      const data = {
        marketCap: mcMillions != null ? mcMillions * 1e6 : (mcProfile != null ? mcProfile * 1e6 : null),
        volume24h: null,
        circulating: shares != null ? shares * 1e6 : null,
        totalSupply: null,
        maxSupply: null,
        ath: null,
        athChangePct: null,
        high52: firstNum(m, ['52WeekHigh']),
        low52: firstNum(m, ['52WeekLow']),
        avgVolume: avgVolMillions != null ? avgVolMillions * 1e6 : null,
        pe: firstNum(m, ['peTTM', 'peBasicExclExtraTTM', 'peAnnual']),
        eps: firstNum(m, ['epsTTM', 'epsBasicExclExtraItemsTTM']),
        dividendYield: firstNum(m, ['dividendYieldIndicatedAnnual', 'currentDividendYieldTTM']),
        beta: firstNum(m, ['beta']),
        sector: industry,
        industry: industry,
        changes: { d1: null, d7: null, d30: null, d90: null, y1: null },
        asOf: Date.now()
      };
      return { source: 'finnhub', data: data };
    }).catch(function () { return null; });
  }

  function alphaVantageFundamentals(spec) {
    const sym = spec.sources && spec.sources.alphavantage;
    if (!config.alphaVantageKey || !sym) return Promise.resolve(null);
    const url = alphaVantageBase() + '?function=OVERVIEW&symbol=' + encodeURIComponent(sym) +
      '&apikey=' + encodeURIComponent(config.alphaVantageKey);
    return httpJson(url).then(function (res) {
      if (!res.ok) return null;
      const d = res.data;
      if (!d || d['Error Message'] || d['Note'] || d['Information']) return null;
      if (!d.Symbol && !d.MarketCapitalization) return null;
      const data = {
        marketCap: toFloat(d.MarketCapitalization),
        volume24h: toFloat(d.Volume),
        circulating: toFloat(d.SharesOutstanding),
        totalSupply: null,
        maxSupply: null,
        ath: null,
        athChangePct: null,
        high52: toFloat(d['52WeekHigh']),
        low52: toFloat(d['52WeekLow']),
        avgVolume: toFloat(d['3MonthAverageTradingVolume']),
        pe: toFloat(d.PERatio),
        eps: toFloat(d.EPS),
        dividendYield: toFloat(d.DividendYield),
        beta: toFloat(d.Beta),
        sector: d.Sector || null,
        industry: d.Industry || null,
        changes: { d1: null, d7: null, d30: null, d90: null, y1: null },
        asOf: Date.now()
      };
      return { source: 'alphavantage', data: data };
    }).catch(function () { return null; });
  }

  /**
   * Fundamentales de acciones/índices/ETF: fusiona las fuentes disponibles
   * (Twelve Data, Finnhub, Alpha Vantage) en un único objeto normalizado.
   */
  function stockFundamentals(spec) {
    const cached = fundamentalsCacheGet(spec.id);
    if (cached) return Promise.resolve(Object.assign({}, cached, { cached: true }));
    const sources = spec.sources || {};
    const tasks = [];
    if (config.twelveKey && sources.twelvedata) tasks.push(tdFundamentals(spec));
    if (config.finnhubKey && sources.finnhub) tasks.push(finnhubFundamentals(spec));
    if (config.alphaVantageKey && sources.alphavantage) tasks.push(alphaVantageFundamentals(spec));
    if (!tasks.length) {
      return Promise.resolve({
        ok: false,
        source: null,
        data: null,
        error: 'Configura una clave (Twelve Data, Finnhub o Alpha Vantage) para fundamentales de acciones.'
      });
    }
    return Promise.all(tasks.map(function (p) {
      return p.catch(function () { return null; });
    })).then(function (results) {
      const merged = emptyFundData();
      const used = [];
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (!r || !r.data) continue;
        mergeFundData(merged, r.data);
        if (used.indexOf(r.source) < 0) used.push(r.source);
      }
      if (!used.length) {
        return {
          ok: false, source: null, data: null,
          error: 'No se pudieron obtener fundamentales de acciones (Twelve Data/Finnhub/Alpha Vantage).'
        };
      }
      const source = used.join('+');
      const data = Object.assign({}, merged, { source: source, asOf: Date.now() });
      const payload = { ok: true, source: source, data: data, error: null };
      fundamentalsCacheSet(spec.id, payload);
      return payload;
    }).catch(function (err) {
      return { ok: false, source: null, data: null, error: 'Fundamentales: ' + ((err && err.message) || err) };
    });
  }

  function fundamentals(specOrId) {
    let spec;
    try { spec = byId(specOrId); } catch (_) { spec = syntheticSpec('CUSTOM'); }
    try {
      if (spec.type === 'crypto') return cryptoFundamentals(spec).catch(function (err) {
        return { ok: false, source: null, data: null, error: String((err && err.message) || err) };
      });
      return stockFundamentals(spec).catch(function (err) {
        return { ok: false, source: null, data: null, error: String((err && err.message) || err) };
      });
    } catch (e) {
      return Promise.resolve({ ok: false, source: null, data: null, error: 'Error obteniendo fundamentales: ' + (e && e.message ? e.message : e) });
    }
  }

  /* ============================================================
   * init / getConfig / shutdown
   * ============================================================ */
  function attachNetworkListeners() {
    if (state.listenersAttached) return;
    if (!global || typeof global.addEventListener !== 'function') return;
    state.listenersAttached = true;
    global.addEventListener('online', function () {
      state.networkOk = true;
      commitStatus(function (s) { s.online = true; });
      state.failures.clear();
      syncEngines();
    });
    global.addEventListener('offline', function () {
      state.networkOk = false;
      commitStatus(function (s) { s.online = false; });
    });
    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('visibilitychange', function () {
        if (global.document.visibilityState === 'visible') syncEngines();
      });
    }
  }

  function init(cfg) {
    config = Object.assign({}, DEFAULTS, cfg || {});
    config.pollSec = clamp(Math.floor(Number(config.pollSec)) || 20, 1, 300);
    config.demo = config.demo !== false;
    config.stockProvider = String(config.stockProvider || 'auto');
    if (STOCK_PROVIDERS.indexOf(config.stockProvider) < 0) config.stockProvider = 'auto';
    config.cryptoSource = String(config.cryptoSource || 'auto');
    if (CRYPTO_SOURCES.indexOf(config.cryptoSource) < 0) config.cryptoSource = 'auto';
    config.cryptoHost = String(config.cryptoHost || DEFAULTS.cryptoHost);
    config.twelveKey = String(config.twelveKey || '');
    config.finnhubKey = String(config.finnhubKey || '');
    config.alphaVantageKey = String(config.alphaVantageKey || '');
    config.coingeckoKey = String(config.coingeckoKey || '');
    config.corsProxies = Array.isArray(config.corsProxies)
      ? config.corsProxies.filter(function (p) { return typeof p === 'string' && p.trim().length > 0; })
      : [];

    stopPoller();
    stopDemoTimer();
    closeWs();
    state.cache.clear();
    state.inflight.clear();
    state.quotes.clear();
    state.extended.clear();
    state.failures.clear();
    state.fundamentals.clear();
    state.coinbaseProducts = null;
    state.coinbaseProductsInflight = null;
    state.wsDisabledUntil = 0;
    state.status = freshStatus();
    state.lastStatusSnap = '';
    attachNetworkListeners();
    emitStatus(true);
    syncEngines();
    return getConfig();
  }

  function getConfig() {
    return {
      cryptoHost: config.cryptoHost,
      cryptoSource: config.cryptoSource,
      stockProvider: config.stockProvider,
      twelveKey: config.twelveKey,
      finnhubKey: config.finnhubKey,
      alphaVantageKey: config.alphaVantageKey,
      coingeckoKey: config.coingeckoKey,
      corsProxies: (config.corsProxies || []).slice(),
      demo: config.demo,
      pollSec: config.pollSec
    };
  }

  /** Extra documentado: libera timers, WebSocket y cachés (tests/reinicio). */
  function shutdown() {
    stopPoller();
    stopDemoTimer();
    state.klineSubs.forEach(function (entry) {
      if (entry.timer) clearInterval(entry.timer);
      if (entry.emitTimer) clearTimeout(entry.emitTimer);
    });
    state.klineSubs.clear();
    state.quoteSubs.clear();
    closeWs();
    state.cache.clear();
    state.inflight.clear();
    state.quotes.clear();
    state.extended.clear();
    state.failures.clear();
    state.fundamentals.clear();
    state.coinbaseProducts = null;
    state.coinbaseProductsInflight = null;
  }

  /* ============================================================
   * API pública
   * ============================================================ */
  const intervalMap = {
    binance: Object.assign({}, BINANCE_TF),
    twelvedata: Object.assign({}, TD_TF),
    yahoo: Object.assign({}, YAHOO_TF),
    finnhub: Object.assign({}, FINNHUB_RES),
    alphavantage: Object.assign({}, AV_INTRADAY, { '1d': 'TIME_SERIES_DAILY', '1w': 'TIME_SERIES_WEEKLY' }),
    frankfurter: { '1d': 'daily' },
    coinbase: Object.assign({}, COINBASE_GRAN),
    coinbaseAdvanced: Object.assign({}, COINBASE_ADV_GRAN)
  };

  /**
   * Funciones puras expuestas para tests/arnés (no forman parte del contrato
   * de UI; SPEC §30 y §34). No cambian la API pública.
   */
  const _internal = {
    coinbaseProductId: coinbaseProductId,
    parseCoinbaseCandles: parseCoinbaseCandles,
    parseCoinbaseAdvancedCandles: parseCoinbaseAdvancedCandles,
    parseCoinbaseProduct: parseCoinbaseProduct,
    aggregateCandles: aggregateCandlesByFactor,       // (candles, factor)
    aggregateCandlesByBucket: aggregateCandles,       // (candles, bucketSec, limit)
    medianStepSec: medianStepSec,
    parseExtendedQuote: parseExtendedQuote,           // (meta, timestamps, closes, nowSec)
    parseYahooExtendedQuote: parseYahooExtendedQuote  // alias
  };

  IV.Market = {
    init: init,
    getConfig: getConfig,
    catalog: catalog,
    byId: byId,
    search: search,
    candles: candles,
    quote: quote,
    extendedQuote: extendedQuote,
    subscribeQuotes: subscribeQuotes,
    watchCandles: watchCandles,
    fundamentals: fundamentals,
    getStatus: getStatus,
    shutdown: shutdown,
    intervalMap: intervalMap,
    _internal: _internal
  };
})(typeof window !== 'undefined' ? window : globalThis);
