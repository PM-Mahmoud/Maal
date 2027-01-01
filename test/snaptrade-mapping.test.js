'use strict';
// Share accounts from SnapTrade: the figures a member sees come from these rules.
const assert = require('node:assert');
const { test } = require('node:test');
const { dropRepeats, mapPosition, mapAccount, usableAccount, accountLabel } = require('../lib/snaptrade-mapping');
const { buildHoldings, summariseAccounts } = require('../lib/invest-holdings');
const { isProviderReference } = require('../lib/account-preferences');
const { audPerUnit, getAudRates } = require('../services/fx-rates');

const rates = { AUD: 1, USD: 1.5 };
const position = (extra = {}, instrument = {}) => ({
  instrument: { kind: 'stock', id: 'i-1', symbol: 'AAPL', raw_symbol: 'AAPL', description: 'Apple Inc', currency: 'USD', exchange: 'XNAS', ...instrument },
  units: '10.5', price: '200', cost_basis: '100.10', currency: 'USD', ...extra,
});

test('a US holding is valued in Australian dollars', () => {
  const row = mapPosition(position(), rates);
  assert.deepEqual([row.symbol, row.exchange, row.kind, row.units], ['AAPL', 'NASDAQ', 'stock', 10.5]);
  assert.equal(row.value, 3150);
  assert.ok(Math.abs(row.cost - 1576.575) < 1e-9);
});

test('an ASX holding keeps the .AX ticker, and an unknown market is never taken for a US one', () => {
  const asx = mapPosition(position({ currency: 'AUD' }, { symbol: 'CSL.AX', raw_symbol: 'CSL', exchange: 'XASX' }), rates);
  assert.deepEqual([asx.symbol, asx.exchange, asx.value], ['CSL.AX', 'ASX', 2100]);
  const london = mapPosition(position({}, { symbol: 'BP.L', raw_symbol: 'BP', exchange: 'XLON' }), rates);
  assert.deepEqual([london.symbol, london.exchange], ['BP.L', 'XLON']);
});

test('a price in pence is never shown as pounds', () => {
  const gb = { AUD: 1, GBP: 2 };
  const bp = (extra) => position({ units: '100', price: '450', cost_basis: '400', ...extra }, { symbol: 'BP.L', raw_symbol: 'BP', exchange: 'XLON' });
  for (const currency of ['GBX', 'GBp']) assert.equal(mapPosition(bp({ currency }), gb).value, 900);
  const account = (amount, price = '450', more = [], cash = '50') => mapAccount({
    account: { id: 'a', net_value: amount && { amount, currency: 'GBP' } }, label: 'AJ Bell', broker: 'AJ Bell', rates: gb,
    positions: [bp({ currency: 'GBP', price }), ...more], cash: [{ currency: 'GBP', amount: cash }],
  });
  const total = (...args) => account(...args).holdings[0];
  assert.deepEqual([total(500).value, total(500).cost_basis], [900, 800], 'the account total shows the price was in pence');
  assert.equal(total(500, '4.50').value, 900, 'and here that it was in pounds');
  for (const [why, result] of [['no account total', account(null, '4.50')], ['a total that fits neither', account(9000)]]) {
    assert.deepEqual([result.holdings, result.unpriced], [[], ['snaptrade:a_i-1']], `${why}: left out, not guessed`);
  }
  // 100 BP at £4.50, 190 sold short at £5 and £1,500 cash: £1,000 in all. Forgetting what is owed would pick pence.
  const short = { ...bp({ currency: 'GBP', units: '-190', price: '5' }) };
  short.instrument = { ...short.instrument, id: 'i2' };
  assert.equal(total(1000, '4.50', [short], '1500').value, 900);
});

test('a coin keeps its broker’s price, and never a US company’s with the same letters', () => {
  const coin = mapPosition(position({}, { kind: 'crypto', symbol: 'SOL', raw_symbol: 'SOL', exchange: null }), rates);
  assert.deepEqual([coin.symbol, coin.exchange, coin.kind], ['SOL', 'Crypto', 'crypto']);
  const row = { id: 1, name: 'Solana', kind: 'crypto', ticker: 'SOL', units: '1', value: '300', currency: 'AUD', source: 'connected', account_reference: 'snaptrade:a_i', manual_id: 1, manual_symbol: 'SOL', manual_exchange: 'Crypto', manual_account: 'Kraken', manual_last_price: '300' };
  const quotes = { SOL: { price: 2, percent: 9, currency: 'USD', price_aud: 3 } };
  const [held] = buildHoldings([row], { quotes, live: true });
  assert.deepEqual([held.value, held.day_change_pct], [300, null]);
  const [share] = buildHoldings([{ ...row, kind: 'stock', manual_exchange: 'NASDAQ' }], { quotes, live: true });
  assert.equal(share.day_change_pct, 9);
});

test('what we cannot value is left out, not shown at zero', () => {
  const why = (...args) => mapPosition(position(...args), rates).skipped;
  assert.equal(why({}, { kind: 'option' }), 'kind');
  assert.equal(why({}, { kind: 'constructor' }), 'kind');
  assert.deepEqual(mapPosition(position({ units: '-5' }), rates), { skipped: 'short', owed: 1500 });
  assert.equal(why({ units: null }), 'kind');
  assert.equal(why({ price: null }), 'price');
  assert.equal(why({ price: '0' }), 'price');
  assert.equal(why({ currency: 'XXX' }), 'price', 'no rate for this currency');
  assert.equal(why({ cash_equivalent: true }), 'cash');
  assert.equal(why({ units: '0' }), 'empty');
  assert.equal(mapPosition(null, rates).skipped, 'kind');
  assert.equal(mapPosition(position({ cost_basis: null }), rates).cost, null, 'unknown cost stays unknown');
});

