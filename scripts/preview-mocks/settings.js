'use strict';
// Settings (Stage 3, Figma page 20): membership summary.
const express = require('express');

module.exports = function registerSettingsMocks(app) {
  // Membership (Figma page 33): ?membership=active (default) | cancelled | legacy | pastdue | apple.
  let cancelled = false;
  const pick = (req) => String(req.query.membership || ((req.headers.referer || '').match(/[?&]membership=([a-z]+)/) || [])[1] || 'active');
  app.get('/billing/membership', (req, res) => {
    const kind = pick(req);
    // A partner's membership covers this person: nothing of their own to show.
    if (/[?&]state=covered/.test(req.headers.referer || '')) return res.json({ paid: false, hasBilling: false });
    const legacy = kind === 'legacy';
    const ending = cancelled || kind === 'cancelled';
    res.json({
      paid: true, plan: legacy ? 'HelloMaal Pro · Monthly' : 'HelloMaal Membership · Annual', memberSince: '14 December 2026',
      renewsOn: ending ? null : '14 December 2027', endsOn: ending ? '14 December 2027' : null, paymentMethod: kind === 'apple' ? 'Apple' : 'Visa ending 4242',
      legacy, pastDue: kind === 'pastdue', hasBilling: kind !== 'apple', managedBy: kind === 'apple' ? 'apple' : 'stripe',
    });
  });
  app.post('/billing/cancel', express.json(), (_req, res) => { cancelled = true; res.json({ ok: true, outcome: 'cancel_scheduled', endsOn: '14 December 2027' }); });
  app.post('/billing/reactivate', (_req, res) => { cancelled = false; res.json({ ok: true }); });
  app.post('/billing/portal', (_req, res) => res.json({ url: 'https://billing.stripe.com/p/session/preview' }));

  // Notifications (email only; SMS is Soon).
  let prefs = { email_enabled: true, daily_digest: false, renewal_reminder: false };
  app.get('/api/v1/notification-prefs', (_req, res) => res.json(prefs));
  app.put('/api/v1/notification-prefs', express.json(), (req, res) => {
    const next = (req.body && req.body.prefs) || {};
    for (const k of Object.keys(prefs)) if (typeof next[k] === 'boolean') prefs[k] = next[k];
    res.json(prefs);
  });
};
