'use strict';

const assert = require('assert');
const { EventEmitter } = require('node:events');
const { postWebhook } = require('../lib/webhook-http');
const {
  normaliseScopes, validateRuleInput, validateWebhookUrl, signWebhook,
  verifyWebhook, evaluateRule, encryptWebhookSecret, decryptWebhookSecret, MAX_RULE_ACTION_BYTES,
} = require('../lib/extensibility');
const { createExtensibilityService, resolvePrincipal, principalHasScope } = require('../services/extensibility');

assert.deepStrictEqual(normaliseScopes(undefined), ['read']);
assert.deepStrictEqual(normaliseScopes(['read', 'read', 'webhooks']), ['read', 'webhooks']);
assert.throws(() => normaliseScopes(['admin']), /Unsupported scope/);
assert.throws(() => validateWebhookUrl('javascript:alert(1)'), /http\(s\)/);
assert.throws(() => validateWebhookUrl('http://localhost/hook'), /local host/);
assert.throws(() => validateWebhookUrl('http://169.254.169.254/latest/meta-data'), /local host/);
assert.equal(validateWebhookUrl('https://hooks.example.test/maal'), 'https://hooks.example.test/maal');
assert.throws(() => validateWebhookUrl('http://[::1]/hook'), /local host/);
assert.equal(validateWebhookUrl('https://[2606:4700:4700::1111]/hook'), 'https://[2606:4700:4700::1111]/hook');
const priorWebhookKey = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = 'test-only-key';
const encryptedWebhookSecret = encryptWebhookSecret('webhook-secret');
assert.notEqual(encryptedWebhookSecret, 'webhook-secret');
assert.equal(decryptWebhookSecret(encryptedWebhookSecret), 'webhook-secret');
if (priorWebhookKey === undefined) delete process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
else process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = priorWebhookKey;

const rule = validateRuleInput({
  name: 'Large balance changed', eventType: 'data.updated', conditionPath: 'data.amount',
  condition: { operator: 'gte', value: 100 },
  actionType: 'notification', action: { title: 'Review balance', body: 'A balance changed.' },
});
assert.equal(evaluateRule(rule, { data: { amount: 100 } }), true);
assert.equal(evaluateRule(rule, { data: { amount: 99 } }), false);
assert.throws(() => validateRuleInput({ ...rule, action: {} }), /title is required/);
const boundaryAction = { title: 'Review', data: { note: '' } };
const availableBytes = MAX_RULE_ACTION_BYTES - Buffer.byteLength(JSON.stringify(boundaryAction));
boundaryAction.data.note = 'é'.repeat(Math.floor(availableBytes / 2)) + 'x'.repeat(availableBytes % 2);
assert.doesNotThrow(() => validateRuleInput({ ...rule, action: boundaryAction }));
assert.throws(() => validateRuleInput({
  ...rule, action: { ...boundaryAction, data: { note: boundaryAction.data.note + 'é' } },
}), /at most 4096 bytes/);


const signed = signWebhook('{"ok":true}', 'secret', '1700000000');
const at = (s) => ({ now: s * 1000 });
assert.equal(verifyWebhook('{"ok":true}', signed, 'secret', '1700000000', at(1700000000)), true);
assert.equal(verifyWebhook('{"ok":true}', signed, 'wrong', '1700000000', at(1700000000)), false);
// A timestamp is always required, so no signature is ambiguous.
assert.throws(() => signWebhook('{"ok":true}', 'secret'), /timestamp/);
assert.throws(() => signWebhook('{"ok":true}', 'secret', '17e8'), /timestamp/);
assert.equal(verifyWebhook('1700000000.{"ok":true}', signed, 'secret', undefined, at(1700000000)), false,
  'a timestamped signature cannot be replayed as an untimestamped one');
assert.equal(verifyWebhook('{"ok":true}', signed, 'secret', '1700000000', at(1700000000 + 300)), true, 'inside the window');
assert.equal(verifyWebhook('{"ok":true}', signed, 'secret', '1700000000', at(1700000000 + 301)), false, 'too old');
assert.equal(verifyWebhook('{"ok":true}', signed, 'secret', '1700000000', at(1700000000 - 301)), false, 'too far ahead');

