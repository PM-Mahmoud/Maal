'use strict';

// Pure rules that turn SnapTrade accounts, positions and cash into the rows
// HelloMaal keeps, in Australian dollars. No I/O. Tests: test/snaptrade-mapping.test.js.

const { normaliseSymbol } = require('./invest-holdings');
const { textOf } = require('./bankfeed-shared');

const PREFIX = 'snaptrade:';
const ID = /^[A-Za-z0-9-]{1,64}$/;
const MAX_VALUE = 1e12;

// What we can value as units × price. Options, futures, CFDs and employee
// awards can't be: they have multipliers, or belong to someone else until they vest.
const KINDS = Object.freeze({
  stock: 'stock', preferred_stock: 'stock', adr: 'stock', etf: 'etf', cef: 'etf', mutualfund: 'managed_fund', crypto: 'crypto', bond: 'other', other: 'other',
});
const ASX = new Set(['XASX', 'ASX', 'CXA', 'CHIA']);
const US = Object.freeze({ XNAS: 'NASDAQ', NASDAQ: 'NASDAQ', XNYS: 'NYSE', NYSE: 'NYSE', ARCX: 'NYSE Arca', XASE: 'US', BATS: 'US', IEXG: 'US' });

/** The ticker as the rest of the app writes it ('CSL.AX', 'AAPL') and its exchange. */
function listing(instrument) {
  const exchange = textOf(instrument.exchange).toUpperCase();
  const raw = textOf(instrument.raw_symbol);
  const full = textOf(instrument.symbol);
  if (instrument.kind === 'crypto') return { symbol: normaliseSymbol(raw || full), exchange: 'Crypto' };
  if (ASX.has(exchange) && raw) return { symbol: normaliseSymbol(`${raw.replace(/\.(AX|ASX)$/i, '')}.AX`), exchange: 'ASX' };
  if (US[exchange]) return { symbol: normaliseSymbol(raw || full), exchange: US[exchange] };
  // Not a market we know. The full symbol keeps its suffix, so it isn't taken for a US share.
  return { symbol: normaliseSymbol(full || raw), exchange: exchange.slice(0, 40) || null };
}

const number = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));

// London, Johannesburg and Tel Aviv quote shares in hundredths. Some feeds say so in the currency code.
const HUNDREDTHS = Object.freeze({ GBX: 'GBP', GBp: 'GBP', ZAc: 'ZAR', ZAX: 'ZAR', ILA: 'ILS' });
/** Australian dollars for one unit of a price's currency, or undefined when we have no rate. */
function rateFor(currency, rates) {
  const code = textOf(currency);
  if (Object.hasOwn(HUNDREDTHS, code)) return rates[HUNDREDTHS[code]] / 100;
  return rates[code.toUpperCase()];
}

/**
 * One holding in Australian dollars, or { skipped } saying why it can't be
 * shown: 'cash' is already in the account's cash, 'kind' and 'price' are left
 * out because we can't value them. Shares sold short come back as { owed }:
 * the broker counts the sale in the account's cash, so what it would cost to
 * buy them back has to come off.
 */
function mapPosition(position, rates, { london = 'pounds' } = {}) {
  const instrument = position?.instrument;
  if (position?.cash_equivalent === true || instrument?.kind === 'cash') return { skipped: 'cash' };
  const units = number(position?.units);
  if (units === 0) return { skipped: 'empty' };
  const kind = instrument && Object.hasOwn(KINDS, instrument.kind) ? KINDS[instrument.kind] : null;
  if (!kind || !units || !ID.test(textOf(instrument.id))) return { skipped: 'kind' };
  const currency = textOf(position.currency || instrument.currency);
  const isLondon = isLondonPounds(instrument, currency);
  if (isLondon && london === 'unknown') return { skipped: 'price', instrument_id: instrument.id };
  const rate = rateFor(currency, rates) / (isLondon && london === 'pence' ? 100 : 1);
  const price = number(position.price) * rate;
  const value = units * price;
  if (!(price > 0) || !(Math.abs(value) <= MAX_VALUE)) return { skipped: 'price', instrument_id: instrument.id };
  if (value < 0) return { skipped: 'short', owed: -value };
  const unitCost = number(position.cost_basis) * rate;
  const known = unitCost >= 0 && units * unitCost <= MAX_VALUE;
  const { symbol, exchange } = listing(instrument);
  return {
    instrument_id: instrument.id, symbol, exchange, kind,
    name: (textOf(instrument.description) || symbol || 'Holding').slice(0, 120),
    units, value, cost: known ? units * unitCost : null,
  };
}

const isLondonPounds = (instrument, currency) => textOf(instrument?.exchange).toUpperCase() === 'XLON' && currency.toUpperCase() === 'GBP' && !Object.hasOwn(HUNDREDTHS, currency);

/**
 * A London price in pence but labelled pounds would show 100 times too much.
 * The account's own total says which it is: 'pounds' or 'pence' when one
 * reading clearly fits it and the other doesn't. Otherwise 'unknown', and those
 * shares are left out and counted, because a guess could be 100 times wrong.
 */
