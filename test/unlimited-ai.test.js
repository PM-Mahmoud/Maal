'use strict';
// AI_UNLIMITED_EMAILS lifts the monthly Ask HelloMaal cap for named accounts
// and nothing else. Deterministic: paid plans never reach the trial lookup.

const test = require('node:test');
const assert = require('node:assert/strict');
const access = require('../services/access');
const planLimits = require('../lib/plan-limits');

process.env.AI_UNLIMITED_EMAILS = 'founder@example.com';
const listed = { id: 1, email: 'Founder@Example.com', plan: 'member' };
const other = { id: 2, email: 'someone@example.com', plan: 'member' };

test('a listed account has no monthly message cap', async () => {
  const limit = planLimits.limitForAccess(await access.forUser(listed), 'advisor_messages');
  assert.equal(limit, planLimits.UNLIMITED_ADVISOR_MESSAGES);
  assert.equal(planLimits.evaluate('member', 'advisor_messages', 5000, limit).allowed, true);
  assert.equal(planLimits.usagePercent('member', 'advisor_messages', 5000, limit), 0);
  assert.ok(Number.isInteger(limit) && limit <= 2 ** 31 - 1, 'fits a PostgreSQL INTEGER parameter');
});

test('its plan and other limits stay the same', async () => {
  const acc = await access.forUser(listed);
  assert.equal(acc.plan, 'member');
  assert.equal(planLimits.limitForAccess(acc, 'research_runs'), planLimits.PLAN_LIMITS.member.research_runs);
  assert.equal(planLimits.limitForAccess(acc, 'ai_files'), planLimits.PLAN_LIMITS.member.ai_files);
});

test('everyone else keeps the normal cap, also when the list is empty', async () => {
  const cap = planLimits.PLAN_LIMITS.member.advisor_messages;
  assert.equal(planLimits.limitForAccess(await access.forUser(other), 'advisor_messages'), cap);
  const prev = process.env.AI_UNLIMITED_EMAILS;
  delete process.env.AI_UNLIMITED_EMAILS;
  try {
    assert.equal(planLimits.limitForAccess(await access.forUser(listed), 'advisor_messages'), cap);
  } finally { process.env.AI_UNLIMITED_EMAILS = prev; }
});
