'use strict';

const crypto = require('crypto');
const storeDefault = require('../db/extensibility');
const { postWebhook } = require('../lib/webhook-http');
const {
  EVENTS, MAX_RULE_ACTION_BYTES, evaluateRule, signWebhook, validateEventType,
  decryptWebhookSecret, normaliseEvents, validateRuleInput, validateWebhookUrl,
} = require('../lib/extensibility');

const WEBHOOK_TIMEOUT_MS = 5000;
// Per account and event, including the envelope copied into each claimed run.
// Allow room beyond 10 × 4 KiB for dispatch metadata and the export envelope.
const MAX_RULE_PAYLOAD_BYTES_PER_EVENT = 48 * 1024;

// Outbound delivery budget. Independent of how many webhooks exist or how many
// publishEvent() calls overlap, at most MAX_GLOBAL_DELIVERIES native requests
// are in flight process-wide and at most MAX_USER_DELIVERIES per user. A user
// may queue at most MAX_USER_PENDING further deliveries; the rest are refused
// and recorded as failed deliveries with the reason, so they stay visible in
// the user's delivery log instead of vanishing.
const MAX_GLOBAL_DELIVERIES = 20;
const MAX_USER_DELIVERIES = 3;
const MAX_USER_PENDING = 30;

function createSemaphore(max) {
  let active = 0;
  const waiting = [];
  return {
    get pending() { return waiting.length; },
    acquire() {
      if (active < max) { active++; return Promise.resolve(); }
      return new Promise((resolve) => waiting.push(resolve));
    },
    release() {
      const next = waiting.shift();
      if (next) next(); else active--;
    },
  };
}

const DELIVERY_BUDGET_ERROR = 'Not sent: too many webhook deliveries were already queued for this account';
const DELIVERY_REFUSED = Symbol('delivery-refused');
const globalDeliveries = createSemaphore(MAX_GLOBAL_DELIVERIES);
const userDeliveries = new Map();

async function runWithinDeliveryBudget(userId, task) {
  const key = String(userId);
  let entry = userDeliveries.get(key);
  if (!entry) { entry = { semaphore: createSemaphore(MAX_USER_DELIVERIES), refs: 0 }; userDeliveries.set(key, entry); }
  if (entry.semaphore.pending >= MAX_USER_PENDING) {
    if (entry.refs === 0) userDeliveries.delete(key);
    return DELIVERY_REFUSED;
  }
  entry.refs++;
  try {
    await entry.semaphore.acquire();
    try {
      await globalDeliveries.acquire();
      try { return await task(); } finally { globalDeliveries.release(); }
    } finally { entry.semaphore.release(); }
  } finally {
    entry.refs--;
    if (entry.refs === 0) userDeliveries.delete(key);
  }
}

function eventEnvelope(eventType, data, now, eventId) {
  return {
    id: eventId,
    type: validateEventType(eventType),
    occurred_at: now().toISOString(),
    data: data && typeof data === 'object' ? data : {},
  };
}

function actionValue(action, key, fallback = '') {
  const value = action && action[key];
  return String(value == null ? fallback : value).trim();
}

