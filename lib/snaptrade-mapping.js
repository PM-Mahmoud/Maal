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
  if (ASX.has(exchange) && raw) return { symbol: normaliseSymbol(`${raw.replace(/\.(AX|ASX)$/i, '')}.AX`), exchange: 'ASX' };
  if (US[exchange]) return { symbol: normaliseSymbol(raw || full), exchange: US[exchange] };
  // Not a market we know. The full symbol keeps its suffix, so it isn't taken for a US share.
  return { symbol: normaliseSymbol(full || raw), exchange: exchange.slice(0, 40) || null };
}

const number = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));

/**
 * One holding in Australian dollars, or { skipped } saying why it can't be
 * shown: 'cash' is already in the account's cash, 'kind' and 'price' are left
 * out because we can't value them.
 */
function mapPosition(position, rates) {
  const instrument = position?.instrument;
  if (position?.cash_equivalent === true || instrument?.kind === 'cash') return { skipped: 'cash' };
  const units = number(position?.units);
  if (units === 0) return { skipped: 'empty' };
  const kind = instrument && Object.hasOwn(KINDS, instrument.kind) ? KINDS[instrument.kind] : null;
  if (!kind || !(units > 0) || !ID.test(textOf(instrument.id))) return { skipped: 'kind' };
  const rate = rates[textOf(position.currency || instrument.currency).toUpperCase()];
  const price = number(position.price) * rate;
  const value = units * price;
  if (!(price > 0) || !(value <= MAX_VALUE)) return { skipped: 'price' };
  const unitCost = number(position.cost_basis) * rate;
  const known = unitCost >= 0 && units * unitCost <= MAX_VALUE;
  const { symbol, exchange } = listing(instrument);
  return {
    instrument_id: instrument.id, symbol, exchange, kind,
    name: (textOf(instrument.description) || symbol || 'Holding').slice(0, 120),
    units, value, cost: known ? units * unitCost : null,
  };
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
 * Everything one account adds: { holdings, cash, left_out }. `label` is the
 * name its holdings are grouped under. Cash is one row in Australian dollars,
 * whatever currencies it is in, or null when there is none; money borrowed to
 * invest makes it negative.
 */
function mapAccount({ account, label, broker, positions, cash, rates }) {
  const reference = `${PREFIX}${account.id}`;
  const mapped = positions.map((position) => mapPosition(position, rates));
  const holdings = mergeHoldings(mapped.filter((row) => !row.skipped)).map((row) => ({
    account_reference: `${reference}_${row.instrument_id}`,
    account_name: label, name: row.name, kind: row.kind, symbol: row.symbol, exchange: row.exchange,
    units: row.units,
    value: Math.round(row.value),
    cost_basis: row.cost === null ? 0 : Math.round(row.cost), // 0 means "not given"
    unit_price: row.value / row.units,
    unit_cost: row.cost === null ? null : row.cost / row.units,
  }));
  let leftOut = mapped.filter((row) => ['kind', 'price'].includes(row.skipped)).length;
  let total = 0;
  for (const entry of cash) {
    const amount = number(entry?.amount);
    if (!amount) continue;
    const aud = amount * rates[textOf(entry.currency).toUpperCase()];
    if (Math.abs(aud) <= MAX_VALUE) total += aud; else leftOut += 1;
  }
  const balance = Math.round(cents(total));
  return {
    holdings,
    cash: balance ? { account_reference: `${reference}_cash`, label: `${label} cash`, institution: broker, balance } : null,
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

module.exports = { PREFIX, mapPosition, mapAccount, usableAccount, accountLabel };
