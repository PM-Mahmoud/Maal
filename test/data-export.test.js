// Settings → "Download my data" (HEL-207): export builder, zip writer,
// SQL scoping and handler. Deterministic: no database, fixed clock.
const assert = require('assert');
const zlib = require('zlib');
const { buildDataExportFiles, exportCell, ownRows } = require('../lib/data-export');
const { createZip, crc32 } = require('../lib/zip');
const { createDataExportDb, QUERIES } = require('../db/data-export');
const { createDataExportService, createDataExportHandler } = require('../services/data-export');

const NOW = new Date('2026-12-04T01:02:03Z');
const ME = 7;
const OTHER = 8;

// Rows as db/data-export.js returns them. Every table holds one row that
// belongs to another user, as if a query had gone wrong.
const DATA = {
  linked_accounts: [
    { user_id: ME, id: 1, institution_name: 'Commonwealth Bank', institution_type: 'bank', account_reference: 'acc-1', balance: '1500.25', connection_status: 'active', last_synced_at: '2026-12-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' },
    { user_id: OTHER, id: 2, institution_name: 'OTHER-USER-BANK', balance: '999999' },
  ],
  cash_accounts: [
    { user_id: ME, id: 3, label: 'Everyday, main', institution: 'ING', account_type: 'transaction', balance: '1500', currency: 'AUD', source: 'connected', account_reference: 'acc-1', created_at: '2026-01-02T00:00:00Z' },
    { user_id: ME, id: 4, label: 'Cash tin', institution: null, account_type: 'cash', balance: '200', currency: 'AUD', source: 'manual', account_reference: null, created_at: '2026-01-03T00:00:00Z' },
    { user_id: String(OTHER), id: 5, label: 'OTHER-USER-CASH', balance: '1' },
  ],
  transactions: [
    { user_id: ME, id: 10, post_date: '2026-11-30', description: 'WOOLWORTHS 1234', amount: '-82.40', status: 'posted', account_reference: 'acc-1', category_group: 'Groceries', category: 'Supermarket', category_source: 'manual' },
    { user_id: ME, id: 11, post_date: '2026-11-29', description: '=HYPERLINK("http://x","click")', amount: '-5', status: 'posted', account_reference: 'acc-1', category_group: null, category: null, category_source: null },
    { user_id: ME, id: 12, post_date: '2026-11-28', description: 'Line one\nline "two"', amount: '100', status: 'pending', account_reference: null, category_group: 'Income', category: 'Salary', category_source: 'rule' },
    { user_id: OTHER, id: 13, post_date: '2026-11-28', description: 'OTHER-USER-TXN', amount: '-1' },
  ],
  goals: [
    { user_id: ME, id: 20, name: 'House deposit', type: 'Save', category: 'Home', target_amount: '80000', current_amount: '12000', target_date: '2028-06-30', description: null, created_at: '2026-02-01T00:00:00Z' },
    { user_id: OTHER, id: 21, name: 'OTHER-USER-GOAL' },
  ],
  investments: [
    { user_id: ME, id: 30, name: 'Index fund', kind: 'etf', ticker: 'IVV', units: '10', value: '6000', cost_basis: '5000', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 31, name: 'OTHER-USER-INV', value: '1' },
  ],
  properties: [
    { user_id: ME, id: 40, label: 'Home', property_type: 'residential', value: '900000', mortgage_balance: '500000', rental_income: '0', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 41, label: 'OTHER-USER-PROPERTY', value: '1', mortgage_balance: '1' },
  ],
  super_accounts: [
    { user_id: ME, id: 50, label: 'Super', fund_name: 'AustralianSuper', balance: '45000', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 51, label: 'OTHER-USER-SUPER', balance: '1' },
  ],
  other_assets: [
    { user_id: ME, id: 60, label: 'Car', kind: 'vehicle', value: '15000', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 61, label: 'OTHER-USER-ASSET', value: '1' },
  ],
  debts: [
    { user_id: ME, id: 70, label: 'HECS', kind: 'hecs', balance: '20000', interest_rate: '0', min_payment: '0', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 71, label: 'OTHER-USER-DEBT', balance: '1' },
  ],
  budgets: [
    { user_id: ME, id: 80, category_group: null, monthly_amount: '3000.00', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: ME, id: 81, category_group: 'Groceries', monthly_amount: '600.00', updated_at: '2026-12-01T00:00:00Z' },
    { user_id: OTHER, id: 82, category_group: 'OTHER-USER-BUDGET', monthly_amount: '1' },
  ],
};

const fileMap = (files) => Object.fromEntries(files.map((f) => [f.name, f.content]));

// ── Builder: files, columns, values ─────────────────────────────────────────
const built = buildDataExportFiles(ME, DATA, { now: NOW });
const files = fileMap(built.files);
assert.deepStrictEqual(Object.keys(files),
  ['README.txt', 'accounts.csv', 'transactions.csv', 'goals.csv', 'assets-and-liabilities.csv', 'budgets.csv']);
