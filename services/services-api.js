'use strict';
// Services → Income fund and the Coming soon waitlists (Tax, Financial
// planning sessions). Figma pages 29 (418:30) and 30 (421:30), signed off
// 9 Dec 2026.
//
// Income fund: HelloMaal shows the partner fund's details and links out. The
// partner's apply and PDS links come from env (INCOME_FUND_APPLY_URL, the
// referral link from the signed agreement, and INCOME_FUND_PDS_URL); https
// only. There is no holdings feed from the partner yet, so `holding` is null
// and the page shows the "Not invested" view with "See your holding here" as
// Soon. When the feed exists, return the raw holding here (see
// shared/income-fund.mjs summariseHolding) and the holding view turns on.
//
// Waitlists reuse the feedback table (`[service-interest] <key>` rows, the
// same tag the old Coming soon pages used) so existing counts carry over.

const { safeError } = require('../lib/safe-log');

const lib = () => import('../shared/income-fund.mjs');
const feedbackDb = () => require('../db/feedback');
const usersDb = () => require('../db/users');
const email = () => require('../services/email');

function uid(req, res) {
  if (!req.session?.userId) { res.status(401).json({ error: 'Not authenticated' }); return null; }
  return req.session.userId;
}

async function incomeFundHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const { safeHttpsUrl } = await lib();
    res.json({
      holding: null,
      applyUrl: safeHttpsUrl(process.env.INCOME_FUND_APPLY_URL),
      pdsUrl: safeHttpsUrl(process.env.INCOME_FUND_PDS_URL),
    });
  } catch (e) {
    console.error('[services] income fund:', safeError(e));
    res.status(500).json({ error: 'Could not load the income fund.' });
  }
}

async function userEmail(userId) {
  try { const u = await usersDb().findUserById(userId); return u?.email || null; } catch { return null; }
}

async function waitlistHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const joined = await feedbackDb().listServiceInterest(userId);
    res.json({ joined, email: await userEmail(userId) });
  } catch (e) {
    console.error('[services] waitlist list:', safeError(e));
    res.status(500).json({ error: 'Could not load the waitlist.' });
  }
}

async function joinHandler(req, res) {
  const userId = uid(req, res); if (!userId) return;
  try {
    const { WAITLIST_SERVICES } = await lib();
    const service = String(req.body?.service || '');
    if (!WAITLIST_SERVICES.includes(service)) return res.status(400).json({ error: 'Unknown service.' });
    const db = feedbackDb();
    const already = (await db.listServiceInterest(userId)).includes(service);
    const to = await userEmail(userId);
    if (!already) {
      const message = `[service-interest] ${service}`;
      const page = String(req.body?.page || '').slice(0, 200);
      await db.addFeedback(userId, message, page);
      email().sendTeamNotification({ kind: 'waitlist', message, from: to ? `${to} (user #${userId})` : `user #${userId}`, page, replyTo: to || undefined })
        .catch((err) => console.error('[services] waitlist notification failed (saved):', safeError(err)));
    }
    res.json({ joined: true, service, email: to });
  } catch (e) {
    console.error('[services] waitlist join:', safeError(e));
    res.status(500).json({ error: 'Couldn’t add you to the list. Please try again.' });
  }
}

function mount(router) {
  router.get('/v1/services/income-fund', incomeFundHandler);
  router.get('/v1/services/waitlist', waitlistHandler);
  router.post('/v1/services/waitlist', joinHandler);
}

module.exports = { mount, incomeFundHandler, waitlistHandler, joinHandler };
