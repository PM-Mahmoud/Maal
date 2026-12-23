'use strict';
// services/zakat-api.js — endpoints behind the Zakat calculator page
// (Services → Zakat). The arithmetic lives in shared/zakat.mjs so the page and
// the server agree; the server recalculates from the inputs before saving and
// never trusts totals sent by the browser.

const { safeError } = require('../lib/safe-log');
const assets = require('../db/assets');
const records = require('../db/zakat');
const { getMetalPrices } = require('./metal-prices');
const { superName } = require('../shared/super-name.cjs');

const METHODOLOGY_VERSION = 'hellomaal-zakat-1.1 (crypto full value, super 25% estimate; approved 14 Dec 2026)';
const zakatLib = () => import('../shared/zakat.mjs');

function uid(req, res) {
  if (!req.session?.userId) { res.status(401).json({ error: 'Not authenticated' }); return null; }
  return req.session.userId;
}
function fail(res, label, e) {
  console.error(`[zakat] ${label} failed:`, safeError(e));
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

// GET /api/v1/zakat/metal-prices — public market data, no member data.
async function metalPricesHandler(_req, res) {
  try {
    const p = await getMetalPrices();
    res.set('Cache-Control', 'private, max-age=300');
    res.json(p);
  } catch (e) { fail(res, 'metal prices', e); }
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const today = () => new Date().toISOString().slice(0, 10);
const sourceNote = (src) => (src && src !== 'manual' ? 'Linked · today' : 'Added by you');

/** Pure: turn the member's accounts into calculator lines (exported for tests). */
function buildPrefill({ cash = [], investments = [], superAccounts = [], debts = [] }) {
  const out = { cash: [], shares: [], crypto: [], super: [], debts: [], left: [] };
  for (const a of cash) {
    const amount = num(a.balance);
    if (amount <= 0) continue;
    const label = [a.institution, a.label].filter(Boolean).join(' ') || 'Bank account';
    out.cash.push({ key: `cash:${a.id}`, label, sub: sourceNote(a.source), amount });
  }
  for (const i of investments) {
    const kind = String(i.kind || 'other').toLowerCase();
    const amount = num(i.value);
    if (amount <= 0) continue;
    if (kind === 'property') { out.left.push(i.name || 'Investment'); continue; }
    if (kind === 'crypto') {
      // Exchange cryptocurrencies count at their full market value.
      out.crypto.push({ key: `inv:${i.id}`, label: i.ticker ? `${i.name} (${i.ticker})` : (i.name || 'Crypto'), sub: sourceNote(i.source), amount });
      continue;
    }
    out.shares.push({ key: `inv:${i.id}`, label: i.ticker ? `${i.name} (${i.ticker})` : (i.name || 'Investment'), sub: sourceNote(i.source), amount });
  }
  for (const s of superAccounts) {
    const amount = num(s.balance);
    if (amount <= 0) continue;
    out.super.push({ key: `super:${s.id}`, label: superName(s) || 'Super', sub: `${sourceNote(s.source) === 'Added by you' ? 'Added by you' : 'Linked fund'} · balance today`, amount });
  }
  for (const d of debts) {
    const kind = String(d.kind || 'other').toLowerCase();
    const balance = num(d.balance);
    if (balance <= 0 || kind === 'hecs') continue; // HECS-HELP is repaid through tax, not due now
    if (kind === 'credit' || kind === 'credit_card' || kind === 'bnpl') {
      out.debts.push({ key: `debt:${d.id}`, label: d.label || 'Credit card', sub: 'Balance due now', amount: balance });
      continue;
    }
    const monthly = num(d.min_payment);
    if (monthly <= 0) continue;
    out.debts.push({ key: `debt:${d.id}`, label: d.label || 'Loan', sub: 'Next 12 months of repayments', amount: Math.min(balance, monthly * 12) });
  }
  return out;
}

// GET /api/v1/zakat/prefill-accounts — today's balances for the "Fill this in
// from your accounts?" step. Nothing counts until the member ticks it.
async function prefillHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const [cash, investments, superAccounts, debts] = await Promise.all([
      assets.listCashAccounts(userId), assets.listInvestments(userId), assets.listSuperAccounts(userId), assets.listDebts(userId),
    ]);
    res.json({ asOf: today(), ...buildPrefill({ cash, investments, superAccounts, debts }) });
  } catch (e) { fail(res, 'prefill', e); }
}

