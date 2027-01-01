'use strict';
// services/account-deletion.js
// Permanent account erasure, called from Settings → Delete account
// (POST /api/account/delete in routes/auth.js, after session + typed
// confirmation checks).
//
// The Postgres side is already engineered for erasure: every per-user table
// cascades from users(id) (immutability triggers explicitly allow the cascade,
// see migrations 1753900000000 / 1755500000000 and the DB contract in
// test/financial-integrity-db.test.js). This service adds what the bare
// `DELETE FROM users` used to miss:
//
//   1. Bank consents are withdrawn, and at the end the person's record at the
//      bank-feed provider is deleted, BEFORE the cascade drops the only handle
//      to them. If either fails we stop and keep the account.
//   2. Active Stripe subscriptions are cancelled. If that fails we stop
//      and delete nothing — erasing the account while billing carries on would
//      leave the person paying for an account they can no longer reach.
//   3. Vault files held in object storage (R2/S3) are removed BEFORE the
//      cascade (which only drops the vault_files rows). If any cannot be
//      removed we stop and delete nothing, so no document is orphaned.
//   4. Every other signed-in session for the user (other devices) is purged
//      from the session store, not just the current one.
//
// Dependencies are injected so test/account-deletion.test.js can prove the
// ordering and failure behaviour without a database, Stripe or a bucket.
// Nothing here logs user PII — only counts.

const { safeError } = require('../lib/safe-log');
const { listLiveSubscriptions, CANCELLABLE } = require('./stripe-subscriptions');
const { closeOpenSessions, isMissingCustomer } = require('./membership-checkout');

async function defaultDeps() {
  const pool = require('../db/pool');
  const storage = require('./storage');
  let stripe = null;
  if (process.env.STRIPE_SECRET_KEY) {
    try { stripe = require('stripe')(process.env.STRIPE_SECRET_KEY); } catch { stripe = null; }
  }
  const { revokeAllConsents, forgetMember } = require('./bankfeed-consents');
  return { pool, stripe, storage: storage.isConfigured() ? storage : null, revokeBankConsents: revokeAllConsents, forgetBankMember: forgetMember, leaveHouseholds: require('../db/collaboration').leaveAllHouseholds, appleMembership: (id) => require('./app-store').appStore().chargeablePurchase(id) };
}

/**
 * Erase a user's account. Returns a summary of what was cleaned up.
 * Fails closed, deleting nothing, when:
 *   - err.code = 'billing_cancel_failed': the user has a Stripe customer but
 *     Stripe is unavailable/unconfigured, or a subscription could not be cancelled;
 *   - err.code = 'storage_delete_failed': Vault files sit in object storage and
 *     object storage is unavailable or a file could not be removed;
 *   - err.code = 'app_store_membership': the member pays through Apple, which only
 *     they can cancel, and they haven't been told so yet (appStoreAcknowledged);
 *   - err.code = 'bank_consent_failed': a bank consent could not be withdrawn.
 * All are safe to retry (each step is idempotent).
 */
async function deleteAccount(userId, deps, { appStoreAcknowledged = false } = {}) {
  const { pool, stripe, storage, revokeBankConsents, forgetBankMember, leaveHouseholds, appleMembership, log = console } = deps || (await defaultDeps());
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid user id');

  // ── 1. Billing ────────────────────────────────────────────────────────────
  const { rows: userRows } = await pool.query(
    'SELECT stripe_customer_id FROM users WHERE id = $1', [id]
  );
  if (!userRows.length) return { deleted: false, reason: 'not_found' };
  const customerId = userRows[0].stripe_customer_id;

  if (appleMembership && !appStoreAcknowledged && await appleMembership(id)) {
    const err = new Error('An Apple membership is still running');
    err.code = 'app_store_membership';
    throw err;
  }

  // Bank consents go first: if this stops the deletion, the person still has
  // their membership and documents.
  if (revokeBankConsents) await revokeBankConsents(id);

  let subscriptionsCancelled = 0;
  if (customerId) {
    // Fail closed: with a Stripe customer on record we must be able to cancel,
    // otherwise the person keeps paying for an account they can no longer reach.
    if (!stripe) {
      log.error('[account-deletion] Stripe unavailable; account NOT deleted');
      const err = new Error('Billing is unavailable, so the subscription could not be checked');
      err.code = 'billing_cancel_failed';
      throw err;
    }
    try {
      // A Checkout page left open in another tab must not be payable afterwards.
      await closeOpenSessions(stripe, customerId);
      for (const sub of await listLiveSubscriptions(stripe, customerId)) {
        await stripe.subscriptions.cancel(sub.id);
        subscriptionsCancelled += 1;
      }
    } catch (e) {
      // A customer Stripe doesn't have can't be charged, so nothing is left to
      // cancel. Every other error still refuses the deletion.
      if (!isMissingCustomer(e)) {
        log.error('[account-deletion] Stripe cancellation failed; account NOT deleted:', safeError(e));
        const err = new Error('Could not cancel the subscription');
        err.code = 'billing_cancel_failed';
        throw err;
      }
    }
  }

  // ── 2. Remove Vault files from object storage BEFORE the cascade ───────────
  // Once the rows are gone the keys are unrecoverable and the documents
  // (statements, payslips — PII) would be orphaned in the bucket. So a bucket
  // failure refuses the deletion; the person retries and nothing is lost.
  const { rows: fileRows } = await pool.query(
    'SELECT storage_key FROM vault_files WHERE user_id = $1 AND storage_key IS NOT NULL', [id]
  );
  let filesRemoved = 0;
  if (fileRows.length) {
    if (!storage) {
      log.error(`[account-deletion] ${fileRows.length} stored file(s) but object storage is unavailable; account NOT deleted`);
      const err = new Error('Stored documents could not be removed');
      err.code = 'storage_delete_failed';
      throw err;
    }
    let failed = 0;
    for (const { storage_key: key } of fileRows) {
      try { await storage.deleteObject(key); filesRemoved += 1; } catch { failed += 1; }
    }
    if (failed) {
      log.error(`[account-deletion] ${failed} stored file(s) could not be removed; account NOT deleted`);
      const err = new Error('Stored documents could not be removed');
      err.code = 'storage_delete_failed';
      throw err;
    }
  }

  // ── 3. Delete the user (cascades to every per-user table) ─────────────────
  // Last, because a kept account needs its record at the provider to connect again.
  if (forgetBankMember) await forgetBankMember(id);
  // Hand any household on first, or the cascade would end it for everyone in it.
  if (leaveHouseholds) await leaveHouseholds(id);
  await pool.query('DELETE FROM users WHERE id = $1', [id]);

  // ── 4. Sign out every other device ────────────────────────────────────────
  let sessionsPurged = 0;
  try {
    const r = await pool.query(
      `DELETE FROM session WHERE sess->>'userId' = $1`, [String(id)]
    );
    sessionsPurged = r.rowCount || 0;
  } catch (e) {
    log.error('[account-deletion] session purge failed:', safeError(e));
  }

  return { deleted: true, subscriptionsCancelled, sessionsPurged, filesRemoved, filesFailed: 0 };
}

module.exports = { deleteAccount, CANCELLABLE };
