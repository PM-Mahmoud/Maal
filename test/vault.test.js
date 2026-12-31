'use strict';
// Vault page logic (Figma page 28): shared/vault.mjs (client), lib/vault-names.js
// (server), the "From HelloMaal" documents and their PDFs.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const names = require('../lib/vault-names');
const docs = require('../lib/hellomaal-docs');
const { termsLocals } = require('../lib/public-terms');
const { buildDocPdf } = require('../lib/hellomaal-docs-pdf');

const KB = 1024;
const folders = [{ id: '1', name: 'Tax' }, { id: '2', name: 'Super' }];
const files = [
  { id: 'a', filename: '2025-26 Notice of assessment.pdf', folder_id: '1', size_bytes: 214 * KB, created_at: '2026-12-02T09:00:00+11:00', has_text: true },
  { id: 'b', filename: 'Payslip November 2026.pdf', folder_id: null, size_bytes: 88 * KB, created_at: '2026-11-28T09:00:00+11:00', has_text: true },
  { id: 'c', filename: 'Super annual statement 2025-26.pdf', folder_id: '2', size_bytes: 1.2 * 1024 * KB, created_at: '2026-11-14T09:00:00+11:00', has_text: true },
  { id: 'd', filename: 'Passport.jpg', folder_id: '99', size_bytes: 2 * 1024 * KB, created_at: '2026-07-02T09:00:00+11:00', has_text: false },
];

test('formatBytes: KB under 1 MB, one decimal above', async () => {
  const v = await import('../shared/vault.mjs');
  assert.equal(v.formatBytes(0), '0 KB');
  assert.equal(v.formatBytes(500), '1 KB');
  assert.equal(v.formatBytes(214 * KB), '214 KB');
  assert.equal(v.formatBytes(1.2 * 1024 * KB), '1.2 MB');
  assert.equal(v.formatBytes(10 * 1024 * KB), '10 MB');
  assert.equal(v.formatBytes(6.44 * 1024 * KB), '6.4 MB');
});

test('upload checks: type and the 10 MB limit', async () => {
  const v = await import('../shared/vault.mjs');
  assert.equal(v.uploadProblem({ name: 'a.pdf', size: 1000 }), null);
  assert.equal(v.uploadProblem({ name: 'A.PDF', size: 1000 }), null);
  assert.equal(v.uploadProblem({ name: 'Receipts.zip', size: 1000 }), 'This file type isn’t supported');
  assert.equal(v.uploadProblem({ name: 'scan.pdf', size: 12.4 * 1024 * KB }), '12.4 MB is over the 10 MB limit');
  assert.equal(v.uploadProblem({ name: 'a.pdf', size: 10 * 1024 * KB }), null, '10 MB exactly is allowed');
  assert.equal(v.uploadProblem({ name: 'empty.csv', size: 0 }), 'This file is empty');
  assert.deepEqual(v.UPLOAD_EXTENSIONS, names.UPLOAD_EXTENSIONS, 'client and server accept the same types');
});

test('folder summaries: My Documents first, orphaned files count there', async () => {
  const v = await import('../shared/vault.mjs');
  const s = v.folderSummaries(files, folders);
  assert.deepEqual(s.map((x) => [x.name, x.count]), [['My Documents', 2], ['Tax', 1], ['Super', 1]]);
  assert.equal(s[0].bytes, 88 * KB + 2 * 1024 * KB);
  assert.deepEqual(v.filesIn(files, folders, null).map((f) => f.id), ['b', 'd']);
  assert.deepEqual(v.filesIn(files, folders, '1').map((f) => f.id), ['a']);
  assert.equal(v.folderName(files[3], folders), 'My Documents');
  assert.equal(v.vaultSummary(files, folders), '4 files in 3 folders · 3.5 MB');
});

