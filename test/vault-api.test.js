'use strict';
// Vault API (Figma page 28): folders, rename / move / figures applied, upload
// type check and the "From HelloMaal" documents. db/vault is stubbed; the
// owner filters themselves are covered by test/cross-user-access.test.js.
const assert = require('node:assert/strict');
const http = require('node:http');
const { after, before, test } = require('node:test');
const express = require('express');
const users = require('../db/users');
const vault = require('../db/vault');

users.findUserById = async (id) => ({ id, created_at: '2026-11-01T00:00:00Z' });

const folders = [];
const calls = [];
vault.listFolders = async (userId) => { calls.push(['listFolders', userId]); return folders; };
vault.usedBytes = async () => 1234;
vault.createFolder = async (userId, name) => {
  if (name === 'Tax') throw new vault.VaultFolderNameTaken();
  calls.push(['createFolder', userId, name]);
  return { id: 5, name, created_at: 'now' };
};
vault.renameFolder = async (id, userId, name) => (id === '5' ? { id: 5, name, created_at: 'now' } : null);
vault.deleteFolder = async (id, userId) => (id === '5' ? { moved: 3 } : null);
vault.getTextById = async (id) => (id === '7' ? { filename: 'Payslip.pdf', extracted_text: 'x' } : null);
vault.updateFile = async (id, userId, patch) => {
  calls.push(['updateFile', id, userId, patch]);
  if (id !== '7') return null;
  if (patch.folderId === '404') return null;
  return { id: 7, filename: patch.filename || 'Payslip.pdf', mime: 'application/pdf', size_bytes: '900', created_at: 'now', folder_id: patch.folderId ?? null, figures_applied_at: patch.figuresApplied ? 'now' : null, has_text: true };
};
vault.addFile = async (userId, input) => { calls.push(['addFile', userId, input.folderId, input.filename]); return 42; };

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.session = { userId: 7 }; next(); });
app.use('/api', require('../routes/api'));
let server; let base;
before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${server.address().port}/api/v1/vault`; });
after(() => { server.closeAllConnections(); server.close(); });

const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('folders: list with storage used, create, name rules, duplicates', async () => {
  const list = await (await fetch(`${base}/folders`)).json();
  assert.deepEqual(list, { folders: [], usedBytes: 1234, quotaBytes: 500 * 1024 * 1024 });
  const made = await fetch(`${base}/folders`, json('POST', { name: '  Medical ' }));
  assert.equal(made.status, 201);
  assert.deepEqual(await made.json(), { id: '5', name: 'Medical', created_at: 'now' });
  assert.equal((await fetch(`${base}/folders`, json('POST', { name: 'My Documents' }))).status, 400);
  assert.equal((await fetch(`${base}/folders`, json('POST', { name: '' }))).status, 400);
  const dup = await fetch(`${base}/folders`, json('POST', { name: 'Tax' }));
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).error, 'You already have a folder with that name.');
});

test('folders: rename and delete are owner-scoped 404s otherwise', async () => {
  assert.equal((await fetch(`${base}/folders/5`, json('PATCH', { name: 'Health' }))).status, 200);
  assert.equal((await fetch(`${base}/folders/6`, json('PATCH', { name: 'Health' }))).status, 404);
  assert.equal((await fetch(`${base}/folders/abc`, json('PATCH', { name: 'Health' }))).status, 404);
  const del = await fetch(`${base}/folders/5`, { method: 'DELETE' });
  assert.deepEqual(await del.json(), { ok: true, moved: 3 });
  assert.equal((await fetch(`${base}/folders/6`, { method: 'DELETE' })).status, 404);
});

test('PATCH a file: rename keeps the extension, move, figures applied', async () => {
  calls.length = 0;
  const r = await fetch(`${base}/7`, json('PATCH', { filename: 'November pay' }));
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.filename, 'November pay.pdf');
  assert.equal(body.size_bytes, 900, 'BIGINT strings become numbers');
  assert.equal(body.id, '7');
  assert.deepEqual((await (await fetch(`${base}/7`, json('PATCH', { folderId: '5' }))).json()).folder_id, '5');
  assert.equal((await (await fetch(`${base}/7`, json('PATCH', { folderId: null }))).json()).folder_id, null);
  assert.equal((await (await fetch(`${base}/7`, json('PATCH', { figuresApplied: true }))).json()).figures_applied_at, 'now');
  assert.deepEqual(calls.at(-1), ['updateFile', '7', 7, { figuresApplied: true }]);
});

test('PATCH a file: bad input and someone else’s file', async () => {
  assert.equal((await fetch(`${base}/7`, json('PATCH', { filename: '   ' }))).status, 400);
  assert.equal((await fetch(`${base}/7`, json('PATCH', { owner: 1 }))).status, 400, 'unknown fields are refused');
  assert.equal((await fetch(`${base}/7`, json('PATCH', {}))).status, 400);
  assert.equal((await fetch(`${base}/7`, json('PATCH', { folderId: '404' }))).status, 404, 'a folder that is not yours');
  assert.equal((await fetch(`${base}/7`, json('PATCH', { folderId: 'x1' }))).status, 404);
  assert.equal((await fetch(`${base}/8`, json('PATCH', { filename: 'Mine' }))).status, 404);
  assert.equal((await fetch(`${base}/8`, json('PATCH', { folderId: null }))).status, 404);
});

test('upload: folder id passes through, unsupported types are refused', async () => {
  calls.length = 0;
  const fd = new FormData();
  fd.append('folderId', '5');
  fd.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  const ok = await fetch(base, { method: 'POST', body: fd });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.find((c) => c[0] === 'addFile'), ['addFile', 7, '5', 'notes.txt']);
  const bad = new FormData();
  bad.append('file', new Blob(['MZ'], { type: 'application/octet-stream' }), 'tool.exe');
  const refused = await fetch(base, { method: 'POST', body: bad });
  assert.equal(refused.status, 415);
});

test('upload and download keep accents and other scripts in file names', async () => {
  calls.length = 0;
  const fd = new FormData();
  fd.append('file', new Blob(['hello'], { type: 'text/plain' }), 'Résumé Zoë 收据.txt');
  const r = await fetch(base, { method: 'POST', body: fd });
  assert.equal((await r.json()).filename, 'Résumé Zoë 收据.txt');
  assert.equal(calls.find((c) => c[0] === 'addFile')[3], 'Résumé Zoë 收据.txt');

  const original = vault.getFile;
  vault.getFile = async () => ({ filename: "Zoë's résumé.pdf", content: Buffer.from('x') });
  try {
    const d = await fetch(`${base}/7`);
    assert.equal(d.status, 200);
    assert.equal(d.headers.get('content-disposition'),
      "attachment; filename=\"Zoe_s resume.pdf\"; filename*=UTF-8''Zo%C3%AB%27s%20r%C3%A9sum%C3%A9.pdf");
  } finally { vault.getFile = original; }
});

test('upload: limits multipart fields and files before storage', async () => {
  calls.length = 0;
  const file = new Blob(['hello'], { type: 'text/plain' });
  for (const fields of [
    [['folderId', '5'], ['folderId', '6']],
    [['note', 'unused']],
    [['folderId', '1'.repeat(19)]],
    [['file', file, 'second.txt']],
  ]) {
    const form = new FormData();
    form.append('file', file, 'notes.txt');
    for (const args of fields) form.append(...args);
    const response = await fetch(base, { method: 'POST', body: form });
    assert.equal(response.status, 400);
    await response.json();
  }
  assert.equal(calls.length, 0);
});

test('upload: preserves the 10 MiB file limit with multipart overhead', async () => {
  calls.length = 0;
  for (const extra of [0, 1]) {
    const form = new FormData();
    form.append('folderId', '123456789012345678');
    form.append('file', new Blob([Buffer.alloc(10 * 1024 * 1024 + extra)], { type: 'image/png' }), 'scan.png');
    const response = await fetch(base, { method: 'POST', body: form });
    assert.equal(response.status, extra ? 413 : 200);
    await response.json();
  }
  assert.deepEqual(calls, [['addFile', 7, '123456789012345678', 'scan.png']]);
});

test('upload: rejects an oversized chunked body before the request ends', async () => {
  calls.length = 0;
  const response = await new Promise((resolve, reject) => {
    const request = http.request(base, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=vault-test', 'Transfer-Encoding': 'chunked' },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res));
      res.on('error', reject);
    });
    request.on('error', reject);
    request.setTimeout(5000, () => request.destroy(new Error('No response before the request ended')));
    request.write('--vault-test\r\nContent-Disposition: form-data; name="file"; filename="scan.png"\r\nContent-Type: image/png\r\n\r\n');
    request.write(Buffer.alloc(10 * 1024 * 1024));
    request.write('\r\n--vault-test--\r\n');
    // Multipart epilogue counts towards the body limit, but not the file limit.
    request.write(Buffer.alloc(64 * 1024));
  });
  assert.equal(response.statusCode, 413);
  assert.equal(response.headers.connection, 'close');
  assert.equal(calls.length, 0);
});

test('From HelloMaal: list with the Updated flag, PDF download, unknown key', async () => {
  const list = await (await fetch(`${base}/hellomaal-docs`)).json();
  assert.equal(list.length, 6);
  assert.ok(list.every((d) => d.changedSinceJoin === true), 'member joined before the 4 Dec update');
  const pdf = await fetch(`${base}/hellomaal-docs/privacy/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /HelloMaal-privacy\.pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  assert.equal((await fetch(`${base}/hellomaal-docs/nope/pdf`)).status, 404);
});

test('a file id that isn’t a number is not found, instead of an error', async () => {
  for (const [method, url] of [['GET', '/abc'], ['DELETE', '/abc'], ['PATCH', '/1.5'], ['POST', '/abc/extract']]) {
    const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'PATCH' ? '{"filename":"a.pdf"}' : undefined });
    assert.equal(r.status, 404, `${method} ${url}`);
  }
});
