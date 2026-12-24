'use strict';

// Bank-feed providers (codenames bankfeed-a / bankfeed-b). Each is off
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
const importRunner = require('../services/import-runner');

const STATE_TTL_MS = 15 * 60 * 1000;
// Opens Add account on the step that says how it went (AddAccountDialog.tsx).
const RESULT_PATH = '/app/accounts/connect';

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
  const providerIds = Object.keys(registry.DEFINITIONS);
  const wakeImports = dependencies.wakeImports || importRunner.wake;

  // Unknown provider -> 404 before anything else.
  router.param('provider', (req, res, next, id) => {
    if (!knownProvider(id)) return res.status(404).json({ error: 'Not found' });
    req.providerId = id;
    req.adapter = adapterFor(id);
    return next();
  });

  // A first connection starts clean: an import that was finishing as the member
  // disconnected can leave the old banks' names behind.
  async function saveConnection(userId, id, tokens, isNew) {
    await connectionStore.upsertConnection(userId, id, tokens);
    if (isNew) {
      await healthStore.upsertHealth(userId, id, {
        status: 'unknown', consecutiveFailures: 0, lastError: null, replaceConsent: true,
        details: { banks: [], ended: [], reminded: {}, revoked_by_user: false, consent_ended: false },
      });
    }
  }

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
        // A member adding a second bank keeps the same provider user.
        endUserId: await connectionStore.getProviderUserId(req.session.userId, id) || undefined,
        // The bank whose permission to extend. Only compared with the banks this member shares.
        renewBank: typeof req.query.renew === 'string' ? req.query.renew.slice(0, 200) : undefined,
        isLinkedToAnotherMember: (endUserId) => connectionStore.isLinkedToAnotherUser(req.session.userId, id, endUserId),
      };
      const started = req.adapter.startConsent
        ? await req.adapter.startConsent(args)
        : { url: await req.adapter.getAuthorizationUrl(args) };
      // Saved before they leave, so a consent they give and then abandon can still be withdrawn.
      if (started.endUserId) await connectionStore.saveProviderUserId(req.session.userId, id, started.endUserId);
      req.session.bankfeed = {
        provider: id, state, endUserId: started.endUserId || null, at: Date.now(),
        // Only someone already connected has to bring a new consent. For anyone else, a live one is theirs to use.
        knownConsents: (await connectionStore.getConnectionMetadata(req.session.userId, id)) ? started.knownConsents || [] : [],
      };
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
        knownConsents: pending.knownConsents || [],
      });
      await saveConnection(userId, id, tokens, !await connectionStore.getConnectionMetadata(userId, id));
      await connectionStore.recordEvent?.(userId, id, 'connected', { scopes: tokens.scope || null });
      require('../lib/security-events').record(req, 'bank_connection_added', { userId });
      const { run } = await imports.enqueueImportRun(userId, {
        provider: id, requestKey: crypto.randomUUID(), jobType: registry.definition(id).jobType, startAfterNow: true,
      });
      wakeImports();
      await connectionStore.recordEvent?.(userId, id, 'sync_started', { importRunId: run.id });
      return res.redirect(result(id, 'connected'));
    } catch (error) {
      if (error.code === 'no_active_consent') return res.redirect(result(id, 'no_consent'));
      console.error('Bank feed callback error:', id, safeError(error));
      return res.redirect(result(id, 'error'));
    }
  });

  // What the Accounts screens need: whether this member can connect a bank, and
  // the connection they have. Never an error for members without access: they
  // get available: false and the app shows its "coming soon" wording.
  router.get('/api/v1/bank-feeds', requireSession('api'), async (req, res) => {
    const userId = req.session.userId;
    try {
      const user = await userStore.findUserById(userId);
      // The screens promise an end date with a reminder, and that disconnecting
      // stops the sharing, so a provider needs both before it is offered.
      const keepsPromises = (adapter) => !!adapter.listBanks && !!adapter.revokeConsent && adapter.withdrawsAtProvider !== false;
      const open = (id) => !!user && allowlisted(user.email) && enabled(id) && keepsPromises(adapterFor(id))
        && adapterFor(id).isConfigured() && tokenProtection.isConfigured();
      let connected = null;
      for (const id of providerIds) {
        const connection = await connectionStore.getConnectionMetadata(userId, id);
        if (connection) { connected = { id, connection }; break; }
      }
      // Someone already connected stays with that provider.
      const id = connected?.id || providerIds.find(open) || null;
      if (!connected) return res.json({ available: !!id, provider: id, connection: null });
      const store = storeFor(id);
      const [health, last, banks] = await Promise.all([
        healthStore.getHealth(userId, id), store.getLastImport(userId), store.listBanks(userId),
      ]);
      const importing = !!last && ['queued', 'running', 'retrying'].includes(last.status);
      const shared = health?.details?.banks || [];
      const expiryOf = (name) => shared.find((bank) => bank.name === name)?.expires_at || null;
      return res.json({
        available: open(id),
        provider: id,
        connection: {
          // reconnect: sharing has ended. importing: an import is on its way.
          // delayed: the last one failed. connected: all well.
          state: health?.status === 'reauthorization_required' && !importing ? 'reconnect'
            : importing ? 'importing' : health?.status === 'degraded' || last?.status === 'dead' ? 'delayed' : 'connected',
          connected_at: connected.connection.connected_at || null,
          updated_at: health?.last_success_at || null,
          banks: banks.map((bank) => ({ name: bank.name, accounts: Number(bank.accounts), expires_at: expiryOf(bank.name) })),
          ended: (health?.details?.ended || []).map((bank) => ({ name: bank.name, ended_at: bank.ended_at })),
        },
      });
    } catch (error) {
      console.error('Bank feed overview error:', safeError(error));
      return res.status(500).json({ error: 'We couldn’t load your bank connections.' });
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
      // Withdraw at the provider first. If that fails we keep the connection:
      // deleting it would lose the only handle to a consent that is still live.
      const providerUserId = await connectionStore.getProviderUserId(userId, id);
      if (providerUserId && req.adapter.revokeConsent) {
        try {
          await req.adapter.revokeConsent({ provider_user_id: providerUserId });
        } catch (error) {
          console.error('Bank feed consent withdrawal error:', id, safeError(error));
          return res.status(502).json({ error: "We couldn't disconnect your bank, so nothing has changed. Please try again." });
        }
      }
      // The permission is gone, so the data that came with it goes too.
      await storeFor(id).removeConnection(userId);
      if (existing) await connectionStore.recordEvent?.(userId, id, 'revoked', { details: { revoked_by_user: true } });
      if (existing) require('../lib/security-events').record(req, 'bank_connection_removed', { userId });
      await healthStore.upsertHealth?.(userId, id, {
        status: 'reauthorization_required', consecutiveFailures: 0, lastError: null, details: { revoked_by_user: true, banks: [], ended: [], reminded: {} },
      });
      return res.json({ ok: true, connected: false });
    } catch (error) {
      console.error('Bank feed disconnect error:', id, safeError(error));
      return res.status(500).json({ error: 'Could not disconnect.' });
    }
  });

  // The provider's own server calls this, so there is no session: the signature
  // over the raw body is the only proof of who sent it (server.js skips body
  // parsing for this path). A non-2xx answer makes the provider try again.
  router.post('/bank-feeds/:provider/webhook', flagOn, express.raw({ type: () => true, limit: '100kb' }), async (req, res) => {
    const id = req.providerId;
    const adapter = req.adapter;
    if (!adapter.verifyWebhook) return res.status(404).json({ error: 'Not found' });
    if (!adapter.webhookConfigured()) return res.status(503).json({ error: 'Webhook not configured' });
    // A provider that signs nothing has a secret `key` in its webhook address instead.
    if (!adapter.verifyWebhook(req.body, req.get(adapter.webhookSignatureHeader), req.query.key)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
    const event = adapter.parseWebhook(req.body);
    if (!event) return res.status(400).json({ error: 'Invalid webhook' });
    if (event.action === 'ignore') return res.json({ received: true });
    try {
      const userId = await connectionStore.findUserIdByProviderUser(id, event.endUserId);
      if (!userId) return res.json({ received: true });
      const connected = await connectionStore.getConnectionMetadata(userId, id);
      if (!connected && event.action === 'consent_ended') return res.json({ received: true });
      if (event.action === 'consent_ended' && !await adapter.hasActiveConsent({ provider_user_id: event.endUserId })) {
        const health = await healthStore.getHealth(userId, id);
        if (health?.status !== 'reauthorization_required') {
          await healthStore.upsertHealth(userId, id, {
            status: 'reauthorization_required', consecutiveFailures: 0, lastError: null, details: { consent_ended: true },
          });
          await connectionStore.recordEvent(userId, id, 'revoked', { details: { revoked_by_user: false } });
        }
        return res.json({ received: true });
      }
      const member = await userStore.findUserById(userId);
      if (!member || !allowlisted(member.email)) return res.json({ received: true });
      // An adapter that keeps its own records says when there is something to import.
      if (adapter.recordWebhook && !await adapter.recordWebhook(event, userId)) return res.json({ received: true });
      if (!connected) {
        // They approved sharing but never got back to the app (closed the tab, or
        // the consent was slow). Without a live consent this is a late event for
        // someone who has disconnected.
        let tokens;
        try {
          tokens = await adapter.exchangeAuthorizationCode({ endUserId: event.endUserId, retryDelaysMs: [] });
        } catch (error) {
          if (error.code === 'no_active_consent') return res.json({ received: true });
          throw error;
        }
        await saveConnection(userId, id, tokens, true);
        await connectionStore.recordEvent(userId, id, 'connected', { scopes: tokens.scope || null });
      }
      // The message id is the import's idempotency key, so a repeat delivery
      // does not start a second import.
      const requestKey = `webhook:${event.id}`;
      const { run } = await imports.enqueueImportRun(userId, {
        provider: id, requestKey, jobType: registry.definition(id).jobType,
      });
      wakeImports();
      // An import already under way may have read the old data. Ask for the
      // event again; a queued one will read the new data.
      if (run.request_key !== requestKey && run.status !== 'queued') {
        return res.status(503).set('Retry-After', '60').json({ error: 'Import in progress' });
      }
      return res.json({ received: true });
    } catch (error) {
      console.error('Bank feed webhook error:', id, safeError(error));
      return res.status(500).json({ error: 'Could not process webhook.' });
    }
  });

  return router;
}

module.exports = createRouter();
module.exports.createRouter = createRouter;
