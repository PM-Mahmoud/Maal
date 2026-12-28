'use strict';
// Static-preview mocks for the Goals page (Stage 3, Figma page 25), kept in
// memory. Progress runs through the REAL pure maths (lib/goal-progress.js).
// The referer decides the sample: ?goals=empty (no goals, accounts present),
// ?goals=locked (no goals, no accounts); otherwise Alex Morgan's six goals.
const express = require('express');
const { deriveGoalProgress } = require('../../lib/goal-progress');

const FIN = {
  netWorth: 184320, cash: 43210, super: 79228, investments: 80082, debts: 18200,
  accounts: { 'cash:1': 4210, 'cash:2': 18900, 'cash:3': 20100, 'debt:1': 14350 },
  categories: { 'Home deposit': 34500 },
};
const ACCOUNTS = [
  { key: 'cash:1', kind: 'cash', name: 'Everyday account', institution: 'CommBank', type: 'transaction', balance: 4210, owner: 'me' },
  { key: 'cash:2', kind: 'cash', name: 'NetBank Saver', institution: 'CommBank', type: 'savings', balance: 18900, owner: 'me' },
  { key: 'cash:3', kind: 'cash', name: 'Savings account', institution: 'ING', type: 'savings', balance: 20100, owner: 'shared' },
  { key: 'debt:1', kind: 'debt', name: 'HECS-HELP', institution: null, type: 'hecs', balance: 14350, owner: 'me' },
];
const ago = (months) => { const d = new Date(); d.setMonth(d.getMonth() - months); return d.toISOString(); };
const ahead = (months) => { const d = new Date(); d.setMonth(d.getMonth() + months, 1); return d.toISOString().slice(0, 10); };

function seed() {
  return [
    { id: 1, name: 'Emergency fund', category: 'emergency', source_type: 'account', source_ref: 'cash:2', target_amount: 25200, baseline_amount: 12000, monthly_amount: 900, owner: 'me', target_date: ahead(7), show_in_forecast: false, created_at: ago(9) },
    { id: 2, name: 'Home deposit', category: 'home', source_type: 'category', source_ref: 'Home deposit', target_amount: 120000, baseline_amount: 0, monthly_amount: 1600, owner: 'shared', target_date: ahead(48), show_in_forecast: true, created_at: ago(21) },
    { id: 3, name: 'Pay off HECS-HELP', category: 'debt', source_type: 'account', source_ref: 'debt:1', target_amount: 18200, baseline_amount: 18200, monthly_amount: null, owner: 'me', target_date: null, show_in_forecast: false, created_at: ago(12) },
    { id: 4, name: 'Comfortable retirement', category: 'retirement', source_type: 'super', target_amount: 595000, baseline_amount: 70000, monthly_amount: null, owner: 'me', target_date: '2061-03-14', show_in_forecast: true, created_at: ago(10) },
    { id: 5, name: 'Net worth target', category: 'net_worth', source_type: 'net_worth', target_amount: 1000000, baseline_amount: 150000, monthly_amount: null, owner: 'me', target_date: '2044-03-14', show_in_forecast: false, created_at: ago(14) },
    { id: 6, name: 'Japan trip', category: 'travel', source_type: 'manual', current_amount: 2400, target_amount: 6000, baseline_amount: 0, monthly_amount: 400, owner: 'shared', target_date: ahead(10), show_in_forecast: false, created_at: ago(6) },
  ].map((g) => ({ description: null, target_kind: 'amount', target_pct: null, current_amount: 0, archived_at: null, reached_at: null, ...g }));
}

function view(row) {
  const d = deriveGoalProgress(row, FIN);
  return {
    ...row, id: String(row.id), target_amount: d.target_amount, current_amount: d.current_amount, progress_pct: d.pct,
    reached: d.reached || Boolean(row.reached_at), archived: Boolean(row.archived_at), auto_tracked: row.source_type !== 'manual',
  };
}

module.exports = function registerGoalsMocks(app) {
  let goals = seed();
  let nextId = 100;
  const mode = (req) => {
    const ref = req.headers.referer || '';
    return /goals=locked/.test(ref) ? 'locked' : /goals=empty/.test(ref) ? 'empty' : 'full';
  };
  const list = (req, all) => (mode(req) === 'full' ? goals : []).filter((g) => all || !g.archived_at).map(view);

  app.get('/api/v1/goals/context', (req, res) => res.json(mode(req) === 'locked'
    ? { accounts: [], totals: { cash: 0, investments: 0, super: 0, debts: 0, net_worth: 0 }, hasAccounts: false }
    : { accounts: ACCOUNTS, totals: { cash: FIN.cash, investments: FIN.investments, super: FIN.super, debts: FIN.debts, net_worth: FIN.netWorth }, hasAccounts: true }));
  app.get('/api/v1/goals', (req, res) => res.json(list(req, req.query.all === '1')));
  app.post('/api/v1/goals', express.json(), (req, res) => {
    const b = req.body || {};
    if (!String(b.name || '').trim()) return res.status(400).json({ error: 'A goal needs a name.' });
    const row = {
      id: nextId++, description: null, target_kind: 'amount', target_pct: null, archived_at: null, reached_at: null,
      created_at: new Date().toISOString(), baseline_amount: 0, owner: 'me', monthly_amount: null, show_in_forecast: false,
      current_amount: 0, source_ref: null, target_date: null, ...b,
    };
    goals = [row, ...goals];
    res.json(view(row));
  });
  app.patch('/api/v1/goals/:id', express.json(), (req, res) => {
    const g = goals.find((x) => String(x.id) === req.params.id);
    if (!g) return res.status(404).json({ error: 'Goal not found.' });
    const b = { ...(req.body || {}) };
    if ('archived' in b) { g.archived_at = b.archived ? new Date().toISOString() : null; delete b.archived; }
    if ('reached' in b) { g.reached_at = b.reached ? new Date().toISOString() : null; delete b.reached; }
    Object.assign(g, b);
    res.json(view(g));
  });
  app.delete('/api/v1/goals/:id', (req, res) => {
    goals = goals.filter((x) => String(x.id) !== req.params.id);
    res.json({ ok: true });
  });
};
