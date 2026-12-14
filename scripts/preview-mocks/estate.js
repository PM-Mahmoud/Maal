'use strict';
// Static-preview mocks for Estate planning (HEL-160 to HEL-168). In-memory and stateful, built
// on the real pure modules so the preview shows the same draft, splits and statuses as the API.
//
// Scenario from the page URL (?estate=…), remembered per scenario:
//   new     no plan yet (landing with plan cards)
//   start   plan chosen, nothing answered (wizard from the beginning)
//   (none)  answers complete, draft ready to send
//   review  sent, in review          changes  provider asked for a change
//   sign    ready to sign            signed   signed copy uploaded
const express = require('express');
const multer = require('multer');
const ep = require('../../lib/estate-plan');
const wd = require('../../lib/estate-will-draft');
const sub = require('../../lib/estate-submission');
const docs = require('../../lib/estate-document');

const CONSENT = {
  version: '2026-11-30',
  items: [
    'Your full legal name, preferred name and date of birth',
    'Your email address, phone number, state or territory and relationship status',
    'The people you named (executors, backups, guardians and beneficiaries), their shares and any contact details you added',
    'The assets you selected and their estimated values',
    'Your funeral, burial and other wishes',
    'Your draft will',
  ],
  purpose: 'A licensed will provider we partner with reviews your draft, prepares your will and contacts you if they need anything. Maal sends only what your will needs.',
};

const WEALTH = {
  cashAccounts: [
    { id: 1, label: 'Everyday account', institution: 'Commonwealth Bank', balance: '4200' },
    { id: 2, label: 'NetBank Saver', institution: 'Commonwealth Bank', balance: '18600' },
    { id: 3, label: 'Savings Maximiser', institution: 'ING', balance: '12500' },
  ],
  investments: [
    { id: 4, name: 'Vanguard Australian Shares ETF (VAS)', ticker: 'VAS', value: '24300' },
    { id: 5, name: 'Betashares Global Shares ETF', ticker: 'BGBL', value: '9100' },
  ],
  properties: [{ id: 6, label: 'Home, Parramatta NSW', value: '980000', mortgage_balance: '610000' }],
  superAccounts: [{ id: 7, fund_name: 'AustralianSuper', balance: '86500' }],
  otherAssets: [{ id: 8, label: 'Toyota RAV4', value: '28000' }],
};

const now = () => new Date().toISOString();
const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString();

function seed(scenario) {
  if (scenario === 'new') return { plan: null, people: [], selections: new Map(), docs: {}, submission: null, nextId: 20 };
  const plan = {
    plan_tier: 'full', legal_name: 'Mahmoud Abumarzouq', preferred_name: 'Mahmoud', phone: '+61412345678',
    date_of_birth: '1990-03-07', relationship_status: 'married', state: 'NSW', distribution_mode: 'custom', trust_age: 25,
    assets_confirmed_at: ago(30), instructions_wanted: true,
    funeral_wishes: 'I would like a Muslim burial as soon as possible after my death, ideally within 24 hours, at Rookwood Cemetery. Please ask the imam at my local mosque to lead the janazah prayer. No embalming.',
    other_wishes: 'Please give my grandfather\'s watch to my brother Omar.',
    documents_generated_at: ago(20), updated_at: ago(25), created_at: ago(60),
  };
  const people = [
    { id: 1, name: 'Sara Abumarzouq', is_executor: true, is_backup_executor: false, is_guardian: true, is_beneficiary: true, share_bps: 7000, position: 0, email: 'sara@example.com', phone: '+61423456789', relationship: 'Wife' },
    { id: 2, name: 'Omar Abumarzouq', is_executor: false, is_backup_executor: true, is_guardian: false, is_beneficiary: true, share_bps: 2000, position: 1, email: null, phone: null, relationship: 'Brother' },
    { id: 3, name: 'Islamic Relief Australia', is_executor: false, is_backup_executor: false, is_guardian: false, is_beneficiary: true, share_bps: 1000, position: 2, email: null, phone: null, relationship: null },
  ];
  const s = { plan, people, selections: new Map([['other_assets:8', false]]), docs: { draft_will: ago(20), signing_guide: ago(20) }, submission: null, nextId: 20 };
  if (scenario === 'start') {
    Object.assign(plan, { plan_tier: 'basic', legal_name: null, preferred_name: null, phone: null, date_of_birth: null, relationship_status: null, state: null, distribution_mode: 'equal', assets_confirmed_at: null, instructions_wanted: null, funeral_wishes: null, other_wishes: null, documents_generated_at: null });
    s.people = []; s.selections = new Map(); s.docs = {};
  }
  const subFor = (status, note = null) => ({ id: 1, reference_id: 'sbx_preview_4f2a9c1e', sandbox: true, status, note, submitted_at: ago(90), status_updated_at: ago(10) });
  if (scenario === 'review') s.submission = subFor('in_review');
  if (scenario === 'changes') s.submission = subFor('changes_requested', 'Please confirm the full legal name of your brother as it appears on his ID.');
  if (scenario === 'sign') s.submission = subFor('ready_to_sign');
  if (scenario === 'signed') { s.submission = subFor('signed'); s.docs.signed_will = ago(5); s.signedOn = new Date().toISOString().slice(0, 10); }
  return s;
}

