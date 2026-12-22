'use strict';
// Browser half of the iPhone app log-in: GET and POST /login/iphone. The flow
// and its rules are in lib/app-sign-in.js; the app's own calls are in
// routes/app-sign-in-api.js.
const express = require('express');
const { safeError } = require('../lib/safe-log');
const appSignIn = require('../lib/app-sign-in');

function createAppSignInRouter({
  db = require('../db/app-sign-in'),
  limiter = require('../lib/rate-limiters').appSignInLimiter,
} = {}) {
  const router = express.Router();

  function render(res, status, locals) {
    // The form's answer is a redirect to the app, which browsers check against
    // form-action. Only this page may send a form there.
    const csp = res.getHeader('Content-Security-Policy');
    if (csp) res.setHeader('Content-Security-Policy', String(csp).replace(/form-action /, `form-action ${appSignIn.CALLBACK_SCHEME}: `));
    res.set('Cache-Control', 'no-store');
    res.status(status).render('auth-app-sign-in', { layout: false, expired: false, name: '', email: '', member: '', ...locals });
  }

  // Always ask, even when this browser is already logged in: otherwise any app
  // on the iPhone could collect a log-in without the member knowing.
  const ask = (req, res) => render(res, 200, { name: req.session.name || '', email: req.session.email || '', member: String(req.session.userId) });

  const enabled = (_req, _res, next) => next(appSignIn.isEnabled() ? undefined : 'route');

  router.get(appSignIn.START_PATH, enabled, limiter, (req, res) => {
    const start = appSignIn.parseStart(req.query);
    if (!start) return render(res, 400, { expired: true });
    req.session.appSignIn = { ...start, at: Date.now() };
    req.session.save((err) => {
      if (err) {
        console.error('[app-sign-in] session save failed:', safeError(err));
        return res.status(500).render('error', { layout: false, message: 'Session error.' });
      }
      if (!req.session.userId) return res.redirect('/login');
      ask(req, res);
    });
  });

  router.post(appSignIn.START_PATH, enabled, limiter, async (req, res) => {
    const pending = appSignIn.pendingSignIn(req);
    if (!pending) return render(res, 400, { expired: true });
    if (req.body && req.body.choice === 'switch') {
      // Log this browser out, keep the app's request, and start at the log-in page.
      return req.session.regenerate((err) => {
        if (err) return res.status(500).render('error', { layout: false, message: 'Session error.' });
        req.session.appSignIn = pending;
        req.session.save(() => res.redirect(303, '/login'));
      });
    }
    if (!req.session.userId) return res.redirect(303, '/login');
    // Another tab may have switched account since the page was shown.
    if (!req.body || req.body.member !== String(req.session.userId)) return ask(req, res);
    try {
      const code = appSignIn.createCode();
      // The request stays pending, so a double tap still ends in the app.
      const issued = await db.issueCode({
        userId: req.session.userId, sessionId: req.sessionID, codeHash: appSignIn.hash(code), challenge: pending.challenge,
        // The version this browser logged in under: a password change since then ends the code too.
        credentialVersion: req.session.credentialVersion ?? 0,
      });
      if (!issued) return render(res, 400, { expired: true });
      res.set('Cache-Control', 'no-store');
      res.redirect(303, `${appSignIn.CALLBACK_URL}?${new URLSearchParams({ code, state: pending.state })}`);
    } catch (err) {
      console.error('[app-sign-in] could not issue a code:', safeError(err));
      res.status(500).render('error', { layout: false });
    }
  });

  return router;
}

module.exports = createAppSignInRouter();
module.exports.createAppSignInRouter = createAppSignInRouter;