function createExtensibilityService(dependencies = {}) {
  const store = dependencies.store || storeDefault;
  const fetchImpl = dependencies.fetch || postWebhook;
  const now = dependencies.now || (() => new Date());
  const nextEventId = dependencies.eventId || (() => crypto.randomUUID());

  async function deliverWebhook(userId, webhook, envelope) {
    const delivery = await store.createWebhookDelivery(userId, webhook.id, envelope.id, envelope);
    if (!delivery) return { status: 'skipped' };
    const body = JSON.stringify(envelope);
    const timestamp = Math.floor(now().getTime() / 1000).toString();
    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'Maal-Webhooks/1.0',
      'X-Maal-Event': envelope.type,
      'X-Maal-Delivery': envelope.id,
      'X-Maal-Timestamp': timestamp,
      'X-Maal-Signature': signWebhook(body, decryptWebhookSecret(webhook.secret_encrypted), timestamp),
    };
    try {
      if (typeof fetchImpl !== 'function') throw new Error('Webhook delivery is not configured');
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS) : null;
      let response;
      try {
        // redirect:'manual' prevents a webhook target from 3xx-redirecting delivery
        // to an internal host (SSRF) — a redirect is recorded as a failed delivery.
        response = await fetchImpl(webhook.url, { method: 'POST', headers, body, redirect: 'manual', signal: controller?.signal });
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      const responseText = typeof response.text === 'function' ? await response.text() : '';
      const result = {
        status: response.ok ? 'succeeded' : 'failed',
        attempts: 1,
        responseStatus: Number(response.status) || null,
        responseBody: responseText.slice(0, 500),
        deliveredAt: response.ok ? now() : null,
        error: response.ok ? null : `Webhook returned HTTP ${response.status}`,
      };
      await store.updateWebhookDelivery(delivery.id, userId, result);
      return { status: result.status, responseStatus: result.responseStatus };
    } catch (error) {
      await store.updateWebhookDelivery(delivery.id, userId, {
        status: 'failed', attempts: 1, error: String(error.message || error).slice(0, 500), deliveredAt: null,
      });
      return { status: 'failed', error: String(error.message || error).slice(0, 500) };
    }
  }

  // Over-budget delivery: write the delivery row (still idempotent per
  // webhook+event) and mark it failed with the reason, without sending.
  async function recordRefusedDelivery(userId, webhook, envelope) {
    const delivery = await store.createWebhookDelivery(userId, webhook.id, envelope.id, envelope);
    if (!delivery) return { status: 'skipped' };
    await store.updateWebhookDelivery(delivery.id, userId, {
      status: 'failed', attempts: 0, error: DELIVERY_BUDGET_ERROR, deliveredAt: null,
    });
    return { status: 'failed', error: DELIVERY_BUDGET_ERROR };
  }

  async function publishEvent(userId, eventType, data = {}, options = {}) {
    const envelope = eventEnvelope(eventType, data, now, options.eventId || nextEventId());
    const [rules, webhooks] = await Promise.all([
      store.listDispatchRules(userId, envelope.type),
      store.listActiveWebhooks(userId, envelope.type),
    ]);
    let rulesTriggered = 0;
    let rulesSkipped = 0;
    let bytesRemaining = MAX_RULE_PAYLOAD_BYTES_PER_EVENT;
    const runBytes = Buffer.byteLength(JSON.stringify(envelope));
    for (const rule of rules) {
      if (!evaluateRule(rule, envelope)) continue;
      const action = rule.action || {};
      // Saved rules may predate the action limit. Check before writing a run.
      if (Buffer.byteLength(JSON.stringify(action)) > MAX_RULE_ACTION_BYTES) { rulesSkipped++; continue; }
      let notification;
      let payloadBytes = runBytes;
      if (rule.action_type === 'notification') {
        const type = actionValue(action, 'type', 'automation');
        const title = actionValue(action, 'title', rule.name);
        const body = actionValue(action, 'body', '');
        const data = { ...(action.data && typeof action.data === 'object' ? action.data : {}),
          event_id: envelope.id, event_type: envelope.type };
        payloadBytes += Buffer.byteLength(type) + Buffer.byteLength(title) + Buffer.byteLength(body)
          + Buffer.byteLength(JSON.stringify(data));
        notification = [type, title, body, data];
      }
      if (payloadBytes > bytesRemaining) { rulesSkipped++; continue; }
      // A duplicate still makes a database round trip with the run payload.
      bytesRemaining -= payloadBytes;
      const claimed = await store.createRuleRun(userId, rule.id, envelope.id, envelope);
      if (!claimed) { rulesSkipped++; continue; }
      if (notification) await store.createNotification(userId, ...notification);
      await store.recordActivity({
        actorUserId: userId, subjectUserId: userId, action: 'automation.rule_triggered',
        resourceType: 'automation_rule', resourceId: rule.id,
        metadata: { event_id: envelope.id, event_type: envelope.type },
      });
      rulesTriggered++;
    }
    const webhookResults = await Promise.all(
      webhooks.map(async (webhook) => {
        const result = await runWithinDeliveryBudget(userId, () => deliverWebhook(userId, webhook, envelope));
        return result === DELIVERY_REFUSED ? recordRefusedDelivery(userId, webhook, envelope) : result;
      }),
    );
    await store.recordActivity({
      actorUserId: userId, subjectUserId: userId, action: 'event.published', resourceType: 'event', resourceId: envelope.id,
      metadata: { event_type: envelope.type, rules_triggered: rulesTriggered, webhooks: webhookResults.length },
    });
    return {
      eventId: envelope.id,
      eventType: envelope.type,
      rulesEvaluated: rules.length,
      rulesTriggered,
      rulesSkipped,
      webhooksSucceeded: webhookResults.filter((result) => result.status === 'succeeded').length,
      webhooksFailed: webhookResults.filter((result) => result.status === 'failed').length,
      webhooksSkipped: webhookResults.filter((result) => result.status === 'skipped').length,
    };
  }

  async function notify(userId, notification, options = {}) {
    const row = await store.createNotification(
      userId, notification.type || 'system', notification.title, notification.body || null, notification.data || {},
    );
    if (options.emit !== false) {
      await publishEvent(userId, 'notification.created', { notification_id: row.id, type: notification.type || 'system' }, { eventId: options.eventId });
    }
    return row;
  }

  return {
    publishEvent, notify,
    deliverWebhook,
    validateEventType,
    validateRuleInput,
    validateWebhookUrl,
    normaliseEvents,
    events: EVENTS,
  };
}

function extractBearerToken(req) {
  const value = String(req.get?.('authorization') || req.headers?.authorization || '');
  return value.startsWith('Bearer ') ? value.slice(7).trim() : null;
}

async function resolvePrincipal(req, store = storeDefault) {
  if (req.session?.userId) return { userId: req.session.userId, kind: 'session', scopes: null };
  const bearer = extractBearerToken(req);
  if (!bearer) return null;
  // attachTokenPrincipal (lib/rate-limiters.js) may already have resolved it.
  if (store === storeDefault && Object.prototype.hasOwnProperty.call(req, 'tokenPrincipal')) return req.tokenPrincipal;
  const token = await store.authenticateToken(bearer);
  return token ? { userId: token.user_id, kind: 'token', scopes: token.scopes || [] } : null;
}

function principalHasScope(principal, scope) {
  return principal?.kind === 'session' || principal?.scopes?.includes(scope);
}

module.exports = { WEBHOOK_TIMEOUT_MS, createExtensibilityService, extractBearerToken, resolvePrincipal, principalHasScope };
