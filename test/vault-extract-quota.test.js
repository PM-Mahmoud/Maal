'use strict';
// POST /api/v1/vault/:id/extract calls the cheap model, so it must consume the
// monthly ai_files quota (atomic incrementIfUnder) before any model work.
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const express = require('express');
const users = require('../db/users');
const access = require('../services/access');
const usage = require('../db/usage');
const vault = require('../db/vault');
const advisor = require('../services/advisor');

let plan = 'member';
let overLimit = false;
let metered = [];
let modelCalls = 0;
users.findUserById = async (id) => ({ id });
access.forUser = async () => ({ plan });
usage.incrementIfUnder = async (id, feature, limit) => { metered.push([id, feature, limit]); return overLimit ? null : 1; };
vault.getTextById = async (id, userId) => (userId === 7 ? { filename: 'a.pdf', extracted_text: id === 'empty' ? '' : 'Salary 90000' } : null);
advisor.hasAdvisor = () => true;
advisor.extractFigures = async () => { modelCalls++; return { fields: [{ field: 'annual_income', amount: 90000 }] }; };

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.session = { userId: 7 }; next(); });
app.use('/api', require('../routes/api'));
let server; let base;
before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${server.address().port}/api/v1/vault`; });
after(() => { server.closeAllConnections(); server.close(); });
const extract = (id) => fetch(`${base}/${id}/extract`, { method: 'POST' });

test('text upload normalizes extracted text before capping it and preserves file bytes', async () => {
  const tail = 'a'.repeat(100000);
  const raw = '  income\t  amount \t\u0000\n\n \t\nsubtotal \t\r\n' + tail + '  ';
  const expected = 'income\t  amount\n\nsubtotal \t\r\n' + tail;
  const originalAddFile = vault.addFile;
  let saved;
  vault.addFile = async (userId, file) => { saved = { userId, ...file }; return 42; };
  try {
    const body = new FormData();
    body.append('file', new Blob([raw], { type: 'text/plain' }), 'summary.txt');
    const res = await fetch(base, { method: 'POST', body });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).hasText, true);
    assert.equal(saved.userId, 7);
    assert.deepEqual(saved.content, Buffer.from(raw));
    assert.equal(saved.extractedText, expected.slice(0, 100000));
  } finally { vault.addFile = originalAddFile; }
});

test('extraction consumes one ai_files credit before calling the model', async () => {
  metered = []; modelCalls = 0;
  const res = await extract('doc1');
  assert.equal(res.status, 200);
  assert.equal(modelCalls, 1);
  assert.deepEqual(metered, [[7, 'ai_files', 10]]);
});

test('over the monthly quota: 402 and no model call', async () => {
  metered = []; modelCalls = 0; overLimit = true;
  try {
    const res = await extract('doc1');
    assert.equal(res.status, 402);
    assert.equal((await res.json()).code, 'usage_limit');
    assert.equal(modelCalls, 0);
  } finally { overLimit = false; }
});

test('free plan (limit 0): 402 without touching the counter or the model', async () => {
  metered = []; modelCalls = 0; plan = 'free';
  try {
    assert.equal((await extract('doc1')).status, 402);
    assert.equal(metered.length, 0);
    assert.equal(modelCalls, 0);
  } finally { plan = 'member'; }
});

test('documents with no text cost no credit', async () => {
  metered = []; modelCalls = 0;
  const res = await extract('empty');
  assert.equal((await res.json()).reason, 'no-text');
  assert.equal(metered.length, 0);
});
