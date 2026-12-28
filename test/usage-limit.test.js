const { test } = require('node:test');
const assert = require('node:assert/strict');

test('usage-limit handling recognises the structured 402 and keeps its member-facing explanation', async () => {
  const { UsageLimitError, usageLimitError } = await import('../client/src/lib/usage-limit.mjs');
  const limit = usageLimitError(402, {
    code: 'usage_limit',
    error: 'You’ve used this month’s research reports. Your usage resets on the 1st.',
  });
  assert.ok(limit instanceof UsageLimitError);
  assert.match(limit.message, /usage resets on the 1st/);
  assert.equal(usageLimitError(402, { code: 'payment_failed' }), null);
  assert.equal(usageLimitError(500, { code: 'usage_limit' }), null);
  assert.equal(usageLimitError(402, null), null);
  assert.equal(usageLimitError(402, { code: 'usage_limit', error: {} }).message, 'You’ve reached your plan’s usage limit.');
});

test('only the chat’s own limit locks the chat', async () => {
  const { isChatLimit } = await import('../client/src/lib/usage-limit.mjs');
  const refused = (extra) => isChatLimit(402, { code: 'usage_limit', ...extra });
  assert.equal(refused({ feature: 'advisor_messages' }), true);
  assert.equal(refused({}), true, 'an older server that names no feature');
  assert.equal(refused({ feature: 'active_radars', trialEnded: true }), true, 'the trial has ended');
  assert.equal(refused({ feature: 'active_radars', trialEnded: false }), false);
  assert.equal(refused({ feature: 'research_runs' }), false);
  assert.equal(isChatLimit(500, { code: 'usage_limit' }), false);
  assert.equal(isChatLimit(402, null), false);
});
