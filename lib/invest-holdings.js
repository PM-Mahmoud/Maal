'use strict';
// lib/invest-holdings.js — pure helpers for Invest holdings (redesign session 3):
// manual-holding validation, symbol search fallback, and the mapping from
// stored rows (+ optional quotes/metrics) to the holding rows the pages show.
// No I/O. Tests: test/invest-holdings.test.js.

const {
  holdingReturn, averageCost, dayChangeAmount, allocationPercents, assetClass, liveValue,
} = require('./invest-returns');
const { ambiguousTicker, searchAsx, mixMarkets, marketOf } = require('./listings');

const KINDS = ['stock', 'etf', 'managed_fund', 'crypto', 'other'];
const DEFAULT_ACCOUNT = 'Manual holdings';
// Earliest purchase date accepted: a year typed as "24" arrives as 0024.
const EARLIEST_PURCHASE = '1900-01-01';
// Largest total HelloMaal records for one holding (the column is a whole number).
const MAX_HOLDING_VALUE = 1e12;

// Offline search fallback (no market data key): common ASX and US listings and
// major crypto. Names are listing names for lookup only; not a recommendation.
const FALLBACK_SYMBOLS = Object.freeze([
  { symbol: 'VAS.AX', name: 'Vanguard Australian Shares Index ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'VGS.AX', name: 'Vanguard MSCI Index International Shares ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'IVV.AX', name: 'iShares S&P 500 ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'A200.AX', name: 'Betashares Australia 200 ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'NDQ.AX', name: 'Betashares Nasdaq 100 ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'VDHG.AX', name: 'Vanguard Diversified High Growth Index ETF', kind: 'etf', exchange: 'ASX' },
  { symbol: 'BHP.AX', name: 'BHP Group', kind: 'stock', exchange: 'ASX' },
  { symbol: 'CBA.AX', name: 'Commonwealth Bank of Australia', kind: 'stock', exchange: 'ASX' },
  { symbol: 'CSL.AX', name: 'CSL', kind: 'stock', exchange: 'ASX' },
  { symbol: 'WES.AX', name: 'Wesfarmers', kind: 'stock', exchange: 'ASX' },
  { symbol: 'WOW.AX', name: 'Woolworths Group', kind: 'stock', exchange: 'ASX' },
  { symbol: 'FMG.AX', name: 'Fortescue', kind: 'stock', exchange: 'ASX' },
  { symbol: 'RIO.AX', name: 'Rio Tinto', kind: 'stock', exchange: 'ASX' },
  { symbol: 'TLS.AX', name: 'Telstra Group', kind: 'stock', exchange: 'ASX' },
  { symbol: 'AAPL', name: 'Apple', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'MSFT', name: 'Microsoft', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'NVDA', name: 'NVIDIA', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'AMZN', name: 'Amazon.com', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'GOOGL', name: 'Alphabet Class A', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'TSLA', name: 'Tesla', kind: 'stock', exchange: 'NASDAQ' },
  { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', kind: 'etf', exchange: 'NYSE Arca' },
  { symbol: 'BTC', name: 'Bitcoin', kind: 'crypto', exchange: 'Crypto' },
  { symbol: 'ETH', name: 'Ethereum', kind: 'crypto', exchange: 'Crypto' },
  { symbol: 'XRP', name: 'XRP', kind: 'crypto', exchange: 'Crypto' },
  { symbol: 'SOL', name: 'Solana', kind: 'crypto', exchange: 'Crypto' },
]);

const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.\-:]{0,19}$/;

/** Upper-case, trimmed ticker or null when it is not a plausible symbol. */
function normaliseSymbol(raw) {
  const s = String(raw || '').trim().toUpperCase();
  return SYMBOL_RE.test(s) ? s : null;
}

/** Currency a listing is quoted in, from its symbol suffix. */
function listingCurrency(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s.endsWith('.AX')) return 'AUD';
  return 'USD';
}

/**
 * The quote (or metrics) to use for a stored row, a price in AUD where its listing is certain. A
 * bare ticker is only valued at the US price when it was picked as a US
 * listing: members have typed ASX tickers without '.AX', and US BHP is two
 * ASX shares. One that is another company on the ASX gets no quote at all.
 */
