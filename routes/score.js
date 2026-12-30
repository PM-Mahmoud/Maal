/**
 * Score route — owns: GET /score (calculator UI, incl. ?kiosk=1 event mode),
 * the formula files the page loads, POST /score/calculate (old form post,
 * redirects to /score), POST /score/save (email the
 * free score + optional waitlist signup)
 * Does NOT own: email templates (services/email.js), waitlist rules
 * (lib/waitlist-gate.js), onboarding wizard, user auth
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { saveScoreSubmission } = require('../db/score');
const { computeQuickScore, readAnswers } = require('../lib/quick-score');
const { saveWaitlistEmail } = require('../db/waitlist');
const { sendScoreReport } = require('../services/email');
const gate = require('../lib/waitlist-gate');
const guides = require('../lib/guides');
const { newConfirmToken, confirmUrl } = require('../lib/waitlist-confirm');
const { authLimiter, publicEmailLimiter } = require('../lib/rate-limiters');
const { createRecipientThrottle } = require('../lib/recipient-throttle');
const recipientThrottle = createRecipientThrottle();

// GET /score/score-formula.js and /score/quick-score.js — the formula and the
// free calculator, the same files the server uses for the emailed score.
const path = require('path');
for (const file of ['score-formula.js', 'quick-score.js']) {
  router.get(`/${file}`, (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.type('application/javascript').sendFile(file, { root: path.join(__dirname, '..', 'lib') });
  });
}

// GET /score — render the multi-step calculator
router.get('/', (req, res) => {
  res.render('score', { layout: false,
    // Event tablet mode: no site nav, touch-sized, resets between people.
    kiosk: req.query.kiosk === '1',
    // Benchmarks and FAQ under the intro (lib/guides.js).
    asfa: guides.ASFA_STANDARD,
    faq: guides.SCORE_FAQ,
    faqJsonLd: guides.faqJsonLd(guides.SCORE_FAQ),
    result: null,
    formData: null,
    error: null,
  });
});

// POST /score/calculate — the old calculator form. Nothing links to it now, so
// it goes to the free score instead of answering with the old formula.
router.post('/calculate', (_req, res) => res.redirect(303, '/score'));

// POST /score/save — email the free score, and (with consent) join the waitlist.
// The score is recomputed here from the raw answers (lib/quick-score.js); the
// client-side number is never trusted for what we email. Consent gates ONLY the
// waitlist + updates (and the waitlist needs the owner to confirm by email): someone who asks for their score without ticking the box
// still gets that one email, and nothing else.
router.post('/save', authLimiter, publicEmailLimiter, async (req, res) => {
  const body = req.body || {};
  const email = gate.normaliseEmail(body.email);
  if (!email) return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });

  // The page asks again on a blank or odd answer, so never score a guess here.
  const { inputs, errors } = readAnswers(body);
  const [problem] = Object.values(errors);
  if (problem) return res.status(400).json({ ok: false, error: problem });

  const consent = gate.parseConsent(body.consent);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) || null : null;
  const report = computeQuickScore(inputs);

  // Anonymous analytics row (no email/name stored here).
  saveScoreSubmission({
    formData: { profession: 'everyday Australian', stage: 'quick-score', age: report.inputs.age, annualIncome: report.inputs.income },
    result: { score: report.total, grade: report.band, components: report.pillars, recommendations: report.nextSteps },
  }).catch((e) => console.error('[score/save] submission:', safeError(e)));

  // Cap emails per recipient address so this public form cannot be used to
  // spam a third party's inbox. A capped request still shows the score.
  const mailAllowed = recipientThrottle.allow(email);

  // Double opt-in: the score email goes out straight away (they asked for it),
  // but the address only counts as on the waitlist once its owner clicks the
  // confirm link, which rides inside that same email (no second email).
  let waitlisted = false;
  let confirmed = false;
  let link = null;
  if (consent) {
    try {
      const confirm = mailAllowed ? newConfirmToken() : null;
      const saved = await saveWaitlistEmail(email, {
        name, source: gate.normaliseSource(body.source), score: report.total,
        confirmTokenHash: confirm && confirm.tokenHash,
        confirmExpiresAt: confirm && confirm.expiresAt,
      });
      waitlisted = true;
      confirmed = saved.confirmed;
      if (confirm && !confirmed) link = confirmUrl(confirm.token);
    } catch (e) {
      console.error('[score/save] waitlist:', safeError(e));
    }
  }

  let emailed = false;
  try {
    if (!mailAllowed) throw new Error('recipient cap reached');
    await sendScoreReport(email, { name, report, waitlisted, confirmUrl: link });
    emailed = true;
  } catch (e) {
    console.error('[score/save] score email failed:', safeError(e));
  }

  if (!emailed && !waitlisted && mailAllowed) {
    return res.status(502).json({ ok: false, error: 'We couldn’t send your score just now. Please try again.' });
  }
  // Deliberately no confirmed/confirmationPending fields: the response must not
  // reveal whether this address has already confirmed.
  res.json({ ok: true, emailed, waitlisted, score: report.total });
});

module.exports = router;
