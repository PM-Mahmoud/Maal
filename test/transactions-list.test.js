'use strict';

// test/transactions-list.test.js
// Deterministic tests for shared/transactions-list.mjs — the Transactions list
// page's search, filters, sorting, summary totals, date presets, CSV export,
// CSV import parsing and the manual Add transaction payload.
// No DB, no network. Dates are local and fixed.

const assert = require('assert');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

const ROWS = [
  { id: 1, description: 'Woolworths Metro', amount: '-92.35', post_date: '2026-11-20', category_group: 'Food & Dining', category: 'Groceries', account_reference: 'bank:cba1' },
  { id: 2, description: 'Salary — Acme Pty Ltd', amount: 3650, post_date: '2026-11-15', category_group: 'Income', category: 'Salary & wages', account_reference: 'bank:ing1' },
  { id: 3, description: 'Netflix', amount: -18.99, post_date: '2026-11-06', category_group: 'Recurring & Subscriptions', account_reference: 'bank:cba1' },
  { id: 4, description: 'Café Sydney', amount: -0.1, post_date: '2026-10-31T09:00:00.000Z', category_group: 'Food & Dining', category: 'Cafes' },
  { id: 5, description: 'Rent', amount: -1950, post_date: '2026-10-03', category_group: 'Housing', account_reference: 'bank:cba1' },
  { id: 6, description: 'Refund', amount: 0.2, post_date: '2026-06-30' },
];

