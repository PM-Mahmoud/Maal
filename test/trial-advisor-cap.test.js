'use strict';
// Trials get 25 Ask HelloMaal messages a month (Mahmoud, 17 Dec 2026), so a
// throwaway inbox can't take the full member allowance. Deterministic.

const test = require('node:test');
const assert = require('node:assert/strict');
const membership = require('../lib/membership');
const planLimits = require('../lib/plan-limits');

const NOW = new Date('2026-12-17T10:00:00Z');
const activeTrial = { started_at: new Date('2026-12-15T00:00:00Z'), ends_at: new Date('2026-12-29T00:00:00Z') };
const endedTrial = { started_at: new Date('2026-11-01T00:00:00Z'), ends_at: new Date('2026-11-15T00:00:00Z') };

function withTrialEnv(value, fn) {
  const prev = process.env.TRIAL_ADVISOR_MESSAGES;
  if (value === undefined) delete process.env.TRIAL_ADVISOR_MESSAGES; else process.env.TRIAL_ADVISOR_MESSAGES = value;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.TRIAL_ADVISOR_MESSAGES; else process.env.TRIAL_ADVISOR_MESSAGES = prev;
  }
}

test('an active trial gets 25 advisor messages; other trial limits match membership', () => withTrialEnv(undefined, () => {
  const acc = membership.accessFor('free', activeTrial, NOW);
  assert.equal(acc.plan, 'member');
  assert.equal(planLimits.isTrialAccess(acc), true);
  assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), 25);
  assert.equal(planLimits.limitForAccess(acc, 'research_runs'), planLimits.PLAN_LIMITS.member.research_runs);
  assert.equal(planLimits.limitForAccess(acc, 'ai_files'), planLimits.PLAN_LIMITS.member.ai_files);
  assert.equal(planLimits.evaluate(acc.plan, 'advisor_messages', 24, 25).allowed, true);
  assert.equal(planLimits.evaluate(acc.plan, 'advisor_messages', 25, 25).allowed, false);
}));

test('paid members keep the full allowance', () => withTrialEnv(undefined, () => {
  const acc = membership.accessFor('member', null, NOW);
  assert.equal(planLimits.isTrialAccess(acc), false);
  assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), planLimits.PLAN_LIMITS.member.advisor_messages);
}));

test('an ended trial stays on the free allowance', () => withTrialEnv(undefined, () => {
  const acc = membership.accessFor('free', endedTrial, NOW);
  assert.equal(planLimits.isTrialAccess(acc), false);
  assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), planLimits.limitFor('free', 'advisor_messages'));
}));

test('TRIAL_ADVISOR_MESSAGES overrides the default, never above the member cap', () => {
  const acc = membership.accessFor('free', activeTrial, NOW);
  withTrialEnv('10', () => assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), 10));
  withTrialEnv('0', () => assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), 0));
  withTrialEnv('5000', () => assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), planLimits.PLAN_LIMITS.member.advisor_messages));
  withTrialEnv('nonsense', () => assert.equal(planLimits.limitForAccess(acc, 'advisor_messages'), 25));
});

test('the trial limit message invites joining and never states the number', () => {
  const msg = planLimits.upgradeMessage('member', 'advisor_messages', { trial: true });
  assert.match(msg, /free trial/);
  assert.match(msg, /Settings › Membership/);
  assert.doesNotMatch(msg, /25/);
  assert.doesNotMatch(planLimits.upgradeMessage('member', 'advisor_messages'), /trial/);
});
