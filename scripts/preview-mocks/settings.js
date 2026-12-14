'use strict';
// Settings (Stage 3, Figma page 20): financial profile + membership summary.
const express = require('express');
const { readModel, validateSection, mergeSection } = require('../../lib/financial-profile');

module.exports = function registerSettingsMocks(app) {
  let row = {
    annual_income: 118000, hecs_balance: 18200, super_balance: 79228,
    onboarding_data: {
      dependants: 2, employment_status: 'full_time', tax_residency: 'resident',
      partner: { name: 'Sam Morgan', date_of_birth: '1995-08-02', colour: 'ochre' },
      financial_profile: { has_dependants: true, dependant_ages: [4, 7], completed: { dependants: '2026-12-01T00:00:00.000Z' } },
    },
  };
  const state = () => readModel(row, { riskDone: false, riskLabel: null });
  app.get('/api/v1/financial-profile', (_req, res) => res.json(state()));
  app.put('/api/v1/financial-profile/:section', express.json(), (req, res) => {
    const v = validateSection(req.params.section, req.body || {});
    if (v.errors.section) return res.status(404).json({ error: 'Unknown section.' });
    if (Object.keys(v.errors).length) return res.status(400).json({ error: 'Check the highlighted fields.', fields: v.errors });
    const od = { ...row.onboarding_data, ...v.top };
    od.financial_profile = mergeSection(od.financial_profile, req.params.section, v.fp, new Date().toISOString());
    row = { ...row, ...v.cols, onboarding_data: od };
    res.json(state());
  });
  // Membership (Figma page 33): ?membership=active (default) | cancelled | legacy | pastdue.
  let cancelled = false;
  const pick = (req) => String(req.query.membership || ((req.headers.referer || '').match(/[?&]membership=([a-z]+)/) || [])[1] || 'active');
  app.get('/billing/membership', (req, res) => {
    const kind = pick(req);
    const legacy = kind === 'legacy';
    const ending = cancelled || kind === 'cancelled';
    res.json({
      paid: true, plan: legacy ? 'HelloMaal Pro · Monthly' : 'HelloMaal Membership · Annual', memberSince: '14 December 2026',
      renewsOn: ending ? null : '14 December 2027', endsOn: ending ? '14 December 2027' : null, paymentMethod: 'Visa ending 4242',
      legacy, pastDue: kind === 'pastdue', hasBilling: true,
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