assert.equal(built.exportedAt, '2026-12-04T01:02:03Z');
assert.match(files['README.txt'], /Maal does not provide financial advice/);

const lines = (csv) => csv.replace(/^\uFEFF/, '').replace(/\r\n$/, '').split('\r\n');
assert.ok(Object.entries(files).filter(([n]) => n.endsWith('.csv')).every(([, c]) => c.startsWith('\uFEFF')), 'CSVs carry a UTF-8 BOM for Excel');
assert.ok(Object.entries(files).filter(([n]) => n.endsWith('.csv')).every(([, c]) => c.endsWith('\r\n')));

const accounts = lines(files['accounts.csv']);
assert.equal(accounts[0], 'Source,Name,Institution,Account type,Balance,Currency,Status,Account reference,Last synced (UTC),Added (UTC)');
assert.equal(accounts.length, 1 + 3);
assert.equal(accounts[1], 'Bank connection,Commonwealth Bank,Commonwealth Bank,bank,1500.25,AUD,active,acc-1,2026-12-01T00:00:00Z,2026-01-01T00:00:00Z');
assert.equal(accounts[2], 'Connected bank account,"Everyday, main",ING,transaction,1500,AUD,,acc-1,,2026-01-02T00:00:00Z');
assert.equal(accounts[3], 'Manual,Cash tin,,cash,200,AUD,,,,2026-01-03T00:00:00Z');

const txns = files['transactions.csv'];
assert.equal(lines(txns)[0], 'Date,Description,Amount,Status,Category group,Category,Category source,Account reference,Transaction ID');
assert.ok(txns.includes('2026-11-30,WOOLWORTHS 1234,-82.40,posted,Groceries,Supermarket,manual,acc-1,10\r\n'));
// Formula-looking bank text is neutralised; embedded quotes and newlines are quoted.
assert.ok(txns.includes(`2026-11-29,"'=HYPERLINK(""http://x"",""click"")",-5,`));
assert.ok(txns.includes('"Line one\nline ""two"""'));

const goals = lines(files['goals.csv']);
assert.equal(goals.length, 2);
assert.equal(goals[1], 'House deposit,Save,Home,80000,12000,2028-06-30,,2026-02-01T00:00:00Z');

const al = lines(files['assets-and-liabilities.csv']);
assert.equal(al[0], 'Asset or liability,Category,Name,Type,Value,Details,Updated (UTC)');
// Cash (2), investment, property + its mortgage, super, other asset, debt. Linked
// accounts are not repeated here (their synced copy is a cash account).
assert.equal(al.length, 1 + 8);
assert.ok(al.includes('Asset,Investment,Index fund,etf,6000,IVV; 10 units; cost base 5000,2026-12-01T00:00:00Z'));
assert.ok(al.includes('Liability,Mortgage,Home mortgage,mortgage,500000,,2026-12-01T00:00:00Z'));
assert.ok(al.includes('Liability,Debt,HECS,hecs,20000,,2026-12-01T00:00:00Z'));
assert.ok(!al.some((l) => l.includes('Commonwealth Bank')));

const budgets = lines(files['budgets.csv']);
assert.deepStrictEqual(budgets, [
  'Category group,Monthly amount,Updated (UTC)',
  'Total monthly budget,3000.00,2026-12-01T00:00:00Z',
  'Groceries,600.00,2026-12-01T00:00:00Z',
]);

// ── User isolation: another user's rows never reach the export ─────────────
const everything = built.files.map((f) => f.content).join('\n');
assert.ok(!everything.includes('OTHER-USER'), 'export must not contain another user\'s rows');
assert.ok(!everything.includes('999999'));
// Rows with no user_id are dropped too (fail closed).
assert.deepStrictEqual(ownRows(ME, [{ id: 1 }, { user_id: null }, { user_id: ME, id: 2 }]).map((r) => r.id), [2]);
// The other user's export holds only their rows.
const theirs = buildDataExportFiles(OTHER, DATA, { now: NOW }).files.map((f) => f.content).join('\n');
assert.ok(theirs.includes('OTHER-USER-TXN'));
assert.ok(!theirs.includes('WOOLWORTHS') && !theirs.includes('House deposit') && !theirs.includes('Commonwealth Bank'));
assert.throws(() => buildDataExportFiles(undefined, DATA), /user id is required/);

// Deterministic output for the same input and clock.
assert.deepStrictEqual(buildDataExportFiles(ME, DATA, { now: NOW }), built);

// ── Cell encoding ───────────────────────────────────────────────────────────
assert.equal(exportCell('-82.40'), '-82.40');
assert.equal(exportCell(-5), '-5');
assert.equal(exportCell('-cmd'), "'-cmd");
assert.equal(exportCell('+61 400'), "'+61 400");
assert.equal(exportCell('@SUM(A1)'), "'@SUM(A1)");
assert.equal(exportCell(null), '');
assert.equal(exportCell(new Date('2026-01-01T00:00:00Z')), '2026-01-01T00:00:00.000Z');

