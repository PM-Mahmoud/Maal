'use strict';
// routes/equity.js — JSON API for the Equity pages (redesign session 3,
// HEL-153..156). Mounted at /api in server.js BEFORE routes/api.js so the
// generic /v1/:table handler never sees these paths. Every query filters by
// req.session.userId in the SQL itself (db/equity.js). Maths: lib/equity.js.

const express = require('express');
const equityDb = require('../db/equity');
const profiles = require('../db/profiles');
const assets = require('../db/assets');
const eq = require('../lib/equity');
const { safeError } = require('../lib/safe-log');

const idOf = (v) => (/^\d{1,18}$/.test(String(v)) ? String(v) : null);

// Income and HECS-HELP from accounts first, like the tax estimate on Home.
const mergedProfiles = {
  async getProfileByUserId(userId) {
    const [row, summary] = await Promise.all([profiles.getProfileByUserId(userId), assets.getAssetSummary(userId)]);
    return assets.mergeAssetSummaryIntoProfile(row, summary);
  },
};

function createEquityRouter({ db = equityDb, profileDb = mergedProfiles, now = () => new Date() } = {}) {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/equity', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });

  const handle = (label, fn) => async (req, res) => {
    try { await fn(req, res, req.session.userId); }
    catch (e) {
      console.error(`/api/v1/equity ${label} error:`, safeError(e));
      res.status(500).json({ error: 'Something went wrong with your equity. Please try again.' });
    }
  };

  async function overview(userId) {
    const [companies, profile] = await Promise.all([
      db.listCompaniesWithGrants(userId),
      profileDb.getProfileByUserId(userId).catch(() => null),
    ]);
    return eq.equityOverview(companies, {
      income: Number(profile && profile.annual_income) || 0,
      hecsBalance: Number(profile && profile.hecs_balance) || 0,
      asOf: now(),
    });
  }

  router.get('/v1/equity', handle('overview', async (req, res, userId) => {
    res.json(await overview(userId));
  }));

  // Visible vested equity, shaped like Home account rows (for the net-worth card).
  router.get('/v1/equity/net-worth', handle('net-worth', async (req, res, userId) => {
    res.json(eq.visibleEquity(await db.listCompaniesWithGrants(userId), now()));
  }));

  router.post('/v1/equity/companies', handle('create company', async (req, res, userId) => {
    const r = eq.validateCompany(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    res.status(201).json({ company: await db.createCompany(userId, r.value) });
  }));

  router.patch('/v1/equity/companies/:id', handle('update company', async (req, res, userId) => {
    const id = idOf(req.params.id);
    if (!id) return res.status(404).json({ error: 'Company not found.' });
    const r = eq.validateCompany(req.body, { partial: true });
    if (r.error) return res.status(400).json({ error: r.error });
    const company = await db.updateCompany(userId, id, r.value);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    res.json({ company });
  }));

  router.delete('/v1/equity/companies/:id', handle('delete company', async (req, res, userId) => {
    const id = idOf(req.params.id);
    if (!id || !(await db.deleteCompany(userId, id))) return res.status(404).json({ error: 'Company not found.' });
    res.json({ ok: true });
  }));

  router.post('/v1/equity/companies/:id/grants', handle('create grant', async (req, res, userId) => {
    const id = idOf(req.params.id);
    const company = id && await db.getCompany(userId, id);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    const r = eq.validateGrant(req.body, { companyType: company.company_type, asOf: now() });
    if (r.error) return res.status(400).json({ error: r.error });
    const grant = await db.createGrant(userId, id, r.value);
    if (!grant) return res.status(404).json({ error: 'Company not found.' });
    res.status(201).json({ grant });
  }));

  router.patch('/v1/equity/grants/:id', handle('update grant', async (req, res, userId) => {
    const id = idOf(req.params.id);
    const existing = id && await db.getGrant(userId, id);
    if (!existing) return res.status(404).json({ error: 'Grant not found.' });
    const company = await db.getCompany(userId, existing.company_id);
    const r = eq.validateGrant(req.body, { partial: true, existing, companyType: company ? company.company_type : 'private', asOf: now() });
    if (r.error) return res.status(400).json({ error: r.error });
    const grant = await db.updateGrant(userId, id, r.value);
    if (!grant) return res.status(404).json({ error: 'Grant not found.' });
    res.json({ grant });
  }));

  router.delete('/v1/equity/grants/:id', handle('delete grant', async (req, res, userId) => {
    const id = idOf(req.params.id);
    if (!id || !(await db.deleteGrant(userId, id))) return res.status(404).json({ error: 'Grant not found.' });
    res.json({ ok: true });
  }));

  return router;
}

module.exports = createEquityRouter();
module.exports.createEquityRouter = createEquityRouter;