function quoteForRow(row, quote) {
  if (!quote) return null;
  const symbol = symbolOf(row);
  // The exchange belongs to the ticker first picked; Accounts can change the ticker since.
  const picked = String(row.manual_symbol || '').trim().toUpperCase() === symbol;
  const us = picked && marketOf(symbol) === 'US' && isUsExchange(row.manual_exchange);
  // A connected coin or overseas share can have the letters of a US company. Its broker's own price stands.
  if (!us && row.source === 'connected' && row.manual_id && marketOf(symbol) !== 'ASX') return null;
  if (!us) return ambiguousTicker(symbol) && row.kind !== 'crypto' ? null : quote;
  return Number(quote.price_aud) > 0 ? { ...quote, price: Number(quote.price_aud), currency: 'AUD' } : quote;
}

const isUsExchange = (exchange) => /^(US|NASDAQ|NYSE)\b/i.test(String(exchange || ''));

/** Case-insensitive search of the fallback list; symbol prefix matches first. */
function searchFallbackSymbols(query, limit = 8) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const row of FALLBACK_SYMBOLS) {
    const sym = row.symbol.toLowerCase();
    const bare = sym.replace(/\.ax$/, '');
    const name = row.name.toLowerCase();
    let score = -1;
    if (bare === q || sym === q) score = 0;
    else if (bare.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (name.includes(q)) score = 3;
    if (score >= 0) scored.push({ row, score });
  }
  const rows = scored
    .sort((a, b) => a.score - b.score || (a.row.exchange === 'ASX' ? -1 : 0) - (b.row.exchange === 'ASX' ? -1 : 0))
    .map((s) => ({ ...s.row }));
  const coins = rows.filter((r) => r.kind === 'crypto');
  const known = searchAsx(q, limit).map((l) => ({ symbol: l.symbol, name: l.name, kind: l.kind, exchange: 'ASX' }));
  return [...coins, ...mixMarkets([...rows.filter((r) => r.kind !== 'crypto'), ...known], q, limit)].slice(0, limit);
}

/**
 * Validate a manual holding request body. Returns { value } with clean fields
 * or { errors: { field: message } }. `today` is YYYY-MM-DD. Editing a holding
 * saved without a ticker passes requireSymbol: false.
 */