test('search and sort', async () => {
  const v = await import('../shared/vault.mjs');
  assert.deepEqual(v.searchFiles(files, folders, 'tax').map((f) => f.id), ['a'], 'folder name matches');
  assert.deepEqual(v.searchFiles(files, folders, 'super 2025').map((f) => f.id), ['c'], 'every word must match');
  assert.equal(v.searchFiles(files, folders, '  ').length, 4);
  assert.deepEqual(v.sortFiles(files).map((f) => f.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(v.sortFiles(files, 'oldest').map((f) => f.id), ['d', 'c', 'b', 'a']);
  assert.deepEqual(v.sortFiles(files, 'name').map((f) => f.id), ['a', 'd', 'b', 'c']);
  assert.deepEqual(v.sortFiles(files, 'size').map((f) => f.id), ['d', 'c', 'a', 'b']);
});

test('HelloMaal AI suggestions only use files it can read', async () => {
  const v = await import('../shared/vault.mjs');
  assert.deepEqual(v.askSuggestions(files, folders), [
    'What are the key points in “2025-26 Notice of assessment”?',
    'What are the key points in “Payslip November 2026”?',
  ]);
  assert.deepEqual(v.askSuggestions(files, folders, '1')[0], 'Summarise the documents in my Tax folder');
  assert.deepEqual(v.askSuggestions([files[3]], folders), []);
  assert.deepEqual(v.askSuggestions(files, folders, '404'), []);
});

test('folder names: trimmed, unique-safe, My Documents reserved', () => {
  assert.deepEqual(names.cleanFolderName('  Medical  bills '), { name: 'Medical bills' });
  assert.deepEqual(names.cleanFolderName('a/b\\c'), { name: 'a b c' });
  assert.ok(names.cleanFolderName('').error);
  assert.ok(names.cleanFolderName('my documents').error);
  assert.ok(names.cleanFolderName('x'.repeat(41)).error);
});

test('file names keep their original extension', () => {
  assert.deepEqual(names.cleanFileName('Notice 2026', 'old.pdf'), { name: 'Notice 2026.pdf' });
  assert.deepEqual(names.cleanFileName('Notice 2026.pdf', 'old.pdf'), { name: 'Notice 2026.pdf' });
  assert.deepEqual(names.cleanFileName('Notice.exe', 'old.pdf'), { name: 'Notice.exe.pdf' }, 'the type never changes');
  assert.deepEqual(names.cleanFileName('../secret', 'a.csv'), { name: 'secret.csv' }, 'no path parts');
  assert.ok(names.cleanFileName('   ', 'a.pdf').error);
  assert.ok(names.cleanFileName('.pdf', 'a.pdf').error);
  assert.equal(names.isAllowedUpload('scan.HEIC'), true);
  assert.equal(names.isAllowedUpload('virus.exe'), false);
});

test('parseFolderId: null for My Documents, ids only, anything else undefined', () => {
  assert.equal(names.parseFolderId(null), null);
  assert.equal(names.parseFolderId('mine'), null);
  assert.equal(names.parseFolderId(''), null);
  assert.equal(names.parseFolderId('12'), '12');
  assert.equal(names.parseFolderId(12), '12');
  assert.equal(names.parseFolderId('0'), undefined);
  assert.equal(names.parseFolderId('1; DROP'), undefined);
});

test('prioritiseDocs puts the document the question names first', () => {
  const list = [{ filename: 'Payslip.pdf' }, { filename: 'Residential lease 2026.pdf' }, { filename: 'Notice.pdf' }];
  assert.deepEqual(names.prioritiseDocs(list, 'What are the key points in “Residential lease 2026”?').map((d) => d.filename),
    ['Residential lease 2026.pdf', 'Payslip.pdf', 'Notice.pdf']);
  assert.equal(names.prioritiseDocs(list, 'How is my budget going?'), list, 'order kept when nothing is named');
  assert.deepEqual(names.prioritiseDocs([], 'x'), []);
});

test('From HelloMaal: six documents, the same words as the public pages', () => {
  const locals = termsLocals('0');
  const list = docs.hellomaalDocs(locals);
  assert.deepEqual(list.map((d) => d.key), ['terms', 'privacy', 'membership', 'disclaimer', 'referral', 'security']);
  assert.ok(list.every((d) => d.draft), 'marked only while PUBLIC_TERMS_LINKS=0');
  assert.ok(docs.hellomaalDocs(termsLocals('1')).every((d) => !d.draft));
  assert.deepEqual(list[0].clauses, locals.termsClauses, '/terms and the Vault share one source');
  assert.deepEqual(list[1].clauses, locals.privacyClauses);
  const membership = list.find((d) => d.key === 'membership');
  assert.ok(membership.clauses.some((c) => c.html.includes(locals.month) && c.html.includes(locals.year)), 'prices come from lib/membership.js');
  const refunds = membership.clauses.find((c) => c.id === 'refunds');
  assert.ok(refunds && refunds.html.includes('within 14 days') && refunds.html.includes('Australian Consumer Law'), 'refund policy matches the help centre');
  assert.ok(refunds.html.includes('mailto:support@hellomaal.com') && !refunds.html.includes('hello@'), 'refund requests go to support@');
  assert.ok(list[0].clauses.some((c) => c.id === 'refunds'), 'refunds are in the Terms of Service');
  const disclaimer = list.find((d) => d.key === 'disclaimer');
  assert.ok(disclaimer.clauses.some((c) => c.html.includes('HelloMaal does not provide financial advice.')));
  assert.equal(docs.findDoc(locals, 'nope'), null);
});

test('Updated pill: only for documents changed after the member joined', () => {
  const [terms] = docs.hellomaalDocs(termsLocals(''));
  assert.equal(docs.changedSince(terms, '2026-11-01T00:00:00Z'), true);
  const dayAfter = new Date(new Date(`${terms.updated}T00:00:00Z`).getTime() + 86400000).toISOString();
  assert.equal(docs.changedSince(terms, dayAfter), false);
  assert.equal(docs.changedSince(terms, null), false);
});

test('clause text for the PDF drops tags and decodes entities', () => {
  assert.equal(docs.clauseText('<p>Plan &amp; Usage</p><p>Two <a href="/x">link</a></p>'), 'Plan & Usage\n\nTwo link');
});

test('every document builds a PDF', async () => {
  for (const d of docs.hellomaalDocs(termsLocals(''))) {
    const bytes = await buildDocPdf(d);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-', d.key);
    assert.ok(bytes.length > 1000, d.key);
  }
});
