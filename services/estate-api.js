'use strict';
// services/estate-api.js — endpoints behind Services → Estate planning (will
// builder, dashboard and documents). The model and validation live in
// shared/estate-will.mjs so the page and the server agree; the server cleans
// and re-checks everything it stores. Will contents are PII and never logged.

const multer = require('multer');
const { safeError } = require('../lib/safe-log');
const { sydneyDate } = require('../lib/market-brief');
const { latestToday } = require('../lib/transaction-import');
const { dispositionFor } = require('../lib/vault-names');
const { superName } = require('../shared/super-name.cjs');

const willLib = () => import('../shared/estate-will.mjs');
const willsDb = () => require('../db/estate-will');
const assetsDb = () => require('../db/assets');
const vaultDb = () => require('../db/vault');
const pdf = () => require('../lib/estate-will-pdf');

const SIGNED_TYPES = new Map([['application/pdf', '.pdf'], ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/heic', '.heic'], ['image/heif', '.heic']]);
const CREATED_AGAIN = 'You’ve created your will again since you opened this page. Reload it, then sign the new version.';
/** Has the will been created again since the page was opened? `version` is the createdAt it showed. */
const isOlder = (version, row) => !!version && new Date(row.created_doc_at).toISOString() !== String(version);
/** iPhone photos arrive as image/heic, image/heif or with no type at all, depending on the browser. */
const signedExtension = (f) => SIGNED_TYPES.get(f.mimetype)
  || (f.mimetype === 'application/octet-stream' && /\.hei[cf]$/i.test(f.originalname || '') ? '.heic' : null);
// The page sends one part, "file", and nothing else. Refuse any other field
// or part so a crafted request cannot make the parser buffer extra data.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1, headerPairs: 20 },
});
const MAX_BODY_BYTES = 200 * 1024;

// Members are in Australia, where the UTC date is still yesterday each morning.
const today = () => sydneyDate();

/** The calendar day in the member's own time zone, or null when the zone isn't one we know. */
function dayIn(timeZone, at) {
  if (typeof timeZone !== 'string' || !timeZone) return null;
  try { return at.toLocaleDateString('en-CA', { timeZone }); } catch { return null; }
}

/**
 * The day a signed will is uploaded: the date on the member's own device when
 * it is that date somewhere right now (UTC-12 to UTC+14), otherwise Sydney's.
 */
function uploadDate(raw, now = new Date()) {
  const earliest = new Date(now.getTime() - 12 * 3600000).toISOString().slice(0, 10);
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)
    && raw <= latestToday(now) && raw >= earliest ? raw : sydneyDate(now);
}
function uid(req, res) {
  if (!req.session?.userId) { res.status(401).json({ error: 'Not authenticated' }); return null; }
  return req.session.userId;
}
function fail(res, label, e) {
  console.error(`[estate] ${label} failed:`, safeError(e));
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

/** The answers the member's documents were created from, or null when they weren't saved (see the migration). */
const createdFrom = (L, row) => (row.created_data ? L.sanitiseWill(row.created_data) : null);

/** Row → what the page reads. `data` is the latest answers; `created` is the version in the documents. */
async function present(row) {
  if (!row) return null;
  const L = await willLib();
  const data = L.sanitiseWill({ ...(row.data || {}), willType: row.will_type });
  const created = row.status === 'draft' ? null : createdFrom(L, row);
  const copies = row.signed_copies || {};
  // A scan the member has since deleted from the Vault isn't kept there any more.
  const ids = Object.values(copies).map((c) => String(c.vaultFileId));
  const kept = ids.length ? await vaultDb().existingIds(row.user_id, ids) : new Set();
  const signed = (d) => (d.key === 'will' ? row.status === 'signed' : !!copies[d.key]);
  return {
    status: row.status,
    willType: row.will_type,
    data,
    created,
    createdAt: row.created_doc_at,
    changedSinceCreated: created ? L.answersChanged(created, data) : !!row.changed_since_created,
    signedOn: row.signed_on || null,
    nextReview: row.next_review || null,
    updatedAt: row.updated_at,
    documents: row.status === 'draft' ? [] : L.documentsFor(created || data).map((d) => ({
      ...d, status: !d.sign ? 'ready' : signed(d) ? 'signed' : 'to_sign',
      signedCopy: copies[d.key] && kept.has(String(copies[d.key].vaultFileId)) ? { uploadedAt: copies[d.key].uploadedAt, vaultFileId: String(copies[d.key].vaultFileId) } : null,
    })),
  };
}

// GET /api/v1/estate/will
async function getHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try { res.json({ will: await present(await willsDb().getWill(userId)) }); } catch (e) { fail(res, 'get', e); }
}

