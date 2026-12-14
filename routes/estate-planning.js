'use strict';
// routes/estate-planning.js — JSON API for the Estate planning pages (redesign session 4,
// HEL-160 to HEL-168). Mounted at /api in server.js BEFORE routes/api.js.
//
// Maal builds a template-based DRAFT will from the user's answers and, with explicit
// consent, sends it to our licensed will provider (services/will-provider.js), who reviews
// it. Every query filters by req.session.userId in the SQL itself. Names, contact details,
// DOBs, wishes and the provider payload are PII and are never logged.

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { safeError } = require('../lib/safe-log');
const ep = require('../lib/estate-plan');
const wd = require('../lib/estate-will-draft');
const sub = require('../lib/estate-submission');
const docs = require('../lib/estate-document');

const WEBHOOK_PATH = '/v1/estate-planning/provider-webhook';
const CONSENT_VERSION = '2026-11-30';
const CONSENT_ITEMS = Object.freeze([
  'Your full legal name, preferred name and date of birth',
  'Your email address, phone number, state or territory and relationship status',
  'The people you named (executors, backups, guardians and beneficiaries), their shares and any contact details you added',
  'The assets you selected and their estimated values',
  'Your funeral, burial and other wishes',
  'Your draft will',
]);
const CONSENT_PURPOSE = 'A licensed will provider we partner with reviews your draft, prepares your will and contacts you if they need anything. HelloMaal sends only what your will needs.';

