'use strict';
// Deterministic tests for lib/plan-limits.js — the usage-metering rules.
// These numbers are a product decision (specs/silvia-parity-tier1-2.md,
// decision 10): Free = 0 AI usage at launch, Max advisor soft cap = 1000.

const assert = require('assert');
const { PLAN_LIMITS, FREE_ADVISOR_MESSAGES_MAX, normalizePlan, periodKey, limitFor, evaluate, upgradeMessage, MONTHLY_FEATURES } = require('../lib/plan-limits');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

console.log('\nplan limits (product contract)');

test('Free tier = 0 AI usage everywhere by default (launch cost guardrail)', () => {
  withFreeEnv(undefined, () => {
    for (const f of Object.keys(PLAN_LIMITS.free)) {
      assert.strictEqual(PLAN_LIMITS.free[f], 0, 'free.' + f);
      assert.strictEqual(evaluate('free', f, 0).allowed, false, 'free.' + f + ' must be denied at 0 used');
    }
  });
});

test('Pro: 500 messages / 10 research / 10 radars / 10 files', () => {
  assert.strictEqual(PLAN_LIMITS.pro.advisor_messages, 500);
  assert.strictEqual(PLAN_LIMITS.pro.research_runs, 10);
  assert.strictEqual(PLAN_LIMITS.pro.active_radars, 10);
  assert.strictEqual(PLAN_LIMITS.pro.ai_files, 10);
});

test('Max advisor soft cap is exactly 1000', () => {
  assert.strictEqual(PLAN_LIMITS.max.advisor_messages, 1000);
  assert.strictEqual(evaluate('max', 'advisor_messages', 999).allowed, true);
  assert.strictEqual(evaluate('max', 'advisor_messages', 1000).allowed, false);
});

console.log('\nevaluate()');

test('boundary: allowed strictly below the limit, denied at it', () => {
  assert.strictEqual(evaluate('pro', 'research_runs', 9).allowed, true);
  assert.strictEqual(evaluate('pro', 'research_runs', 10).allowed, false);
  assert.strictEqual(evaluate('pro', 'research_runs', 9).remaining, 1);
  assert.strictEqual(evaluate('pro', 'research_runs', 10).remaining, 0);
});

test('unknown plan or feature is treated as free / zero (deny)', () => {
  assert.strictEqual(normalizePlan('enterprise'), 'free');
  assert.strictEqual(normalizePlan(null), 'free');
  assert.strictEqual(normalizePlan('PRO'), 'pro'); // case-insensitive
  assert.strictEqual(limitFor('pro', 'nonexistent_feature'), 0);
  assert.strictEqual(evaluate('bogus', 'advisor_messages', 0).allowed, false);
});

test('garbage `used` values never grant access', () => {
  assert.strictEqual(evaluate('free', 'advisor_messages', -5).allowed, false);
  assert.strictEqual(evaluate('free', 'advisor_messages', NaN).allowed, false);
  assert.strictEqual(evaluate('pro', 'advisor_messages', -5).used, 0); // clamped
});

console.log('\nperiodKey() — resets on the 1st');

test('period key is YYYY-MM and flips at the AUSTRALIAN month boundary', () => {
  // periodKey is pinned to Australia/Sydney, so assertions use explicit UTC
  // instants (…Z) rather than bare local strings, which would resolve against
  // whatever timezone the test runner happens to be in (UTC on CI, AEST here).
  // July is AEST (UTC+10), so Sydney midnight on 1 Aug = 31 Jul 14:00 UTC.
  assert.strictEqual(periodKey('2026-07-12T00:00:00Z'), '2026-07');
  assert.strictEqual(periodKey('2026-07-31T13:59:59Z'), '2026-07', 'still July in Sydney');
  assert.strictEqual(periodKey('2026-07-31T14:00:00Z'), '2026-08', 'just ticked over to August in Sydney');
  // Dec→Jan: AEDT (UTC+11) in summer, so Sydney midnight 1 Jan = 31 Dec 13:00 UTC.
  assert.strictEqual(periodKey('2026-12-31T12:59:59Z'), '2026-12');
  assert.strictEqual(periodKey('2026-12-31T13:00:00Z'), '2027-01');
});

test('usage in a new month starts from a different key (implicit reset)', () => {
  assert.notStrictEqual(periodKey('2026-07-31T13:00:00Z'), periodKey('2026-08-01T13:00:00Z'));
});

console.log('\nupgradeMessage()');

function withFreeEnv(value, fn) {
  const prev = process.env.FREE_ADVISOR_MESSAGES;
  if (value === undefined) delete process.env.FREE_ADVISOR_MESSAGES; else process.env.FREE_ADVISOR_MESSAGES = value;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.FREE_ADVISOR_MESSAGES; else process.env.FREE_ADVISOR_MESSAGES = prev;
  }
}

