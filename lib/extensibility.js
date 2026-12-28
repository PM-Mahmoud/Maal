const crypto = require('crypto');
const { BlockList, isIP } = require('node:net');

const DEFAULT_SCOPES = Object.freeze(['read']);
const EVENTS = Object.freeze(['notification.created', 'data.updated', 'export.created', 'access.changed']);
const SCOPES = Object.freeze(['read', 'write', 'export', 'webhooks']);
const MAX_RULE_ACTION_BYTES = 4 * 1024;
const RULE_ACTIONS = Object.freeze(['notification']);
const CONDITION_OPERATORS = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'contains']);

function normaliseScopes(scopes) {
  const values = scopes === undefined ? DEFAULT_SCOPES : (Array.isArray(scopes) ? scopes.map(String) : []);
  const unique = [...new Set(values)];
  const unsupported = unique.filter((scope) => !SCOPES.includes(scope));
  if (unsupported.length) throw new Error(`Unsupported scope: ${unsupported[0]}`);
  return unique.length ? unique : [...DEFAULT_SCOPES];
}

function createToken() {
  const token = `maal_${crypto.randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function webhookSecretKey() {
  const source = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY
    || process.env.PROVIDER_TOKEN_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  return source ? crypto.createHash('sha256').update(String(source)).digest() : null;
}

function encryptWebhookSecret(secret) {
  const value = String(secret || '');
  const key = webhookSecretKey();
  if (!key) {
    if (process.env.NODE_ENV === 'production') throw new Error('Webhook secret encryption is not configured');
    return `plain:${value}`;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ciphertext.toString('base64url')}`;
}

function decryptWebhookSecret(value) {
  const encoded = String(value || '');
  if (encoded.startsWith('plain:')) return encoded.slice(6);
  if (!encoded.startsWith('v1:')) return encoded; // pre-Build 9 compatibility
  const [, ivEncoded, tagEncoded, ciphertextEncoded] = encoded.split(':');
  const key = webhookSecretKey();
  if (!key || !ivEncoded || !tagEncoded || !ciphertextEncoded) throw new Error('Webhook secret encryption is not configured');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivEncoded, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagEncoded, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextEncoded, 'base64url')), decipher.final()]).toString('utf8');
}

const WEBHOOK_TOLERANCE_SECONDS = 300;

// Every signature covers "<unix seconds>.<body>". The timestamp is required:
// signing a body on its own would let a body that starts with "<digits>." be
// replayed as a timestamped delivery, or the other way round.
function webhookTimestamp(timestamp) {
  const value = String(timestamp ?? '');
  if (!/^\d{1,12}$/.test(value)) throw new Error('Webhook timestamp must be whole Unix seconds');
  return value;
}

function signWebhook(payload, secret, timestamp) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return `sha256=${crypto.createHmac('sha256', secret).update(`${webhookTimestamp(timestamp)}.${raw}`).digest('hex')}`;
}

// Rejects a missing or malformed timestamp, and one more than five minutes
// from `now`, so a captured delivery cannot be replayed later.
function verifyWebhook(payload, signature, secret, timestamp, { now = Date.now(), toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS } = {}) {
  let expected;
  try { expected = signWebhook(payload, secret, timestamp); } catch { return false; }
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > toleranceSeconds) return false;
  const actual = String(signature || '');
  return actual.length === expected.length && crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function validateEventType(eventType) {
  const value = String(eventType || '');
  if (!EVENTS.includes(value)) throw new Error(`Unsupported event type: ${value || 'missing'}`);
  return value;
}

function normaliseEvents(events) {
  const values = Array.isArray(events) ? [...new Set(events.map(String))] : [];
  if (!values.length) throw new Error('At least one webhook event is required');
  values.forEach(validateEventType);
  return values;
}

function validateRuleInput(input = {}) {
  const name = String(input.name || '').trim();
  if (!name || name.length > 120) throw new Error('Rule name must be between 1 and 120 characters');
  const eventType = validateEventType(input.eventType);
  const conditionPath = String(input.conditionPath || '').trim();
  if (!conditionPath || !/^[A-Za-z0-9_.]+$/.test(conditionPath)) throw new Error('Rule condition path is invalid');
  const condition = input.condition && typeof input.condition === 'object' && !Array.isArray(input.condition)
    ? input.condition : {};
  if (!CONDITION_OPERATORS.includes(String(condition.operator || 'eq'))) throw new Error('Unsupported condition operator');
  if (!RULE_ACTIONS.includes(String(input.actionType || 'notification'))) throw new Error('Unsupported rule action');
  const action = input.action && typeof input.action === 'object' && !Array.isArray(input.action) ? input.action : {};
  const title = String(action.title || '').trim();
  if (!title || title.length > 160) throw new Error('Notification action title is required');
  if (Buffer.byteLength(JSON.stringify(action)) > MAX_RULE_ACTION_BYTES) {
    throw new Error(`Notification action must be at most ${MAX_RULE_ACTION_BYTES} bytes`);
  }
  return { name, eventType, conditionPath, condition, actionType: 'notification', action };
}

const nonPublicV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
]) nonPublicV4.addSubnet(network, prefix);
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const nonPublicV6 = new BlockList();
for (const [network, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) nonPublicV6.addSubnet(network, prefix, 'ipv6');

function isPublicWebhookAddress(address) {
  const family = isIP(address);
  if (family === 4) return !nonPublicV4.check(address);
  return family === 6 && globalV6.check(address, 'ipv6') && !nonPublicV6.check(address, 'ipv6');
}

function validateWebhookUrl(value) {
  const url = new URL(String(value || ''));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('Webhook URL must be an http(s) URL without credentials or fragments');
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')
    || (isIP(hostname) && !isPublicWebhookAddress(hostname))) {
    throw new Error('Webhook URL must not target a local host');
  }
  return url.toString();
}

function matchesCondition(value, condition) {
  if (!condition || typeof condition !== 'object') return false;
  switch (condition.operator || 'eq') {
    case 'eq': return value === condition.value;
    case 'neq': return value !== condition.value;
    case 'gt': return Number(value) > Number(condition.value);
    case 'gte': return Number(value) >= Number(condition.value);
    case 'lt': return Number(value) < Number(condition.value);
    case 'lte': return Number(value) <= Number(condition.value);
    case 'in': return Array.isArray(condition.value) && condition.value.includes(value);
    case 'contains': return String(value || '').toLowerCase().includes(String(condition.value || '').toLowerCase());
    default: return false;
  }
}

function evaluateRule(rule, event) {
  const path = String(rule.condition_path || rule.conditionPath || '').split('.').filter(Boolean);
  let value = event;
  for (const part of path) value = value == null ? undefined : value[part];
  return rule.active !== false && matchesCondition(value, rule.condition || {});
}

module.exports = {
  DEFAULT_SCOPES, EVENTS, SCOPES, RULE_ACTIONS, CONDITION_OPERATORS, MAX_RULE_ACTION_BYTES,
  normaliseScopes, createToken, hashToken, encryptWebhookSecret, decryptWebhookSecret, signWebhook, verifyWebhook,
  validateEventType, normaliseEvents, validateRuleInput, validateWebhookUrl, isPublicWebhookAddress,
  matchesCondition, evaluateRule,
};
