const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const test = require('node:test');
const express = require('express');
const { serializeFinancialExport } = require('../lib/financial-export');
const { createFinancialExportHandler } = require('../services/financial-export');

const bundle = {
  exported_at: '2026-08-07T00:00:00.000Z',
  schema_version: 1,
  data: {
    cash_accounts: [{ id: 1, label: 'Main, saver', balance: '12.34' }],
    debts: [],
    notifications: [
      { id: '11', title: 'Notice é🌱', body: 'One, “two”\r\nThree', data: { tags: ['a', 'b'] } },
      { id: '12', title: 'Second', body: null },
    ],
    activity_ledger: [{ id: '13', created_at: new Date('2026-07-01T01:00:00Z') }],
  },
};

test('financial export preserves the complete JSON and CSV response and audit hash', async (t) => {
  const activity = [];
  const events = [];
  const handler = createFinancialExportHandler({
    database: { async *streamFinancialExport(userId) {
      assert.equal(userId, 44);
      yield* Object.entries(bundle.data);
    } },
    recordActivity: async (entry) => activity.push(entry),
    publishEvent: async (...args) => events.push(args),
    now: () => new Date(bundle.exported_at),
  });
  const app = express();
  app.use(express.json());
  app.post('/export', (req, res) => {
    req.session = req.get('X-Test-Session') ? { userId: 44 } : {};
    req.tokenPrincipal = { userId: 44, kind: 'token', scopes: ['read'] };
    return handler(req, res);
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const request = (format, session = true) => fetch(`http://127.0.0.1:${server.address().port}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(session && { 'X-Test-Session': '1' }), ...(!session && { Authorization: 'Bearer fixture' }) },
    body: JSON.stringify({ format }),
  });
  for (const format of ['json', 'csv']) {
    const response = await request(format);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    const file = await response.json();
    const expected = serializeFinancialExport(bundle, format);
    assert.equal(file.filename, `maal-financial-export-2026-08-07.${format}`);
    assert.equal(file.mime, format === 'json' ? 'application/json' : 'text/csv');
    assert.equal(file.base64, Buffer.from(expected).toString('base64'));
    assert.equal(file.sha256, createHash('sha256').update(expected).digest('hex'));
    assert.equal(activity.at(-1).resourceId, file.sha256);
    assert.deepEqual(events.at(-1), [44, 'export.created', { format, sha256: file.sha256 }]);
  }
  for (const [format, session, status] of [['pdf', true, 400], ['json', false, 403]]) {
    const response = await request(format, session);
    assert.equal(response.status, status);
    await response.text();
  }
  assert.equal(activity.length, 2);
  assert.equal(events.length, 2);
});

test('slow clients pause export reads, and disconnects release their slots', async () => {
  let opened = 0;
  let closed = 0;
  let rowsRead = 0;
  const handler = createFinancialExportHandler({
    database: { async *streamFinancialExport() {
      opened++;
      try {
        yield ['notifications', (async function* () {
          rowsRead++;
          yield { id: 1 };
        })()];
      } finally { closed++; }
    } },
    recordActivity: async () => assert.fail('interrupted export was audited'),
    publishEvent: async () => assert.fail('interrupted export published an event'),
  });
  const req = { session: { userId: 44 } };
  function response() {
    return Object.assign(new EventEmitter(), {
      type() {},
      write() { this.headersSent = true; this.emit('write'); return false; },
      status(code) { this.statusCode = code; return this; },
      json() {},
    });
  }
  const first = response();
  const second = response();
  const stalled = [first, second].map(res => {
    const wrote = once(res, 'write');
    return { wrote, finished: handler(req, res) };
  });
  await Promise.all(stalled.map(job => job.wrote));
  const refused = response();
  await handler(req, refused);
  assert.equal(refused.statusCode, 503);
  assert.equal(opened, 2);
  assert.equal(rowsRead, 0);
  first.emit('close');
  second.emit('close');
  await Promise.all(stalled.map(job => job.finished));
  assert.equal(closed, 2);

  const again = response();
  const wrote = once(again, 'write');
  const finished = handler(req, again);
  await wrote;
  again.emit('close');
  await finished;
  assert.equal(closed, 3);
});

test('data portability downloads go through the streamed export handler', async (t) => {
  const exportService = require('../services/financial-export');
  const { dataPortabilityHandler } = require('../services/collaboration');
  const seen = [];
  t.mock.method(exportService, 'financialExportHandler', async (req) => { seen.push({ userId: req.session.userId, body: req.body }); });
  const res = { status() { assert.fail('unexpected error response'); return this; }, json() { assert.fail('unexpected error response'); } };
  await dataPortabilityHandler({ session: { userId: 44 }, query: { format: 'CSV' }, body: {} }, res);
  await dataPortabilityHandler({ session: { userId: 44 }, query: {}, body: {} }, res);
  assert.deepEqual(seen, [{ userId: 44, body: { format: 'csv' } }, { userId: 44, body: { format: 'json' } }]);
  let status;
  await dataPortabilityHandler({ session: { userId: 44 }, query: { format: 'pdf' }, body: {} }, { status(code) { status = code; return this; }, json() {} });
  assert.equal(status, 400);
  assert.equal(seen.length, 2);
});
