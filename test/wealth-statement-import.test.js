'use strict';

const assert = require('assert');
const { normalizeStatementImport, instrumentMatchKey, parseCsv, MAX_STATEMENT_COLUMNS, MAX_STATEMENT_ROWS } = require('../lib/wealth-statement-import');

const imported = normalizeStatementImport({
  kind: 'brokerage', accountName: 'Joint broker', institution: 'Broker AU', asOf: '2026-08-07',
  csv: 'Name,Ticker,ISIN,Units,Cost Basis,Market Value,Currency\n"Global, ETF",VGS,AU000000VGS1,12.345678,15000.25,18000.40,AUD\nCash option,,,1,500.00,500.00,AUD',
});
assert.equal(imported.account.accountType, 'brokerage');
assert.equal(imported.holdings.length, 2);
assert.equal(imported.holdings[0].instrument.name, 'Global, ETF');
assert.equal(imported.holdings[0].units, '12.345678');
assert.equal(imported.holdings[0].costBasisMinor, '1500025');
assert.equal(imported.holdings[0].valueMinor, '1800040');
assert.equal(instrumentMatchKey(imported.holdings[0].instrument), 'isin:AU000000VGS1');
assert.equal(instrumentMatchKey(imported.holdings[1].instrument), 'name:cash option:AUD');

// HEL-467: a quote mark inside an unquoted name is plain text and loses no rows.
assert.deepEqual(parseCsv('Name,Units\n6" Pipe Co,1\nETF,2\n6" Pipe Co,3'), [['Name', 'Units'], ['6" Pipe Co', '1'], ['ETF', '2'], ['6" Pipe Co', '3']]);
assert.deepEqual(parseCsv('"Global, ""A"" ETF","Line\nbreak"'), [['Global, "A" ETF', 'Line\nbreak']]);
assert.deepEqual(parseCsv('\ufeff"Name, full",Units'), [['Name, full', 'Units']]);
assert.throws(() => parseCsv('Name,Units\n"Pipe,1\n"ETF,2'), /unterminated/);

const lots = normalizeStatementImport({
  kind: 'brokerage', accountName: 'Lots', asOf: '2026-08-07',
  csv: 'Name,ISIN,Units,Cost Basis,Market Value\nETF,AU0000000001,1.1,10,12\nETF,AU0000000001,2.2,20,24',
});
assert.equal(lots.holdings.length, 1, 'same-instrument lots consolidate before persistence');
assert.equal(lots.holdings[0].units, '3.3');
assert.equal(lots.holdings[0].costBasisMinor, '3000');
assert.equal(lots.holdings[0].valueMinor, '3600');

const superImport = normalizeStatementImport({
  kind: 'super', accountName: 'My Super', institution: 'Fund', asOf: '2026-08-07T04:00:00Z',
  csv: 'Fund,APIR,Units,Market Value\nBalanced option,ABC1234AU,100.1234567890,25000',
});
assert.equal(superImport.account.accountType, 'super');
assert.equal(superImport.holdings[0].instrument.instrumentType, 'super_option');
assert.equal(superImport.holdings[0].valueMinor, '2500000');
assert.equal(instrumentMatchKey(superImport.holdings[0].instrument), 'apir:ABC1234AU');

assert.throws(() => normalizeStatementImport({ kind: 'brokerage', asOf: '2026-08-07', csv: 'Name,Units,Market Value\nETF,1.12345678901,2' }), /at most 10 decimals/);
assert.throws(() => normalizeStatementImport({ kind: 'brokerage', asOf: '2026-08-07', csv: 'Name,Units,Market Value\nETF,1,12.345' }), /at most 2 decimals/);

// HEL-293: a small body must not expand into rows x columns work.
const header = 'Name,Units,Market Value';
const atColumnLimit = Array.from({ length: MAX_STATEMENT_COLUMNS }, (_, i) => `c${i}`).join(',');
assert.equal(parseCsv(atColumnLimit)[0].length, MAX_STATEMENT_COLUMNS, 'the column limit itself is allowed');
assert.throws(() => parseCsv(`${atColumnLimit},extra`), /more than 64 columns/);
assert.throws(() => parseCsv(','.repeat(25000) + '\n' + 'a\n'.repeat(12000)), /more than 64 columns/, 'empty columns count');
const rowsAtLimit = [header, ...Array.from({ length: MAX_STATEMENT_ROWS }, (_, i) => `Fund ${i},1,1`)].join('\n');
assert.equal(normalizeStatementImport({ kind: 'super', asOf: '2026-08-07', csv: rowsAtLimit }).holdings.length, MAX_STATEMENT_ROWS);
assert.throws(() => normalizeStatementImport({ kind: 'super', asOf: '2026-08-07', csv: `${rowsAtLimit}\nOne more,1,1` }), /^Error: Statement has more than 1000 rows$/);
assert.equal(parseCsv(`${header}\n\n\n,,\nETF,1,2\n`).length, 2, 'blank rows do not count towards the limit');
assert.throws(() => parseCsv('Name\n"open'), /^Error: Statement CSV contains an unterminated quoted field$/);

console.log('✓ broker and super statements normalize into exact canonical import rows');
