'use strict';
// lib/app-store.js: what an Apple in-app purchase means for a membership.
// PURE. Covered by test/app-store.test.js.
//
// The member buys the same HelloMaal Membership in the iPhone app. Apple takes
// the payment, renews it and refunds it; we only learn about it from data that
// Apple signs (services/app-store.js checks the signature). Off unless
// APP_STORE_BILLING is exactly `on`.

const { MEMBERSHIP } = require('./membership');

const DEFAULT_BUNDLE_ID = 'com.hellomaal.app';
const PRODUCT_IDS = Object.freeze({
  month: 'com.hellomaal.app.membership.month',
  year: 'com.hellomaal.app.membership.year',
});
// Only these two are signed by the App Store. Xcode's own test purchases are
// signed by the developer's computer, so they must never count here.
const ENVIRONMENTS = Object.freeze(['Production', 'Sandbox']);

const isEnabled = (env = process.env) => String(env.APP_STORE_BILLING || '').trim() === 'on';
const bundleId = (env = process.env) => String(env.APP_STORE_BUNDLE_ID || '').trim() || DEFAULT_BUNDLE_ID;

/** The app's number in App Store Connect, or null until the app exists there. */
function appleId(env = process.env) {
  const n = Number(String(env.APP_STORE_APPLE_ID || '').trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const intervalOf = (productId) => Object.keys(PRODUCT_IDS).find((k) => PRODUCT_IDS[k] === productId) || null;

/** Milliseconds from Apple → Date, or null. */
function date(ms) {
  const n = Number(ms);
  return ms != null && Number.isFinite(n) && n > 0 ? new Date(n) : null;
}

/**
 * The row to save for a checked transaction (and its renewal details, when
 * Apple sent them), or null when it isn't one of our memberships.
 */
function rowFrom(transaction, renewal = null, signedAt = null) {
  const t = transaction || {};
  if (!intervalOf(t.productId) || t.type !== 'Auto-Renewable Subscription') return null;
  // Family Sharing is off for the membership: one member, one membership.
  if (t.inAppOwnershipType && t.inAppOwnershipType !== 'PURCHASED') return null;
  // The part of a subscription replaced by a change of plan. The new part has its own transaction.
  if (t.isUpgraded) return null;
  const row = {
    originalTransactionId: String(t.originalTransactionId || ''),
    transactionId: String(t.transactionId || ''),
    environment: t.environment,
    productId: t.productId,
    startedAt: date(t.originalPurchaseDate),
    purchasedAt: date(t.purchaseDate),
    expiresAt: date(t.expiresDate),
    revokedAt: date(t.revocationDate),
    signedAt: date(signedAt || t.signedDate),
    // Apple gives prices in thousandths of the currency.
    priceCents: Number.isFinite(Number(t.price)) && t.price != null ? Math.round(Number(t.price) / 10) : null,
    currency: t.currency ? String(t.currency).toLowerCase() : null,
    renewalKnown: false,
    autoRenews: null,
    renewsProductId: null,
    graceUntil: null,
  };
  if (!row.originalTransactionId || !row.transactionId || !row.purchasedAt || !row.expiresAt || !row.signedAt) return null;
  if (renewal && String(renewal.originalTransactionId) === row.originalTransactionId) {
    row.renewalKnown = true;
    row.autoRenews = Number(renewal.autoRenewStatus) === 1;
    row.renewsProductId = intervalOf(renewal.autoRenewProductId) ? renewal.autoRenewProductId : null;
    row.graceUntil = date(renewal.gracePeriodExpiresDate);
  }
  return row;
}

/** When a saved purchase stops giving access: the end of its paid time, or of Apple's grace period. */
function accessUntil(row) {
  if (!row || row.revokedAt) return null;
  return row.graceUntil && row.graceUntil > row.expiresAt ? row.graceUntil : row.expiresAt;
}

const isLive = (row, now = new Date()) => {
  const until = accessUntil(row);
  return !!until && until > now;
};

/** The purchase that gives access for longest, or null. */
function liveRow(rows, now = new Date()) {
  return (rows || []).filter((r) => isLive(r, now)).sort((a, b) => accessUntil(b) - accessUntil(a))[0] || null;
}

/** Whether what Apple charges is today's website price. A mismatch is logged, never refused: they paid. */
const isListPrice = (row) => row.currency !== MEMBERSHIP.currency || row.priceCents == null
  || row.priceCents === (intervalOf(row.productId) === 'month' ? MEMBERSHIP.monthCents : MEMBERSHIP.yearCents);

module.exports = {
  DEFAULT_BUNDLE_ID, PRODUCT_IDS, ENVIRONMENTS, isEnabled, bundleId, appleId, intervalOf,
  rowFrom, accessUntil, isLive, liveRow, isListPrice,
};