// PUT /api/v1/estate/will { data } — saved as you go.
async function saveHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    if (JSON.stringify(req.body || {}).length > MAX_BODY_BYTES) return res.status(413).json({ error: 'That’s too much to save at once.' });
    const L = await willLib();
    const data = L.sanitiseWill(req.body?.data || {});
    const row = await willsDb().saveDraft(userId, data.willType, data);
    res.json({ will: await present(row) });
  } catch (e) { fail(res, 'save', e); }
}

// POST /api/v1/estate/will/create — checks every step, then makes the documents.
async function createHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const L = await willLib();
    const db = willsDb();
    const row = await db.getWill(userId);
    if (!row) return res.status(404).json({ error: 'Start your will first.' });
    const data = L.sanitiseWill({ ...row.data, willType: row.will_type });
    const problems = L.readiness(data, today());
    if (Object.keys(problems).length) return res.status(400).json({ error: 'Some steps still need answers.', problems });
    const created = await db.markCreated(userId, L.nextReviewDate(today()), {
      read: row.data, data, copies: L.keptCopies(createdFrom(L, row), data, row.signed_copies || {}),
    });
    if (!created) return res.status(409).json({ error: 'Your answers changed while we were creating your will. Check them and try again.' });
    res.json({ will: await present(created) });
  } catch (e) { fail(res, 'create', e); }
}

// POST /api/v1/estate/will/signed { signedOn }
async function signedHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const L = await willLib();
    const on = typeof req.body?.signedOn === 'string' ? req.body.signedOn : today();
    // Dates are checked in Australia and where the member is, whichever allows more.
    const zone = req.body?.timeZone;
    const latest = [today(), dayIn(zone, new Date())].filter(Boolean).sort().at(-1);
    if (!L.isoDate(on) || on > latest) return res.status(400).json({ error: 'Enter the date you signed.' });
    const current = await willsDb().getWill(userId);
    if (!current || current.status === 'draft') return res.status(404).json({ error: 'Create your will first.' });
    if (isOlder(req.body?.version, current)) return res.status(409).json({ error: CREATED_AGAIN });
    // Perth's date is the earliest day it can have been for a member in Australia.
    const createdAt = new Date(current.created_doc_at);
    const createdOn = [dayIn('Australia/Perth', createdAt), dayIn(zone, createdAt)].filter(Boolean).sort()[0];
    if (on < createdOn) return res.status(400).json({ error: 'That’s before you created this will. Enter the date you signed this version.' });
    const row = await willsDb().markSigned(userId, on, L.nextReviewDate(on), current.created_doc_at);
    if (!row) return res.status(409).json({ error: CREATED_AGAIN });
    res.json({ will: await present(row) });
  } catch (e) { fail(res, 'signed', e); }
}

// DELETE /api/v1/estate/will — the builder answers go; Vault copies stay.
async function deleteHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try { await willsDb().deleteWill(userId); res.json({ ok: true }); } catch (e) { fail(res, 'delete', e); }
}

/** Pure: the member's accounts as will assets (exported for tests). */
function buildAssets({ cash = [], investments = [], properties = [], superAccounts = [], other = [] }) {
  const out = [];
  for (const a of cash) {
    const savings = String(a.account_type || '').toLowerCase() === 'savings';
    out.push({ id: `cash-${a.id}`, kind: savings ? 'savings' : 'bank', label: a.label || (savings ? 'Savings account' : 'Bank account'),
      note: [a.institution, 'connected'].filter(Boolean).join(' · '), linked: true, joint: false, inWill: true });
  }
  if (investments.length) {
    out.push({ id: 'investments', kind: 'investments', label: investments.length === 1 ? (investments[0].name || 'Investment') : 'Share portfolio',
      note: `Investments · ${investments.length} holding${investments.length === 1 ? '' : 's'}`, linked: true, joint: false, inWill: true });
  }
  for (const p of properties) {
    out.push({ id: `property-${p.id}`, kind: 'property', label: p.label || 'Property', note: p.address ? String(p.address).slice(0, 80) : 'Property', linked: true, joint: false, inWill: true });
  }
  for (const o of other) {
    const kind = /car|vehicle/i.test(`${o.kind} ${o.label}`) ? 'vehicle' : 'other';
    out.push({ id: `other-${o.id}`, kind, label: o.label || 'Other asset', note: kind === 'vehicle' ? 'Vehicle' : 'Other', linked: true, joint: false, inWill: true });
  }
  for (const s of superAccounts) {
    out.push({ id: `super-${s.id}`, kind: 'super', label: superName(s) || 'Superannuation', note: 'Super fund · connected', linked: true, joint: false, inWill: false });
  }
  return out;
}

