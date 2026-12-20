'use strict';
// lib/logo-keys.js: HEL-195 (server half). Pure, deterministic mapping from
// what the app shows (a holding's ticker, a crypto symbol, an ISIN, a
// transaction's merchant name) to ONE shared logo key, for example
// 'domain:vanguard.com.au' or 'ticker:AAPL'. The key is what Maal's server
// asks logo.dev for and what it caches, so the same logo is fetched once
// across all members (services/logos.js). Nothing here does I/O.
//
// Rules:
// - ETFs map to their issuer's domain (an ETF has no logo of its own), via
//   ETF_ISSUERS below. ASX listings may arrive as 'VAS', 'VAS.AX' or 'ASX:VAS'.
// - Other ASX tickers keep logo.dev's '.AX' suffix; a bare ticker means US.
// - Coins come in as kind 'crypto' (CRYPTO_SYMBOLS lists the common ones for
//   the screens); a ticker is never treated as a coin.
// - Any other well-formed ticker goes to the ticker lookup.
// - Merchants only resolve through MERCHANT_DOMAINS. An arbitrary domain is
//   never accepted from the browser, so nobody can spend the logo.dev quota
//   on made-up names.

const ISSUER_DOMAINS = {
  vanguard: 'vanguard.com.au',
  betashares: 'betashares.com.au',
  ishares: 'ishares.com',
  spdr: 'ssga.com',
  vaneck: 'vaneck.com.au',
  globalx: 'globalxetfs.com.au',
  magellan: 'magellangroup.com.au',
  russell: 'russellinvestments.com',
  ark: 'ark-funds.com',
};

// ETF ticker → issuer. Major ASX-listed ETFs plus the US ones the app quotes.
const ETF_TICKERS = {
  vanguard: ['VAS', 'VGS', 'VDHG', 'VTS', 'VEU', 'VGAD', 'VAF', 'VHY', 'VGE', 'VDGR', 'VDBA', 'VDCO',
    'VAP', 'VBND', 'VESG', 'VETH', 'VISM', 'VLC', 'VSO', 'VIF', 'VACF', 'VDAL', 'VOO', 'VTI', 'VT', 'VXUS', 'BND'],
  betashares: ['A200', 'NDQ', 'DHHF', 'HGBL', 'ETHI', 'FAIR', 'HACK', 'ASIA', 'AAA', 'QPON', 'BBOZ', 'BEAR',
    'QOZ', 'CRYP', 'RBTZ', 'DRUG', 'HQLT', 'HNDQ', 'ERTH', 'BNKS', 'QUS', 'QLTY'],
  ishares: ['IOZ', 'IVV', 'IOO', 'IHVV', 'IAF', 'IJH', 'IJR', 'IEM', 'IAA', 'ILC', 'ISO', 'IWLD', 'IHWL',
    'IXJ', 'IGB', 'AGG', 'EFA', 'EEM', 'IWM'],
  spdr: ['STW', 'SPY', 'SFY', 'SLF', 'WXOZ', 'WEMG', 'QMIX', 'E200', 'SYI', 'XLE', 'XLB', 'XLI', 'XLY',
    'XLP', 'XLV', 'XLF', 'XLK', 'XLC', 'XLU', 'XLRE'],
  vaneck: ['QUAL', 'MOAT', 'ESGI', 'MVW', 'MVA', 'MVB', 'MVR', 'MVS', 'IFRA', 'QHAL', 'EMKT', 'GDX', 'REIT',
    'CETF', 'QSML', 'VLUE', 'DVDY'],
  globalx: ['GOLD', 'ETPMAG', 'FANG', 'ATEC', 'SEMI', 'ROBO', 'ACDC', 'BUGG', 'NDIA', 'CURE'],
  magellan: ['MGOC', 'MHG', 'MICH'],
  russell: ['RARI', 'RDV'],
  ark: ['ARKK', 'ARKW', 'ARKG', 'ARKQ', 'ARKF'],
};

const ETF_ISSUERS = Object.freeze(Object.fromEntries(
  Object.entries(ETF_TICKERS).flatMap(([issuer, tickers]) => tickers.map((t) => [t, issuer]))
));