(async () => {
  const endpoint = 'https://hooks.example.test/maal';
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' };
  const publicAnswer = { address: '93.184.216.34', family: 4 };
  let requested = 0;
  await assert.rejects(postWebhook(endpoint, options, {
    lookup: async () => [publicAnswer, { address: '127.0.0.1', family: 4 }],
    request: () => { requested++; },
  }), /must resolve to public addresses/);
  assert.equal(requested, 0);

  const response = await postWebhook(endpoint, options, {
    lookup: async () => [publicAnswer],
    request: (url, out, onResponse) => {
      requested++;
      assert.equal(url.hostname, 'hooks.example.test');
      out.lookup(url.hostname, { all: true }, (error, answers) => {
        assert.ifError(error);
        assert.deepEqual(answers, [publicAnswer]);
      });
      const req = new EventEmitter();
      req.end = (body) => {
        assert.equal(body, options.body);
        const res = new EventEmitter();
        res.statusCode = 302;
        onResponse(res);
        res.emit('end');
      };
      return req;
    },
  });
  assert.equal(response.status, 302);
  assert.equal(response.ok, false);
  assert.equal(requested, 1);

  assert.deepStrictEqual(await resolvePrincipal({ session: { userId: 42 } }, { authenticateToken: async () => null }), { userId: 42, kind: 'session', scopes: null });
  const tokenPrincipal = await resolvePrincipal({ headers: { authorization: 'Bearer maal_test' } }, { authenticateToken: async (token) => ({ user_id: 42, scopes: ['read', 'export'] , token }) });
  assert.equal(tokenPrincipal.userId, 42);
  assert.equal(principalHasScope(tokenPrincipal, 'export'), true);
  assert.equal(principalHasScope(tokenPrincipal, 'write'), false);

  const notifications = [];
  const deliveries = [];
  const claimedRuns = new Set();
  const store = {
    listDispatchRules: async () => [
      { id: 7, active: true, event_type: 'data.updated', condition_path: 'data.amount', condition: { operator: 'gte', value: 100 }, action_type: 'notification', action: { title: 'Large update', body: 'Review the update.' } },
    ],
    createNotification: async (...args) => { notifications.push(args); return { id: 11 }; },
    listActiveWebhooks: async () => [{ id: 5, url: 'https://hooks.example.test/maal', secret_encrypted: encryptWebhookSecret('hook-secret'), events: ['data.updated'], active: true }],
    createRuleRun: async (ruleId, eventId) => {
      const key = `${ruleId}:${eventId}`;
      if (claimedRuns.has(key)) return null;
      claimedRuns.add(key);
      return { id: 1 };
    },
    createWebhookDelivery: async (webhookId, eventId, event) => {
      const key = `${webhookId}:${eventId}`;
      if (deliveries.some((row) => row.key === key)) return null;
      const row = { id: deliveries.length + 1, key, webhookId, eventId, event };
      deliveries.push(row);
      return row;
    },
    updateWebhookDelivery: async (id, userId, result) => { Object.assign(deliveries.find((row) => row.id === id), { userId }, result); },
    recordActivity: async (event) => event,
  };
  const requests = [];
  const service = createExtensibilityService({ store, fetch: async (url, options) => {
    requests.push({ url, options });
    return { ok: true, status: 202, text: async () => 'accepted' };
  }, now: () => new Date('2026-08-27T00:00:00.000Z'), eventId: () => 'event-1' });

  const result = await service.publishEvent(42, 'data.updated', { amount: 125 });
  assert.equal(result.rulesTriggered, 1);
  assert.equal(result.webhooksSucceeded, 1);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0][0], 42);
  assert.equal(requests[0].options.headers['X-Maal-Event'], 'data.updated');
  assert.equal(requests[0].options.redirect, 'manual'); // SSRF: never follow a webhook redirect
  assert.equal(verifyWebhook(requests[0].options.body, requests[0].options.headers['X-Maal-Signature'], 'hook-secret', requests[0].options.headers['X-Maal-Timestamp'], { now: Date.parse('2026-08-27T00:00:00.000Z') }), true);

  const duplicate = await service.publishEvent(42, 'data.updated', { amount: 125 });
  assert.equal(duplicate.rulesTriggered, 0);
  assert.equal(duplicate.webhooksSkipped, 1);
  assert.equal(notifications.length, 1);
  assert.equal(requests.length, 1);

  // The run payload also consumes the event's byte budget, independently of
  // the individual action limit. Stop before writing an over-budget run.
  const claimedIds = [];
  const budgetService = createExtensibilityService({ store: {
    ...store,
    listDispatchRules: async () => [
      { ...rule, id: 1, action: { title: 'Legacy', body: 'é'.repeat(2048) } },
      ...[2, 3, 4].map(id => ({ ...rule, id })),
    ],
    listActiveWebhooks: async () => [],
    createRuleRun: async (_userId, id) => { claimedIds.push(id); return { id }; },
  } });
  const bounded = await budgetService.publishEvent(42, 'data.updated', { amount: 125, summary: 'x'.repeat(18 * 1024) });
  assert.deepEqual(claimedIds, [2, 3]);
  assert.equal(bounded.rulesTriggered, 2);
  assert.equal(bounded.rulesSkipped, 2);

  console.log('✓ extensibility validates scopes, rules and signatures and dispatches idempotent events');
})().catch((error) => { console.error(error); process.exit(1); });