function validateManualHolding(body, today, { requireSymbol = true } = {}) {
  const b = body || {};
  const errors = {};
  const symbol = normaliseSymbol(b.symbol);
  if (!symbol && requireSymbol) errors.symbol = 'Choose a holding from the search results.';
  const name = String(b.name || '').trim().slice(0, 120) || symbol || '';
  const units = Number(b.units);
  if (!Number.isFinite(units) || units <= 0) errors.units = 'Enter how many units you hold.';
  else if (units > 1e12) errors.units = 'That number of units looks too large.';
  let unitCost = null;
  if (b.unit_cost !== undefined && b.unit_cost !== null && b.unit_cost !== '') {
    unitCost = Number(b.unit_cost);
    if (!Number.isFinite(unitCost) || unitCost < 0) errors.unit_cost = 'Enter the price you paid per unit in AUD.';
    else if (unitCost > 1e9) errors.unit_cost = 'That price looks too large.';
  }
  let purchaseDate = null;
  if (b.purchase_date) {
    const s = String(b.purchase_date).slice(0, 10);
    const d = new Date(`${s}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
      errors.purchase_date = 'Enter a valid purchase date.';
    } else if (s < EARLIEST_PURCHASE) {
      errors.purchase_date = 'Enter all four digits of the year, for example 2024.';
    } else if (s > today) {
      errors.purchase_date = 'The purchase date cannot be in the future.';
    } else {
      purchaseDate = s;
    }
  }
  const kind = KINDS.includes(b.kind) ? b.kind : 'other';
  const accountName = String(b.account_name || '').trim().slice(0, 80) || DEFAULT_ACCOUNT;
  const exchange = b.exchange ? String(b.exchange).trim().slice(0, 40) : null;
  if (Object.keys(errors).length) return { errors };
  return { value: { symbol, name, units, unit_cost: unitCost, purchase_date: purchaseDate, kind, account_name: accountName, exchange } };
}

/**
 * Stored figures for a new manual holding. `price` is the latest AUD price when
 * known (else the unit cost). Value and cost basis are in AUD dollars; the
 * compatibility `investments` columns are whole dollars (BIGINT), so the exact
 * figure is kept alongside for display.
 */
function manualHoldingFigures({ units, unit_cost: unitCost }, price) {
  const p = Number.isFinite(Number(price)) && Number(price) > 0 ? Number(price) : (unitCost || 0);
  const value = Math.round(units * p * 100) / 100;
  const cost = unitCost === null || unitCost === undefined ? 0 : Math.round(units * unitCost * 100) / 100;
  return { price: p, value, cost_basis: cost, value_whole: Math.round(value), cost_whole: Math.round(cost) };
}

/** Field errors when a holding has no value or is too large to record, else null. */
function figuresError(figures) {
  if (!(figures.value > 0)) return { unit_cost: 'Enter the price you paid per unit so HelloMaal can value this holding.' };
  if (figures.value > MAX_HOLDING_VALUE || figures.cost_basis > MAX_HOLDING_VALUE) {
    return { units: 'That total looks too large. Check the number of units and the price.' };
  }
  return null;
}

/** Ticker of a stored row. Accounts edits the main row, so it wins over the side table. */
function symbolOf(row) {
  const s = String(row.ticker || row.manual_symbol || '').trim().toUpperCase();
  return s || null;
}

/**
 * Value, cost and unit price of a stored row, in exact cents where possible.
 * The side table keeps the unit price and unit cost; the main row keeps whole
 * dollars. They agree to the nearest dollar unless the total was changed on
 * Accounts, which only writes the main row. The main row then wins, so both
 * pages show the same figure. A stored cost of 0 means "not given".
 */
function storedFigures(row) {
  const units = Number(row.units) || 0;
  const pick = (unitPrice, whole) => {
    const total = Number(whole) || 0;
    if (unitPrice === null || !(units > 0)) return { total, unit: null };
    const exact = Math.round(units * unitPrice * 100) / 100;
    return Math.abs(exact - total) <= 0.51 ? { total: exact, unit: unitPrice } : { total, unit: total / units };
  };
  const hasCost = row.manual_unit_cost !== null && row.manual_unit_cost !== undefined;
  const value = pick(Number(row.manual_last_price) || null, row.value);
  const cost = pick(hasCost ? Number(row.manual_unit_cost) : null, row.cost_basis);
  return { units, value: value.total, price: value.unit, cost_basis: cost.total, unit_cost: cost.unit };
}

/**
 * Figures an edited holding is saved with: { unit_cost, price }. price is null
 * when the holding should be valued at the price paid.
 *
 * The form shows the average cost to 4 decimals, so a price paid sent back
 * unchanged keeps the exact stored one. A holding with no market price is
 * stored at the price paid, so correcting that price corrects the value too;
 * a known value (a real price, or a total typed on Accounts) is kept. Accounts
 * can save a total with no units: it is spread over the units now entered.
 */
function editFigures(row, unitCost, newUnits) {
  const { units, value, price, cost_basis: cost, unit_cost: storedCost } = storedFigures(row);
  if (!(units > 0) && value > 0) return { unit_cost: unitCost, price: value / newUnits };
  const exactCost = cost > 0 && units > 0 ? storedCost || cost / units : null;
  const unchanged = unitCost === null ? exactCost === null : exactCost !== null && unitCost === averageCost(cost, units);
  const known = price || (value > 0 ? value / units : null);
  // Whole-dollar rows match to the nearest dollar, exact ones to the cent.
  const atCost = price && storedCost ? Math.abs(price - storedCost) < 1e-9 : Math.abs(value - cost) <= 0.51;
  return {
    unit_cost: unchanged ? exactCost : unitCost,
    price: atCost && unitCost !== null && !unchanged ? null : known,
  };
}

/**
 * Entered by hand (not written by a bank feed): added on the Invest pages, or
 * saved by the earlier manual asset forms, whose rows have no side-table
 * detail. These can be edited and removed on Holdings.
 */
function isHandEntered(row) {
  if (row.source === 'connected' && row.account_reference) return false; // a connected holding keeps its prices in the side table too
  return !!(row.manual_id || row.manual_symbol) || !row.source || row.source === 'manual';
}

function accountKeyFor(row) {
  // '<provider>:<account>_<holding>': one broker account holds many holdings (lib/snaptrade-mapping.js).
  if (row.source === 'connected' && row.manual_account && row.account_reference) return String(row.account_reference).split('_')[0];
  if (row.manual_account) return `manual:${String(row.manual_account).toLowerCase()}`;
  if (row.account_reference) return String(row.account_reference);
  return `manual:${DEFAULT_ACCOUNT.toLowerCase()}`;
}

/**
 * Map stored rows to holding rows.
 * rows: investments rows LEFT JOINed with invest_manual_holdings (manual_* columns)
 *       and linked_accounts.institution_name (institution).
 * quotes: { SYMBOL: { price, percent, currency } }; metrics: { SYMBOL: {...} }.
 * opts.live: use live prices for the value where the quote currency matches.
 */
/**
 * A Postgres DATE as YYYY-MM-DD. node-postgres parses DATE columns into a
 * JS Date at local midnight, so read the local parts (String(date) would
 * give "Sat Mar 01 …"). Strings pass through trimmed to the date part.
 */
function isoDate(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function buildHoldings(rows, { quotes = {}, metrics = {}, live = false } = {}) {
  const list = (rows || []).map((r) => {
    const symbol = symbolOf(r);
    const { units, value: storedValue, price: storedPrice, cost_basis: costBasis } = storedFigures(r);
    const currency = r.currency || 'AUD';
    const quote = symbol ? quoteForRow(r, quotes[symbol]) : null;
    const lv = live && quote ? liveValue({ units, value: storedValue, currency }, quote) : { value: storedValue, live: false };
    const ret = holdingReturn(lv.value, costBasis);
    const dayPct = quote && Number.isFinite(Number(quote.percent)) ? Math.round(Number(quote.percent) * 100) / 100 : null;
    // Use the known unit price where there is one: dividing the value, which is
    // rounded to the cent, drifts (70.25 came back as 70.2504).
    const knownPrice = lv.live ? Number(quote.price) : storedPrice;
    const price = units > 0 && lv.value > 0 ? Math.round((knownPrice || lv.value / units) * 10000) / 10000 : null;
    return {
      id: String(r.id),
      symbol,
      name: r.name || symbol || 'Holding',
      kind: assetClass(r.kind),
      manual: isHandEntered(r),
      // Entered by hand (Add holding or the earlier manual forms): can be edited or removed here.
      editable: isHandEntered(r),
      account_key: accountKeyFor(r),
      account_name: r.manual_account || r.account_name || (isHandEntered(r) ? DEFAULT_ACCOUNT : r.name),
      institution: r.institution || null,
      currency,
      units,
      price,
      value: lv.value,
      live: lv.live,
      cost_basis: costBasis > 0 ? costBasis : null,
      avg_cost: averageCost(costBasis, units),
      return_amount: ret.amount,
      return_pct: ret.pct,
      day_change_pct: dayPct,
      day_change: dayPct === null ? null : dayChangeAmount(lv.value, dayPct),
      // Per-unit move today in AUD (public data: stays visible in privacy mode).
      day_price_change: dayPct === null || price === null ? null : dayChangeAmount(price, dayPct),
      purchase_date: isoDate(r.manual_purchase_date),
      updated_at: r.updated_at || r.created_at || null,
      metrics: (symbol && quoteForRow(r, metrics[symbol])) || null,
    };
  });
  const pcts = allocationPercents(list.map((h) => ({ key: h.id, value: h.value })));
  return list.map((h, i) => ({ ...h, allocation_pct: pcts[i].pct }));
}

/** Accounts rail: one entry per account key with summed value and return. */
function summariseAccounts(holdings) {
  const map = new Map();
  for (const h of holdings || []) {
    const a = map.get(h.account_key) || {
      key: h.account_key, name: h.account_name, institution: h.institution,
      manual: h.manual, value: 0, cost: 0, costKnown: true, holdings: 0, updated_at: h.updated_at,
    };
    a.value += h.value;
    if (h.cost_basis) a.cost += h.cost_basis; else a.costKnown = false;
    a.holdings += 1;
    if (h.updated_at && (!a.updated_at || String(h.updated_at) > String(a.updated_at))) a.updated_at = h.updated_at;
    map.set(h.account_key, a);
  }
  return [...map.values()]
    .map((a) => ({
      key: a.key, name: a.name, institution: a.institution, manual: a.manual,
      value: Math.round(a.value * 100) / 100, holdings: a.holdings, updated_at: a.updated_at,
      return_pct: a.costKnown ? holdingReturn(a.value, a.cost).pct : null,
    }))
    .sort((x, y) => y.value - x.value);
}

module.exports = {
  KINDS, DEFAULT_ACCOUNT, FALLBACK_SYMBOLS,
  normaliseSymbol, listingCurrency, isUsExchange, searchFallbackSymbols,
  validateManualHolding, manualHoldingFigures, figuresError,
  symbolOf, storedFigures, editFigures,
  buildHoldings, summariseAccounts, isoDate, isHandEntered,
};