// Top coins by market cap that members are likely to hold.
const CRYPTO_SYMBOLS = new Set([
  'BTC', 'ETH', 'USDT', 'XRP', 'BNB', 'SOL', 'USDC', 'DOGE', 'ADA', 'TRX', 'AVAX', 'LINK', 'DOT', 'TON',
  'SHIB', 'LTC', 'BCH', 'XLM', 'UNI', 'ATOM', 'NEAR', 'APT', 'ARB', 'OP', 'FIL', 'ICP', 'HBAR', 'ETC',
  'XMR', 'AAVE', 'MKR', 'ALGO', 'VET', 'SUI', 'PEPE', 'INJ', 'RNDR', 'GRT', 'SAND', 'MANA', 'AXS',
  'EGLD', 'XTZ', 'EOS', 'FLOW', 'CRO', 'QNT', 'IMX', 'STX', 'DAI',
]);

// Merchant name fragments → domain. Longest fragment wins ('uber eats' before
// 'uber'). Fragments are matched on whole words of the normalised name.
const MERCHANT_DOMAINS = {
  woolworths: 'woolworths.com.au', coles: 'coles.com.au', aldi: 'aldi.com.au', iga: 'iga.com.au',
  costco: 'costco.com.au', bunnings: 'bunnings.com.au', kmart: 'kmart.com.au', target: 'target.com.au',
  'big w': 'bigw.com.au', 'jb hi fi': 'jbhifi.com.au', officeworks: 'officeworks.com.au',
  'harvey norman': 'harveynorman.com.au', 'the good guys': 'thegoodguys.com.au', ikea: 'ikea.com',
  myer: 'myer.com.au', 'david jones': 'davidjones.com', 'chemist warehouse': 'chemistwarehouse.com.au',
  priceline: 'priceline.com.au', 'dan murphys': 'danmurphys.com.au', bws: 'bws.com.au',
  liquorland: 'liquorland.com.au', '7 eleven': '7eleven.com.au', ampol: 'ampol.com.au', bp: 'bp.com',
  shell: 'shell.com.au', netflix: 'netflix.com', spotify: 'spotify.com', stan: 'stan.com.au',
  binge: 'binge.com.au', kayo: 'kayosports.com.au', foxtel: 'foxtel.com.au', 'disney plus': 'disneyplus.com',
  youtube: 'youtube.com', amazon: 'amazon.com.au', 'amazon prime': 'amazon.com.au', apple: 'apple.com',
  google: 'google.com', microsoft: 'microsoft.com', adobe: 'adobe.com', openai: 'openai.com',
  chatgpt: 'openai.com', uber: 'uber.com', 'uber eats': 'ubereats.com', doordash: 'doordash.com',
  menulog: 'menulog.com.au', didi: 'didiglobal.com', telstra: 'telstra.com.au', optus: 'optus.com.au',
  vodafone: 'vodafone.com.au', tpg: 'tpg.com.au', 'aussie broadband': 'aussiebroadband.com.au',
  agl: 'agl.com.au', 'origin energy': 'originenergy.com.au', energyaustralia: 'energyaustralia.com.au',
  'red energy': 'redenergy.com.au', mcdonalds: 'mcdonalds.com.au', kfc: 'kfc.com.au',
  'hungry jacks': 'hungryjacks.com.au', 'guzman y gomez': 'guzmanygomez.com.au', dominos: 'dominos.com.au',
  grilld: 'grilld.com.au', starbucks: 'starbucks.com.au', qantas: 'qantas.com',
  'virgin australia': 'virginaustralia.com', jetstar: 'jetstar.com', airbnb: 'airbnb.com.au',
  'booking com': 'booking.com', paypal: 'paypal.com', afterpay: 'afterpay.com',
  medibank: 'medibank.com.au', bupa: 'bupa.com.au', nib: 'nib.com.au', hcf: 'hcf.com.au',
  'anytime fitness': 'anytimefitness.com.au', 'fitness first': 'fitnessfirst.com.au',
  linkt: 'linkt.com.au', 'transport for nsw': 'transport.nsw.gov.au', opal: 'transport.nsw.gov.au',
  myki: 'ptv.vic.gov.au', 'go card': 'translink.com.au', ebay: 'ebay.com.au', temu: 'temu.com',
  shein: 'shein.com', 'the iconic': 'theiconic.com.au', canva: 'canva.com',
};

const MERCHANT_KEYS = Object.keys(MERCHANT_DOMAINS)
  .map((k) => [k, k.split(' ')])
  .sort((a, b) => b[0].length - a[0].length);

