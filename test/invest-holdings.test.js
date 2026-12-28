'use strict';
// Deterministic tests for lib/invest-holdings.js (Invest pages, redesign session 3).
const assert = require('assert');
const h = require('../lib/invest-holdings');

// Symbols
assert.equal(h.normaliseSymbol(' vas.ax '), 'VAS.AX');
assert.equal(h.normaliseSymbol('BINANCE:BTCUSDT'), 'BINANCE:BTCUSDT');
assert.equal(h.normaliseSymbol('drop table'), null);
assert.equal(h.normaliseSymbol(''), null);
assert.equal(h.listingCurrency('CBA.AX'), 'AUD');
assert.equal(h.listingCurrency('AAPL'), 'USD');

// Fallback search: exact symbol first, ASX ahead of US for ties
assert.equal(h.searchFallbackSymbols('vas')[0].symbol, 'VAS.AX');
assert.equal(h.searchFallbackSymbols('bitcoin')[0].symbol, 'BTC');
assert.ok(h.searchFallbackSymbols('vanguard').length >= 3);
assert.equal(h.searchFallbackSymbols('vanguard')[0].exchange, 'ASX');
assert.deepEqual(h.searchFallbackSymbols(''), []);

// Validation
const ok = h.validateManualHolding({ symbol: 'vas.ax', name: 'Vanguard Australian Shares', units: '12.5', unit_cost: '98.40', purchase_date: '2025-07-01', kind: 'etf' }, '2026-11-30');
assert.deepEqual(ok.value, {
  symbol: 'VAS.AX', name: 'Vanguard Australian Shares', units: 12.5, unit_cost: 98.4,
  purchase_date: '2025-07-01', kind: 'etf', account_name: 'Manual holdings', exchange: null,
});
const bad = h.validateManualHolding({ symbol: '', units: 0, unit_cost: -1, purchase_date: '2027-01-01' }, '2026-11-30');
assert.deepEqual(Object.keys(bad.errors).sort(), ['purchase_date', 'symbol', 'unit_cost', 'units']);
assert.ok(h.validateManualHolding({ symbol: 'BHP.AX', units: 1, purchase_date: '2026-02-30' }, '2026-11-30').errors.purchase_date);
assert.equal(h.validateManualHolding({ symbol: 'BHP.AX', units: 1, kind: 'weird' }, '2026-11-30').value.kind, 'other');
assert.equal(h.validateManualHolding({ symbol: 'BHP.AX', units: 1 }, '2026-11-30').value.unit_cost, null);

// Stored figures: exact cents kept, whole dollars for the compatibility columns
assert.deepEqual(h.manualHoldingFigures({ units: 12.5, unit_cost: 98.4 }, 101.37), {
  price: 101.37, value: 1267.13, cost_basis: 1230, value_whole: 1267, cost_whole: 1230,
});
// No quote → valued at cost
assert.deepEqual(h.manualHoldingFigures({ units: 2, unit_cost: 10 }, null), { price: 10, value: 20, cost_basis: 20, value_whole: 20, cost_whole: 20 });
assert.deepEqual(h.manualHoldingFigures({ units: 2, unit_cost: null }, null), { price: 0, value: 0, cost_basis: 0, value_whole: 0, cost_whole: 0 });

