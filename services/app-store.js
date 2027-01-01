'use strict';
// services/app-store.js: memberships paid through Apple in the iPhone app.
//
// Two ways in, both carrying data Apple signed:
//   - the app sends the purchase straight after the member buys or restores;
//   - Apple's server tells us about renewals, refunds and endings.
// Neither is believed until Apple's signature, our app's id and the
// environment all check out. The saved state then decides users.plan, together
// with Stripe: a membership ends only when neither is paying for it.
//
// Rules: lib/app-store.js. Queries: db/app-store.js.

const { safeError } = require('../lib/safe-log');
const rules = require('../lib/app-store');
const membership = require('../lib/membership');
const appleRoots = require('../lib/apple-root-certificates');
const { LIVE_STATUSES } = require('../lib/subscription-state');

// An ended purchase we never heard about is cleared this long after it ended.
// Longer than Apple goes on repeating a message we failed to take.
const MISSED_ENDING_MS = 7 * membership.DAY_MS;

class AppStoreError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function readPayload(jws) {
  if (typeof jws !== 'string' || jws.length > 60000 || jws.split('.').length !== 3) throw new AppStoreError('invalid');
  try {
    return JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString('utf8')) || {};
  } catch { throw new AppStoreError('invalid'); }
}

function defaultStripe() {
  return process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
}

