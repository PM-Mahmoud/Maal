'use strict';
// Static-preview mocks for the Vault page (Stage 3, Figma page 28), kept in
// memory. "From HelloMaal" documents come from the REAL lib/hellomaal-docs.js
// (and the real PDF builder). The referer decides the sample: ?vault=empty
// (no uploads); otherwise Alex Morgan's 14 files in 5 folders.
const express = require('express');
const multer = require('multer');
const { hellomaalDocs, findDoc } = require('../../lib/hellomaal-docs');
const { termsLocals } = require('../../lib/public-terms');
const { buildDocPdf } = require('../../lib/hellomaal-docs-pdf');
const names = require('../../lib/vault-names');

const KB = 1024;
const day = (iso) => `${iso}T09:30:00+11:00`;

function seed() {
  const folders = [
    { id: '1', name: 'Tax', created_at: day('2026-07-05') },
    { id: '2', name: 'Super', created_at: day('2026-07-06') },
    { id: '3', name: 'Property', created_at: day('2026-07-07') },
    { id: '4', name: 'Insurance', created_at: day('2026-07-08') },
  ];
  const f = (id, filename, folder_id, size, date, extra = {}) => ({
    id: String(id), filename, folder_id, size_bytes: size, created_at: day(date), has_text: true,
    mime: filename.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : filename.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf',
    figures_applied_at: null, ...extra,
  });
  const files = [
    f(1, '2025-26 Notice of assessment.pdf', '1', 214 * KB, '2026-12-02', { figures_applied_at: day('2026-12-02') }),
    f(2, 'Payslip November 2026.pdf', null, 88 * KB, '2026-11-28'),
    f(3, 'Super annual statement 2025-26.pdf', '2', 1.2 * 1024 * KB, '2026-11-14', { figures_applied_at: day('2026-11-14') }),
    f(4, 'HECS-HELP statement 2025-26.pdf', '1', 96 * KB, '2026-11-03'),
    f(5, '2025-26 Tax return summary.pdf', '1', 410 * KB, '2026-10-31', { figures_applied_at: day('2026-10-31') }),
    f(6, 'Residential lease 2026.pdf', '3', 640 * KB, '2026-10-21'),
    f(7, 'Car insurance certificate.pdf', '4', 180 * KB, '2026-10-09'),
    f(8, 'Home and contents policy.pdf', '4', 520 * KB, '2026-09-18'),
    f(9, 'Strata levy notice.pdf', '3', 150 * KB, '2026-09-02'),
    f(10, 'Work from home log 2025-26.xlsx', '1', 52 * KB, '2026-08-12'),
    f(11, 'Insurance in super summary.pdf', '2', 330 * KB, '2026-07-30'),
    f(12, 'Donation receipts 2025-26.pdf', '1', 130 * KB, '2026-07-05'),
    f(13, 'Payslip October 2026.pdf', null, 86 * KB, '2026-10-28'),
    f(14, 'Passport photo page.jpg', null, 2.1 * 1024 * KB, '2026-07-02', { has_text: false }),
  ].map((x) => ({ ...x, size_bytes: Math.round(x.size_bytes) }));
  return { folders, files };
}