// Mapping rows → holdings
const rows = [
  { id: 1, name: 'Vanguard Australian Shares', kind: 'etf', ticker: 'VAS.AX', units: '12.5', value: '1267', cost_basis: '1230', currency: 'AUD', source: 'manual',
    manual_symbol: 'VAS.AX', manual_account: 'CommSec', manual_unit_cost: '98.4', manual_last_price: '101.37', manual_purchase_date: '2025-07-01', updated_at: '2026-11-29T00:00:00Z' },
  { id: 2, name: 'Pearler portfolio', kind: 'other', ticker: null, units: '0', value: '3733', cost_basis: '0', currency: 'AUD', source: 'connected',
    account_reference: 'bank:acc-9', institution: 'Pearler', updated_at: '2026-11-30T00:00:00Z' },
];
const holdings = h.buildHoldings(rows, { quotes: { 'VAS.AX': { price: 104, percent: 2.6, currency: 'AUD' } } });
assert.equal(holdings[0].value, 1267.13);
assert.equal(holdings[0].cost_basis, 1230);
assert.equal(holdings[0].return_amount, 37.13);
assert.equal(holdings[0].return_pct, 3.02);
assert.equal(holdings[0].avg_cost, 98.4);
assert.equal(holdings[0].day_change_pct, 2.6);
assert.equal(holdings[0].day_change, 32.11);
assert.equal(holdings[0].account_key, 'manual:commsec');
assert.equal(holdings[0].manual, true);
assert.equal(holdings[1].return_pct, null);
assert.equal(holdings[1].account_key, 'bank:acc-9');
assert.equal(holdings[1].manual, false);
assert.equal(holdings[1].editable, false);

// Hand-entered rows are editable whether or not they have side-table detail:
// the earlier manual asset forms saved source 'manual' (or no source) only.
assert.equal(h.isHandEntered({ source: 'manual' }), true);
assert.equal(h.isHandEntered({ source: null }), true);
assert.equal(h.isHandEntered({ source: 'connected', manual_id: null }), false);
assert.equal(h.isHandEntered({ source: 'connected' }), false);
assert.equal(h.isHandEntered({ source: 'connected', manual_id: 3 }), true);
const legacy = h.buildHoldings([{ id: 5, name: 'Share portfolio', kind: 'shares', ticker: null, units: '0', value: '20000', cost_basis: '0', source: 'manual' }]);
assert.equal(legacy[0].editable, true);
assert.equal(legacy[0].account_name, 'Manual holdings');
assert.equal(legacy[0].value, 20000);
// Editing a holding with no ticker does not need one
assert.ok(h.validateManualHolding({ units: 1 }, '2026-12-16').errors.symbol);
assert.equal(h.validateManualHolding({ units: 1, name: 'Share portfolio' }, '2026-12-16', { requireSymbol: false }).value.symbol, null);
assert.equal(holdings[0].allocation_pct + holdings[1].allocation_pct, 100);

// Live estimate uses units × quote for the AUD listing
const live = h.buildHoldings(rows, { quotes: { 'VAS.AX': { price: 104, percent: 2.6, currency: 'AUD' } }, live: true });
assert.equal(live[0].value, 1300);
assert.equal(live[0].live, true);
assert.equal(live[0].price, 104);

// The unit price is the one entered or quoted, not the cent-rounded value divided back
const odd = { ...rows[0], units: '12.345', value: '867', manual_last_price: '70.25' };
assert.equal(h.buildHoldings([odd], {})[0].value, 867.24);
assert.equal(h.buildHoldings([odd], {})[0].price, 70.25);
assert.equal(h.buildHoldings([odd], { quotes: { 'VAS.AX': { price: 71.35, currency: 'AUD' } }, live: true })[0].price, 71.35);

// Accounts rail
const accounts = h.summariseAccounts(holdings);
assert.deepEqual(accounts.map((a) => [a.key, a.value, a.return_pct]), [
  ['bank:acc-9', 3733, null],
  ['manual:commsec', 1267.13, 3.02],
]);

// Purchase dates: node-postgres gives DATE columns as local-midnight Dates
assert.equal(h.isoDate(new Date(2025, 2, 1)), '2025-03-01');
assert.equal(h.isoDate('2025-03-01'), '2025-03-01');
assert.equal(h.isoDate('2025-03-01T00:00:00.000Z'), '2025-03-01');
assert.equal(h.isoDate(null), null);
assert.equal(h.isoDate('Sat Mar 01 2025'), null);
assert.equal(h.isoDate(new Date('nope')), null);
const dated = h.buildHoldings([{ ...rows[0], manual_purchase_date: new Date(2024, 11, 31) }], {});
assert.equal(dated[0].purchase_date, '2024-12-31');

