'use strict';

const pool = require('./pool');
const { hashToken, createToken, normaliseScopes } = require('../lib/extensibility');

async function createNotification(userId, type, title, body, data = {}) {
  return (await pool.query(
    'INSERT INTO notifications(user_id,type,title,body,data) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [userId, type, title, body || null, JSON.stringify(data)],
  )).rows[0];
}

async function listNotifications(userId, limit = 50) {
  const bounded = Math.min(Math.max(Number(limit) || 50, 1), 100);
  return (await pool.query(
    'SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2', [userId, bounded],
  )).rows;
}

async function markNotificationsRead(userId, ids = []) {
  const safeIds = ids.map(Number).filter(Number.isSafeInteger);
  if (safeIds.length) {
    await pool.query('UPDATE notifications SET read_at=NOW() WHERE user_id=$1 AND id=ANY($2::bigint[])', [userId, safeIds]);
  }
}

async function recordActivity(event = {}) {
  if (!String(event.action || '').trim()) throw new Error('Activity action is required');
  return (await pool.query(
    `INSERT INTO activity_ledger(actor_user_id,subject_user_id,action,resource_type,resource_id,metadata,ip_address)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [event.actorUserId || null, event.subjectUserId || event.actorUserId || null, String(event.action).trim(),
      event.resourceType || null, event.resourceId == null ? null : String(event.resourceId), JSON.stringify(event.metadata || {}), event.ip || null],
  )).rows[0];
}

async function listActivity(userId, limit = 100) {
  const bounded = Math.min(Math.max(Number(limit) || 100, 1), 250);
  return (await pool.query(
    `SELECT id,actor_user_id,subject_user_id,action,resource_type,resource_id,metadata,ip_address,created_at
       FROM activity_ledger WHERE subject_user_id=$1 ORDER BY created_at DESC, id DESC LIMIT $2`, [userId, bounded],
  )).rows;
}

async function createApiToken(userId, name, scopes, expiresAt) {
  const token = createToken();
  const row = (await pool.query(
    `INSERT INTO api_tokens(user_id,name,token_hash,scopes,expires_at)
     VALUES($1,$2,$3,$4,$5) RETURNING id,name,scopes,expires_at,created_at`,
    [userId, String(name).trim(), token.hash, normaliseScopes(scopes), expiresAt || null],
  )).rows[0];
  return { ...row, token: token.token };
}

async function listApiTokens(userId) {
  return (await pool.query(
    `SELECT id,name,scopes,last_used_at,expires_at,revoked_at,created_at
       FROM api_tokens WHERE user_id=$1 ORDER BY created_at DESC`, [userId],
  )).rows;
}

async function revokeApiToken(userId, id) {
  return (await pool.query(
    'UPDATE api_tokens SET revoked_at=COALESCE(revoked_at,NOW()) WHERE id=$1 AND user_id=$2 RETURNING id,revoked_at', [id, userId],
  )).rows[0] || null;
}

async function authenticateToken(token) {
  const result = await pool.query(
    `SELECT * FROM api_tokens WHERE token_hash=$1 AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at>NOW())`, [hashToken(token)],
  );
  if (!result.rows[0]) return null;
  await pool.query('UPDATE api_tokens SET last_used_at=NOW() WHERE id=$1', [result.rows[0].id]);
  return result.rows[0];
}

// Match the account fan-out limit for webhooks. Inactive rules also use a slot.
const MAX_AUTOMATION_RULES = 10;

async function createRule(userId, input) {
  const client = await pool.connect();
  let row;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Take the lock in a separate statement so the insert sees the last creator's commit.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`automation-rules:${userId}`]);
    row = (await client.query(
      `INSERT INTO automation_rules(user_id,name,event_type,condition_path,condition,action_type,action,active)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8
        WHERE NOT EXISTS (SELECT 1 FROM automation_rules WHERE user_id=$1 LIMIT 1 OFFSET ($9::int - 1))
       RETURNING *`,
      [userId, input.name, input.eventType, input.conditionPath, JSON.stringify(input.condition), input.actionType,
        JSON.stringify(input.action), input.active !== false, MAX_AUTOMATION_RULES],
    )).rows[0];
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection already unusable */ }
    throw error;
  } finally {
    client.release();
  }
  if (!row) throw new Error(`You can have up to ${MAX_AUTOMATION_RULES} automation rules. Delete one to add another.`);
  return row;
}

async function listDispatchRules(userId, eventType) {
  // Existing accounts may already exceed the quota. Keep their rules editable
  // and use the same newest-first order as the management list for dispatch.
  return (await pool.query(
    `SELECT * FROM automation_rules WHERE user_id=$1 AND event_type=$2 AND active=TRUE
       ORDER BY created_at DESC, id DESC LIMIT $3`, [userId, eventType, MAX_AUTOMATION_RULES],
  )).rows;
}

async function listRules(userId, eventType) {
  const values = [userId];
  let filter = '';
  if (eventType) { values.push(eventType); filter = ' AND event_type=$2'; }
  return (await pool.query(`SELECT * FROM automation_rules WHERE user_id=$1${filter} ORDER BY created_at DESC, id DESC`, values)).rows;
}

async function updateRule(userId, id, input) {
  return (await pool.query(
    `UPDATE automation_rules SET name=$3,event_type=$4,condition_path=$5,condition=$6,action_type=$7,action=$8,active=$9
       WHERE user_id=$1 AND id=$2 RETURNING *`,
    [userId, id, input.name, input.eventType, input.conditionPath, JSON.stringify(input.condition), input.actionType, JSON.stringify(input.action), input.active !== false],
  )).rows[0] || null;
}

async function deleteRule(userId, id) {
  return (await pool.query('DELETE FROM automation_rules WHERE user_id=$1 AND id=$2 RETURNING id', [userId, id])).rows[0] || null;
}

async function createRuleRun(userId, ruleId, eventId, event) {
  return (await pool.query(
    `INSERT INTO automation_rule_runs(user_id,rule_id,event_id,event_type,event_payload,status)
     SELECT $1,id,$3,$4,$5,'triggered' FROM automation_rules WHERE id=$2 AND user_id=$1
     ON CONFLICT(rule_id,event_id) DO NOTHING RETURNING *`,
    [userId, ruleId, eventId, event.type, JSON.stringify(event)],
  )).rows[0] || null;
}

// HEL-234: each event fans out to every active webhook, so cap how many a
// user can register. The count check and insert are one statement.
const MAX_ACTIVE_WEBHOOKS = 10;

// A per-user transaction-scoped advisory lock serialises concurrent creations
// for the same user, so the count-then-insert below cannot overshoot the cap
// under READ COMMITTED (the same pattern as db/otp-lockout.js). It locks no
// table row.
async function createWebhook(userId, url, secret, events) {
  const client = await pool.connect();
  let row;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`webhooks:${userId}`]);
    row = (await client.query(
      `INSERT INTO webhooks(user_id,url,secret_encrypted,events)
         SELECT $1,$2,$3,$4
          WHERE (SELECT COUNT(*) FROM webhooks WHERE user_id=$1 AND active=TRUE) < $5
       RETURNING id,url,events,active,created_at`, [userId, url, secret, events, MAX_ACTIVE_WEBHOOKS],
    )).rows[0];
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection already unusable */ }
    throw error;
  } finally {
    client.release();
  }
  if (!row) throw new Error(`You can have up to ${MAX_ACTIVE_WEBHOOKS} active webhooks. Revoke one to add another.`);
  return row;
}

async function listWebhooks(userId) {
  return (await pool.query(
    'SELECT id,url,events,active,created_at FROM webhooks WHERE user_id=$1 ORDER BY created_at DESC', [userId],
  )).rows;
}

async function listActiveWebhooks(userId, eventType) {
  return (await pool.query(
    `SELECT id,url,secret_encrypted,events,active FROM webhooks
       WHERE user_id=$1 AND active=TRUE AND $2=ANY(events)
       ORDER BY id LIMIT $3`, [userId, eventType, MAX_ACTIVE_WEBHOOKS],
  )).rows;
}

async function revokeWebhook(userId, id) {
  return (await pool.query(
    'UPDATE webhooks SET active=FALSE WHERE user_id=$1 AND id=$2 AND active=TRUE RETURNING id,active', [userId, id],
  )).rows[0] || null;
}

async function createWebhookDelivery(userId, webhookId, eventId, event) {
  return (await pool.query(
    `INSERT INTO webhook_deliveries(user_id,webhook_id,event_id,event_type,payload)
     SELECT $1,id,$3,$4,$5 FROM webhooks WHERE id=$2 AND user_id=$1 AND active=TRUE
     ON CONFLICT(webhook_id,event_id) DO NOTHING RETURNING *`,
    [userId, webhookId, eventId, event.type, JSON.stringify(event)],
  )).rows[0] || null;
}

async function updateWebhookDelivery(id, userId, result) {
  return (await pool.query(
    `UPDATE webhook_deliveries SET status=$3,attempts=$4,response_status=$5,response_body=$6,delivered_at=$7,error=$8
       WHERE id=$1 AND user_id=$2 RETURNING *`,
    [id, userId, result.status, result.attempts ?? 1, result.responseStatus || null, result.responseBody || null, result.deliveredAt || null, result.error || null],
  )).rows[0];
}

module.exports = {
  createNotification, listNotifications, markNotificationsRead, recordActivity, listActivity,
  createApiToken, listApiTokens, revokeApiToken, authenticateToken,
  createRule, listRules, listDispatchRules, updateRule, deleteRule, createRuleRun,
  MAX_ACTIVE_WEBHOOKS, createWebhook, listWebhooks, listActiveWebhooks, revokeWebhook,
  createWebhookDelivery, updateWebhookDelivery,
};