module.exports = function registerVaultMocks(app) {
  let state = seed();
  let nextId = 100;
  const empty = (req) => /vault=empty/.test(req.headers.referer || '');
  // HEL-293: same part limits as the real vault route (routes/api.js), so a
  // crafted multipart body cannot make the preview buffer extra fields, build
  // sparse arrays from field names like a[99999999], or hold several files.
  const parseUpload = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8',
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1, parts: 2, fieldSize: 18, fieldNameSize: 'folderId'.length, fieldNestingDepth: 0, headerPairs: 20 },
  }).single('file');
  const upload = (req, res, next) => parseUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File exceeds the 10 MiB upload limit.' });
    return res.status(400).json({ error: 'Expected one file and an optional folderId.' });
  });

  app.get('/api/v1/vault', (req, res) => res.json(empty(req) ? [] : state.files));
  app.get('/api/v1/vault/folders', (req, res) => res.json({
    folders: empty(req) ? [] : state.folders,
    usedBytes: empty(req) ? 0 : state.files.reduce((s, x) => s + x.size_bytes, 0),
    quotaBytes: 500 * 1024 * 1024,
  }));
  app.post('/api/v1/vault/folders', express.json(), (req, res) => {
    const { name, error } = names.cleanFolderName(req.body && req.body.name);
    if (error) return res.status(400).json({ error });
    if (state.folders.some((x) => x.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'You already have a folder with that name.' });
    const folder = { id: String(nextId++), name, created_at: new Date().toISOString() };
    state.folders.push(folder);
    res.status(201).json(folder);
  });
  app.patch('/api/v1/vault/folders/:id', express.json(), (req, res) => {
    const folder = state.folders.find((x) => x.id === req.params.id);
    if (!folder) return res.status(404).json({ error: 'Folder not found.' });
    const { name, error } = names.cleanFolderName(req.body && req.body.name);
    if (error) return res.status(400).json({ error });
    folder.name = name;
    res.json(folder);
  });
  app.delete('/api/v1/vault/folders/:id', (req, res) => {
    const moved = state.files.filter((x) => x.folder_id === req.params.id);
    moved.forEach((x) => { x.folder_id = null; });
    state.folders = state.folders.filter((x) => x.id !== req.params.id);
    res.json({ ok: true, moved: moved.length });
  });
  app.get('/api/v1/vault/hellomaal-docs', (_req, res) => {
    res.json(hellomaalDocs(termsLocals()).map((d) => ({ ...d, changedSinceJoin: d.key === 'privacy' })));
  });
  app.get('/api/v1/vault/hellomaal-docs/:key/pdf', async (req, res) => {
    // HEL-293: a rejected PDF build must answer 500, not crash the preview.
    try {
      const doc = findDoc(termsLocals(), req.params.key);
      if (!doc) return res.status(404).end();
      const pdf = Buffer.from(await buildDocPdf(doc));
      res.type('application/pdf').set('Content-Disposition', `attachment; filename="HelloMaal-${doc.key}.pdf"`).send(pdf);
    } catch {
      if (!res.headersSent) res.status(500).json({ error: 'Could not build that document.' });
    }
  });
  app.post('/api/v1/vault', upload, (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const row = {
      id: String(nextId++), filename: req.file.originalname, folder_id: names.parseFolderId(req.body.folderId) || null,
      size_bytes: req.file.size, created_at: new Date().toISOString(), has_text: true, mime: req.file.mimetype, figures_applied_at: null,
    };
    state.files.unshift(row);
    res.json({ ok: true, id: row.id });
  });
  app.get('/api/v1/vault/:id', (req, res) => {
    const file = state.files.find((x) => x.id === req.params.id);
    if (!file) return res.status(404).end();
    res.set('Content-Disposition', names.dispositionFor('attachment', file.filename)).type('application/octet-stream').send('Preview file');
  });
  app.patch('/api/v1/vault/:id', express.json(), (req, res) => {
    const file = state.files.find((x) => x.id === req.params.id);
    if (!file) return res.status(404).json({ error: 'File not found.' });
    const b = req.body || {};
    if (b.filename !== undefined) {
      const { name, error } = names.cleanFileName(b.filename, file.filename);
      if (error) return res.status(400).json({ error });
      file.filename = name;
    }
    if (b.folderId !== undefined) file.folder_id = names.parseFolderId(b.folderId) || null;
    if (b.figuresApplied !== undefined) file.figures_applied_at = b.figuresApplied ? new Date().toISOString() : null;
    res.json(file);
  });
  app.delete('/api/v1/vault/:id', (req, res) => {
    state.files = state.files.filter((x) => x.id !== req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/v1/vault/:id/extract', (req, res) => {
    const file = state.files.find((x) => x.id === req.params.id);
    if (!file) return res.status(404).json({ error: 'Document not found.' });
    if (/super annual statement/i.test(file.filename)) {
      return res.json({ ok: true, filename: file.filename, fields: [{ field: 'super_balance', label: 'Superannuation balance', amount: 79228 }] });
    }
    if (/hecs|notice of assessment/i.test(file.filename)) {
      return res.json({ ok: true, filename: file.filename, fields: [
        { field: 'hecs_balance', label: 'HECS-HELP balance', amount: 18200 },
        { field: 'cash_savings', label: 'Cash & savings', amount: 43210 },
      ] });
    }
    res.json({ ok: true, fields: [], reason: 'empty' });
  });
  // Reset when the preview reloads the page with ?vault=reset.
  app.get('/api/v1/vault-preview/reset', (_req, res) => { state = seed(); res.json({ ok: true }); });
};
