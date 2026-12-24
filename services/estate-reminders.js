'use strict';
// services/estate-reminders.js: the yearly "review your will" email promised
// when a member marks a will as signed. Runs inside the web server every 6
// hours (production only, like the zakat reminders) and with the daily digest
// sweep. The review date moves on to next year only once the email has gone, so a
// server that dies part-way loses nobody. The provider key stops a second copy
// when two sweeps overlap or one is repeated. Nothing from the will is in the email.
const { safeError } = require('../lib/safe-log');
const { sydneyDate } = require('../lib/market-brief');
const { alreadyDelivered } = require('./email');

const FIRST_RUN_MS = 4 * 60 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;
let timers = [];

const longDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function reviewEmail({ name, signedOn }) {
  const { renderEmail } = require('./auth-emails');
  const first = String(name || '').trim().split(/\s+/)[0];
  const url = `${(process.env.BASE_URL || 'https://www.hellomaal.com').replace(/\/+$/, '')}/app/services/estate-planning`;
  const body = `${first ? `Hi ${first}, it’s` : 'It’s'} time for your yearly will review. You signed your will on ${longDate(signedOn)}. Check that it still fits, especially if you’ve married, separated, had a child, moved state, or bought or sold property.`;
  const legal = 'HelloMaal isn’t a law firm and doesn’t give legal advice. A lawyer can check that your will suits your situation.';
  const why = 'You’re getting this because you marked your will as signed in HelloMaal. You can turn off optional emails in Settings, under Notifications.';
  return {
    subject: 'Time to review your will',
    html: renderEmail({ preheader: 'Check that your will still fits your life.', icon: 'mail', heading: 'Time to review your will', body, button: { label: 'Open Estate planning', url }, notes: [legal, why] }),
    text: [body, '', url, '', legal, '', why, '', 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.'].join('\n'),
  };
}

/** Send every review that is due. Each member's next one is a year from today. */
async function sendDueReviews({ send = require('./email').sendEmail, db = require('../db/estate-will'), today = sydneyDate(), shouldStop = () => false } = {}) {
  if (process.env.WILL_REVIEW_REMINDERS === 'off') return { sent: 0, failed: 0 };
  const { nextReviewDate } = await import('../shared/estate-will.mjs');
  const next = nextReviewDate(today);
  let sent = 0, failed = 0;
  for (const w of await db.dueReviews(today)) {
    if (shouldStop()) break;
    try {
      try {
        await send({ to: w.email, ...reviewEmail({ name: w.name, signedOn: w.signed_on }),
          idempotencyKey: `will-review-${w.user_id}-${w.next_review}` });
      } catch (e) {
        if (!alreadyDelivered(e)) throw e;
      }
      await db.moveReview(w.user_id, w.next_review, next);
      sent++;
    } catch (e) {
      failed++;
      console.error('[estate] will review reminder failed:', safeError(e));
    }
  }
  return { sent, failed };
}

/** Start the schedule. Off unless in production, or when WILL_REVIEW_REMINDERS=off. */
function start({ env = process.env } = {}) {
  if (env.WILL_REVIEW_REMINDERS === 'off') return false;
  if (env.NODE_ENV !== 'production' && env.WILL_REVIEW_REMINDERS !== 'on') return false;
  stop();
  const sweep = () => sendDueReviews()
    .then((r) => { if (r.sent || r.failed) console.log(`[estate] will reviews: ${r.sent} sent, ${r.failed} failed`); })
    .catch((e) => console.error('[estate] will review sweep error:', safeError(e)));
  timers = [setTimeout(sweep, FIRST_RUN_MS), setInterval(sweep, EVERY_MS)];
  timers.forEach((t) => t.unref());
  return true;
}
function stop() { timers.forEach((t) => clearTimeout(t)); timers = []; }

module.exports = { sendDueReviews, reviewEmail, start, stop };