function createAppStore({
  db = require('../db/app-store'),
  pool = require('../db/pool'),
  closeOpenSessions = (...args) => require('./membership-checkout').closeOpenSessions(...args),
  getStripe = defaultStripe,
  listLiveSubscriptions = require('./stripe-subscriptions').listLiveSubscriptions,
  env = process.env,
  roots = appleRoots,
  onlineChecks = true,
  log = console,
} = {}) {
  const verifiers = new Map();

  // The environment is read before the signature is checked only to pick the
  // verifier, which then insists on that same environment.
  function verifierFor(environment) {
    if (!rules.ENVIRONMENTS.includes(environment)) throw new AppStoreError('invalid');
    const appleId = rules.appleId(env);
    if (environment === 'Production' && !appleId) throw new AppStoreError('invalid');
    if (!verifiers.has(environment)) {
      const { SignedDataVerifier } = require('@apple/app-store-server-library');
      verifiers.set(environment, new SignedDataVerifier(
        roots.certificates(), onlineChecks, environment, rules.bundleId(env), environment === 'Production' ? appleId : undefined
      ));
    }
    return verifiers.get(environment);
  }

  async function checked(environment, method, jws) {
    const { VerificationStatus } = require('@apple/app-store-server-library');
    try {
      return await verifierFor(environment)[method](jws);
    } catch (err) {
      if (err instanceof AppStoreError) throw err;
      // Apple's certificate check couldn't be reached: nothing is wrong with the purchase.
      if (err && err.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE) throw new AppStoreError('busy');
      throw new AppStoreError('invalid');
    }
  }

  // Sandbox purchases cost nothing, so they only count for the accounts named
  // in APP_STORE_SANDBOX_EMAILS (our testers and Apple's app reviewer).
  const mayUseSandbox = (email) => membership.isEmailListed(email, env.APP_STORE_SANDBOX_EMAILS);

  /** Whether this member can be offered a purchase in the app. */
  const availableTo = (email) => rules.isEnabled(env) && (!!rules.appleId(env) || mayUseSandbox(email));

  async function userRow(userId) {
    const { rows } = await pool.query('SELECT plan, email, stripe_customer_id FROM users WHERE id = $1', [userId]);
    return rows[0] || null;
  }

  // Works with the feature off, so nobody who paid is dropped.
  async function purchasesOf(userId) {
    try { return await db.listForUser(userId); }
    catch (err) {
      if (err && err.code === '42P01') return []; // the tables aren't there yet, so nobody has bought
      throw err;
    }
  }

  /** The Apple purchase paying for this member's access now, or null. */
  const livePurchase = async (userId) => rules.liveRow(await purchasesOf(userId));

  /** The Apple purchase that Apple may still charge for, with or without access now, or null. */
  async function chargeablePurchase(userId) {
    const rows = await purchasesOf(userId);
    return rules.liveRow(rows) || rows.find((r) => rules.mayStillCharge(r)) || null;
  }

  async function paysWithStripe(customerId) {
    if (!customerId) return false;
    const stripe = getStripe();
    if (!stripe) throw new Error('Stripe is unavailable, so the membership was left as it is');
    try {
      return (await listLiveSubscriptions(stripe, customerId)).some((s) => LIVE_STATUSES.includes(s.status));
    } catch (err) {
      if (require('./membership-checkout').isMissingCustomer(err)) return false;
      throw err;
    }
  }

  /** Make users.plan match what is being paid for. Pro and Max are never touched. `except`: see db settlePlan. */
  async function syncPlan(userId, except = null) {
    const user = await userRow(userId);
    if (!user) return 'gone';
    const live = rules.liveRow((await purchasesOf(userId)).filter((r) => r.originalTransactionId !== except));
    const paid = live || String(user.plan).toLowerCase() !== membership.MEMBERSHIP.key || await paysWithStripe(user.stripe_customer_id);
    const state = await db.settlePlan(userId, { ended: paid ? [] : [membership.MEMBERSHIP.key], except });
    if (state === 'active') await closeCheckout(user.stripe_customer_id);
    return state;
  }

  // A payment page left open on the website must not be payable as well. The
  // purchase already counts, so a fault here is only logged.
  async function closeCheckout(customerId) {
    const stripe = customerId && getStripe();
    if (!stripe) return;
    try { await closeOpenSessions(stripe, customerId); }
    catch (err) { log.error('[app-store] an open checkout page could not be closed:', safeError(err)); }
  }

  /** A Stripe membership ended. The member goes to free unless Apple is still being paid (true). */
  async function endStripePlan(userId) {
    try {
      return await db.settlePlan(userId, { ended: membership.PAID_PLANS }) === 'active';
    } catch (err) {
      if (!err || err.code !== '42P01') throw err;
      await require('../db/users').setUserPlan(userId, 'free');
      return false;
    }
  }

  function notePrice(row) {
    if (!rules.isListPrice(row)) log.warn(`[app-store] Apple charges a different price from the website for ${row.productId}`);
  }

  /**
   * A purchase sent by the app for the signed-in member: 'active' or 'ended'.
   * Throws AppStoreError: off, invalid, busy, other_account.
   */
  async function recordPurchase(userId, email, signedTransaction) {
    if (!availableTo(email)) throw new AppStoreError('off');
    const { environment } = readPayload(signedTransaction);
    if (environment === 'Sandbox' && !mayUseSandbox(email)) throw new AppStoreError('invalid');
    const transaction = await checked(environment, 'verifyAndDecodeTransaction', signedTransaction);
    const row = rules.rowFrom(transaction);
    if (!row) throw new AppStoreError('invalid');
    // Another member's purchase is refused, whoever's phone sent it. One whose
    // HelloMaal account was deleted can be picked up by a new account.
    const { owner, before } = await ownersOf(transaction);
    if (owner !== null && owner !== Number(userId)) throw new AppStoreError('other_account');
    notePrice(row);
    await handOver(before, userId, row);
    if (!(await db.save(userId, row)) && (await db.find(row.originalTransactionId))?.userId !== Number(userId)) {
      throw new AppStoreError('other_account'); // an old purchase, or saved for someone else a moment ago
    }
    return syncPlan(userId);
  }

  // The id sent with the purchase says whose it is. Without one that is still
  // in use, it stays with the member it was last saved for (`before.userId`).
  async function ownersOf(transaction) {
    const before = await db.find(String(transaction.originalTransactionId));
    return { owner: await db.userForToken(transaction.appAccountToken) ?? before?.userId ?? null, before };
  }

  // A newer purchase with the same Apple Account by another member: the last
  // one's membership is settled first, so a fault leaves everything to try again.
  async function handOver(before, userId, row) {
    if (before && before.userId !== Number(userId) && row.purchasedAt > before.purchasedAt) {
      await syncPlan(before.userId, row.originalTransactionId);
    }
  }

  /**
   * A message from Apple's server. Returns what was done, for the log.
   * Throws AppStoreError ('invalid', 'busy') or a database or Stripe error;
   * Apple sends the message again after anything but a 2xx.
   */
  async function handleNotification(signedPayload) {
    const outer = readPayload(signedPayload);
    const environment = [outer.data, outer.summary, outer.appData].find(Boolean)?.environment;
    const note = await checked(environment, 'verifyAndDecodeNotification', signedPayload);
    if (!note.data || !note.data.signedTransactionInfo) return 'nothing_to_do';
    const transaction = await checked(environment, 'verifyAndDecodeTransaction', note.data.signedTransactionInfo);
    const renewal = note.data.signedRenewalInfo
      ? await checked(environment, 'verifyAndDecodeRenewalInfo', note.data.signedRenewalInfo) : null;
    const row = rules.rowFrom(transaction, renewal, note.signedDate);
    if (!row) return 'not_a_membership';
    const { owner: userId, before } = await ownersOf(transaction);
    if (userId === null) return 'unknown_member'; // their account was deleted
    if (environment === 'Sandbox' && !mayUseSandbox((await userRow(userId))?.email)) return 'sandbox_ignored';
    notePrice(row);
    await handOver(before, userId, row);
    const saved = await db.save(userId, row);
    // Also after an older message: an earlier try may have saved it and then failed here.
    const state = await syncPlan(userId);
    return saved ? state : 'older_message';
  }

  /**
   * Daily: end memberships whose ending Apple never managed to tell us about,
   * and switch on any that were paid for but not switched on.
   */
  async function dailyCheck({ nowMs = Date.now() } = {}) {
    let members;
    try {
      members = [...await db.lapsedMembers(new Date(nowMs - MISSED_ENDING_MS)), ...await db.unpaidWithPurchase()];
    } catch (err) { if (err && err.code === '42P01') return { ended: 0, restored: 0, failed: 0 }; throw err; }
    const result = { ended: 0, restored: 0, failed: 0 };
    for (const userId of members) {
      try { result[await syncPlan(userId) === 'active' ? 'restored' : 'ended'] += 1; }
      catch (err) { result.failed += 1; log.error('[app-store] a membership could not be checked:', safeError(err)); }
    }
    return result;
  }

  /** What the app's plan page needs. `paid` is whether the member already has a membership. */
  async function offerFor(userId, email, paid) {
    const available = availableTo(email);
    const canBuy = available && !paid;
    return {
      available, canBuy,
      accountToken: canBuy ? await db.accountToken(userId) : null,
      productIds: available ? rules.PRODUCT_IDS : null,
    };
  }

  return { livePurchase, chargeablePurchase, endStripePlan, recordPurchase, handleNotification, dailyCheck, offerFor, availableTo };
}

let shared;
/** The one the server uses. */
const appStore = () => (shared ||= createAppStore());

module.exports = { createAppStore, appStore, AppStoreError };
