'use strict';
// Static-preview mocks for the Equity part (HEL-153..156). An in-memory store
// run through the real lib/equity.js maths and validation, so the preview
// shows what the API would return. Load any page with ?equity=empty (or
// POST /api/v1/equity/__reset?empty=1) to start from the empty state;
// POST /api/v1/equity/__reset restores the seeded companies.
const express = require('express');
const eq = require('../../lib/equity');

const PROFILE = { income: 145000, hecsBalance: 0 };
const empty = () => ({ nextId: 100, companies: [] });

function seed() {
  return {
    nextId: 100,
    companies: [
      {
        id: '1', name: 'Kestrel Robotics', company_type: 'private', market_value: 3.85, latest_share_price: 4.2, employment_status: 'employed',
        grants: [
          { id: '11', company_id: '1', grant_type: 'option', grant_ref: 'KR-001', quantity: 20000, grant_date: '2024-03-01', exercise_price: 0.8, exercised: 0, tax_treatment: 'deferred', has_schedule: true, vesting_start: '2024-03-01', vesting_months: 48, cliff_months: 12, vesting_frequency: 'monthly', show_in_net_worth: false },
          { id: '12', company_id: '1', grant_type: 'right', grant_ref: 'KR-002', quantity: 8000, grant_date: '2025-07-01', exercise_price: 0, exercised: 0, tax_treatment: 'deferred', has_schedule: true, vesting_start: '2025-07-01', vesting_months: 36, cliff_months: 0, vesting_frequency: 'quarterly', show_in_net_worth: true },
        ],
      },
      {
        id: '2', name: 'Southern Cross Minerals', company_type: 'listed', market_value: 18.4, latest_share_price: 18.4, employment_status: 'left',
        grants: [
          { id: '21', company_id: '2', grant_type: 'share', grant_ref: 'ESP-2023', quantity: 400, grant_date: '2023-09-15', exercise_price: 12.5, exercised: 0, tax_treatment: 'upfront', has_schedule: false, vesting_start: null, vesting_months: null, cliff_months: null, vesting_frequency: null, show_in_net_worth: true },
        ],
      },
    ],
  };
}

let store = seed();

module.exports = function register(app) {
  const json = express.json();
  app.use((req, _res, next) => {
    if (req.method === 'GET' && req.query && req.query.equity === 'empty') store = empty();
    next();
  });
  app.post('/api/v1/equity/__reset', (req, res) => { store = req.query.empty ? empty() : seed(); res.json({ ok: true }); });
  app.get('/api/v1/equity', (_req, res) => res.json(eq.equityOverview(store.companies, { ...PROFILE, asOf: new Date() })));
  app.get('/api/v1/equity/net-worth', (_req, res) => res.json(eq.visibleEquity(store.companies, new Date())));
  app.post('/api/v1/equity/companies', json, (req, res) => {
    const r = eq.validateCompany(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    const company = { id: String(store.nextId++), ...r.value, grants: [] };
    store.companies.push(company);
    res.status(201).json({ company });
  });
  app.patch('/api/v1/equity/companies/:id', json, (req, res) => {
    const c = store.companies.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Company not found.' });
    const r = eq.validateCompany(req.body, { partial: true });
    if (r.error) return res.status(400).json({ error: r.error });
    Object.assign(c, r.value);
    res.json({ company: c });
  });
  app.delete('/api/v1/equity/companies/:id', (req, res) => {
    store.companies = store.companies.filter((x) => x.id !== req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/v1/equity/companies/:id/grants', json, (req, res) => {
    const c = store.companies.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Company not found.' });
    const r = eq.validateGrant(req.body, { companyType: c.company_type });
    if (r.error) return res.status(400).json({ error: r.error });
    const grant = { show_in_net_worth: false, ...r.value, id: String(store.nextId++), company_id: c.id };
    c.grants.push(grant);
    res.status(201).json({ grant });
  });
  const findGrant = (id) => {
    for (const c of store.companies) { const g = c.grants.find((x) => x.id === id); if (g) return { c, g }; }
    return null;
  };
  app.patch('/api/v1/equity/grants/:id', json, (req, res) => {
    const f = findGrant(req.params.id);
    if (!f) return res.status(404).json({ error: 'Grant not found.' });
    const r = eq.validateGrant(req.body, { partial: true, existing: f.g, companyType: f.c.company_type });
    if (r.error) return res.status(400).json({ error: r.error });
    Object.assign(f.g, r.value);
    res.json({ grant: f.g });
  });
  app.delete('/api/v1/equity/grants/:id', (req, res) => {
    const f = findGrant(req.params.id);
    if (!f) return res.status(404).json({ error: 'Grant not found.' });
    f.c.grants = f.c.grants.filter((x) => x !== f.g);
    res.json({ ok: true });
  });
};
