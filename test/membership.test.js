'use strict';
// Deterministic tests for lib/membership.js — the price we charge and the
// 14-day trial rules. Financial calculations, so asserted in CENTS.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const m = require('../lib/membership');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

const DAY = m.DAY_MS;
const START = new Date('2026-11-15T00:00:00Z');

console.log('\nmembership price');

test('$14.99 a month or $149.90 a year, AUD, yearly by default', () => {
  assert.strictEqual(m.MEMBERSHIP.key, 'member');
  assert.strictEqual(m.MEMBERSHIP.monthCents, 1499);
  assert.strictEqual(m.MEMBERSHIP.yearCents, 14990);
  assert.strictEqual(m.MEMBERSHIP.currency, 'aud');
  assert.deepStrictEqual([...m.MEMBERSHIP.intervals], ['month', 'year']);
  assert.strictEqual(m.MEMBERSHIP.defaultInterval, 'year');
  assert.strictEqual(m.MEMBERSHIP.firstYearCents, undefined, 'no first-year price any more');
});

test('price per interval; unknown intervals fall back to yearly', () => {
  assert.strictEqual(m.priceCents('month'), 1499);
  assert.strictEqual(m.priceCents('year'), 14990);
  assert.strictEqual(m.normaliseInterval('MONTH'), 'month');
  for (const bad of [undefined, null, '', 'week', 'lifetime', 42]) assert.strictEqual(m.normaliseInterval(bad), 'year');
});

test('"2 months free" is exactly true: 12 × monthly − yearly = 2 × monthly', () => {
  assert.strictEqual(m.YEARLY_SAVING_CENTS, 2998);
  assert.strictEqual(m.YEARLY_SAVING_CENTS, 2 * m.MEMBERSHIP.monthCents);
  assert.strictEqual(m.YEARLY_FREE_MONTHS, 2);
});

test('old $49.99/yr members are still recognised', () => {
  assert.deepStrictEqual([...m.LEGACY_MEMBER_YEAR_CENTS], [4999]);
});

test('offer line shows both prices', () => {
  assert.strictEqual(m.offerLine(), '$14.99/month, or $149.90/year billed annually (2 months free). Cancel anytime.');
  assert.strictEqual(m.formatAud(1499), '$14.99');
  assert.strictEqual(m.formatAud(14990), '$149.90');
});

test('homepage copy matches the real prices (no drift)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'routes', 'index.tsx'), 'utf8');
  assert.ok(src.includes(m.formatAud(m.MEMBERSHIP.monthCents)), 'homepage missing monthly price');
  assert.ok(src.includes(m.formatAud(m.MEMBERSHIP.yearCents) + '/year'), 'homepage missing yearly price');
  assert.ok(src.includes(m.YEARLY_FREE_MONTHS + ' months free'), 'homepage missing yearly saving');
  assert.ok(!src.includes('$4.99') && !src.includes('$49.99'), 'homepage still shows the old price');
  assert.ok(src.includes(m.TRIAL_DAYS + '-day free trial'), 'homepage missing trial length');
});

console.log('\ntrial');

test('trial is 14 days from the start', () => {
  assert.strictEqual(m.TRIAL_DAYS, 14);
  assert.strictEqual(m.trialEndsAt(START).toISOString(), '2026-11-29T00:00:00.000Z');
  assert.strictEqual(m.trialEndsAt('garbage'), null);
});

test('days left rounds up and hits 0 exactly at the end', () => {
  const trial = { started_at: START, ends_at: m.trialEndsAt(START) };
  assert.deepStrictEqual(m.trialStatus(trial, START).daysLeft, 14);
  assert.strictEqual(m.trialStatus(trial, new Date(START.getTime() + 13 * DAY + 21 * 3600e3)).daysLeft, 1); // 3h left
  const atEnd = m.trialStatus(trial, m.trialEndsAt(START));
  assert.strictEqual(atEnd.active, false);
  assert.strictEqual(atEnd.daysLeft, 0);
});

test('no trial row or a broken row is never active', () => {
  assert.strictEqual(m.trialStatus(null, START).active, false);
  assert.strictEqual(m.trialStatus({ ends_at: 'nope' }, START).active, false);
});

console.log('\neffective plan / access');

test('trial gives member access; expired trial is free + paywalled', () => {
  const trial = { started_at: START, ends_at: m.trialEndsAt(START) };
  const during = m.accessFor('free', trial, new Date(START.getTime() + 5 * DAY));
  assert.strictEqual(during.plan, 'member');
  assert.strictEqual(during.paywalled, false);
  assert.strictEqual(during.trial.daysLeft, 9);
  const after = m.accessFor('free', trial, new Date(START.getTime() + 15 * DAY));
  assert.strictEqual(after.plan, 'free');
  assert.strictEqual(after.paywalled, true);
  assert.strictEqual(after.trial.active, false);
});

test('paid plans ignore the trial and are never paywalled (incl. legacy pro/max)', () => {
  const expired = { ends_at: new Date(START.getTime() - DAY) };
  for (const plan of ['member', 'pro', 'max', 'MEMBER']) {
    const a = m.accessFor(plan, expired, START);
    assert.strictEqual(a.plan, plan.toLowerCase());
    assert.strictEqual(a.paywalled, false);
    assert.strictEqual(a.trial, null);
  }
});

test('unknown stored plans are treated as unpaid', () => {
  assert.strictEqual(m.isPaidPlan('enterprise'), false);
  assert.strictEqual(m.effectivePlan('enterprise', null, START), 'free');
  assert.strictEqual(m.effectivePlan(null, null, START), 'free');
});

console.log('\npaywall exempt list');

test('exempt email matches case-insensitively in a comma/space list', () => {
  assert.strictEqual(m.isPaywallExempt('Founder@Example.com', 'a@b.co, founder@example.com'), true);
  assert.strictEqual(m.isPaywallExempt('founder@example.com', 'x@y.z  founder@example.com'), true);
});

test('non-listed, blank email, or blank list is never exempt', () => {
  assert.strictEqual(m.isPaywallExempt('someone@example.com', 'founder@example.com'), false);
  assert.strictEqual(m.isPaywallExempt('', 'founder@example.com'), false);
  assert.strictEqual(m.isPaywallExempt('founder@example.com', ''), false);
  assert.strictEqual(m.isPaywallExempt('founder@example.com', undefined), false);
});

test('exempt access is member access with no paywall', () => {
  const acc = m.accessFor(m.MEMBERSHIP.key, null, START);
  assert.strictEqual(acc.paid, true);
  assert.strictEqual(acc.paywalled, false);
  assert.strictEqual(acc.plan, 'member');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