const stores = new Map();
function scenarioOf(req) {
  const ref = new URL(req.get('Referer') || '/', 'http://localhost');
  const v = ref.searchParams.get('estate') || req.query.estate || 'ready';
  return ['new', 'start', 'ready', 'review', 'changes', 'sign', 'signed'].includes(v) ? v : 'ready';
}
function store(req) {
  const k = scenarioOf(req);
  if (!stores.has(k)) stores.set(k, seed(k));
  return stores.get(k);
}

function assetsOf(s) {
  const { items, totals } = ep.applySelections(ep.buildAssetCandidates(WEALTH), s.selections);
  return { items, totals, segments: ep.barSegments(totals.byGroup) };
}

function state(s) {
  const base = {
    tiers: Object.values(ep.PLAN_TIERS).map((t) => ({ ...t, price: ep.PLAN_PRICES[t.key] })),
    states: ep.AU_STATES, legalLine: docs.LEGAL_LINE, draftLabel: wd.DRAFT_LABEL, consent: CONSENT,
  };
  if (!s.plan) return { ...base, plan: null };
  const assets = assetsOf(s);
  const progress = ep.planProgress(s.plan, s.people);
  const draft = wd.buildDraftWill({ plan: s.plan, people: s.people, assets: assets.items });
  const filename = (k) => (k === 'draft_will' ? ep.documentFilename('Draft will', s.plan.legal_name) : k === 'signing_guide' ? 'Signing and witnessing guide.pdf' : `Signed will - ${s.plan.legal_name}.pdf`);
  const titles = { draft_will: 'Draft will', signing_guide: 'Signing and witnessing guide', signed_will: 'Signed will' };
  const sections = { draft_will: 'plan', signing_guide: 'supporting', signed_will: 'signed' };
  const sb = s.submission;
  return {
    ...base,
    plan: { ...s.plan, phoneDisplay: ep.formatAuPhone(s.plan.phone), dobDisplay: ep.formatDobAu(s.plan.date_of_birth) },
    people: s.people.map((p) => ({ ...p, roleLabel: ep.roleLabel(p), phoneDisplay: ep.formatAuPhone(p.phone) })),
    assets, progress, draftReady: draft.ok, draftErrors: draft.errors,
    documents: Object.keys(titles).map((k) => ({
      key: k, title: titles[k], section: sections[k], available: !!s.docs[k], filename: s.docs[k] ? filename(k) : null,
      signedOn: k === 'signed_will' && s.docs[k] ? s.signedOn : null, updatedAt: s.docs[k] || null,
    })),
    documentsGeneratedAt: s.plan.documents_generated_at,
    pendingChanges: ep.hasPendingChanges(s.plan),
    submission: sb ? {
      status: sb.status, ...(({ label, title, next }) => ({ label, title, next }))(sub.STATUS_COPY[sb.status]),
      note: sb.status === 'changes_requested' ? sb.note : null, timeline: sub.timeline(sb.status),
      reference: sb.reference_id.slice(-8).toUpperCase(), sandbox: true, submittedAt: sb.submitted_at, updatedAt: sb.status_updated_at,
    } : null,
    canSubmit: draft.ok && progress.complete && (!sb || sb.status === 'changes_requested'),
    signing: { steps: docs.SIGNING_STEPS, stateNote: docs.stateSigningNote(s.plan.state) },
  };
}