function readLondon({ account, positions, cash, rates }) {
  if (!positions.some((p) => isLondonPounds(p?.instrument, textOf(p?.currency || p?.instrument?.currency)))) return 'pounds';
  const net = number(account.net_value?.amount) * rateFor(account.net_value?.currency, rates);
  if (!(net > 0)) return 'unknown';
  const money = cash.reduce((sum, entry) => sum + (number(entry?.amount) * rateFor(entry?.currency, rates) || 0), 0);
  const missBy = (london) => Math.abs(positions.reduce((sum, p) => {
    const { value = 0, owed = 0 } = mapPosition(p, rates, { london });
    return sum + value - owed;
  }, money) - net);
  const [pounds, pence] = [missBy('pounds'), missBy('pence')];
  const fits = (miss, other) => miss <= net * 0.2 && miss * 3 < other;
  if (fits(pounds, pence)) return 'pounds';
  return fits(pence, pounds) ? 'pence' : 'unknown';
}

/** A broker can list one share twice (two parcels). Together they are one holding. */
function mergeHoldings(holdings) {
  const byId = new Map();
  for (const holding of holdings) {
    const same = byId.get(holding.instrument_id);
    byId.set(holding.instrument_id, !same ? holding : {
      ...same,
      units: same.units + holding.units,
      value: same.value + holding.value,
      cost: same.cost === null || holding.cost === null ? null : same.cost + holding.cost,
    });
  }
  return [...byId.values()];
}

const cents = (amount) => Math.round(amount * 100) / 100;

/**
 * Everything one account adds: { holdings, cash, unpriced, left_out }. `label`
 * is the name its holdings are grouped under. Cash is one row in Australian
 * dollars, whatever currencies it is in; money or shares borrowed to invest
 * make it negative. `unpriced` are the references of holdings still there but
 * with no price or exchange rate today, whose last saved value should stand.
 */
function mapAccount({ account, label, broker, positions, cash, rates }) {
  const reference = `${PREFIX}${account.id}`;
  const london = readLondon({ account, positions, cash, rates });
  const mapped = positions.map((position) => mapPosition(position, rates, { london }));
  const holdings = mergeHoldings(mapped.filter((row) => !row.skipped)).map((row) => ({
    account_reference: `${reference}_${row.instrument_id}`,
    account_name: label, name: row.name, kind: row.kind, symbol: row.symbol, exchange: row.exchange,
    units: row.units,
    value: Math.round(row.value),
    cost_basis: row.cost === null ? 0 : Math.round(row.cost), // 0 means "not given"
    unit_price: row.value / row.units,
    unit_cost: row.cost === null ? null : row.cost / row.units,
  }));
  const priced = new Set(holdings.map((row) => row.account_reference));
  const unpriced = [...new Set(mapped.filter((row) => row.skipped === 'price').map((row) => `${reference}_${row.instrument_id}`))].filter((ref) => !priced.has(ref));
  let leftOut = mapped.filter((row) => row.skipped === 'kind').length;
  let total = -mapped.reduce((sum, row) => sum + (row.owed || 0), 0);
  for (const entry of cash) {
    const amount = number(entry?.amount);
    if (!amount) continue;
    const aud = amount * rateFor(entry.currency, rates);
    if (Math.abs(aud) <= MAX_VALUE) total += aud; else leftOut += 1;
  }
  const ending = label.slice(broker.length); // ' 1234' where the broker has several accounts
  return {
    holdings,
    cash: { account_reference: `${reference}_cash`, label: `Trading cash${ending}`, institution: broker, balance: Math.round(cents(total)) || 0 },
    unpriced,
    left_out: leftOut,
  };
}

/** Accounts that count: open investment accounts. The practice broker's are all paper ones, so those count there. */
function usableAccount(account, { sandbox = false } = {}) {
  return account?.kind === 'investment' && ID.test(textOf(account.id))
    && !['closed', 'archived', 'unavailable'].includes(account.status)
    && (sandbox || account.is_paper !== true);
}

/** What an account's holdings are grouped under: the broker, with the last digits where it has several accounts. */
function accountLabel(broker, account, several) {
  const ending = textOf(account.masked_account_number).replace(/[^A-Za-z0-9]/g, '').slice(-4);
  return several && ending ? `${broker} ${ending}` : broker;
}

/**
 * One entry per account. Two logins at a broker can both reach the same
 * account, which would count it twice; the one that is still updating is kept.
 */
function dropRepeats(links) {
  const seen = new Set();
  const kept = new Map(links.map((link) => [link, []]));
  for (const link of [...links].sort((a, b) => Number(a.disabled) - Number(b.disabled))) {
    for (const account of link.accounts) {
      const key = account.institution_account_id ? `${account.institution_id || link.broker}:${account.institution_account_id}` : account.id;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.get(link).push(account);
    }
  }
  return links.map((link) => ({ ...link, accounts: kept.get(link) }));
}

module.exports = { PREFIX, dropRepeats, mapPosition, mapAccount, usableAccount, accountLabel };
