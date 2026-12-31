// routes/feedback.js
// In-app feedback and support reports — POST /feedback from the sidebar modals.
//
// routes/member-api.js serves the same handlers at POST /api/v1/feedback.
//
// Two destinations, in priority order:
//   1. Postgres (`feedback` table) — the durable record. Must succeed.
//   2. Email notification to the team — best-effort, so nobody has to poll the
//      database to notice a user asked for help. A mail failure never fails the
//      request and never loses the submission.

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();

const { addFeedback } = require('../db/feedback');
const { sendTeamNotification } = require('../services/email');
const { findUserById } = require('../db/users');
const { feedbackLimiter } = require('../lib/rate-limiters');

function requireMember(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not signed in.' });
  next();
}

function requireMessage(req, res, next) {
  const message = req.body && req.body.message;
  req.feedbackMessage = typeof message === 'string' ? message.trim().slice(0, 4000) : '';
  if (!req.feedbackMessage) return res.status(400).json({ error: 'Tell us a little more first.' });
  next();
}

async function saveFeedback(req, res) {
  try {
    const message = req.feedbackMessage;
    const page = String(req.body.page || '').slice(0, 200);
    const userId = req.session.userId;

    await addFeedback(userId, message, page);

    // The support modal tags its page as `support:<path>`, so use that to label
    // the notification and make urgent reports obvious in the inbox.
    // "Request a copy of your data" (Settings › Privacy & Security) arrives as
    // a support message tagged support:data-request:<path>.
    const kind = page.startsWith('support:data-request') ? 'data request'
      : page.startsWith('support:') ? 'support report' : 'feedback';
    (async () => {
      let from = `user #${userId}`;
      let replyTo;
      try {
        const user = await findUserById(userId);
        if (user && user.email) {
          from = `${user.email} (user #${userId})`;
          replyTo = user.email; // so hitting Reply answers the user directly
        }
      } catch (e) {
        console.error('[feedback] Could not look up submitter:', safeError(e));
      }
      await sendTeamNotification({ kind, message, from, page, replyTo });
    })().catch(err => console.error(
      "[feedback] Notification email failed (submission IS saved in Postgres):", safeError(err)
    ));

    res.json({ ok: true });
  } catch (err) {
    console.error('Feedback error:', safeError(err));
    res.status(500).json({ error: 'Could not save feedback.' });
  }
}
// The limit counts per member, so it comes after the sign-in check, and a blank
// message doesn't use one up.
const feedbackHandlers = [requireMember, requireMessage, feedbackLimiter, saveFeedback];
router.post('/feedback', feedbackHandlers);

module.exports = router;
module.exports.feedbackHandlers = feedbackHandlers;