const touch = (s) => { s.plan.updated_at = now(); };

module.exports = function register(app) {
  const json = express.json();
  const P = '/api/v1/estate-planning';
  app.get(P, (req, res) => res.json(state(store(req))));
  app.post(`${P}/plan`, json, (req, res) => {
    const s = store(req);
    const tier = req.body.tier;
    if (!ep.PLAN_TIERS[tier]) return res.status(400).json({ error: 'Choose a plan.' });
    if (!s.plan) Object.assign(s, seed('start'));
    s.plan.plan_tier = tier; touch(s);
    res.json(state(s));
  });
  app.put(`${P}/basic`, json, (req, res) => {
    const v = ep.validateBasicInfo(req.body);
    if (!v.ok) return res.status(400).json({ error: Object.values(v.errors)[0], errors: v.errors });
    const s = store(req); Object.assign(s.plan, v.value); touch(s); res.json({ ok: true });
  });
  const upsert = (s, name) => {
    let p = s.people.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!p) { p = { id: s.nextId++, name, is_executor: false, is_backup_executor: false, is_guardian: false, is_beneficiary: false, share_bps: null, position: s.people.length, email: null, phone: null, relationship: null }; s.people.push(p); }
    return p;
  };
  const prune = (s) => { s.people = s.people.filter((p) => p.is_executor || p.is_backup_executor || p.is_guardian || p.is_beneficiary); };
  app.put(`${P}/executors`, json, (req, res) => {
    const v = ep.validateExecutors(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    const s = store(req);
    s.people.forEach((p) => { p.is_executor = false; p.is_backup_executor = false; p.is_guardian = false; });
    v.executors.forEach((n) => { upsert(s, n).is_executor = true; });
    v.backups.forEach((n) => { upsert(s, n).is_backup_executor = true; });
    v.guardians.forEach((n) => { upsert(s, n).is_guardian = true; });
    prune(s); touch(s); res.json({ ok: true });
  });
  app.put(`${P}/assets`, json, (req, res) => {
    const s = store(req);
    const sel = req.body.selections || {};
    s.selections = new Map(ep.buildAssetCandidates(WEALTH).filter((c) => c.selectable).map((c) => [c.key, sel[c.key] !== false]));
    s.plan.assets_confirmed_at = now(); touch(s); res.json({ ok: true });
  });
  app.put(`${P}/distributions`, json, (req, res) => {
    const r = ep.resolveDistribution(req.body);
    if (!r.ok) return res.status(400).json({ error: r.error });
    const s = store(req);
    s.people.forEach((p) => { p.is_beneficiary = false; p.share_bps = null; });
    r.beneficiaries.forEach((b) => { const p = upsert(s, b.name); p.is_beneficiary = true; p.share_bps = b.shareBps; });
    s.plan.distribution_mode = r.mode; prune(s); touch(s); res.json({ ok: true });
  });
  app.put(`${P}/instructions`, json, (req, res) => {
    const c = ep.cleanInstructions(req.body);
    if (!c.ok) return res.status(400).json({ error: c.error });
    const s = store(req); Object.assign(s.plan, c.value);
    if (req.body.trust_age != null) s.plan.trust_age = wd.clampTrustAge(req.body.trust_age);
    touch(s); res.json({ ok: true });
  });
  app.post(`${P}/instructions/polish`, json, (req, res) => {
    if (req.query.usage_limit === '1' || new URL(req.get('Referer') || '/', 'http://x').searchParams.get('usage_limit') === '1') {
      return res.status(402).json({ code: 'usage_limit', error: "You've reached this month's AI limit on your plan.", upgrade: true });
    }
    const t = String(req.body.text || '').trim().replace(/\s+/g, ' ');
    res.json({ text: t.charAt(0).toUpperCase() + t.slice(1).replace(/\bi\b/g, 'I') + (/[.!?]$/.test(t) ? '' : '.') });
  });
  app.patch(`${P}/people/:id/contact`, json, (req, res) => {
    const s = store(req);
    const p = s.people.find((x) => x.id === Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'Person not found' });
    const errors = {};
    const email = String(req.body.email || '').trim() || null;
    if (email && !ep.isValidEmail(email)) errors.email = 'Enter a valid email address.';
    const phone = String(req.body.phone || '').trim() ? ep.normaliseAuPhone(req.body.phone) : null;
    if (String(req.body.phone || '').trim() && !phone) errors.phone = 'Enter an Australian phone number.';
    if (Object.keys(errors).length) return res.status(400).json({ error: Object.values(errors)[0], errors });
    Object.assign(p, { email, phone, relationship: ep.cleanName(req.body.relationship) || null }); touch(s);
    res.json({ person: { ...p, roleLabel: ep.roleLabel(p), phoneDisplay: ep.formatAuPhone(p.phone) } });
  });
  app.get(`${P}/draft`, (req, res) => {
    const s = store(req);
    res.json(wd.buildDraftWill({ plan: s.plan, people: s.people, assets: assetsOf(s).items }));
  });
  app.post(`${P}/documents/generate`, (req, res) => {
    const s = store(req);
    const d = wd.buildDraftWill({ plan: s.plan, people: s.people, assets: assetsOf(s).items });
    if (!d.ok) return res.status(400).json({ error: d.errors[0], errors: d.errors });
    s.docs.draft_will = now(); s.docs.signing_guide = now();
    s.plan.documents_generated_at = new Date(Date.now() + 1).toISOString();
    res.json(state(s));
  });
  app.get(`${P}/documents/:key`, async (req, res, next) => {
    const { key } = req.params;
    if (key !== 'draft_will' && key !== 'signing_guide') return res.status(404).json({ error: 'Document not found' });
    try {
      const s = store(req);
      if (!s.plan || !s.docs[key]) return res.status(404).json({ error: 'Document not found' });

      let buf;
      if (key === 'draft_will') {
        const result = wd.buildDraftWill({ plan: s.plan, people: s.people, assets: assetsOf(s).items });
        if (!result.ok) return res.status(404).json({ error: 'Document not found' });
        buf = await docs.renderDraftWillPdf(result.draft);
      } else {
        buf = await docs.renderSigningGuidePdf({ name: s.plan.legal_name, state: s.plan.state });
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${key}.pdf"`);
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });
  app.post(`${P}/documents/signed`, multer({ storage: multer.memoryStorage() }).single('file'), (req, res) => {
    const s = store(req);
    if (!req.file) return res.status(400).json({ error: 'Choose the file to upload.' });
    s.docs.signed_will = now(); s.signedOn = ep.parseDob(req.body.signed_on) || now().slice(0, 10);
    if (s.submission && sub.canTransition(s.submission.status, 'signed')) s.submission.status = 'signed';
    res.json(state(s));
  });
  app.post(`${P}/submit`, json, (req, res) => {
    const s = store(req);
    if (req.body.consent !== true || req.body.consentVersion !== CONSENT.version) return res.status(400).json({ error: 'Tick the box to agree before we send your draft.' });
    s.submission = { id: 1, reference_id: 'sbx_preview_7d31b0aa', sandbox: true, status: 'submitted', note: null, submitted_at: now(), status_updated_at: now() };
    res.json(state(s));
  });
};
