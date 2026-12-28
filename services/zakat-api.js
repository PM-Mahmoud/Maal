'use strict';
// services/zakat-api.js — endpoints behind the Zakat calculator page
// (Services → Zakat). The arithmetic lives in shared/zakat.mjs so the page and
// the server agree; the server recalculates from the inputs before saving and
// never trusts totals sent by the browser.

const { safeError } = require('../lib/safe-log');
const assets = require('../db/assets');
const records = require('../db/zakat');
const { debtKind } = require('../shared/debt-kind.cjs');
const { getMetalPrices } = require('./metal-prices');
const { superName } = require('../shared/super-name.cjs');

const METHODOLOGY_VERSION = 'hellomaal-zakat-1.2 (crypto full value, super 25% estimate; own share of joint accounts, partner accounts left out)';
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
// The day in Sydney, so a reminder's "tomorrow" is the member's tomorrow.
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).slice(0, 10);
const sourceNote = (src) => (src && src !== 'manual' ? 'Linked · today' : 'Added by you');

// Zakat falls on what each person owns: the member enters their share
// of a joint account (null until they do), and a partner's own accounts and debts
// are left out (they work out their own zakat).
const joint = (a) => (a.owner === 'shared' ? { share: null } : {});
// An account hidden from net worth is still owned, so it counts and says so.
const lineNote = (note, a) => [note, a.owner === 'shared' && 'Shared account',
  a.include_in_net_worth === false && 'Not in your net worth, still counted'].filter(Boolean).join(' · ');

/** Pure: turn the member's accounts into calculator lines (exported for tests). */
function buildPrefill({ cash = [], investments = [], superAccounts = [], debts = [] }) {
  const out = { cash: [], shares: [], crypto: [], super: [], debts: [], left: [], noRepayment: [], partner: [] };
  for (const a of cash) {
    const amount = num(a.balance);
    if (amount <= 0) continue;
    const label = [a.institution, a.label].filter(Boolean).join(' ') || 'Bank account';
    if (a.owner === 'partner') { out.partner.push(label); continue; }
    out.cash.push({ key: `cash:${a.id}`, label, sub: lineNote(sourceNote(a.source), a), amount, ...joint(a) });
  }
  for (const i of investments) {
    const kind = String(i.kind || 'other').toLowerCase();
    const amount = num(i.value);
    if (amount <= 0) continue;
    if (kind === 'property') { out.left.push(i.name || 'Investment'); continue; }
    if (kind === 'crypto') {
      // Exchange cryptocurrencies count at their full market value.
      out.crypto.push({ key: `inv:${i.id}`, label: i.ticker ? `${i.name} (${i.ticker})` : (i.name || 'Crypto'), sub: lineNote(sourceNote(i.source), i), amount });
      continue;
    }
    out.shares.push({ key: `inv:${i.id}`, label: i.ticker ? `${i.name} (${i.ticker})` : (i.name || 'Investment'), sub: lineNote(sourceNote(i.source), i), amount });
  }
  for (const s of superAccounts) {
    const amount = num(s.balance);
    if (amount <= 0) continue;
    out.super.push({ key: `super:${s.id}`, label: superName(s) || 'Super', sub: lineNote(`${sourceNote(s.source) === 'Added by you' ? 'Added by you' : 'Linked fund'} · balance today`, s), amount });
  }
  for (const d of debts) {
    const kind = debtKind(d); // the add form can save any debt as "other", so its name counts too
    const balance = num(d.balance);
    if (balance <= 0 || kind === 'hecs') continue; // HECS-HELP is repaid through tax, not due now
    if (d.owner === 'partner') { out.partner.push(d.label || 'Debt'); continue; }
    if (kind === 'creditCards' || String(d.kind).toLowerCase() === 'bnpl') {
      out.debts.push({ key: `debt:${d.id}`, label: d.label || 'Credit card', sub: lineNote('Balance due now', d), amount: balance, ...joint(d) });
      continue;
    }
    const monthly = num(d.min_payment);
    // Without a repayment we can't tell what is due, so name the loan instead.
    if (monthly <= 0) { out.noRepayment.push(d.label || 'Loan'); continue; }
    out.debts.push({ key: `debt:${d.id}`, label: d.label || 'Loan', sub: lineNote('Next 12 months of repayments', d), amount: Math.min(balance, monthly * 12), ...joint(d) });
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

// POST /api/v1/zakat/records { input, paid, reminder, ifExists }
// Saving a date again replaces that year. With ifExists: 'ask' the server
// answers 409 instead, so the page can check with the member first.
async function saveHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const z = await zakatLib();
    const input = z.sanitiseInput(req.body?.input || {});
    const dateError = z.zakatDateError(input.zakatDate, today());
    if (dateError) return res.status(400).json({ error: dateError });
    // Checked on what was sent, because cleaning drops amounts it can't read.
    if (z.calculateZakat(req.body?.input || {}).warnings.includes('invalid_amount')) {
      return res.status(400).json({ error: 'One of your amounts isn’t a number we can read. Check it and try again.' });
    }
    const result = z.calculateZakat(input);
    if (result.status === 'empty') return res.status(400).json({ error: 'Add what you own first.' });
    if (result.warnings.includes('needs_share')) return res.status(400).json({ error: 'Enter your share of each joint account, from 0 to 100%.' });
    if (result.warnings.includes('needs_shares_percent')) return res.status(400).json({ error: 'Add the % of your shares that counts.' });
    if (result.status === 'needs_price') return res.status(400).json({ error: 'Add the gold and silver prices so everything you own is counted.' });
    const nextDate = z.nextZakatDate(input.zakatDate, result.yearBasis);
    const reminderOn = req.body?.reminder === true && nextDate >= today(); // nothing to remind about once it has passed
    const save = req.body?.ifExists === 'ask' ? records.createRecord : records.saveRecord;
    const row = await save(userId, {
      zakatDate: input.zakatDate, nisabMetal: result.nisabMetal, yearBasis: result.yearBasis,
      input, result, zakatableCents: result.zakatableCents, nisabCents: result.nisabCents, dueCents: result.dueCents,
      methodologyVersion: METHODOLOGY_VERSION, paidAt: req.body?.paid === true ? new Date() : null,
      reminderOn, nextZakatDate: nextDate,
      remindOn: z.reminderDate(input.zakatDate, result.yearBasis),
    });
    if (!row) return res.status(409).json({ error: 'You already saved zakat for this date.', code: 'date_exists' });
    res.status(201).json({ record: row });
  } catch (e) { fail(res, 'save', e); }
}