const upload = multer({
  storage: multer.memoryStorage(),
  // One file and two short scalar fields. Reject bracket paths before Multer builds arrays.
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 2, parts: 3, fieldSize: 32, fieldNestingDepth: 0 },
}).single('file');
const SIGNED_TYPES = new Map([['application/pdf', '.pdf'], ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/heic', '.heic']]);

// Lazy requires so the pure parts of this module load without a database (tests, preview).
const estateDb = () => require('../db/estate');
const vaultDb = () => require('../db/vault');
const assetsDb = () => require('../db/assets');
const provider = () => require('../services/will-provider');

function fail(res, e, where) {
  if (e && e.code === 'VAULT_QUOTA') return res.status(413).json({ error: e.message });
  console.error(`[estate-planning] ${where} failed:`, safeError(e));
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

// ─── Loading the full state ────────────────────────────────────────────────

async function loadAssets(userId) {
  const a = assetsDb();
  const [cashAccounts, investments, properties, superAccounts, otherAssets, selections] = await Promise.all([
    a.listCashAccounts(userId), a.listInvestments(userId), a.listProperties(userId),
    a.listSuperAccounts(userId), a.listOtherAssets(userId), estateDb().getSelections(userId),
  ]);
  const candidates = ep.buildAssetCandidates({ cashAccounts, investments, properties, superAccounts, otherAssets });
  const { items, totals } = ep.applySelections(candidates, selections);
  return { items, totals, segments: ep.barSegments(totals.byGroup) };
}

const DOC_META = {
  draft_will: { title: 'Draft will', section: 'plan' },
  signing_guide: { title: 'Signing and witnessing guide', section: 'supporting' },
  signed_will: { title: 'Signed will', section: 'signed' },
};

function presentDocuments(rows) {
  const by = new Map(rows.map((r) => [r.doc_key, r]));
  return Object.entries(DOC_META).map(([key, meta]) => {
    const r = by.get(key);
    const available = !!(r && r.vault_file_id);
    return {
      key, title: meta.title, section: meta.section, available,
      filename: available ? r.filename : null,
      signedOn: key === 'signed_will' && available ? r.signed_on : null,
      updatedAt: r ? r.updated_at : null,
    };
  });
}

function presentSubmission(s) {
  if (!s) return null;
  const copy = sub.STATUS_COPY[s.status];
  return {
    status: s.status, label: copy.label, title: copy.title, next: copy.next,
    note: s.status === 'changes_requested' ? s.note : null,
    timeline: sub.timeline(s.status),
    reference: s.reference_id.slice(-8).toUpperCase(),
    sandbox: s.sandbox, submittedAt: s.submitted_at, updatedAt: s.status_updated_at,
  };
}

// Sandbox and live statuses move on their own; live checks run at most once a minute.
async function refreshSubmission(userId, s) {
  if (!s || s.status === 'signed') return s;
  if (!s.sandbox && Date.now() - new Date(s.status_updated_at).getTime() < 60000) return s;
  const latest = await provider().getStatus(s.reference_id, { submittedAt: s.submitted_at });
  if (!latest || latest.status === s.status) return s;
  // Sandbox can move more than one step between views: record each step in order.
  const order = ['submitted', 'in_review', 'ready_to_sign'];
  if (s.sandbox && order.includes(s.status) && order.includes(latest.status)) {
    let cur = s;
    for (const st of order.slice(order.indexOf(s.status) + 1, order.indexOf(latest.status) + 1)) {
      cur = await estateDb().updateSubmissionStatus(userId, s.id, st, null, 'sandbox');
    }
    return cur;
  }
  if (!sub.canTransition(s.status, latest.status)) return s;
  return estateDb().updateSubmissionStatus(userId, s.id, latest.status, latest.note, 'poll');
}

function presentPerson(p) {
  return { ...p, share_bps: p.share_bps == null ? null : Number(p.share_bps), roleLabel: ep.roleLabel(p), phoneDisplay: ep.formatAuPhone(p.phone) };
}

async function loadState(userId) {
  const db = estateDb();
  const plan = await db.getPlan(userId);
  const base = {
    tiers: Object.values(ep.PLAN_TIERS).map((t) => ({ ...t, price: ep.PLAN_PRICES[t.key] })),
    states: ep.AU_STATES,
    legalLine: docs.LEGAL_LINE,
    draftLabel: wd.DRAFT_LABEL,
    consent: { version: CONSENT_VERSION, items: CONSENT_ITEMS, purpose: CONSENT_PURPOSE },
  };
  if (!plan) return { ...base, plan: null };
  const [people, assets, documentRows, submissionRow] = await Promise.all([
    db.listPeople(userId), loadAssets(userId), db.listDocuments(userId), db.latestSubmission(userId),
  ]);
  const submission = await refreshSubmission(userId, submissionRow).catch((e) => {
    console.error('[estate-planning] status refresh failed:', safeError(e));
    return submissionRow;
  });
  const progress = ep.planProgress(plan, people);
  const draft = wd.buildDraftWill({ plan, people, assets: assets.items });
  return {
    ...base,
    plan: { ...plan, phoneDisplay: ep.formatAuPhone(plan.phone), dobDisplay: ep.formatDobAu(plan.date_of_birth) },
    people: people.map(presentPerson),
    assets,
    progress,
    draftReady: draft.ok,
    draftErrors: draft.errors,
    documents: presentDocuments(documentRows),
    documentsGeneratedAt: plan.documents_generated_at,
    pendingChanges: ep.hasPendingChanges(plan),
    submission: presentSubmission(submission),
    canSubmit: draft.ok && progress.complete && (!submission || submission.status === 'changes_requested'),
    signing: { steps: docs.SIGNING_STEPS, stateNote: docs.stateSigningNote(plan.state) },
  };
}

async function buildDraftFor(userId) {
  const db = estateDb();
  const plan = await db.getPlan(userId);
  if (!plan) return { plan: null, people: [], result: { ok: false, errors: ['Start your estate plan first.'], draft: null } };
  const [people, assets] = await Promise.all([db.listPeople(userId), loadAssets(userId)]);
  return { plan, people, assets, result: wd.buildDraftWill({ plan, people, assets: assets.items }) };
}

// Generates the draft will + signing guide PDFs into Vault (kind 'estate') and swaps them in.
async function generateDocuments(userId) {
  const { plan, result } = await buildDraftFor(userId);
  if (!result.ok) return { ok: false, errors: result.errors };
  const db = estateDb();
  const vault = vaultDb();
  const files = [
    ['draft_will', ep.documentFilename('Draft will', plan.legal_name), await docs.renderDraftWillPdf(result.draft)],
    ['signing_guide', 'Signing and witnessing guide.pdf', await docs.renderSigningGuidePdf({ name: plan.legal_name, state: plan.state })],
  ];
  for (const [key, filename, buf] of files) {
    const id = await vault.addFile(userId, { kind: 'estate', filename, mime: 'application/pdf', size: buf.length, content: buf });
    const prev = await db.setDocument(userId, key, id);
    if (prev) await vault.deleteFile(prev, userId).catch((e) => console.error('[estate-planning] old document cleanup failed:', safeError(e)));
  }
  await db.updatePlan(userId, { documents_generated_at: new Date() }, { touch: false });
  return { ok: true };
}

// ─── Usage gate for the AI polish (same 402 contract as routes/api.js) ─────

async function gateAiUse(req, res) {
  const planLimits = require('../lib/plan-limits');
  const usageDb = require('../db/usage');
  const { findUserById } = require('../db/users');
  const user = await findUserById(req.session.userId);
  const plan = (await require('../services/access').forUser(user)).plan;
  const feature = 'advisor_messages';
  const limit = planLimits.limitFor(plan, feature);
  const deny = () => {
    const p = planLimits.normalizePlan(plan);
    res.status(402).json({ error: planLimits.upgradeMessage(plan, feature), code: 'usage_limit', trialEnded: p === 'free', upgrade: true, upgradeUrl: '/app/billing', feature, plan: p });
    return false;
  };
  if (limit <= 0) return deny();
  try {
    if ((await usageDb.incrementIfUnder(req.session.userId, feature, limit)) === null) return deny();
  } catch (e) {
    console.error('[usage] metering failed open for estate polish:', safeError(e));
  }
  return true;
}

const POLISH_SYSTEM = [
  'You tidy the wording of a person\'s own wishes for their will (funeral, burial and other wishes).',
  'Rewrite the text in clear, plain Australian English. Fix spelling and grammar.',
  'Keep every fact, name, place, time, religious and cultural detail exactly as given.',
  'Do not add wishes, people, assets, amounts, conditions or legal clauses. Do not remove any wish.',
  'Return only the rewritten text, with no preamble or quotation marks.',
].join('\n');

// ─── Router ────────────────────────────────────────────────────────────────

function createEstatePlanningRouter() {
  const router = express.Router();
  const replayGuard = sub.createReplayGuard();

  // Provider webhook: authenticated by HMAC signature, not a session. Registered before
  // the session guard, which also skips exactly this path.
  router.post(WEBHOOK_PATH, express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
    // server.js parses JSON globally before this router; until the raw-body exemption lands
    // there, verify against the re-serialised body (this can only fail closed).
    const raw = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});
    const out = provider().handleWebhook(raw, req.get('X-Signature'));
    if (!out.ok) return res.status(401).json({ error: 'Invalid signature' });
    // A verified signature is honoured once: a replayed capture is acknowledged
    // but never applied.
    if (!replayGuard.firstSeen(req.get('X-Signature'))) return res.json({ received: true });
    if (!out.event) return res.json({ received: true });
    try {
      const db = estateDb();
      const s = await db.findSubmissionByReference(out.event.referenceId);
      if (s && sub.canTransition(s.status, out.event.status)) {
        await db.updateSubmissionStatus(s.user_id, s.id, out.event.status, out.event.note, 'webhook');
      }
      res.json({ received: true });
    } catch (e) {
      fail(res, e, 'webhook');
    }
  });

  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/estate-planning', (req, res, next) => {
    if (req.path === '/provider-webhook') return next();
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });

  router.get('/v1/estate-planning', async (req, res) => {
    try { res.json(await loadState(req.session.userId)); }
    catch (e) { fail(res, e, 'load'); }
  });

  router.post('/v1/estate-planning/plan', async (req, res) => {
    const tier = String((req.body || {}).tier || '');
    if (!ep.PLAN_TIERS[tier]) return res.status(400).json({ error: 'Choose a plan.' });
    try {
      await estateDb().upsertPlanTier(req.session.userId, tier);
      res.json(await loadState(req.session.userId));
    } catch (e) { fail(res, e, 'plan'); }
  });

  router.put('/v1/estate-planning/basic', async (req, res) => {
    const v = ep.validateBasicInfo(req.body || {});
    if (!v.ok) return res.status(400).json({ error: Object.values(v.errors)[0], errors: v.errors });
    try {
      const plan = await estateDb().updatePlan(req.session.userId, v.value);
      if (!plan) return res.status(404).json({ error: 'Start your estate plan first.' });
      res.json({ ok: true });
    } catch (e) { fail(res, e, 'basic'); }
  });

  router.put('/v1/estate-planning/executors', async (req, res) => {
    const v = ep.validateExecutors(req.body || {});
    if (!v.ok) return res.status(400).json({ error: v.error });
    try {
      if (!(await estateDb().getPlan(req.session.userId))) return res.status(404).json({ error: 'Start your estate plan first.' });
      await estateDb().setExecutors(req.session.userId, v);
      res.json({ ok: true });
    } catch (e) { fail(res, e, 'executors'); }
  });

  router.put('/v1/estate-planning/assets', async (req, res) => {
    const selections = (req.body || {}).selections;
    if (!selections || typeof selections !== 'object') return res.status(400).json({ error: 'Choose your assets.' });
    try {
      const userId = req.session.userId;
      if (!(await estateDb().getPlan(userId))) return res.status(404).json({ error: 'Start your estate plan first.' });
      // Only keys for this user's own assets are stored; super is never selectable.
      const { items } = await loadAssets(userId);
      const entries = items.filter((i) => i.selectable).map((i) => [i.key, selections[i.key] !== false]);
      await estateDb().setSelections(userId, entries);
      res.json({ ok: true });
    } catch (e) { fail(res, e, 'assets'); }
  });

  router.put('/v1/estate-planning/distributions', async (req, res) => {
    const r = ep.resolveDistribution(req.body || {});
    if (!r.ok) return res.status(400).json({ error: r.error });
    try {
      if (!(await estateDb().getPlan(req.session.userId))) return res.status(404).json({ error: 'Start your estate plan first.' });
      await estateDb().setBeneficiaries(req.session.userId, r.beneficiaries, r.mode);
      res.json({ ok: true });
    } catch (e) { fail(res, e, 'distributions'); }
  });

  router.put('/v1/estate-planning/instructions', async (req, res) => {
    const body = req.body || {};
    const c = ep.cleanInstructions(body);
    if (!c.ok) return res.status(400).json({ error: c.error });
    const fields = { ...c.value };
    if (body.trust_age != null) fields.trust_age = wd.clampTrustAge(body.trust_age);
    try {
      const plan = await estateDb().updatePlan(req.session.userId, fields);
      if (!plan) return res.status(404).json({ error: 'Start your estate plan first.' });
      res.json({ ok: true });
    } catch (e) { fail(res, e, 'instructions'); }
  });

  // Optional AI tidy-up of the user's own free-text wishes. Returns a suggestion only;
  // the user decides whether to use it. It never adds clauses, people or assets.
  router.post('/v1/estate-planning/instructions/polish', async (req, res) => {
    const text = String((req.body || {}).text || '').trim();
    if (!text) return res.status(400).json({ error: 'Write your wishes first.' });
    if (text.length > ep.INSTRUCTION_MAX) return res.status(400).json({ error: 'That text is too long to tidy.' });
    const gateway = require('../services/gateway');
    if (!gateway.hasRole('cheap')) return res.status(503).json({ error: 'Tidy wording isn\'t available right now.' });
    try {
      if (!(await gateAiUse(req, res))) return;
      const out = await gateway.completeAs('cheap', [
        { role: 'system', content: POLISH_SYSTEM },
        { role: 'user', content: text },
      ], { maxTokens: 900, temperature: 0.2, timeoutMs: 20000 });
      const polished = String(typeof out === 'string' ? out : (out && out.text) || '').trim().replace(/^["“]|["”]$/g, '').slice(0, ep.INSTRUCTION_MAX);
      if (!polished) return res.status(502).json({ error: 'Couldn\'t tidy that. Your text is unchanged.' });
      res.json({ text: polished });
    } catch (e) {
      console.error('[estate-planning] polish failed:', safeError(e));
      res.status(502).json({ error: 'Couldn\'t tidy that. Your text is unchanged.' });
    }
  });

  router.patch('/v1/estate-planning/people/:id/contact', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Person not found' });
    const body = req.body || {};
    const errors = {};
    const email = String(body.email || '').trim() || null;
    if (email && !ep.isValidEmail(email)) errors.email = 'Enter a valid email address.';
    let phone = null;
    if (String(body.phone || '').trim()) {
      phone = ep.normaliseAuPhone(body.phone);
      if (!phone) errors.phone = 'Enter an Australian phone number.';
    }
    const relationship = ep.cleanName(body.relationship).slice(0, 60) || null;
    if (Object.keys(errors).length) return res.status(400).json({ error: Object.values(errors)[0], errors });
    try {
      const row = await estateDb().updateContact(req.session.userId, id, { email, phone, relationship });
      if (!row) return res.status(404).json({ error: 'Person not found' });
      res.json({ person: presentPerson(row) });
    } catch (e) { fail(res, e, 'contact'); }
  });

  router.get('/v1/estate-planning/draft', async (req, res) => {
    try {
      const { result } = await buildDraftFor(req.session.userId);
      res.json(result);
    } catch (e) { fail(res, e, 'draft'); }
  });

  router.post('/v1/estate-planning/documents/generate', async (req, res) => {
    try {
      const out = await generateDocuments(req.session.userId);
      if (!out.ok) return res.status(400).json({ error: out.errors[0], errors: out.errors });
      res.json(await loadState(req.session.userId));
    } catch (e) { fail(res, e, 'generate'); }
  });

  router.get('/v1/estate-planning/documents/:key', async (req, res) => {
    const key = req.params.key;
    if (!DOC_META[key]) return res.status(404).json({ error: 'Document not found' });
    try {
      const d = await estateDb().getDocument(req.session.userId, key);
      const f = d && d.vault_file_id ? await vaultDb().getFile(d.vault_file_id, req.session.userId) : null;
      if (!f) return res.status(404).json({ error: 'Document not found' });
      const safe = String(f.filename).replace(/[^\w .'()-]/g, '_');
      res.setHeader('Content-Type', f.mime || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(f.content);
    } catch (e) { fail(res, e, 'download'); }
  });

  // HEL-168: the signed and witnessed copy, stored in the Vault (kind 'vault', so it also
  // appears on the Vault page). Moves a ready-to-sign submission to signed.
  router.post('/v1/estate-planning/documents/signed', (req, res, next) => {
    upload(req, res, (err) => {
      if (!(err instanceof multer.MulterError)) return next(err);
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Choose a file no larger than 10 MB.' });
      res.status(400).json({ error: 'Invalid signed document upload.' });
    });
  }, async (req, res) => {
    const f = req.file;
    if (!f) return res.status(400).json({ error: 'Choose the file to upload.' });
    const ext = SIGNED_TYPES.get(f.mimetype);
    if (!ext) return res.status(400).json({ error: 'Upload a PDF, JPG, PNG or HEIC file.' });
    if (req.body.witnessed !== 'true') return res.status(400).json({ error: 'Confirm that two adult witnesses watched you sign.' });
    const signedOn = typeof req.body.signed_on === 'string' ? ep.parseDob(req.body.signed_on) : null;
    const today = new Date().toISOString().slice(0, 10);
    if (!signedOn || signedOn > today) return res.status(400).json({ error: 'Enter the date you signed, as DD/MM/YYYY.' });
    try {
      const userId = req.session.userId;
      const db = estateDb();
      const plan = await db.getPlan(userId);
      if (!plan) return res.status(404).json({ error: 'Start your estate plan first.' });
      const filename = `Signed will - ${ep.cleanName(plan.legal_name) || 'estate plan'}${ext || path.extname(f.originalname)}`;
      const id = await vaultDb().addFile(userId, { kind: 'vault', filename, mime: f.mimetype, size: f.size, content: f.buffer });
      await db.setDocument(userId, 'signed_will', id, { signedOn, witnessed: true });
      // An earlier signed copy stays in the Vault: the user decides whether to delete it.
      const s = await db.latestSubmission(userId);
      if (s && sub.canTransition(s.status, 'signed')) await db.updateSubmissionStatus(userId, s.id, 'signed', null, 'user');
      res.json(await loadState(userId));
    } catch (e) { fail(res, e, 'signed upload'); }
  });

  router.delete('/v1/estate-planning/documents/signed', async (req, res) => {
    try {
      // The Vault copy stays; only the link to the estate plan is removed.
      await estateDb().deleteDocument(req.session.userId, 'signed_will');
      res.json(await loadState(req.session.userId));
    } catch (e) { fail(res, e, 'signed delete'); }
  });

  // Consent + hand-off. Nothing reaches the provider without a stored consent row.
  router.post('/v1/estate-planning/submit', async (req, res) => {
    const body = req.body || {};
    if (body.consent !== true || body.consentVersion !== CONSENT_VERSION) {
      return res.status(400).json({ error: 'Tick the box to agree before we send your draft.' });
    }
    try {
      const userId = req.session.userId;
      const db = estateDb();
      const { plan, people, result } = await buildDraftFor(userId);
      if (!result.ok) return res.status(400).json({ error: result.errors[0], errors: result.errors });
      if (!ep.planProgress(plan, people).complete) return res.status(400).json({ error: 'Finish every step before you send your draft.' });
      const latest = await db.latestSubmission(userId);
      if (latest && latest.status !== 'changes_requested') return res.status(409).json({ error: 'Your draft is already with our will provider.' });
      const consent = await db.addConsent(userId, CONSENT_VERSION, CONSENT_ITEMS);
      if (!plan.documents_generated_at || ep.hasPendingChanges(plan)) await generateDocuments(userId);
      const { findUserById } = require('../db/users');
      const user = await findUserById(userId);
      const reference = `est_${crypto.randomUUID()}`;
      const payload = wd.buildProviderPayload({ plan: { ...plan, email: user && user.email }, people, draft: result.draft, reference });
      const sent = await provider().submitDraft(userId, payload);
      await db.createSubmission(userId, { consentId: consent.id, referenceId: sent.referenceId, sandbox: sent.sandbox, status: 'submitted' });
      res.json(await loadState(userId));
    } catch (e) {
      if (/will provider/.test(e && e.message)) return res.status(502).json({ error: e.message });
      fail(res, e, 'submit');
    }
  });

  return router;
}

module.exports = createEstatePlanningRouter();
module.exports.createEstatePlanningRouter = createEstatePlanningRouter;
module.exports.CONSENT_ITEMS = CONSENT_ITEMS;
module.exports.CONSENT_VERSION = CONSENT_VERSION;