// A total changed on Accounts (main row only) wins, so both pages agree
const vgs = { ...rows[0], units: '140', value: '19449', cost_basis: '15736', manual_unit_cost: '112.4', manual_last_price: '138.92' };
assert.deepEqual(h.storedFigures(vgs), { units: 140, value: 19448.8, price: 138.92, cost_basis: 15736, unit_cost: 112.4 });
const [edited] = h.buildHoldings([{ ...vgs, value: '25000', cost_basis: '16000', ticker: 'VGS.AX' }]);
assert.equal(edited.value, 25000);
assert.equal(edited.cost_basis, 16000);
assert.equal(edited.price, 178.5714);
assert.equal(edited.symbol, 'VGS.AX');
assert.equal(h.buildHoldings([{ ...vgs, value: '19448' }])[0].value, 19448); // even a $1 correction
// A stored cost of 0 means "not given": no return, never 0 % or the old cost
const [noCost] = h.buildHoldings([{ ...vgs, cost_basis: '0' }]);
assert.deepEqual([noCost.cost_basis, noCost.avg_cost, noCost.return_amount, noCost.return_pct], [null, null, null, null]);

// Correcting the price paid: follows when there is no market price, keeps a real one
const tls = { units: '10', value: '4000', cost_basis: '4000', manual_unit_cost: '400', manual_last_price: '400' };
assert.deepEqual(h.editFigures(tls, 4), { unit_cost: 4, price: null });
assert.deepEqual(h.editFigures(tls, null), { unit_cost: null, price: 400 }); // price paid cleared: the last value stays
assert.equal(h.editFigures({ ...tls, value: '41', manual_last_price: '4.1' }, 4).price, 4.1);
assert.equal(h.editFigures({ ...tls, value: '5000' }, 4).price, 500); // total set on Accounts
// Saving with nothing changed keeps prices under 4 decimals (the form shows them rounded)
for (const [units, cost, shown] of [['1000000', '0.01234', 0.0123], ['10000000', '0.00456', 0.0046], ['1000000000', '0.000012', 0]]) {
  const whole = String(Math.round(units * cost));
  const row = { units, value: whole, cost_basis: whole, manual_unit_cost: cost, manual_last_price: cost };
  assert.equal(h.buildHoldings([row])[0].avg_cost, shown);
  const edit = h.editFigures(row, shown);
  assert.equal(h.manualHoldingFigures({ units: Number(units), unit_cost: edit.unit_cost }, edit.price).value, Number(whole));
}
// Rows with no side-table detail keep a known total; one equal to its cost follows the price paid
const old = { units: '10', value: '5000', cost_basis: '3000' };
assert.deepEqual(h.editFigures(old, 300), { unit_cost: 300, price: 500 });
assert.equal(h.editFigures({ ...old, cost_basis: '0' }, null).price, 500);
assert.equal(h.editFigures({ ...old, cost_basis: '5000' }, 4).price, null);
assert.equal(h.editFigures({ ...old, value: '0' }, 300).price, null);

// Two-digit years and totals too large to record are field errors
assert.match(h.validateManualHolding({ symbol: 'BHP.AX', units: 1, purchase_date: '0024-05-01' }, '2026-11-30').errors.purchase_date, /four digits/);
assert.equal(h.figuresError(h.manualHoldingFigures({ units: 10, unit_cost: 5 }, null)), null);
assert.ok(h.figuresError(h.manualHoldingFigures({ units: 1e12, unit_cost: 1e9 }, null)).units);
assert.ok(h.figuresError(h.manualHoldingFigures({ units: 1, unit_cost: null }, null)).unit_cost);

console.log('invest-holdings tests passed');