async function updateHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ error: 'Not found' });
  try {
    const change = { paid: req.body?.paid, reminderOn: req.body?.reminder };
    if (req.body?.zakatDate !== undefined) {
      const z = await zakatLib();
      const dateError = z.zakatDateError(req.body.zakatDate, today());
      if (dateError) return res.status(400).json({ error: dateError });
      const all = await records.listRecords(userId);
      const current = all.find((r) => String(r.id) === String(req.params.id));
      if (!current) return res.status(404).json({ error: 'Not found' });
      // The latest year sets the next date and its reminder, so it has to stay the latest.
      const later = all.find((r) => r !== current && r.zakat_date > req.body.zakatDate);
      if (later) return res.status(400).json({ error: `You have a year saved for ${niceDate(later.zakat_date)}. Pick a date after that.` });
      change.dates = {
        zakatDate: req.body.zakatDate, nextZakatDate: z.nextZakatDate(req.body.zakatDate, current.year_basis),
        remindOn: z.reminderDate(req.body.zakatDate, current.year_basis),
      };
    }
    const row = await records.updateRecord(userId, req.params.id, change);
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ record: row });
  } catch (e) {
    if (e?.code === '23505') return res.status(409).json({ error: 'You already have a saved year with that date.', code: 'date_exists' });
    fail(res, 'update', e);
  }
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

const daysAway = (iso, from) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const howSoon = (days) => (days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days === 7 ? 'one week from today' : `${days} days from today`);

function reminderEmail({ name, nextZakatDate, from = today() }) {
  const { renderEmail } = require('./auth-emails');
  const first = String(name || '').trim().split(/\s+/)[0];
  const when = niceDate(nextZakatDate);
  const base = (process.env.BASE_URL || 'https://www.hellomaal.com').replace(/\/+$/, '');
  const url = `${base}/app/services/zakat`;
  const body = `${first ? `Hi ${first}, your` : 'Your'} next zakat date is ${when}, ${howSoon(daysAway(nextZakatDate, from))}. Open the Zakat calculator to add up what you own on that day.`;
  const disclaimer = 'Zakat estimates are general information only and not a religious ruling (fatwa). Ask a qualified scholar about your situation.';
  return {
    subject: `Your zakat date is ${when}`,
    html: renderEmail({ preheader: `Your next zakat date is ${when}.`, icon: 'mail', heading: 'Your zakat date is coming up', body,
      button: { label: 'Open the Zakat calculator', url }, notes: [disclaimer, 'You asked for this reminder when you saved your zakat. Turn it off on the Past years page.'] }),
    text: [body, '', url, '', disclaimer, '', 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.'].join('\n'),
  };
}

// Daily sweep (runs with the daily digest cron): email reminders that are due.
// Marked as sent only once the email has gone, so a server that dies part-way
// loses nobody. The provider key stops a second copy when sweeps overlap.
async function sendDueReminders({ send, shouldStop = () => false } = {}) {
  const { sendEmail, alreadyDelivered } = require('./email');
  let sent = 0, failed = 0;
  for (const r of await records.dueReminders(today())) {
    if (shouldStop()) break;
    if (!r.email) continue;
    try {
      const msg = reminderEmail({ name: r.name, nextZakatDate: r.next_zakat_date });
      try {
        await (send || sendEmail)({ to: r.email, subject: msg.subject, html: msg.html, text: msg.text,
          idempotencyKey: `zakat-reminder-${r.id}-${r.next_zakat_date}` });
      } catch (e) {
        if (!alreadyDelivered(e)) throw e;
      }
      await records.markReminderSent(r.user_id, r.id);
      sent++;
    } catch (e) {
      failed++;
      console.error('[zakat] reminder failed:', safeError(e));
    }
  }
  return { sent, failed };
}

module.exports = { metalPricesHandler, prefillHandler, listHandler, saveHandler, updateHandler, deleteHandler, sendDueReminders, buildPrefill, reminderEmail, METHODOLOGY_VERSION };