test('FREE_ADVISOR_MESSAGES unset/invalid keeps Free chat at 0', () => {
  for (const v of [undefined, '', '0', '-5', 'abc', 'NaN', '0.9']) {
    withFreeEnv(v, () => {
      assert.strictEqual(limitFor('free', 'advisor_messages'), 0, 'value ' + v);
      assert.strictEqual(evaluate('free', 'advisor_messages', 0).allowed, false, 'value ' + v);
    });
  }
});

test('FREE_ADVISOR_MESSAGES opens Free chat up to the allowance', () => {
  withFreeEnv('25', () => {
    assert.strictEqual(limitFor('free', 'advisor_messages'), 25);
    assert.strictEqual(evaluate('free', 'advisor_messages', 24).allowed, true);
    assert.strictEqual(evaluate('free', 'advisor_messages', 25).allowed, false);
    assert.strictEqual(limitFor('bogus-plan', 'advisor_messages'), 25); // unknown plan → free
  });
  withFreeEnv('7.8', () => assert.strictEqual(limitFor('free', 'advisor_messages'), 7));
});

test('FREE_ADVISOR_MESSAGES is capped and touches only advisor_messages', () => {
  withFreeEnv('999999', () => {
    assert.strictEqual(limitFor('free', 'advisor_messages'), FREE_ADVISOR_MESSAGES_MAX);
    for (const f of ['research_runs', 'active_radars', 'ai_files']) {
      assert.strictEqual(limitFor('free', f), 0, f + ' must stay Pro-only');
    }
    assert.strictEqual(limitFor('pro', 'advisor_messages'), 500);
    assert.strictEqual(limitFor('max', 'advisor_messages'), 1000);
  });
});

test('Free (trial ended) copy offers membership with both prices', () => {
  withFreeEnv('10', () => {
    const m = upgradeMessage('free', 'advisor_messages');
    assert.ok(m.includes('free Ask HelloMaal messages') && m.includes('$14.99/month') && m.includes('$149.90/year'), m);
    assert.ok(upgradeMessage('free', 'research_runs').includes('You need a membership to use research reports'));
  });
  withFreeEnv(undefined, () => {
    const m = upgradeMessage('free', 'advisor_messages');
    assert.ok(m.includes('You need a membership') && m.includes('$14.99/month') && m.includes('$149.90/year'), m);
  });
});

test('member: 100 Ask Maal messages, hard stop, and the number is never shown', () => {
  withFreeEnv(undefined, () => {
    assert.strictEqual(limitFor('member', 'advisor_messages'), 100);
    assert.strictEqual(evaluate('member', 'advisor_messages', 99).allowed, true);
    assert.strictEqual(evaluate('member', 'advisor_messages', 100).allowed, false);
    for (const f of ['advisor_messages', 'research_runs', 'active_radars', 'ai_files']) {
      // "the 1st" (reset day) is fine; no limit number may appear.
      assert.ok(!/\d/.test(upgradeMessage('member', f).replace('1st', '')), f + ' message must not contain a number');
    }
    assert.deepStrictEqual(
      ['research_runs', 'active_radars', 'ai_files'].map((f) => limitFor('member', f)),
      [10, 10, 10]
    );
  });
});

test('legacy plan messages explain the reset and never upsell Max (not sold)', () => {
  assert.ok(upgradeMessage('pro', 'research_runs').includes('resets on the 1st'));
  assert.ok(!upgradeMessage('pro', 'research_runs').includes('Max'));
  assert.ok(!upgradeMessage('max', 'advisor_messages').includes('Upgrade'));
});

test('active_radars (concurrent) message talks about pausing, not a monthly reset', () => {
  const msg = upgradeMessage('pro', 'active_radars');
  assert.ok(/pause|delete/i.test(msg), 'should tell user to free a slot');
  assert.ok(!msg.includes('resets on the 1st'), 'concurrent limit is not a monthly quota');
});

test('MONTHLY_FEATURES excludes the concurrent active_radars limit', () => {
  assert.ok(MONTHLY_FEATURES.includes('advisor_messages'));
  assert.ok(!MONTHLY_FEATURES.includes('active_radars'));
});

test('usagePercent: whole percent of the allowance, capped, never divides by zero', () => {
  const { usagePercent } = require('../lib/plan-limits');
  const cap = limitFor('member', 'advisor_messages');
  assert.strictEqual(usagePercent('member', 'advisor_messages', 0), 0);
  assert.strictEqual(usagePercent('member', 'advisor_messages', cap / 2), 50);
  assert.strictEqual(usagePercent('member', 'advisor_messages', cap * 3), 100);
  assert.strictEqual(usagePercent('member', 'advisor_messages', -5), 0);
  assert.strictEqual(usagePercent('member', 'unknown_feature', 0), 0);
  assert.strictEqual(usagePercent('member', 'unknown_feature', 2), 100);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