(async () => {
  const m = await import('../shared/transactions-list.mjs');
  console.log('\ntransactions-list');

  await test('amountOf handles strings, $ and junk', () => {
    assert.strictEqual(m.amountOf({ amount: '-92.35' }), -92.35);
    assert.strictEqual(m.amountOf({ amount: '$1,200.50' }), 1200.5);
    assert.strictEqual(m.amountOf({ amount: 'abc' }), 0);
    assert.strictEqual(m.amountOf({}), 0);
  });

  await test('accountKey falls back to manual', () => {
    assert.strictEqual(m.accountKey(ROWS[0]), 'bank:cba1');
    assert.strictEqual(m.accountKey(ROWS[3]), 'manual');
    assert.strictEqual(m.accountKey({ account_reference: '  ' }), 'manual');
  });

  await test('accounts go by their own name, and no two look alike', () => {
    const cash = (id, label, ref, institution = 'Sandbox Bank') => ({ id, label, institution, account_reference: ref });
    const names = m.accountNames([
      cash(1, 'Government Benefit', 'bankfeed-a:aaUT09'), cash(2, 'Part-time Worker', 'bankfeed-a:bbUT09'),
      cash(3, 'Everyday', 'bankfeed-a:cc01', 'CommBank'), cash(4, 'Everyday', 'bankfeed-a:dd02', 'NAB'),
      { ...cash(5, 'Saver', 'bankfeed-a:ee03'), account_ending: '1041' }, { ...cash(6, 'saver', 'bankfeed-a:ff04'), account_ending: '6085' },
      cash(7, 'Wallet', null, null),
    ], [{ id: 9, label: 'Home Loan', institution: 'NAB', account_reference: 'bankfeed-a:gg05' }, { id: 8, label: 'Typed loan' }]);
    const label = (key) => names.get(key)?.label;
    assert.deepStrictEqual([...names.keys()].map(label), ['Government Benefit', 'Part-time Worker', 'Everyday, CommBank', 'Everyday, NAB',
      'Saver, Sandbox Bank ••1041', 'saver, Sandbox Bank ••6085', 'Wallet', 'Home Loan']);
    assert.strictEqual(names.get('bankfeed-a:aaUT09').fullName, 'Government Benefit, Sandbox Bank');
    assert.strictEqual(names.get('bankfeed-a:cc01').fullName, 'Everyday, CommBank');
    assert.strictEqual(names.get('cash:7').cashAccountId, '7');
    assert.strictEqual(names.get('bankfeed-a:gg05').cashAccountId, undefined, 'a transaction can not be added to a loan');
    const same = m.accountNames([cash(1, 'Cash', null, null), cash(2, 'Cash', null, null), cash(3, 'Saver', 'bankfeed-a:aa09'), cash(4, 'Saver', 'bankfeed-a:bb-aa09')]);
    assert.strictEqual(new Set([...same.values()].map((a) => a.label)).size, 4);
    assert.strictEqual(same.get('cash:2').label, 'Cash 2');
    assert.strictEqual(same.get('bankfeed-a:bb-aa09').label, 'Saver, Sandbox Bank 2', 'the provider\'s own id is never shown as an account number');
  });

  await test('detail flags are read defensively', () => {
    assert.deepStrictEqual(m.detailFlags(ROWS), { hidden: false, reviewed: false });
    assert.deepStrictEqual(m.detailFlags([{ hidden: false }, { reviewed_at: null }]), { hidden: true, reviewed: true });
    assert.strictEqual(m.isHidden({}), false);
    assert.strictEqual(m.isHidden({ is_hidden: true }), true);
    assert.strictEqual(m.isReviewed({ reviewed_at: '2026-11-01' }), true);
    assert.strictEqual(m.isReviewed({ reviewed_at: null }), false);
  });

  await test('search matches words across fields, accents and amounts', () => {
    const q = (s) => m.filterTransactions(ROWS, { query: s }).map((r) => r.id);
    assert.deepStrictEqual(q('woolworths'), [1]);
    assert.deepStrictEqual(q('cafe'), [4]); // accent-insensitive
    assert.deepStrictEqual(q('food groceries'), [1]); // every word must match
    assert.deepStrictEqual(q('18.99'), [3]);
    assert.deepStrictEqual(q('$1,950'), [5]);
    assert.deepStrictEqual(q('subscriptions'), [3]);
    assert.deepStrictEqual(q('zzz'), []);
    assert.strictEqual(q('').length, ROWS.length);
  });

  await test('filters: date range, accounts, groups, type', () => {
    const ids = (f) => m.filterTransactions(ROWS, f).map((r) => r.id);
    assert.deepStrictEqual(ids({ from: '2026-11-01', to: '2026-11-30' }), [1, 2, 3]);
    assert.deepStrictEqual(ids({ to: '2026-10-31' }), [4, 5, 6]); // timestamp day counts
    assert.deepStrictEqual(ids({ accounts: ['manual'] }), [4, 6]);
    assert.deepStrictEqual(ids({ accounts: ['bank:ing1', 'manual'] }), [2, 4, 6]);
    assert.deepStrictEqual(ids({ groups: ['Food & Dining'] }), [1, 4]);
    assert.deepStrictEqual(ids({ groups: ['Other'] }), [6]);
    assert.deepStrictEqual(ids({ type: 'income' }), [2, 6]);
    assert.deepStrictEqual(ids({ type: 'expense' }), [1, 3, 4, 5]);
  });

  await test('amount filter uses absolute value, cent-exact', () => {
    const ids = (f) => m.filterTransactions(ROWS, f).map((r) => r.id);
    assert.deepStrictEqual(ids({ min: 18.99, max: 92.35 }), [1, 3]);
    assert.deepStrictEqual(ids({ min: 1000 }), [2, 5]);
    assert.deepStrictEqual(ids({ max: 0.2 }), [4, 6]);
  });

  await test('visibility and review filters', () => {
    const rows = [{ id: 'a', amount: -1, hidden: true }, { id: 'b', amount: -1, reviewed: true }, { id: 'c', amount: -1 }];
    const ids = (f) => m.filterTransactions(rows, f).map((r) => r.id);
    assert.deepStrictEqual(ids({ visibility: 'hidden' }), ['a']);
    assert.deepStrictEqual(ids({ visibility: 'visible' }), ['b', 'c']);
    assert.deepStrictEqual(ids({ review: 'reviewed' }), ['b']);
    assert.deepStrictEqual(ids({ review: 'unreviewed' }), ['a', 'c']);
  });

  await test('filtering never adds rows and ignores null input', () => {
    assert.deepStrictEqual(m.filterTransactions(null, {}), []);
    assert.deepStrictEqual(m.filterTransactions([null, ...ROWS], null).length, ROWS.length);
  });

  await test('activeFilterCount ignores the search box', () => {
    assert.strictEqual(m.activeFilterCount(m.emptyFilters()), 0);
    assert.strictEqual(m.activeFilterCount({ ...m.emptyFilters(), query: 'x' }), 0);
    assert.strictEqual(m.activeFilterCount({ ...m.emptyFilters(), from: '2026-01-01', to: '2026-02-01', groups: ['Housing'], min: 5, type: 'income' }), 4);
  });

  await test('sorting by date, amount, category, merchant', () => {
    assert.deepStrictEqual(m.sortTransactions(ROWS, 'date', 'desc').map((r) => r.id), [1, 2, 3, 4, 5, 6]);
    assert.deepStrictEqual(m.sortTransactions(ROWS, 'date', 'asc').map((r) => r.id), [6, 5, 4, 3, 2, 1]);
    assert.deepStrictEqual(m.sortTransactions(ROWS, 'amount', 'asc').map((r) => r.id), [5, 1, 3, 4, 6, 2]);
    assert.strictEqual(m.sortTransactions(ROWS, 'category', 'asc')[0].category_group, 'Food & Dining');
    assert.strictEqual(m.sortTransactions(ROWS, 'merchant', 'asc')[0].description, 'Café Sydney');
    assert.strictEqual(ROWS[0].id, 1); // input not mutated
  });

  await test('summary totals are cent-exact', () => {
    const s = m.summarise(ROWS);
    assert.strictEqual(s.count, 6);
    assert.strictEqual(s.from, '2026-06-30');
    assert.strictEqual(s.to, '2026-11-20');
    assert.strictEqual(s.moneyIn, 3650.2);
    assert.strictEqual(s.moneyOut, -2061.44);
    assert.strictEqual(s.net, 1588.76);
    assert.deepStrictEqual(m.summarise([]), { count: 0, from: null, to: null, moneyIn: 0, moneyOut: 0, net: 0 });
    // 0.1 + 0.2 must not drift
    assert.strictEqual(m.summarise([{ amount: 0.1 }, { amount: 0.2 }]).moneyIn, 0.3);
  });

  await test('moves between own accounts are listed but not money out or in', () => {
    const moves = [{ amount: -500, relationship_type: 'internal_transfer' }, { amount: 500, relationship_type: 'internal_transfer' }, { amount: -80, relationship_type: 'card_repayment' }];
    const s = m.summarise([{ amount: -20.5 }, { amount: 100 }, { amount: 5, relationship_type: 'refund' }, ...moves]);
    assert.deepStrictEqual([s.count, s.moneyOut, s.moneyIn, s.net], [6, -20.5, 105, 84.5]);
    // A list of nothing but moves would otherwise say $0.
    const only = m.summarise(moves);
    assert.deepStrictEqual([only.moneyOut, only.moneyIn], [-580, 500]);
  });

  await test('date presets follow the AU financial year', () => {
    const today = new Date(2026, 10, 22); // 22 Nov 2026
    const p = Object.fromEntries(m.datePresets(today).map((x) => [x.id, x]));
    assert.deepStrictEqual([p['this-month'].from, p['this-month'].to], ['2026-11-01', '2026-11-22']);
    assert.deepStrictEqual([p['last-month'].from, p['last-month'].to], ['2026-10-01', '2026-10-31']);
    assert.strictEqual(p['30d'].from, '2026-10-24');
    assert.deepStrictEqual([p['this-fy'].from, p['this-fy'].to], ['2026-07-01', '2026-11-22']);
    assert.deepStrictEqual([p['last-fy'].from, p['last-fy'].to], ['2025-07-01', '2026-06-30']);
    assert.strictEqual(p['this-fy'].label, 'This financial year (FY27)');
    // Before 1 July the FY started the previous year; January rolls back a year for last month.
    const jan = Object.fromEntries(m.datePresets(new Date(2026, 0, 10)).map((x) => [x.id, x]));
    assert.strictEqual(jan['this-fy'].from, '2025-07-01');
    assert.deepStrictEqual([jan['last-month'].from, jan['last-month'].to], ['2025-12-01', '2025-12-31']);
    assert.strictEqual(m.presetFor('2026-11-01', '2026-11-22', today), 'this-month');
    assert.strictEqual(m.presetFor(null, null, today), 'all');
    assert.strictEqual(m.presetFor('2026-01-05', null, today), 'custom');
  });

  await test('fetch range defaults to the last 3 years and never exceeds the endpoint cap', () => {
    const today = new Date(2026, 10, 23); // 23 Nov 2026
    const span = (r) => (Date.UTC(+r.to.slice(0, 4), +r.to.slice(5, 7) - 1, +r.to.slice(8, 10))
      - Date.UTC(+r.from.slice(0, 4), +r.from.slice(5, 7) - 1, +r.from.slice(8, 10))) / 86400000 + 1;
    // No date filter: 3 years ending today, exactly at the 1096-day inclusive cap.
    const def = m.fetchRange(m.emptyFilters(), today);
    assert.deepStrictEqual(def, { from: '2023-11-24', to: '2026-11-23', clamped: false });
    assert.strictEqual(span(def), m.MAX_RANGE_DAYS);
    assert.strictEqual(m.datePresets(today)[0].label, 'Last 3 years');
    // A preset or custom range inside 3 years is fetched exactly.
    assert.deepStrictEqual(m.fetchRange({ from: '2025-07-01', to: '2026-06-30' }, today), { from: '2025-07-01', to: '2026-06-30', clamped: false });
    // Start only → runs to today; end only → the 3 years up to that end.
    assert.deepStrictEqual(m.fetchRange({ from: '2026-01-05', to: null }, today), { from: '2026-01-05', to: '2026-11-23', clamped: false });
    assert.deepStrictEqual(m.fetchRange({ from: null, to: '2025-02-28' }, today), { from: '2022-03-01', to: '2025-02-28', clamped: false });
    // Longer than 3 years keeps the end and is clamped.
    const long = m.fetchRange({ from: '2019-01-01', to: '2026-06-30' }, today);
    assert.deepStrictEqual(long, { from: '2023-07-01', to: '2026-06-30', clamped: true });
    assert.strictEqual(span(long), m.MAX_RANGE_DAYS);
    // Reversed dates are swapped rather than sent invalid.
    assert.deepStrictEqual(m.fetchRange({ from: '2026-06-30', to: '2026-01-01' }, today), { from: '2026-01-01', to: '2026-06-30', clamped: false });
    // Month/leap-year arithmetic.
    assert.strictEqual(m.addDays('2024-02-28', 1), '2024-02-29');
    assert.strictEqual(m.addDays('2026-01-01', -1), '2025-12-31');
  });

  await test('range validation matches the 3-year endpoint limit', () => {
    const today = new Date(2026, 10, 23);
    assert.strictEqual(m.rangeError(null, null, today), null);
    assert.strictEqual(m.rangeError(null, '2020-01-01', today), null);
    assert.strictEqual(m.rangeError('2023-11-24', '2026-11-23', today), null); // exactly 1096 days
    assert.strictEqual(m.rangeError('2023-11-23', '2026-11-23', today), 'Choose a range of up to 3 years.');
    assert.strictEqual(m.rangeError('2023-11-23', null, today), 'Choose a range of up to 3 years.'); // end defaults to today
    assert.strictEqual(m.rangeError('2026-02-01', '2026-01-01', today), 'The start date is after the end date.');
  });

  await test('CSV cells are quoted and guarded against formula injection', () => {
    assert.strictEqual(m.csvCell('plain'), 'plain');
    assert.strictEqual(m.csvCell('a, b'), '"a, b"');
    assert.strictEqual(m.csvCell('say "hi"'), '"say ""hi"""');
    assert.strictEqual(m.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
    assert.strictEqual(m.csvCell('+61 400'), "'+61 400");
    assert.strictEqual(m.csvCell('-12.00', { text: false }), '-12.00');
    assert.strictEqual(m.csvCell(null), '');
  });

  await test('CSV export contains exactly the given rows', () => {
    const rows = m.filterTransactions(ROWS, { groups: ['Food & Dining'] });
    const csv = m.transactionsToCsv(rows, { accountLabel: (t) => (t.account_reference ? 'CommBank ••cba1' : 'Manual entry') });
    assert.ok(csv.startsWith('﻿'));
    const lines = csv.slice(1).trimEnd().split('\r\n');
    assert.strictEqual(lines.length, 3);
    assert.strictEqual(lines[0], 'Date,Description,Category group,Category,Account,Type,Amount (AUD)');
    assert.strictEqual(lines[1], '2026-11-20,Woolworths Metro,Food & Dining,Groceries,CommBank ••cba1,Money out,-92.35');
    assert.strictEqual(lines[2], '2026-10-31,Café Sydney,Food & Dining,Cafes,Manual entry,Money out,-0.10');
  });

  await test('CSV export adds Hidden/Reviewed only when the data has them', () => {
    const csv = m.transactionsToCsv([{ description: 'x', amount: 5, post_date: '2026-01-01', hidden: true }], { flags: { hidden: true, reviewed: true } });
    const lines = csv.slice(1).trimEnd().split('\r\n');
    assert.ok(lines[0].endsWith('Hidden,Reviewed'));
    assert.ok(lines[1].endsWith('Money in,5.00,Yes,No'));
  });

  await test('export filename reflects the date filter', () => {
    const today = new Date(2026, 10, 22);
    assert.strictEqual(m.exportFilename({}, today), 'maal-transactions-2026-11-22.csv');
    assert.strictEqual(m.exportFilename({ from: '2026-07-01' }, today), 'maal-transactions-2026-07-01-to-2026-11-22.csv');
  });

  await test('import: parses quoted CSV, AU dates and accounting negatives', () => {
    const text = '﻿Date,Description,Amount\r\n22/11/2026,"Coles, Bondi",(45.10)\r\n2026-11-01,Pay,3650\n03/11/2026,Card,12.50 CR\n\nClosing balance\n';
    const r = m.parseStatementCsv(text);
    assert.deepStrictEqual(r.rows, [
      { occurred_on: '2026-11-22', description: 'Coles, Bondi', amount: -45.1 },
      { occurred_on: '2026-11-01', description: 'Pay', amount: 3650 },
      { occurred_on: '2026-11-03', description: 'Card', amount: -12.5 },
    ]);
  });

  await test('import: all-or-nothing errors name the row', () => {
    assert.match(m.parseStatementCsv('Date,Description,Amount\n31/02/2026,X,1\n').error, /^Row 2: couldn’t read the date/);
    assert.match(m.parseStatementCsv('2026-01-01,,1\n').error, /^Row 1: missing a description/);
    assert.match(m.parseStatementCsv('2026-01-01,X,abc\n').error, /^Row 1: couldn’t read the amount/);
    assert.match(m.parseStatementCsv('').error, /No valid rows/);
    assert.strictEqual(m.rowFingerprint({ occurred_on: '2026-01-01', description: ' Coles ', amount: -5 }), '2026-01-01|coles|-5.00');
  });

  await test('mapped import handles reordered AU columns and debit or credit', () => {
    const cells = m.parseCsv('Narration,Credit,Posting Date,Debit\nRent,,27/11/2026,"$1,234.50"\nSalary,"AUD 2,000.10",2026-11-28,0.00');
    const columns = m.statementColumns(cells[0], true);
    assert.deepStrictEqual(columns, { date: 2, description: 0, amount: -1, debit: 3, credit: 1 });
    assert.deepStrictEqual(m.parseMappedStatement(cells, { hasHeader: true, columns, split: true }).rows, [
      { occurred_on: '2026-11-27', description: 'Rent', amount: -1234.5 },
      { occurred_on: '2026-11-28', description: 'Salary', amount: 2000.1 },
    ]);
    assert.match(m.parseMappedStatement(m.parseCsv('Rent,10,27/11/2026,5'), { hasHeader: false, columns, split: true }).error, /Row 1: use either/);
    assert.match(m.parseMappedStatement(cells, { hasHeader: true, columns: { ...columns, debit: 1 }, split: true }).error, /different column/);
  });

  await test('import: a quote mark inside an unquoted description keeps every row (HEL-467)', () => {
    const read = (csv) => m.parseMappedStatement(m.parseCsv(csv, { rejectUnclosedQuotes: true }), { hasHeader: false, columns: { date: 0, description: 1, amount: 2, debit: -1, credit: -1 }, split: false });
    assert.deepStrictEqual(read('1/11/2026,6" SUB,-10.00\n2/11/2026,COLES,-20.00\n3/11/2026,6" SUB,-30.00').rows, [
      { occurred_on: '2026-11-01', description: '6" SUB', amount: -10 },
      { occurred_on: '2026-11-02', description: 'COLES', amount: -20 },
      { occurred_on: '2026-11-03', description: '6" SUB', amount: -30 },
    ]);
    assert.strictEqual(read('1/11/2026,6" SUB,-10.00\n2/11/2026,COLES,-20.00').rows.length, 2);
    // Marks at the start of two descriptions can't be told from a quoted cell, so the file is refused.
    assert.throws(() => read('1/11/2026,"SUB,-10.00\n2/11/2026,"COLES,-20.00'), /unclosed/);
  });

  await test('import: quoted cells keep commas, line breaks and doubled quotes (HEL-467)', () => {
    assert.deepStrictEqual(m.parseCsv('a, "Rent, unit 4" ,"6"" SUB"\r\n"Line\nbreak","",x\n', { rejectUnclosedQuotes: true }),
      [['a', ' Rent, unit 4 ', '6" SUB'], ['Line\nbreak', '', 'x']]);
  });

  await test('mapped import: DR or CR decides the sign over the column it sits in (HEL-467)', () => {
    const amount = (debit, credit) => {
      const r = m.parseMappedStatement([['1/11/2026', 'Shop', debit, credit]], { hasHeader: false, columns: { date: 0, description: 1, amount: -1, debit: 2, credit: 3 }, split: true });
      return r.error ? 'refused' : r.rows[0].amount;
    };
    assert.strictEqual(amount('10.00 CR', ''), 10);
    assert.strictEqual(amount('', '10.00 DR'), -10);
    assert.strictEqual(amount('10.00 DR', ''), -10);
    assert.strictEqual(amount('', '10.00 CR'), 10);
    assert.strictEqual(amount('-10.00', '0.00'), -10);
    assert.strictEqual(amount('(10.00)', ''), -10);
    assert.strictEqual(amount('10.00 CR', '5.00'), 'refused');
  });

  await test('mapped import checks dates, signed amounts and quoted cells before preview', () => {
    const columns = m.statementColumns(undefined, false);
    const map = (csv) => m.parseMappedStatement(m.parseCsv(csv), { hasHeader: false, columns, split: false });
    assert.deepStrictEqual(map('1/11/2026,Pay,10 CR\n2/11/2026,Card,2 DR\n3/11/2026,EFT,( 5.40 )\n4/11/2026,Card,- AUD 7.25\nClosing balance').rows.map(row => row.amount), [10, -2, -5.4, -7.25]);
    assert.equal(m.statementColumns(['31/02/2026', 'Date Cafe', '12'], true).date, -1);
    assert.match(map('31/02/2026,Shop,4').error, /Row 1: couldn’t read the date/);
    assert.match(map('2026-11-01,Shop,12abc45').error, /Row 1: enter a valid amount/);
    assert.throws(() => m.parseCsv('Date,Description,Amount\n24/11/2026,"Shop,100', { rejectUnclosedQuotes: true }), /unclosed/);
  });

  await test('mapped import rejects a long run of whitespace in an amount without catastrophic backtracking', () => {
    const columns = m.statementColumns(undefined, false);
    const csv = `1/11/2026,Shop,"(${' '.repeat(20000)}x"`;
    const started = Date.now();
    const result = m.parseMappedStatement(m.parseCsv(csv), { hasHeader: false, columns, split: false });
    assert.match(result.error, /Row 1: enter a valid amount/);
    assert.ok(Date.now() - started < 500, 'amount parsing must stay linear');
  });

  await test('mapped import reads bank date styles, skips balance lines and refuses future dates', () => {
    const columns = m.statementColumns(undefined, false);
    const today = new Date(2026, 11, 23);
    const map = (csv) => m.parseMappedStatement(m.parseCsv(csv), { hasHeader: false, columns, split: false, today });
    assert.deepStrictEqual(map('24/11/26,A,1\n12 Dec 2026,B,2\n12-Dec-26,C,3').rows.map((r) => r.occurred_on), ['2026-11-24', '2026-12-12', '2026-12-12']);
    assert.deepStrictEqual(map('01/12/2026,Opening balance,500\n02/12/2026,Balance bikes,-80\n03/12/2026,CLOSING BALANCE,420').rows.map((r) => r.description), ['Balance bikes']);
    assert.match(map('01/12/2026,A,1\n24/12/2026,B,1').error, /Row 2: the date 24\/12\/2026 is in the future/);
    assert.equal(map('23/12/2026,A,1').rows.length, 1);
  });

  await test('summary leaves out hidden rows, hidden split parts and accounts not in Spending', () => {
    const rows = [
      { post_date: '2026-11-01', amount: -10 },
      { post_date: '2026-11-02', amount: -20, hidden: true },
      { post_date: '2026-11-03', amount: -30, account_excluded: true },
      { post_date: '2026-11-04', amount: -40, splits: [{ amount: 25, category_group: 'Shopping' }, { amount: 15, hidden: true }] },
    ];
    const s = m.summarise(rows);
    assert.deepStrictEqual([...m.dayTotals(rows)], [['2026-11-01', -10], ['2026-11-04', -25]]);
    assert.deepStrictEqual([s.count, s.moneyOut, s.moneyIn, s.from, s.to], [4, -35, 0, '2026-11-01', '2026-11-04']);
  });

  await test('mapped preview skips only as many rows as the member already has', () => {
    const prior = { occurred_on: '2026-11-25', description: 'Shop', amount: -3 };
    const fresh = { occurred_on: '2026-11-25', description: 'Coffee', amount: -5 };
    const again = { ...fresh, description: ' coffee ' };
    const key = m.rowFingerprint;
    // Two real $5 coffees on one day both import.
    assert.deepStrictEqual(m.previewStatementRows([prior, fresh, again], [key(prior)]), { rows: [fresh, again], skipped: 1 });
    // One was typed in already: only the second is new.
    assert.deepStrictEqual(m.previewStatementRows([prior, fresh, again], [key(prior), key(fresh)]), { rows: [again], skipped: 2 });
    // The same file again adds nothing.
    assert.deepStrictEqual(m.previewStatementRows([prior, fresh, again], [prior, fresh, again].map(key)), { rows: [], skipped: 3 });
  });

  await test('manual add: signs the amount by type and validates', () => {
    const today = new Date(2026, 10, 22);
    const ok = m.buildManualTransaction({ type: 'expense', description: '  Bakery   Bondi ', amount: '$1,234.5', date: '2026-11-21', group: 'Food & Dining', category: 'Cafes' }, today);
    assert.deepStrictEqual(ok, { ok: true, body: { occurred_on: '2026-11-21', description: 'Bakery Bondi', amount: -1234.5 }, category: { group: 'Food & Dining', category: 'Cafes' } });
    const inc = m.buildManualTransaction({ type: 'income', description: 'Side gig', amount: '0.10', date: '22/11/2026' }, today);
    assert.deepStrictEqual(inc, { ok: true, body: { occurred_on: '2026-11-22', description: 'Side gig', amount: 0.1 }, category: null });
    const bad = m.buildManualTransaction({ type: 'expense', description: '', amount: '-5', date: '2026-11-23' }, today);
    assert.strictEqual(bad.ok, false);
    assert.deepStrictEqual(Object.keys(bad.errors).sort(), ['amount', 'date', 'description']);
    assert.strictEqual(m.buildManualTransaction({ description: 'x', amount: '0', date: '2026-11-01' }, today).errors.amount, 'The amount must be more than $0.00.');
    assert.ok(m.buildManualTransaction({ description: 'x', amount: '1.234', date: '2026-11-01' }, today).errors.amount);
    assert.ok(m.buildManualTransaction({ description: 'x', amount: '20000000', date: '2026-11-01' }, today).errors.amount);
    assert.ok(m.buildManualTransaction({ description: 'x'.repeat(161), amount: '1', date: '2026-11-01' }, today).errors.description);
  });

  await test('dayLabel: fixed en-AU style names, year only outside the current year', () => {
    assert.strictEqual(m.dayLabel('2026-12-01', 2026), 'Tue 1 December');
    assert.strictEqual(m.dayLabel('2026-10-03', 2026), 'Sat 3 October');
    assert.strictEqual(m.dayLabel('2025-06-30', 2026), 'Mon 30 June 2025');
    assert.strictEqual(m.dayLabel('2026-02-28'), 'Sat 28 February');
    assert.strictEqual(m.dayLabel(null), 'No date');
    assert.strictEqual(m.dayLabel('junk'), 'No date');
  });

  await test('groupByDay: consecutive days, cent-exact nets, hidden rows listed but not counted', () => {
    const rows = [
      { id: 'a', amount: '-0.10', post_date: '2026-12-03' },
      { id: 'b', amount: '-0.20', post_date: '2026-12-03T22:00:00Z' },
      { id: 'c', amount: 3650, post_date: '2026-12-03' },
      { id: 'd', amount: -500, post_date: '2026-12-03', hidden: true },
      { id: 'e', amount: -1950, post_date: '2026-12-02' },
      { id: 'f', amount: -5, post_date: null },
    ];
    const g = m.groupByDay(rows);
    assert.deepStrictEqual(g.map((x) => [x.day, x.net, x.rows.map((r) => r.id).join('')]), [
      ['2026-12-03', 3649.7, 'abcd'],
      ['2026-12-02', -1950, 'e'],
      [null, -5, 'f'],
    ]);
  });

  await test('groupByDay: split transactions count only their visible parts', () => {
    const rows = [
      { id: 1, amount: -100, post_date: '2026-12-03', splits: [
        { amount: 60, category_group: 'Food & Dining', hidden: false },
        { amount: 40, category_group: 'Shopping', hidden: true },
      ] },
      { id: 2, amount: -71.95, post_date: '2026-12-03', splits: [
        { amount: 23.99, category_group: 'Shopping' }, { amount: 23.98, category_group: 'Shopping' }, { amount: 23.98, category_group: 'Shopping' },
      ] },
      { id: 3, amount: 20, post_date: '2026-12-03', splits: [{ amount: 20, category_group: 'Income' }] }, // one part = not split
    ];
    assert.deepStrictEqual(m.groupByDay(rows).map((x) => x.net), [-111.95]);
    assert.strictEqual(m.dayTotals(rows).get('2026-12-03'), -111.95);
  });

  await test('groupByDay: totals come from all rows, so a paged-off day keeps its full net', () => {
    const all = [
      { id: 1, amount: -10, post_date: '2026-12-03' },
      { id: 2, amount: -15.5, post_date: '2026-12-03' },
    ];
    const g = m.groupByDay(all.slice(0, 1), all);
    assert.strictEqual(g.length, 1);
    assert.strictEqual(g[0].rows.length, 1);
    assert.strictEqual(g[0].net, -25.5);
    assert.deepStrictEqual(m.groupByDay([]), []);
  });

  await test('filterChips: one prefixed, removable chip per active filter (HEL-208)', () => {
    const today = new Date(2026, 11, 4);
    assert.deepStrictEqual(m.filterChips(m.emptyFilters(), { today }), []);
    const f = { ...m.emptyFilters(), query: 'ignored', groups: ['Food & Dining', 'Shopping'], min: 100, merchants: ['Woolworths'],
      tags: ['2'], accounts: ['bank:cba1'], type: 'expense', visibility: 'hidden', review: 'unreviewed',
      from: '2026-12-01', to: '2026-12-04' };
    const chips = m.filterChips(f, { today, accountLabel: (k) => (k === 'bank:cba1' ? 'CommBank ••7781' : k), tagLabel: (id) => (id === '2' ? 'Tax deductible' : id) });
    assert.deepStrictEqual(chips.map((c) => c.label), [
      'Date: This month', 'Account: CommBank ••7781', 'Category: Food & Dining', 'Category: Shopping',
      'Merchant: Woolworths', 'Tag: Tax deductible', 'Amount: over $100', 'Type: Money out', 'Hidden only', 'Not reviewed',
    ]);
    assert.deepStrictEqual(chips.find((c) => c.key === 'category:Food & Dining').patch, { groups: ['Shopping'] });
    assert.deepStrictEqual(chips.find((c) => c.key === 'date').patch, { from: null, to: null });
    assert.deepStrictEqual(chips.find((c) => c.key === 'amount').patch, { min: null, max: null });
    // Removing every chip in turn leaves no active filters (the search box is untouched).
    let cleared = f;
    for (let i = 0; i < 20; i++) {
      const next = m.filterChips(cleared, { today })[0];
      if (!next) break;
      cleared = { ...cleared, ...next.patch };
    }
    assert.strictEqual(m.activeFilterCount(cleared), 0);
    assert.strictEqual(cleared.query, 'ignored');
  });

  await test('filterChips: amount and custom date wording', () => {
    const today = new Date(2026, 11, 4);
    const label = (patch) => m.filterChips({ ...m.emptyFilters(), ...patch }, { today })[0].label;
    assert.strictEqual(label({ max: 50 }), 'Amount: under $50');
    assert.strictEqual(label({ min: 10, max: 1250.5 }), 'Amount: $10 – $1,250.50');
    assert.strictEqual(label({ min: 0 }), 'Amount: over $0');
    assert.strictEqual(label({ from: '2026-10-03', to: '2026-11-20' }), 'Date: 3 October 2026 – 20 November 2026');
    assert.strictEqual(label({ from: '2026-10-03' }), 'Date: 3 October 2026 – today');
  });

  await test('merchant and tag filters', () => {
    const rows = [
      { id: 1, description: 'WOOLWORTHS 1234', merchant: 'Woolworths', amount: -10, tags: [{ id: '2', name: 'Tax' }] },
      { id: 2, description: 'Coles', amount: -5, tags: [] },
      { id: 3, description: 'Coles', amount: -7, tags: [{ id: 1 }, { id: '2' }] },
    ];
    const ids = (patch) => m.filterTransactions(rows, { ...m.emptyFilters(), ...patch }).map((t) => t.id);
    assert.deepStrictEqual(ids({ merchants: ['Woolworths'] }), [1]);
    assert.deepStrictEqual(ids({ merchants: ['Coles', 'Woolworths'] }), [1, 2, 3]);
    assert.deepStrictEqual(ids({ tags: ['2'] }), [1, 3]);
    assert.deepStrictEqual(ids({ tags: ['1'], merchants: ['Coles'] }), [3]);
    assert.strictEqual(m.activeFilterCount({ ...m.emptyFilters(), merchants: ['a'], tags: ['b'] }), 2);
    assert.strictEqual(m.merchantOf({}), 'Transaction');
  });

  await test('filters round-trip through URL params; bad values are dropped', () => {
    const f = { ...m.emptyFilters(), query: 'rent', from: '2026-11-01', to: '2026-11-30', accounts: ['manual'], groups: ['Housing', 'Food & Dining'],
      merchants: ['Ray White'], tags: ['2'], min: 12.5, max: 2000, type: 'expense', visibility: 'visible', review: 'reviewed' };
    const params = new URLSearchParams(m.filtersToParams(f));
    assert.strictEqual(params.getAll('category').length, 2);
    assert.deepStrictEqual(m.filtersFromParams(new URLSearchParams(params.toString())), f);
    assert.deepStrictEqual(m.filtersToParams(m.emptyFilters()), []);
    const bad = m.filtersFromParams(new URLSearchParams('from=2026-13&to=x&min=-5&max=abc&type=all-the-things&visibility=nope&review=1&category=&txn=9'));
    assert.deepStrictEqual(bad, m.emptyFilters());
    assert.ok(m.FILTER_PARAMS.includes('merchant') && !m.FILTER_PARAMS.includes('txn'));
  });

  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  if (failed) process.exit(1);
})();
