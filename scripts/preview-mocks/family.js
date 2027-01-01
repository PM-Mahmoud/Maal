'use strict';
// Sharing with a partner (HEL-406). Open a page with ?family=invited (an invite
// for you), sent, shared or covered (you are the invited one); none by default.
// It is remembered until another is asked for, and the buttons change it.
const express = require('express');
const { householdWealth } = require('../../lib/household-shares');

const YOU = '1'; const SARA = '2';
const accounts = [
  ['cash_accounts', '11', 'cash', { label: 'Everyday', balance: 4200, institution: 'ING', source: 'manual' }],
  ['cash_accounts', '12', 'cash', { label: 'Joint savings', balance: 38000, institution: 'Commonwealth Bank', source: 'manual' }],
  ['cash_accounts', '13', 'cash', { label: 'Westpac Choice', balance: 950, institution: 'Westpac', source: 'connected' }],
  ['properties', '14', 'property', { label: 'Our home', value: 820000, mortgage_balance: 455000, source: 'manual' }],
  ['debts', '15', 'debt', { label: 'Car loan', balance: 12500, source: 'manual' }],
];
const theirs = [
  ['cash_accounts', '21', { label: 'Sara’s saver', balance: 38000, institution: 'Commonwealth Bank', source: 'manual' }],
  ['super_accounts', '22', { label: 'Australian Retirement Trust', fund_name: 'Australian Retirement Trust', balance: 91200, source: 'manual' }],
];

module.exports = function registerFamilyMocks(app) {
  let state = 'none'; let email = 'sara@example.com';
  let mine = new Map([['14', null], ['11', null]]);
  app.use((req, _res, next) => {
    const asked = /^\/api/.test(req.url) ? null : /[?&]family=([a-z]+)/.exec(req.url);
    if (asked) state = asked[1];
    next();
  });
  const sharing = () => state === 'shared' || state === 'covered';
  const shares = () => [
    ...accounts.filter(([, id]) => mine.has(id)).map(([table, id, , account]) => ({ id: `1${id}`, user_id: YOU, name: 'Alex Morgan', account_table: table, account_id: id, same_as_account: mine.get(id)?.slice(1) ?? null, account })),
    ...theirs.map(([table, id, account]) => ({ id: `1${id}`, user_id: SARA, name: 'Sara Lee', account_table: table, account_id: id, same_as_account: null, account })),
  ];
  const base = '/api/v1/collaboration';
  const json = express.json();
  app.get('/api/v1/preview-family', (_req, res) => res.json({
    household: sharing() ? { id: '5', others: ['Sara Lee'] } : null,
    invite: state === 'invited' ? { id: '9', from: 'Sara Lee' } : null,
  }));
  app.get(`${base}/households`, (_req, res) => res.json(state === 'sent' || sharing() ? [{ id: '5' }] : []));
  app.post(`${base}/households`, (_req, res) => res.status(201).json({ id: '5' }));
  app.get(`${base}/households/5`, (_req, res) => {
    const covered = state === 'covered';
    res.json({
      id: '5', role: covered ? 'member' : 'owner', covers: true,
      members: [{ user_id: YOU, name: 'Alex Morgan', role: covered ? 'member' : 'owner' }, ...(sharing() ? [{ user_id: SARA, name: 'Sara Lee', role: covered ? 'owner' : 'member' }] : [])],
      invites: state === 'sent' ? [{ id: '9', invitee_email: email }] : [],
    });
  });
  app.get(`${base}/household-invites`, (_req, res) => res.json(state === 'invited' ? [{ id: '9', invited_by_name: 'Sara Lee' }] : []));
  app.post(`${base}/households/5/members`, json, (req, res) => { email = req.body.email; state = 'sent'; res.status(201).json({ emailed: true }); });
  app.delete(`${base}/households/5/invites/9`, (_req, res) => { state = 'none'; res.json({}); });
  app.post(`${base}/household-invites/9/accept`, (_req, res) => { state = 'covered'; res.json({}); });
  app.post(`${base}/household-invites/9/decline`, (_req, res) => { state = 'none'; res.json({}); });
  app.post(`${base}/households/5/leave`, (_req, res) => { state = 'none'; res.json({ ok: true }); });
  app.delete(`${base}/households/5/members/2`, (_req, res) => { state = 'none'; res.json({ ok: true }); });
  app.get(`${base}/households/5/wealth`, (_req, res) => res.json(householdWealth(shares(), YOU)));
  app.get(`${base}/households/5/shares`, (_req, res) => res.json({
    accounts: accounts.map(([table, id, kind, a]) => ({
      table, id, kind, name: a.label, canShare: a.source === 'manual', hidden: false, level: mine.has(id) ? 'balance' : 'private',
      shareId: mine.has(id) ? `1${id}` : null, sameAs: mine.get(id) ?? null,
    })),
  }));
  app.put(`${base}/households/5/shares/:table/:id`, json, (req, res) => {
    if (req.body.level === 'private') mine.delete(req.params.id); else mine.set(req.params.id, req.body.sameAs ?? null);
    mine = new Map(mine);
    res.json({ level: req.body.level });
  });
};
