'use strict';

// Share trading accounts through SnapTrade. Off unless SNAPTRADE_ENABLED is
// 'true', and then only for emails in SNAPTRADE_TEST_EMAILS. Every query
// filters by the session user id.

const crypto = require('crypto');
const express = require('express');
const { safeError } = require('../lib/safe-log');
const { requireSameOriginIntent } = require('../lib/security-headers');
const { stateMatches } = require('../lib/bankfeed-shared');
const shareAccounts = require('../lib/share-accounts');

const { PROVIDER } = shareAccounts;
const STATE_TTL_MS = 30 * 60 * 1000;
// One member can hold this many broker connections. We pay for each member who connects.
const MAX_CONNECTIONS = 8;
// The first read can take SnapTrade several minutes, so it gets more tries than usual.
const FIRST_IMPORT_TRIES = 6;
const IMPORTING = ['queued', 'running', 'retrying'];

function publicBase() {
  return (process.env.BANKFEED_REDIRECT_BASE_URL || process.env.BASE_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
}
// Opens Add account on the step that says how it went (AddAccountDialog.tsx).
const result = (outcome) => `/app/accounts/connect?shares=${outcome}`;

function createRouter({
  adapter = require('../services/snaptrade'), store = require('../db/share-accounts'), connectionStore = require('../db/provider-connections'),
  userStore = require('../db/users'), imports = require('../db/import-runs'), healthStore = require('../db/connection-health'),
  tokenProtection = require('../services/provider-token-crypto'), wakeImports = require('../services/import-runner').wake,
  recordSecurityEvent = require('../lib/security-events').record,
} = {}) {
  const router = express.Router();
  const isReady = () => adapter.isConfigured() && tokenProtection.isConfigured();
  const flagOn = (_req, res, next) => (shareAccounts.isEnabled() ? next() : res.status(404).json({ error: 'Not found' }));
  const requireSession = (kind) => (req, res, next) => {
    if (req.session?.userId) return next();
    return kind === 'page' ? res.redirect('/login') : res.status(401).json({ error: 'Not authenticated' });
  };
  const canConnect = async (userId) => shareAccounts.isAllowlisted((await userStore.findUserById(userId))?.email);

  async function requireAllowlisted(req, res, next) {
    try {
      return await canConnect(req.session.userId) ? next() : res.status(403).json({ error: 'Not available for this account' });
    } catch (error) {
      console.error('Share accounts access check error:', safeError(error));
      return res.status(500).json({ error: 'Could not check access.' });
    }
  }

  /** What the member can pick. When SnapTrade can't be asked, the Accounts page still shows the brokers we know. */
  async function offered() {
    try {
      return shareAccounts.offeredBrokers(await adapter.listBrokers());
    } catch (error) {
      console.error('Share account broker list error:', safeError(error));
      return shareAccounts.offeredBrokers(null);
    }
  }

  /** The member's SnapTrade user, made now if they have none. Call inside the member lock. */
  async function memberConnection(userId) {
    const existing = await connectionStore.getConnection(userId, PROVIDER);
    if (existing) return existing;
    // An id left from an attempt that failed half-way may exist at SnapTrade without us having its secret.
    const abandoned = await connectionStore.getProviderUserId(userId, PROVIDER);
    if (abandoned) await adapter.revokeConsent({ provider_user_id: abandoned });
    // Random, so SnapTrade learns nothing about the member. Saved first, so it can always be deleted.
    const providerUserId = crypto.randomUUID();
    await connectionStore.saveProviderUserId(userId, PROVIDER, providerUserId);
    let secret;
    try {
      secret = await adapter.registerUser(providerUserId);
    } catch (error) {
      // A plain refusal means nobody was made. After a timeout or a fault of theirs we can't know, so the id stays.
      if (error.provider && !(error.status >= 500)) await connectionStore.forgetProviderUser(userId, PROVIDER);
      throw error;
    }
    await connectionStore.upsertConnection(userId, PROVIDER, { provider_user_id: providerUserId, access_token: secret, scope: 'read' });
    await healthStore.upsertHealth(userId, PROVIDER, {
      status: 'unknown', consecutiveFailures: 0, lastError: null, details: { brokers: [], left_out: 0, revoked_by_user: false },
    });
    return connectionStore.getConnection(userId, PROVIDER);
  }

  router.get('/share-accounts/connect', requireSameOriginIntent, flagOn, requireSession('page'), requireAllowlisted, async (req, res) => {
    const userId = req.session.userId;
    if (!isReady()) return res.redirect(result('unavailable'));
    try {
      const broker = shareAccounts.findOffered(shareAccounts.offeredBrokers(await adapter.listBrokers()), req.query.broker);
      // `understood` is set once the member has read the warning on a caution broker.
      if (!broker?.slug || (broker.caution && req.query.understood !== '1')) return res.redirect(result('unavailable'));
      const { slug } = broker;
      const outcome = await store.withMemberLock(userId, async () => {
        const connection = await memberConnection(userId);
        const links = await adapter.listConnections(connection);
        // A broker that has stopped sharing is mended, not added a second time.
        const stopped = links.find((link) => link.disabled === true && link.brokerage?.slug === slug);
        if (!stopped && links.length >= MAX_CONNECTIONS) return { to: result('limit') };
        const state = crypto.randomBytes(32).toString('base64url');
        const url = await adapter.startConnection(connection, {
          slug, reconnect: stopped?.id, returnUrl: `${publicBase()}/share-accounts/callback/${state}`,
        });
        return { to: url, state };
      });
      if (!outcome) return res.redirect(result('error')); // already connecting in another tab
      if (outcome.state) req.session.shareAccounts = { state: outcome.state, at: Date.now() };
      return res.redirect(outcome.to);
    } catch (error) {
      console.error('Share account connect error:', safeError(error));
      return res.redirect(result('error'));
    }
  });

  // The address only says how the trip went. What was connected is read from SnapTrade by the import.
  router.get('/share-accounts/callback/:state', flagOn, requireSession('page'), requireAllowlisted, async (req, res) => {
    const userId = req.session.userId;
    try {
      const pending = req.session.shareAccounts;
      const expected = !!pending && Date.now() - Number(pending.at) < STATE_TTL_MS && stateMatches(pending.state, req.params.state);
      if (expected) delete req.session.shareAccounts;
      // SnapTrade's guide promises ABANDONED when a member leaves, but its page sends no status at all.
      if (!req.query.status || req.query.status === 'ABANDONED') return res.redirect(result('cancelled'));
      if (req.query.status !== 'SUCCESS' || !await connectionStore.getConnectionMetadata(userId, PROVIDER)) return res.redirect(result('error'));
      if (expected) {
        await connectionStore.recordEvent(userId, PROVIDER, 'connected', { scopes: 'read' });
        recordSecurityEvent(req, 'share_account_added', { userId });
      }
      // Late, or from a second tab: SnapTrade may still hold a new connection, so
      // look, at most once an hour. An import only ever reads this member's own.
      const requestKey = expected ? crypto.randomUUID() : `return:${new Date().toISOString().slice(0, 13)}`;
      await imports.enqueueImportRun(userId, {
        provider: PROVIDER, requestKey, jobType: shareAccounts.definition(PROVIDER).jobType,
        startAfterNow: true, maxAttempts: FIRST_IMPORT_TRIES,
      });
      wakeImports();
      return res.redirect(result('connected'));
    } catch (error) {
      console.error('Share account callback error:', safeError(error));
      return res.redirect(result('error'));
    }
  });

  // What the Accounts screens need. Members without access get available: false,
  // and the app then says broker connections are coming.
  router.get('/api/v1/share-accounts', requireSession('api'), async (req, res) => {
    const userId = req.session.userId;
    try {
      const open = shareAccounts.isEnabled() && isReady() && await canConnect(userId);
      const choices = open ? await offered() : [];
      const brokers = choices.map(({ id, name, featured, caution }) => ({ id, name, featured, caution }));
      const available = brokers.length > 0;
      const none = { available, brokers, connection: null, duplicates: [] };
      if (!await connectionStore.getConnectionMetadata(userId, PROVIDER)) return res.json(none);
      const [health, last] = await Promise.all([healthStore.getHealth(userId, PROVIDER), store.getLastImport(userId)]);
      const connected = (health?.details?.brokers || []).map((broker) => ({
        id: shareAccounts.reconnectId(choices, broker),
        name: broker.name, accounts: Number(broker.accounts) || 0, stopped: broker.stopped === true,
      }));
      const importing = !!last && IMPORTING.includes(last.status);
      const failed = health?.status === 'degraded' || last?.status === 'dead';
      // They opened the broker's page once and never finished.
      if (!connected.length && !importing && !failed) return res.json(none);
      return res.json({
        available, brokers,
        connection: {
          state: importing ? 'importing' : failed ? 'delayed' : 'connected',
          updated_at: health?.last_success_at || null,
          brokers: connected,
          left_out: Number(health?.details?.left_out) || 0,
          other_accounts: Number(health?.details?.other_accounts) || 0,
        },
        duplicates: await store.listDuplicates(userId),
      });
    } catch (error) {
      console.error('Share accounts overview error:', safeError(error));
      return res.status(500).json({ error: 'We couldn’t load your share accounts.' });
    }
  });

  // Stays open when the switch is off, so a member can always remove their own connection.
  router.post('/api/v1/share-accounts/disconnect', requireSession('api'), async (req, res) => {
    const userId = req.session.userId;
    try {
      const done = await store.withMemberLock(userId, async () => {
        const providerUserId = await connectionStore.getProviderUserId(userId, PROVIDER);
        // SnapTrade first. If that fails we keep ours: it is the only handle to
        // the broker login SnapTrade still holds.
        if (providerUserId) {
          try {
            await adapter.revokeConsent({ provider_user_id: providerUserId });
          } catch (error) {
            console.error('Share account disconnect at the provider failed:', safeError(error));
            return { failed: true };
          }
        }
        const existing = await connectionStore.getConnectionMetadata(userId, PROVIDER);
        await store.removeConnection(userId);
        await healthStore.upsertHealth(userId, PROVIDER, {
          status: 'reauthorization_required', consecutiveFailures: 0, lastError: null, details: { revoked_by_user: true, brokers: [], left_out: 0 },
        });
        if (existing) {
          await connectionStore.recordEvent(userId, PROVIDER, 'revoked', { details: { revoked_by_user: true } });
          recordSecurityEvent(req, 'share_account_removed', { userId });
        }
        return { failed: false };
      });
      if (!done || done.failed) return res.status(done ? 502 : 409).json({ error: 'We couldn’t disconnect your share accounts, so nothing has changed. Please try again.' });
      return res.json({ ok: true, connected: false });
    } catch (error) {
      console.error('Share account disconnect error:', safeError(error));
      return res.status(500).json({ error: 'We couldn’t disconnect your share accounts. Please try again.' });
    }
  });

  return router;
}

module.exports = createRouter();
module.exports.createRouter = createRouter;
