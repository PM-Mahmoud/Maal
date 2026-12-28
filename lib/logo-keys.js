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

// The merchants with a logo, shared with the browser (shared/merchant-logos.mjs).
const { MERCHANT_DOMAINS, normaliseMerchantName, merchantKey } = require('../shared/merchant-logos.cjs');

/** Merchant name ('WOOLWORTHS METRO 1234 SYDNEY') → domain, or null. */
function merchantDomain(name) {
  const key = merchantKey(name);
  return key ? MERCHANT_DOMAINS[key] : null;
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
