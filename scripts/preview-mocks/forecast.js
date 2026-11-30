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

const RECORDS = {
  profile: {
    display_name: 'Mahmoud', age: 32, date_of_birth: '1994-03-02',
    address: { line1: '12 Smith Street', suburb: 'Parramatta', state: 'NSW', postcode: '2150' },
    dependants: 0, annual_income: 95000, monthly_expenses: 3200, retirement_age: 67,
  },
  summary: { cashTotal: 21000, investmentsTotal: 20600, superTotal: 68500, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 34600, otherAssetsTotal: 0, incomeTotal: 0 },
  debts: [
    { label: 'HECS-HELP', kind: 'hecs', balance: 23400, interest_rate: 0 },
    { label: 'Car loan', kind: 'car_loan', balance: 11200, interest_rate: 8.9 },
  ],
  accounts: {
    cash: [
      { label: 'Smart Access', institution: 'Commonwealth Bank', balance: 2400 },
      { label: 'Savings Maximiser', institution: 'ING', balance: 18600 },
    ],
    investments: [
      { name: 'VAS — Vanguard Australian Shares', institution: 'CommSec', value: 12400 },
      { name: 'VGS — Vanguard International Shares', institution: 'CommSec', value: 8200 },
    ],
    super: [{ label: 'Balanced', fund_name: 'AustralianSuper', balance: 68500 }],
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
    s.updatedAt = stamp();
    res.json({ scenario: s, projection: run(s.settings, s.events) });
  });
  app.delete('/api/v1/forecast/scenarios/:id', (req, res) => {
    const before = rows.length;
    rows = rows.filter((r) => r.id !== req.params.id);
    if (rows.length === before) return res.status(404).json({ error: 'Scenario not found.' });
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