/** Lower case, '&' → 'and', apostrophes dropped, other punctuation → space. */
function normaliseMerchantName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Merchant name ('WOOLWORTHS METRO 1234 SYDNEY') → domain, or null. */
function merchantDomain(name) {
  const words = normaliseMerchantName(name).split(' ').filter(Boolean);
  if (!words.length || words.length > 40) return null;
  for (const [key, parts] of MERCHANT_KEYS) {
    for (let i = 0; i + parts.length <= words.length; i += 1) {
      if (parts.every((p, j) => words[i + j] === p)) return MERCHANT_DOMAINS[key];
    }
  }
  return null;
}

/**
 * Ticker in logo.dev's form: 'AAPL' (US, no suffix) or 'CBA.AX' (ASX).
 * 'ASX:CBA', 'cba.ax' and ('CBA', exchange 'ASX') all give 'CBA.AX'. Other
 * exchange suffixes ('.L', '.TO', '.NZ') pass through. Null when implausible.
 */
function normaliseTicker(raw, exchange) {
  let t = String(raw || '').trim().toUpperCase();
  let asx = String(exchange || '').trim().toUpperCase() === 'ASX';
  if (t.startsWith('ASX:')) { t = t.slice(4); asx = true; }
  const m = /^([A-Z0-9]{1,6})(?:\.([A-Z]{1,3}))?$/.exec(t);
  if (!m) return null;
  const [, base, suffix] = m;
  if (asx || suffix === 'AX') return `${base}.AX`;
  return suffix ? `${base}.${suffix}` : base;
}

/** ETF ticker (any listing) → issuer domain, or null when not a known ETF. */
function etfIssuerDomain(ticker) {
  const t = normaliseTicker(ticker);
  const issuer = t && ETF_ISSUERS[t.split('.')[0]];
  return issuer ? ISSUER_DOMAINS[issuer] : null;
}

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/**
 * What the browser asked for → the shared cache key, or null.
 *   kind 'ticker'   → 'domain:<issuer>' for a known ETF, else 'ticker:<SYM>'
 *                     or 'ticker:<SYM>.AX'. Coins use kind 'crypto': many coin
 *                     symbols (LINK, DOT, STX) are also share tickers
 *                     (exchange 'ASX', or an 'ASX:' prefix / '.AX' suffix)
 *   kind 'crypto'   → 'crypto:<SYM>' (letters/digits, up to 10)
 *   kind 'isin'     → 'isin:<ISIN>'
 *   kind 'merchant' → 'domain:<domain>' from MERCHANT_DOMAINS only
 */
function resolveLogoKey(kind, value, exchange) {
  const v = String(value || '').slice(0, 200);
  if (kind === 'ticker') {
    const t = normaliseTicker(v, exchange);
    if (!t) return null;
    const issuer = etfIssuerDomain(t);
    if (issuer) return `domain:${issuer}`;
    return `ticker:${t}`;
  }
  if (kind === 'crypto') {
    const s = v.trim().toUpperCase();
    return /^[A-Z0-9]{2,10}$/.test(s) ? `crypto:${s}` : null;
  }
  if (kind === 'isin') {
    const s = v.trim().toUpperCase();
    return ISIN.test(s) ? `isin:${s}` : null;
  }
  if (kind === 'merchant') {
    const d = merchantDomain(v);
    return d ? `domain:${d}` : null;
  }
  return null;
}

/**
 * Cache key → logo.dev image path (no host, no token), or null for a key this
 * module would never produce. Re-validates so a stored or crafted key can't
 * reach logo.dev with an unexpected path.
 */
function upstreamPath(key) {
  const m = /^(domain|ticker|crypto|isin):(.+)$/.exec(String(key || ''));
  if (!m) return null;
  const [, kind, v] = m;
  if (kind === 'domain') return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? `/${v}` : null;
  if (kind === 'ticker') return /^[A-Z0-9]{1,6}(\.[A-Z]{1,3})?$/.test(v) ? `/ticker/${v}` : null;
  if (kind === 'crypto') return /^[A-Z0-9]{2,10}$/.test(v) ? `/crypto/${v.toLowerCase()}` : null;
  if (kind === 'isin') return ISIN.test(v) ? `/isin/${v}` : null;
  return null;
}

module.exports = {
  ISSUER_DOMAINS,
  ETF_ISSUERS,
  CRYPTO_SYMBOLS,
  MERCHANT_DOMAINS,
  normaliseMerchantName,
  merchantDomain,
  normaliseTicker,
  etfIssuerDomain,
  resolveLogoKey,
  upstreamPath,
};
