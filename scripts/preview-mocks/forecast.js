'use strict';
// Static-preview mocks for the Forecast part (HEL-150/151/152). Runs the REAL
// pure engine (lib/forecast-engine.js) on fixture records, with scenarios kept
// in memory. Add ?fc=saved to a page URL to start with a saved scenario
// (otherwise /app/forecast shows the empty state until you finish the wizard).
// ?summary=limit makes the AI summary return the 402 usage-limit response.
const express = require('express');
const { project } = require('../../lib/forecast-engine');
const scenario = require('../../lib/forecast-scenario');
const { engineSummary, withSummary } = require('../../lib/forecast-summary');

// Canonical sample member (Figma page 24): Alex Morgan, 32, Sydney NSW 2010.
const RECORDS = {
  profile: {
    display_name: 'Alex Morgan', age: 32, date_of_birth: '1994-03-14',
    address: { line1: '1 Sample Street', suburb: 'Surry Hills', state: 'NSW', postcode: '2010' },
    dependants: 0, annual_income: 110000, monthly_expenses: 4200, retirement_age: 65,
  },
  summary: { cashTotal: 43210, investmentsTotal: 80082, superTotal: 79228, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 23600, otherAssetsTotal: 0, incomeTotal: 0 },
  debts: [
    { id: 1, label: 'HECS-HELP', kind: 'hecs', balance: 18200, interest_rate: 0 },
    { id: 2, label: 'Credit card', kind: 'credit_card', balance: 5400, interest_rate: 19.99, min_payment: 160 },
  ],
  accounts: {
    cash: [
      { label: 'Everyday', institution: 'Commonwealth Bank', balance: 8210 },
      { label: 'Savings', institution: 'ING', balance: 35000 },
    ],
    investments: [
      { name: 'Australian shares ETF', institution: 'Brokerage', value: 52082 },
      { name: 'Global shares ETF', institution: 'Brokerage', value: 28000 },
    ],
    super: [{ label: 'Balanced', fund_name: 'Super fund', balance: 79228 }],
    properties: [],
    other: [],
  },
};

const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString();
let rows = [];
let next = 1;
let seeded = false;

function seed(req) {
  if (seeded || !/fc=saved/.test(req.headers.referer || '')) return;
  seeded = true;
  const asOf = today();
  const settings = scenario.validateSettings(scenario.defaultSettings(RECORDS, { asOf }), { asOf }).settings;
  settings.lifestyle = 'reasonable';
  rows.push({ id: String(next++), name: 'Scenario 1', settings, events: [], isPrimary: true, createdAt: stamp(), updatedAt: stamp() });
}

const run = (settings, events) => withSummary(project(scenario.engineInput(RECORDS, settings, events, { asOf: today() })));

function parse(body, partial) {
  const asOf = today();
  const out = { errors: {} };
  if (!partial || body.settings !== undefined) {
    const v = scenario.validateSettings(body.settings, { asOf });
    out.settings = v.settings; if (Object.keys(v.errors).length) out.errors.settings = v.errors;
  }
  if (!partial || body.events !== undefined) {
    const v = scenario.validateEvents(body.events || [], { asOf });
    out.events = v.events; if (Object.keys(v.errors).length) out.errors.events = v.errors;
  }
  if (body.name !== undefined) out.name = String(body.name).trim().slice(0, 60) || 'Scenario';
  return out;
}

const invalid = (res, p) => res.status(400).json({ error: 'Check the highlighted fields.', fields: p.errors });

module.exports = function register(app) {
  const json = express.json();
  app.get('/api/v1/forecast', (req, res) => {
    seed(req);
    res.json({ scenarios: rows, setup: scenario.buildSetup(RECORDS, { asOf: today() }) });
  });
  app.post('/api/v1/forecast/project', json, (req, res) => {
    const p = parse(req.body || {});
    if (Object.keys(p.errors).length) return invalid(res, p);
    res.json(run(p.settings, p.events));
  });
  app.get('/api/v1/forecast/scenarios/:id', (req, res) => {
    seed(req);
    const s = rows.find((r) => r.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Scenario not found.' });
    res.json({ scenario: s, projection: run(s.settings, s.events) });
  });
  app.post('/api/v1/forecast/scenarios', json, (req, res) => {
    const p = parse(req.body || {});
    if (Object.keys(p.errors).length) return invalid(res, p);
    const s = { id: String(next++), name: p.name || `Scenario ${rows.length + 1}`, settings: p.settings, events: p.events, isPrimary: rows.length === 0, createdAt: stamp(), updatedAt: stamp() };
    rows.push(s);
    res.status(201).json({ scenario: s, projection: run(s.settings, s.events) });
  });
  app.put('/api/v1/forecast/scenarios/:id', json, (req, res) => {
    const s = rows.find((r) => r.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Scenario not found.' });
    const p = parse(req.body || {}, true);
    if (Object.keys(p.errors).length) return invalid(res, p);
    for (const k of ['name', 'settings', 'events']) if (p[k] !== undefined) s[k] = p[k];
    if (req.body && req.body.isPrimary === true) for (const r of rows) r.isPrimary = r.id === s.id;
    s.updatedAt = stamp();
    res.json({ scenario: s, projection: run(s.settings, s.events) });
  });
  app.delete('/api/v1/forecast/scenarios/:id', (req, res) => {
    const before = rows.length;
    rows = rows.filter((r) => r.id !== req.params.id);
    if (rows.length === before) return res.status(404).json({ error: 'Scenario not found.' });
    if (rows.length && !rows.some((r) => r.isPrimary)) rows[0].isPrimary = true;
    res.json({ ok: true });
  });
  app.post('/api/v1/forecast/summary', json, (req, res) => {
    if (/summary=limit/.test(req.headers.referer || '')) {
      return res.status(402).json({ code: 'usage_limit', error: 'You’ve used your Ask Maal messages for this month.', upgrade: true, upgradeUrl: '/app/billing' });
    }
    const p = parse(req.body || {});
    if (Object.keys(p.errors).length) return invalid(res, p);
    res.json({ text: engineSummary(run(p.settings, p.events)), source: 'engine' });
  });
};
