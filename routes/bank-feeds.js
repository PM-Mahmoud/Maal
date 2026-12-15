'use strict';

// Sandbox bank-feed providers (codenames bankfeed-a / bankfeed-b). Each is off
// unless its BANKFEED_*_ENABLED flag is 'true', and then only for emails in
// BANKFEED_TEST_EMAILS. Every query filters by the session user id.

const crypto = require('crypto');
const express = require('express');
const { safeError } = require('../lib/safe-log');
const { requireSameOriginIntent } = require('../lib/security-headers');
const { stateMatches } = require('../lib/bankfeed-shared');
const registry = require('../lib/bank-feed-registry');
const connections = require('../db/provider-connections');
const users = require('../db/users');
const importRuns = require('../db/import-runs');
const connectionHealth = require('../db/connection-health');
const providerTokenCrypto = require('../services/provider-token-crypto');
const { createStore } = require('../db/bankfeed-import');

const STATE_TTL_MS = 15 * 60 * 1000;
const RESULT_PATH = '/app/assets';

function publicBase() {
  return (process.env.BANKFEED_REDIRECT_BASE_URL || process.env.BASE_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
}

function result(provider, outcome) {
  return `${RESULT_PATH}?bankfeed=${encodeURIComponent(outcome)}&provider=${encodeURIComponent(provider)}`;
}

function createRouter(dependencies = {}) {
  const router = express.Router();
  const connectionStore = dependencies.connectionStore || connections;
  const userStore = dependencies.userStore || users;
  const imports = dependencies.importRuns || importRuns;
  const healthStore = dependencies.healthStore || connectionHealth;
  const tokenProtection = dependencies.tokenProtection || providerTokenCrypto;
  const adapterFor = dependencies.adapterFor || registry.adapterFor;
  const storeFor = dependencies.storeFor || createStore;
  const enabled = dependencies.isEnabled || registry.isEnabled;
  const allowlisted = dependencies.isAllowlisted || registry.isAllowlisted;
  const knownProvider = dependencies.definition || registry.definition;

  // Unknown provider -> 404 before anything else.
  router.param('provider', (req, res, next, id) => {
    if (!knownProvider(id)) return res.status(404).json({ error: 'Not found' });
    req.providerId = id;
    req.adapter = adapterFor(id);
    return next();
  });

  const flagOn = (req, res, next) => (enabled(req.providerId) ? next() : res.status(404).json({ error: 'Not found' }));

  function requireSession(kind) {
    return (req, res, next) => {
      if (req.session && req.session.userId) return next();
      return kind === 'page' ? res.redirect('/login') : res.status(401).json({ error: 'Not authenticated' });
    };
  }

  async function requireAllowlisted(req, res, next) {
    try {
      const user = await userStore.findUserById(req.session.userId);
      if (!user || !allowlisted(user.email)) return res.status(403).json({ error: 'Not available for this account' });
      req.bankfeedUser = user;
      return next();
    } catch (error) {
      console.error('Bank feed access check error:', safeError(error));
      return res.status(500).json({ error: 'Could not check access.' });
    }
  }

  router.get('/bank-feeds/:provider/connect', requireSameOriginIntent, flagOn, requireSession('page'), requireAllowlisted, async (req, res) => {
    const id = req.providerId;
    if (!req.adapter.isConfigured() || !tokenProtection.isConfigured()) return res.redirect(result(id, 'not_configured'));
    try {
      const state = crypto.randomBytes(32).toString('base64url');
      const redirectUri = `${publicBase()}/bank-feeds/${id}/callback`;
      const args = {
        redirectUri, cancelUri: `${publicBase()}${result(id, 'cancelled')}`,
        email: req.bankfeedUser.email, name: req.bankfeedUser.name || undefined, state,
      };
      const started = req.adapter.startConsent
        ? await req.adapter.startConsent(args)
        : { url: await req.adapter.getAuthorizationUrl(args) };
      req.session.bankfeed = { provider: id, state, endUserId: started.endUserId || null, at: Date.now() };
      return res.redirect(started.url);
    } catch (error) {
      console.error('Bank feed connect error:', id, safeError(error));
      return res.redirect(result(id, 'error'));
    }
  });

  router.get('/bank-feeds/:provider/callback', flagOn, requireSession('page'), requireAllowlisted, async (req, res) => {
    const id = req.providerId;
    try {
      const pending = req.session.bankfeed;
      delete req.session.bankfeed;
      const valid = pending && pending.provider === id && Date.now() - Number(pending.at) < STATE_TTL_MS
        && stateMatches(pending.state, req.query.state);
      if (!valid) return res.redirect(result(id, 'invalid_state'));
      const needsCode = req.adapter.callbackRequiresCode !== false;
      if (needsCode && !req.query.code) return res.redirect(result(id, 'missing_code'));
      const userId = req.session.userId;
      const tokens = await req.adapter.exchangeAuthorizationCode({
        code: req.query.code ? String(req.query.code) : undefined,
        redirectUri: `${publicBase()}/bank-feeds/${id}/callback`,
        endUserId: pending.endUserId || undefined,
      });
      await connectionStore.upsertConnection(userId, id, tokens);
      await connectionStore.recordEvent?.(userId, id, 'connected', { scopes: tokens.scope || null });
      require('../lib/security-events').record(req, 'bank_connection_added', { userId });
      const { run } = await imports.enqueueImportRun(userId, {
        provider: id, requestKey: crypto.randomUUID(), jobType: registry.definition(id).jobType,
      });
      await connectionStore.recordEvent?.(userId, id, 'sync_started', { importRunId: run.id });
      return res.redirect(result(id, 'connected'));
    } catch (error) {
      console.error('Bank feed callback error:', id, safeError(error));
      return res.redirect(result(id, 'error'));
    }
  });

  // Status is available to allow-listed users even when the flag is off, so the
  // flag state is visible while comparing.
  router.get('/api/v1/bank-feeds/:provider/status', requireSession('api'), requireAllowlisted, async (req, res) => {
    const id = req.providerId;
    const userId = req.session.userId;
    try {
      const connection = await connectionStore.getConnectionMetadata(userId, id);
      const health = connection ? await healthStore.getHealth?.(userId, id) : null;
      const last = await storeFor(id).getLastImport(userId);
      return res.json({
        provider: id,
        configured: req.adapter.isConfigured() && tokenProtection.isConfigured(),
        enabled: enabled(id),
        connection: {
          state: !connection ? 'not_connected' : (health?.status || 'connected'),
          connected_at: connection?.connected_at || null,
        },
        last_import: last ? {
          status: last.status,
          accounts: Number(last.summary?.accounts || 0),
          transactions: Number(last.summary?.transactions || 0),
          completed_at: last.completed_at || null,
        } : null,
      });
    } catch (error) {
      console.error('Bank feed status error:', id, safeError(error));
      return res.status(500).json({ error: 'Could not load status.' });
    }
  });

  // Disconnect stays available when the flag is off so a user can always remove their own connection.
  router.post('/api/v1/bank-feeds/:provider/disconnect', requireSession('api'), async (req, res) => {
    const id = req.providerId;
    const userId = req.session.userId;
    try {
      const existing = await connectionStore.getConnectionMetadata(userId, id);
      await connectionStore.deleteConnection(userId, id);
      if (existing) await connectionStore.recordEvent?.(userId, id, 'revoked', { details: { revoked_by_user: true } });
      if (existing) require('../lib/security-events').record(req, 'bank_connection_removed', { userId });
      await healthStore.upsertHealth?.(userId, id, {
        status: 'reauthorization_required', consecutiveFailures: 0, lastError: null, details: { revoked_by_user: true },
      });
      return res.json({ ok: true, connected: false });
    } catch (error) {
      console.error('Bank feed disconnect error:', id, safeError(error));
      return res.status(500).json({ error: 'Could not disconnect.' });
    }
  });

  return router;
}

module.exports = createRouter();
module.exports.createRouter = createRouter;