// GET /api/v1/estate/assets — what the member already has in HelloMaal.
async function assetsHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const a = assetsDb();
    const [cash, investments, properties, superAccounts, other] = await Promise.all([
      a.listCashAccounts(userId), a.listInvestments(userId), a.listProperties(userId), a.listSuperAccounts(userId), a.listOtherAssets(userId),
    ]);
    res.json({ assets: buildAssets({ cash, investments, properties, superAccounts, other }) });
  } catch (e) { fail(res, 'assets', e); }
}

// GET /api/v1/estate/documents/:key(.pdf)?download=1
async function documentHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  const key = String(req.params.key || '').replace(/\.pdf$/, '');
  try {
    const L = await willLib();
    if (!L.DOC_KEYS.includes(key)) return res.status(404).json({ error: 'Document not found' });
    const row = await willsDb().getWill(userId);
    if (!row || row.status === 'draft') return res.status(404).json({ error: 'Create your will first.' });
    let data = createdFrom(L, row);
    if (!data) {
      // Edited before HelloMaal kept the created version: only answers that pass
      // every check make a document. Otherwise show the member what's missing.
      data = L.sanitiseWill({ ...row.data, willType: row.will_type });
      if (Object.keys(L.readiness(data, today())).length) return res.redirect(303, '/app/services/estate-planning/plan?step=review');
    }
    if (!L.documentsFor(data).some((d) => d.key === key)) return res.status(404).json({ error: 'Document not found' });
    const bytes = await pdf().renderDocument(key, data, {});
    const names = { will: 'Will', attorney: 'Enduring power of attorney', guardian: 'Enduring guardian', shares: 'Shares summary', scholar: 'Scholar review pack', assets: 'Asset list' };
    const file = `${names[key]} - ${data.basics.legalName || 'HelloMaal'}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', dispositionFor(req.query.download ? 'attachment' : 'inline', file));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(bytes));
  } catch (e) { fail(res, 'document', e); }
}

// POST /api/v1/estate/documents/:key/signed?on=YYYY-MM-DD (multipart "file") — the scan goes to the Vault.
const signedUploadHandlers = [
  (req, res, next) => (req.session?.userId ? next() : res.status(401).json({ error: 'Not authenticated' })),
  (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Upload a file under 10 MB.' : 'Upload failed.' }) : next())),
  async (req, res) => {
    const userId = req.session.userId;
    const key = String(req.params.key || '');
    try {
      const L = await willLib();
      if (!L.DOC_KEYS.includes(key)) return res.status(404).json({ error: 'Document not found' });
      const f = req.file;
      if (!f) return res.status(400).json({ error: 'Choose the file to upload.' });
      const ext = signedExtension(f);
      if (!ext) return res.status(400).json({ error: 'Upload a PDF, JPG, PNG or HEIC file.' });
      const db = willsDb();
      const row = await db.getWill(userId);
      if (!row || row.status === 'draft') return res.status(404).json({ error: 'Create your will first.' });
      if (isOlder(req.query.version, row)) return res.status(409).json({ error: CREATED_AGAIN });
      const data = createdFrom(L, row) || L.sanitiseWill({ ...row.data, willType: row.will_type });
      const doc = L.documentsFor(data).find((d) => d.key === key);
      if (!doc || !doc.sign) return res.status(404).json({ error: 'Document not found' });
      const filename = `Signed ${doc.name.toLowerCase()} - ${data.basics.legalName || 'HelloMaal'}${ext}`.slice(0, 200);
      const vaultFileId = await vaultDb().addFile(userId, {
        kind: 'vault', filename, mime: ext === '.heic' ? 'image/heic' : f.mimetype, size: f.size, content: f.buffer,
        extractedText: await require('./extract').extractText(f.buffer, f.mimetype, filename),
      });
      let updated = await db.setSignedCopy(userId, key, { vaultFileId: String(vaultFileId), uploadedAt: new Date().toISOString() }, row.created_doc_at);
      if (!updated) return res.status(409).json({ error: CREATED_AGAIN });
      if (key === 'will' && updated.status === 'created') {
        const on = uploadDate(req.query.on);
        updated = await db.markSigned(userId, on, L.nextReviewDate(on), row.created_doc_at);
        if (!updated) return res.status(409).json({ error: CREATED_AGAIN });
      }
      res.json({ will: await present(updated) });
    } catch (e) {
      if (e && e.code === 'VAULT_QUOTA') return res.status(413).json({ error: e.message });
      fail(res, 'signed upload', e);
    }
  },
];

/** Mount on the /api router (above the generic /v1/:table handlers). */
// POST /api/v1/estate/wishes/tidy { text } — plain-English tidy of the member's own
// wishes (funeral or other). Suggests only; the member chooses whether to use it.
// Counts as one HelloMaal AI message. The text is never logged.
const TIDY_SYSTEM = [
  'You tidy the wording of a person\'s own wishes for their will (funeral, burial and other wishes).',
  'Rewrite the text in clear, plain Australian English. Fix spelling and grammar.',
  'Keep every fact, name, place, time, religious and cultural detail exactly as given.',
  'Do not add wishes, people, assets, amounts, conditions or legal clauses. Do not remove any wish.',
  'Return only the rewritten text, with no preamble or quotation marks.',
].join('\n');

async function gateAiUse(req, res, deps = {}) {
  const planLimits = deps.planLimits || require('../lib/plan-limits');
  const usageDb = deps.usageDb || require('../db/usage');
  const access = deps.access || require('./access');
  const { findUserById } = deps.users || require('../db/users');
  const feature = 'advisor_messages';
  const acc = await access.forUser(await findUserById(req.session.userId));
  const plan = acc.plan;
  const limit = planLimits.limitForAccess(acc, feature);
  const p = planLimits.normalizePlan(plan);
  const deny = () => { res.status(402).json({ error: planLimits.upgradeMessage(plan, feature, { trial: planLimits.isTrialAccess(acc) }), code: 'usage_limit', trialEnded: p === 'free', upgrade: true, upgradeUrl: '/app/settings/membership', feature, plan: p }); return false; };
  if (limit <= 0) return deny();
  // At the daily spend cap this throws before the message is taken (HEL-414).
  await require('./ai-usage').assertUnderCap('will_wording');
  try {
    if ((await usageDb.incrementIfUnder(acc.usageUserId || req.session.userId, feature, limit)) === null) return deny();
  } catch (e) {
    console.error('[estate] metering failed open:', safeError(e));
  }
  return true;
}

async function tidyHandler(req, res, deps = {}) {
  const userId = uid(req, res); if (!userId) return;
  const L = await willLib();
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'Write your wishes first.' });
  if (text.length > L.TEXT_MAX) return res.status(400).json({ error: 'That’s too long to tidy.' });
  const gateway = deps.gateway || require('./gateway');
  if (!gateway.hasRole('cheap')) return res.status(503).json({ error: 'Tidy wording isn’t available right now.' });
  try {
    if (!(await gateAiUse(req, res, deps))) return;
    const out = await gateway.completeAs('cheap', [
      { role: 'system', content: TIDY_SYSTEM },
      { role: 'user', content: text },
    ], { feature: 'will_wording', maxTokens: 900, temperature: 0.2, timeoutMs: 20000 });
    const tidy = String(typeof out === 'string' ? out : (out && out.text) || '').trim().replace(/^["“]|["”]$/g, '').slice(0, L.TEXT_MAX);
    if (!tidy) return res.status(502).json({ error: 'Couldn’t tidy that. Your text is unchanged.' });
    res.json({ text: tidy });
  } catch (e) {
    const { CAP_REACHED, CAP_REPLY } = require('../lib/ai-usage');
    if (e?.code === CAP_REACHED) return res.status(503).json({ error: CAP_REPLY });
    console.error('[estate] tidy failed:', safeError(e));
    res.status(502).json({ error: 'Couldn’t tidy that. Your text is unchanged.' });
  }
}

function mount(router) {
  router.post('/v1/estate/wishes/tidy', (req, res) => tidyHandler(req, res));
  router.get('/v1/estate/will', getHandler);
  router.put('/v1/estate/will', saveHandler);
  router.delete('/v1/estate/will', deleteHandler);
  router.post('/v1/estate/will/create', createHandler);
  router.post('/v1/estate/will/signed', signedHandler);
  router.get('/v1/estate/assets', assetsHandler);
  router.get('/v1/estate/documents/:key', documentHandler);
  router.post('/v1/estate/documents/:key/signed', ...signedUploadHandlers);
}

module.exports = { mount, uploadDate, signedUploadHandlers, tidyHandler, TIDY_SYSTEM, buildAssets, present, getHandler, saveHandler, createHandler, signedHandler, deleteHandler, documentHandler };