// ── SQL: every query is scoped to the caller in the SQL itself ─────────────
(async () => {
  const calls = [];
  const stubPool = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } };
  const exportDb = createDataExportDb(stubPool);
  await exportDb.loadDataExport(ME);
  assert.equal(calls.length, Object.keys(QUERIES).length);
  for (const { sql, params } of calls) {
    assert.deepStrictEqual(params, [ME]);
    assert.match(sql, /WHERE\s+(\w+\.)?user_id\s*=\s*\$1\b/, `unscoped query: ${sql}`);
    assert.match(sql, /SELECT\s+(\w+\.)?user_id\b/, 'each query selects user_id for the builder check');
    for (const join of sql.match(/JOIN[^\n]+/g) || []) assert.match(join, /user_id\s*=\s*\$1/, `unscoped join: ${join}`);
    assert.ok(!/\$2/.test(sql));
  }
  await assert.rejects(() => exportDb.loadDataExport(undefined), /user id is required/);

  // ── Zip: valid archive holding exactly the built files ────────────────────
  const zip = createZip(built.files, { date: NOW });
  assert.equal(zip.readUInt32LE(0), 0x04034B50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054B50);
  assert.equal(zip.readUInt16LE(zip.length - 12), built.files.length);
  let offset = 0;
  const unpacked = {};
  while (zip.readUInt32LE(offset) === 0x04034B50) {
    const crc = zip.readUInt32LE(offset + 14);
    const size = zip.readUInt32LE(offset + 18);
    const nameLen = zip.readUInt16LE(offset + 26);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLen);
    const body = zip.subarray(offset + 30 + nameLen, offset + 30 + nameLen + size);
    assert.equal(crc32(body), crc, `CRC mismatch for ${name}`);
    unpacked[name] = body.toString('utf8');
    offset += 30 + nameLen + size;
  }
  assert.deepStrictEqual(unpacked, files);
  assert.equal(crc32(Buffer.from('123456789')), 0xCBF43926); // standard CRC-32 check value
  if (typeof zlib.crc32 === 'function') assert.equal(crc32(zip), zlib.crc32(zip));
  assert.ok(createZip(built.files, { date: NOW }).equals(zip), 'zip bytes are deterministic');

  // ── Service + handler ─────────────────────────────────────────────────────
  let scopedTo;
  const service = createDataExportService({ loadDataExport: async (id) => { scopedTo = id; return DATA; } });
  const file = await service(ME, { now: NOW });
  assert.equal(scopedTo, ME);
  assert.equal(file.filename, 'maal-data-export-2026-12-04.zip');

  const fakeRes = () => {
    const res = { headers: {}, statusCode: 200 };
    res.set = (h) => { Object.assign(res.headers, h); return res; };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    res.send = (b) => { res.body = b; return res; };
    return res;
  };
  const activity = [];
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  try {
    const handler = createDataExportHandler(async (id) => service(id, { now: NOW }), async (e) => { activity.push(e); });

    // No session → 401, nothing loaded. A user id in the query string is ignored.
    scopedTo = undefined;
    const r401 = fakeRes();
    await handler({ session: {}, query: { userId: String(OTHER) }, ip: '127.0.0.1' }, r401);
    assert.equal(r401.statusCode, 401);
    assert.equal(scopedTo, undefined);

    const ok = fakeRes();
    await handler({ session: { userId: ME }, query: { userId: String(OTHER) }, body: { userId: OTHER }, ip: '127.0.0.1' }, ok);
    assert.equal(ok.statusCode, 200);
    assert.equal(scopedTo, ME, 'the session user is exported, never a request parameter');
    assert.equal(ok.headers['Content-Type'], 'application/zip');
    assert.equal(ok.headers['Content-Disposition'], 'attachment; filename="maal-data-export-2026-12-04.zip"');
    assert.equal(ok.headers['Cache-Control'], 'no-store, private');
    assert.ok(Buffer.isBuffer(ok.body) && ok.body.equals(createZip(built.files, { date: NOW })));
    assert.equal(activity.length, 1);
    assert.equal(activity[0].action, 'data_export.downloaded');
    assert.ok(!JSON.stringify(activity).includes('WOOLWORTHS'), 'audit entry holds no row contents');

    // Failure → generic 500, and the log carries no row contents or PII.
    const failing = createDataExportHandler(async () => {
      const err = new Error('boom WOOLWORTHS 1234 user@example.com'); err.code = '42P01'; throw err;
    });
    const r500 = fakeRes();
    await failing({ session: { userId: ME }, ip: '127.0.0.1' }, r500);
    assert.equal(r500.statusCode, 500);
    assert.ok(logged.length > 0);
    assert.ok(!logged.join('\n').includes('WOOLWORTHS') && !logged.join('\n').includes('@example.com'), 'no PII in logs');
  } finally {
    console.error = origError;
  }

  console.log('✓ data export: user-scoped CSV zip, isolation holds, no PII in logs');
})().catch((error) => { console.error(error); process.exit(1); });
