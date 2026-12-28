'use strict';
// Emails to the whole waitlist, sent from /admin/waitlist/emails. Nothing here
// runs by itself: a send starts only when an admin types how many people to
// email. It carries on in the background, can be stopped, and can be carried on
// later (or after a restart) without anyone getting the same email twice; see
// db/waitlist-sends.js. One server instance sends at a time.

const { randomUUID } = require('node:crypto');
const { safeError } = require('../lib/safe-log');
const { isGateOn } = require('../lib/waitlist-gate');
const { unsubscribeUrl, unsubscribeHeaders } = require('../lib/waitlist-unsubscribe');
const { updateEmail, reminderEmail, openingEmail } = require('./waitlist-emails');
const email = require('./email');
const sends = require('../db/waitlist-sends');

const LOCK_KEY = 7_316_002; // pg_try_advisory_lock key
const GAP_MS = 250; // about 4 a second; the provider allows 10, shared with sign-in codes
const MAX_IN_A_ROW = 5;

const CAMPAIGNS = {
  update: {
    title: 'Update', who: 'People who confirmed their email and are still waiting for an invite.', build: updateEmail,
    blocked: () => (isGateOn() ? null : 'Sign-ups are already open to everyone, so “We open in February” would be wrong.'),
  },
  reminder: {
    title: 'Invite reminder', who: 'People invited at least five days ago who haven’t created an account.', build: reminderEmail,
    blocked: () => null,
  },
  opening: {
    title: 'Opening day', who: 'Everyone who confirmed their email and doesn’t have an account yet.', build: openingEmail,
    blocked: () => (isGateOn() ? 'Sign-ups are still invite-only, so people couldn’t use this email. Set WAITLIST_GATE to off first.' : null),
  },
};
const campaign = (id) => (Object.hasOwn(CAMPAIGNS, id) ? CAMPAIGNS[id] : null);

function message(id, person) {
  const url = unsubscribeUrl(person.unsubscribe_token);
  return { ...CAMPAIGNS[id].build({ name: person.name, unsubscribeUrl: url }), to: person.email, replyTo: 'hello@hellomaal.com', headers: unsubscribeHeaders(url) };
}

// The unsubscribe link in previews and tests belongs to nobody.
const sample = (id, to = '') => message(id, { name: 'Alex Morgan', email: to, unsubscribe_token: randomUUID() });

async function sendTest(id, to) {
  const m = sample(id, to);
  if (!await email.sendEmail({ ...m, subject: `[Test] ${m.subject}` })) throw new Error('Email is not set up');
}

// The current or last run on this server: { id, limit, sent, failed, running, stop, note }.
let run = null;
const current = () => run && { ...run };
const stop = () => { if (run) run.stop = true; };

// A refusal that every other person would hit too ends the run.
function stopReason(e) {
  if (e.providerError === 'daily_quota_exceeded') return 'The mail plan’s daily limit is used up. Carry on tomorrow.';
  if (e.providerError === 'monthly_quota_exceeded') return 'The mail plan’s monthly limit is used up.';
  if (e.status === 429) return 'The mail provider asked us to slow down. Carry on in a few minutes.';
  if (e.status === 401 || e.status === 403) return 'The mail provider refused our account. Check RESEND_API_KEY and EMAIL_FROM.';
  return null;
}

async function sendAll(state, { gapMs }) {
  const { id } = state;
  const [startedAt, members] = await Promise.all([sends.now(), sends.memberIds()]);
  let inARow = 0;
  while (state.sent + state.failed < state.limit) {
    if (state.stop) return 'Stopped.';
    const person = await sends.claimNext(id, members, startedAt);
    if (!person) return null;
    try {
      const result = await email.sendEmail({ ...message(id, person), idempotencyKey: `waitlist-${id}-${person.id}` });
      if (!result) {
        await sends.markFailed(id, person.id, { countTry: false });
        return 'Email is not set up on this server (RESEND_API_KEY).';
      }
    } catch (e) {
      const reason = stopReason(e);
      // No answer, a server error or a 409 may still have gone out: those stay 'sending'.
      if (e.status >= 400 && e.status < 500 && e.status !== 409) await sends.markFailed(id, person.id, { countTry: !reason });
      if (reason) return reason;
      state.failed += 1;
      inARow += 1;
      if (inARow >= MAX_IN_A_ROW) return `${MAX_IN_A_ROW} emails in a row didn’t go. Check the mail provider, then carry on.`;
      await new Promise((r) => { setTimeout(r, gapMs); });
      continue;
    }
    await sends.markSent(id, person.id);
    state.sent += 1;
    inARow = 0;
    await new Promise((r) => { setTimeout(r, gapMs); });
  }
  return null;
}

/**
 * Start sending to at most `limit` people. Returns { started: false } when a
 * send is already under way, else { started: true, done } where `done` settles
 * when the run ends (it never rejects).
 */
async function start(id, limit, { pool = require('../db/pool'), gapMs = GAP_MS } = {}) {
  if (!campaign(id)) throw new Error('Unknown waitlist email');
  if (run?.running) return { started: false };
  const previous = run;
  const state = { id, limit, sent: 0, failed: 0, running: true, stop: false, note: null };
  run = state;
  let client;
  const onError = (e) => { state.stop = true; console.error('[waitlist-campaigns] Lock connection lost:', safeError(e)); };
  const release = async () => {
    if (!client) return;
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.removeListener('error', onError);
    client.release();
  };
  try {
    client = await pool.connect();
    client.on('error', onError);
    const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY]);
    if (!rows[0].locked) {
      client.removeListener('error', onError);
      client.release();
      run = previous;
      return { started: false };
    }
  } catch (e) {
    client?.release(e);
    run = previous;
    throw e;
  }
  const done = sendAll(state, { gapMs })
    .then((note) => { state.note = note; })
    .catch((e) => {
      state.note = 'Something went wrong, so sending stopped. You can carry on.';
      console.error('[waitlist-campaigns] Send stopped:', safeError(e));
    })
    .then(release)
    .catch((e) => console.error('[waitlist-campaigns] Release failed:', safeError(e)))
    .then(() => { state.running = false; });
  return { started: true, done };
}

module.exports = { CAMPAIGNS, campaign, sample, sendTest, start, stop, current };
