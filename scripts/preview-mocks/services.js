'use strict';
// Static-preview mocks for Services → Income fund and the Tax / Financial
// planning sessions waitlists (Stage 3, Figma pages 29–30). The referer picks
// the sample: ?fund=holding shows Alex Morgan's sample holding (the live API
// returns holding: null until the partner's feed exists); ?fund=nolink drops
// the apply link. ?waitlist=joined starts both waitlists joined; ?waitlist=new starts
// both empty.
const express = require('express');

const HOLDING = {
  asAt: '2026-11-30', startDate: '2026-06-01', invested: '10000.00', value: '10341.20',
  unitsHeld: '10445.66', unitPrice: '0.99', unitPriceDate: '2026-11-30',
  incomePaid: '318.60', reinvested: '0.00', incomeAccount: 'CBA ··· 4821',
  months: [
    { month: '2026-06', value: '10000.00', income: '52.10' },
    { month: '2026-07', value: '10055.40', income: '53.40' },
    { month: '2026-08', value: '10111.20', income: '51.90' },
    { month: '2026-09', value: '10165.80', income: '54.20' },
    { month: '2026-10', value: '10223.10', income: '52.70' },
    { month: '2026-11', value: '10341.20', income: '54.30' },
  ],
};

const referer = (req) => { try { return new URL(req.get('referer') || 'http://x/').searchParams; } catch { return new URLSearchParams(); } };

module.exports = function register(app) {
  const joined = new Set();
  app.get('/api/v1/services/income-fund', (req, res) => {
    const q = referer(req);
    res.json({
      holding: q.get('fund') === 'holding' ? HOLDING : null,
      applyUrl: q.get('fund') === 'nolink' ? null : 'https://example.com/income-fund',
      pdsUrl: q.get('fund') === 'nolink' ? null : 'https://example.com/income-fund/pds',
    });
  });
  app.get('/api/v1/services/waitlist', (req, res) => {
    const w = referer(req).get('waitlist');
    const all = w === 'joined' ? ['credit-score', 'financial-planner', 'tax'] : w === 'new' ? [] : [...joined];
    res.json({ joined: all, email: 'alex.morgan@example.com' });
  });
  app.post('/api/v1/services/waitlist', express.json(), (req, res) => {
    const service = String(req.body?.service || '');
    if (!['tax', 'financial-planner', 'credit-score'].includes(service)) return res.status(400).json({ error: 'Unknown service.' });
    joined.add(service);
    res.json({ joined: true, service, email: 'alex.morgan@example.com' });
  });
};