async function listHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try { res.json({ records: await records.listRecords(userId) }); } catch (e) { fail(res, 'list', e); }
}

// POST /api/v1/zakat/records { input, paid, reminder }
async function saveHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const z = await zakatLib();
    const input = z.sanitiseInput(req.body?.input || {});
    if (!input.zakatDate) return res.status(400).json({ error: 'Pick your zakat date first.' });
    const result = z.calculateZakat(input);
    if (result.status === 'empty') return res.status(400).json({ error: 'Add what you own first.' });
    if (result.status === 'needs_price') return res.status(400).json({ error: 'Add the metal price so we can check the nisab.' });
    const reminderOn = req.body?.reminder === true;
    const row = await records.saveRecord(userId, {
      zakatDate: input.zakatDate, nisabMetal: result.nisabMetal, yearBasis: result.yearBasis,
      input, result, zakatableCents: result.zakatableCents, nisabCents: result.nisabCents, dueCents: result.dueCents,
      methodologyVersion: METHODOLOGY_VERSION, paidAt: req.body?.paid === true ? new Date() : null,
      reminderOn, nextZakatDate: z.nextZakatDate(input.zakatDate, result.yearBasis),
      remindOn: z.reminderDate(input.zakatDate, result.yearBasis),
    });
    res.status(201).json({ record: row });
  } catch (e) { fail(res, 'save', e); }
}

async function updateHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Not found' });
  try {
    const row = await records.updateRecord(userId, req.params.id, { paid: req.body?.paid, reminderOn: req.body?.reminder });
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ record: row });
  } catch (e) { fail(res, 'update', e); }
}

async function deleteHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Not found' });
  try {
    if (!(await records.deleteRecord(userId, req.params.id))) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { fail(res, 'delete', e); }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

function reminderEmail({ name, nextZakatDate }) {
  const { renderEmail } = require('./auth-emails');
  const first = String(name || '').trim().split(/\s+/)[0];
  const when = niceDate(nextZakatDate);
  const base = (process.env.BASE_URL || 'https://www.hellomaal.com').replace(/\/+$/, '');
  const url = `${base}/app/services/zakat`;
  const body = `${first ? `Hi ${first}, your` : 'Your'} next zakat date is ${when}, one week from today. Open the Zakat calculator to add up what you own on that day.`;
  const disclaimer = 'Zakat estimates are general information only and not a religious ruling (fatwa). Ask a qualified scholar about your situation.';
  return {
    subject: `Your zakat date is ${when}`,
    html: renderEmail({ preheader: `Your next zakat date is ${when}.`, icon: 'mail', heading: 'Your zakat date is coming up', body,
      button: { label: 'Open the Zakat calculator', url }, notes: [disclaimer, 'You asked for this reminder when you saved your zakat. Turn it off on the Past years page.'] }),
    text: [body, '', url, '', disclaimer, '', 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.'].join('\n'),
  };
}

// Daily sweep (runs with the daily digest cron): email reminders that are due.
async function sendDueReminders({ send } = {}) {
  const sendEmail = send || require('./email').sendEmail;
  const due = await records.dueReminders(today());
  let sent = 0, failed = 0;
  for (const r of due) {
    let claimed = null;
    try {
      if (!r.email) continue;
      // Claim the reminder first so two sweeps (or two instances) never send it twice.
      if (!(await records.claimReminder(r.user_id, r.id))) continue;
      claimed = r;
      const msg = reminderEmail({ name: r.name, nextZakatDate: r.next_zakat_date });
      await sendEmail({ to: r.email, subject: msg.subject, html: msg.html, text: msg.text });
      claimed = null;
      sent++;
    } catch (e) {
      failed++;
      if (claimed) await records.releaseReminder(claimed.user_id, claimed.id).catch(() => {});
      console.error('[zakat] reminder failed:', safeError(e));
    }
  }
  return { sent, failed };
}

module.exports = { metalPricesHandler, prefillHandler, listHandler, saveHandler, updateHandler, deleteHandler, sendDueReminders, buildPrefill, reminderEmail, METHODOLOGY_VERSION };