test('an account adds its holdings and one cash row in Australian dollars', () => {
  const account = { id: 'acc-1' };
  const mapped = mapAccount({
    account, label: 'Stake 1234', broker: 'Stake', rates,
    positions: [position(), position({ units: '1', cost_basis: '40' }), position({}, { kind: 'future', id: 'i-9' }), position({ cash_equivalent: true }, { id: 'i-8' }), position({ price: null }, { id: 'i-7' })],
    cash: [{ currency: 'AUD', amount: '100.20' }, { currency: 'USD', amount: '10' }, { currency: 'ZZZ', amount: '5' }],
  });
  assert.equal(mapped.holdings.length, 1, 'two parcels of one share are one holding');
  const [holding] = mapped.holdings;
  assert.deepEqual([holding.units, holding.value, holding.account_reference], [11.5, 3450, 'snaptrade:acc-1_i-1']);
  assert.equal(holding.cost_basis, Math.round((10.5 * 100.1 + 40) * 1.5));
  assert.deepEqual([mapped.cash.balance, mapped.cash.label], [115, 'Trading cash 1234']);
  assert.deepEqual(mapped.unpriced, ['snaptrade:acc-1_i-7']);
  assert.equal(mapped.left_out, 2, 'the future and the cash with no rate');
  // The keys that names, hiding and daily history are saved under.
  assert.ok(isProviderReference(holding.account_reference) && isProviderReference(mapped.cash.account_reference));
  const owing = mapAccount({ account, label: 'IB', broker: 'IB', rates, positions: [], cash: [{ currency: 'USD', amount: '-200' }] });
  assert.equal(owing.cash.balance, -300, 'money borrowed to invest counts against net worth');
  const short = mapAccount({ account, label: 'IB', broker: 'IB', rates, positions: [position({ units: '-2' })], cash: [{ currency: 'USD', amount: '400' }] });
  assert.deepEqual([short.cash.balance, short.holdings.length, short.left_out], [0, 0, 0], 'selling borrowed shares adds nothing');
});

test('only open investment accounts count, and practice money only at the practice broker', () => {
  const account = { kind: 'investment', id: 'a', status: 'open', is_paper: false };
  assert.ok(usableAccount(account));
  for (const extra of [{ kind: 'deposit' }, { status: 'closed' }, { is_paper: true }, { id: 'a/../b' }]) assert.ok(!usableAccount({ ...account, ...extra }));
  assert.ok(usableAccount({ ...account, is_paper: true }, { sandbox: true }));
  assert.equal(accountLabel('Stake', { masked_account_number: '****8443' }, true), 'Stake 8443');
  assert.equal(accountLabel('Stake', { masked_account_number: '****8443' }, false), 'Stake');
});

test('an account reached through two logins counts once, from the login still updating', () => {
  const same = { institution_id: 'b', institution_account_id: '9' };
  const links = dropRepeats([
    { broker: 'IB', disabled: true, accounts: [{ id: 'a', ...same }] },
    { broker: 'IB', disabled: false, accounts: [{ id: 'b', ...same }, { id: 'c' }, { id: 'd' }] },
  ]);
  assert.deepEqual(links.map((link) => link.accounts.map((a) => a.id)), [[], ['b', 'c', 'd']]);
});

test('Holdings shows a connected holding as read-only, grouped by broker account', () => {
  const row = (id, reference) => ({
    id, name: 'Apple Inc', kind: 'stock', ticker: 'AAPL', units: '10.5', value: '3150', cost_basis: '1577', currency: 'AUD', source: 'connected',
    account_reference: reference, manual_id: id, manual_symbol: 'AAPL', manual_exchange: 'NASDAQ', manual_account: 'Stake', manual_unit_cost: '150.15', manual_last_price: '300', institution: 'Stake',
  });
  const holdings = buildHoldings([row(1, 'snaptrade:a_i'), row(2, 'snaptrade:a_j'), row(3, 'snaptrade:b_i')]);
  assert.ok(holdings.every((h) => h.manual === false && h.editable === false));
  assert.deepEqual([holdings[0].value, holdings[0].cost_basis, holdings[0].price], [3150, 1576.58, 300]);
  assert.deepEqual(summariseAccounts(holdings).map((a) => [a.key, a.name, a.holdings]), [['snaptrade:a', 'Stake', 2], ['snaptrade:b', 'Stake', 1]]);
});

test('exchange rates turn round "per A$1", and a wrong or missing answer is refused', async () => {
  assert.deepEqual(audPerUnit({ amount: 1, base: 'AUD', rates: { USD: 0.5 } }), { AUD: 1, USD: 2 });
  assert.equal(audPerUnit({ amount: 1, base: 'EUR', rates: { USD: 1.1 } }), null);
  assert.equal(audPerUnit({ amount: 1, base: 'AUD', rates: {} }), null);
  await assert.rejects(getAudRates({ fetchImpl: async () => ({ ok: false }) }), /unavailable/);
});
