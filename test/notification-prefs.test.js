'use strict';
// test/notification-prefs.test.js — Settings › Notifications keys, defaults,
// bulk-save validation and the "email off wins" rule (lib/notification-prefs.js),
// plus the renewal reminder decision (lib/renewal-reminder.js). Pure.

const test = require('node:test');
const assert = require('node:assert');
const prefs = require('../lib/notification-prefs');
const rr = require('../lib/renewal-reminder');

test('defaults: email on, daily summary and renewal reminder off', () => {
  assert.deepStrictEqual(prefs.readPrefs(null), { email_enabled: true, daily_digest: false, renewal_reminder: false });
  assert.deepStrictEqual(prefs.readPrefs({ daily_digest: true, email_enabled: false, junk: 1 }), { email_enabled: false, daily_digest: true, renewal_reminder: false });
  assert.deepStrictEqual(prefs.readPrefs({ daily_digest: 'yes' }).daily_digest, false, 'non-booleans fall back to the default');
});

test('validatePatch keeps known boolean keys only', () => {
  assert.deepStrictEqual(prefs.validatePatch({ email_enabled: false, daily_digest: true }), { ok: true, prefs: { email_enabled: false, daily_digest: true } });
  assert.strictEqual(prefs.validatePatch({ sms: true }).ok, false);
  assert.strictEqual(prefs.validatePatch({ daily_digest: 1 }).ok, false);
  assert.strictEqual(prefs.validatePatch({}).ok, false);
  assert.strictEqual(prefs.validatePatch(null).ok, false);
  assert.strictEqual(prefs.validatePatch([true]).ok, false);
  assert.strictEqual(prefs.validatePatch({ radar_email: false }).ok, true, 'legacy key from an old tab is accepted');
});

test('wantsEmail: email off wins over every topic', () => {
  assert.strictEqual(prefs.wantsEmail({ daily_digest: true }, 'daily_digest'), true);
  assert.strictEqual(prefs.wantsEmail({ daily_digest: true, email_enabled: false }, 'daily_digest'), false);
  assert.strictEqual(prefs.wantsEmail({}, 'daily_digest'), false);
});

const day = 86400;
// 14 Nov 2027, 1am UTC (12pm Sydney)
const RENEWS = Date.UTC(2027, 10, 14, 1) / 1000;
const at = (daysBefore) => (RENEWS - daysBefore * day) * 1000;
const sub = (extra = {}) => ({ status: 'active', cancel_at_period_end: false, items: { data: [{ current_period_end: RENEWS }] }, ...extra });
const asked = { renewal_reminder: true };

test('daysUntil counts Sydney calendar days', () => {
  assert.strictEqual(rr.daysUntil(RENEWS, at(30)), 30);
  assert.strictEqual(rr.daysUntil(RENEWS, at(0)), 0);
  assert.strictEqual(rr.daysUntil(null, at(0)), null);
  // 11pm Sydney the night before is still "1 day" away
  assert.strictEqual(rr.daysUntil(RENEWS, Date.UTC(2027, 10, 13, 12) * 1), 1);
});

test('renewal reminder: sends 30 days out (and up to 2 days late), once', () => {
  assert.deepStrictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub(), nowMs: at(30) }), { send: true, periodEnd: RENEWS, days: 30, amountCents: null });
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub(), nowMs: at(28) }).send, true, 'missed runs still catch up');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub(), nowMs: at(31) }).send, false, 'too early');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub(), nowMs: at(27) }).send, false, 'window closed');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: { ...asked, renewal_reminder_sent_for: RENEWS }, sub: sub(), nowMs: at(29) }).reason, 'already_sent');
});

test('renewal reminder: yearly only, with the member\'s own price', () => {
  const priced = (amount, interval) => sub({ items: { data: [{ current_period_end: RENEWS, price: { unit_amount: amount, currency: 'aud', recurring: { interval } } }] } });
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: priced(1499, 'month'), nowMs: at(30) }).reason, 'monthly');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: priced(14990, 'year'), nowMs: at(30) }).amountCents, 14990);
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: priced(4999, 'year'), nowMs: at(30) }).amountCents, 4999, 'old members keep their price');
});

test('renewal reminder: never when not asked, email off, cancelling or not active', () => {
  assert.strictEqual(rr.shouldRemind({ savedPrefs: {}, sub: sub(), nowMs: at(30) }).reason, 'not_requested');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: { ...asked, email_enabled: false }, sub: sub(), nowMs: at(30) }).reason, 'email_off');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub({ cancel_at_period_end: true }), nowMs: at(30) }).reason, 'cancelling');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: sub({ status: 'past_due' }), nowMs: at(30) }).reason, 'no_active_subscription');
  assert.strictEqual(rr.shouldRemind({ savedPrefs: asked, sub: null, nowMs: at(30) }).reason, 'no_active_subscription');
});
