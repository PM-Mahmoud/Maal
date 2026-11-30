'use strict';
// db/estate.js — queries for the Estate planning tables (migration 1764600500000).
// Every query filters by user_id in the SQL itself (IDOR rule, CLAUDE.md). The one lookup
// without a session (provider webhook) finds a submission by its opaque reference and then
// updates it scoped by both id and user_id.

const pool = require('./pool');

const PLAN_COLUMNS = [
  'plan_tier', 'legal_name', 'preferred_name', 'phone', 'date_of_birth', 'relationship_status', 'state',
  'distribution_mode', 'trust_age', 'assets_confirmed_at', 'instructions_wanted', 'funeral_wishes', 'other_wishes',
  'documents_generated_at',
];
const ROLE_COLUMNS = { executor: 'is_executor', backup: 'is_backup_executor', guardian: 'is_guardian' };

const PLAN_SELECT = `user_id, plan_tier, legal_name, preferred_name, phone,
  to_char(date_of_birth, 'YYYY-MM-DD') AS date_of_birth, relationship_status, state, distribution_mode, trust_age,
  assets_confirmed_at, instructions_wanted, funeral_wishes, other_wishes, documents_generated_at, created_at, updated_at`;

async function getPlan(userId) {
  const { rows } = await pool.query(`SELECT ${PLAN_SELECT} FROM estate_plans WHERE user_id = $1`, [userId]);
  return rows[0] || null;
}

/** Creates the plan (or changes its tier). */
async function upsertPlanTier(userId, tier) {
  const { rows } = await pool.query(
    `INSERT INTO estate_plans (user_id, plan_tier) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET plan_tier = EXCLUDED.plan_tier, updated_at = NOW()
     RETURNING ${PLAN_SELECT}`,
    [userId, tier]
  );
  return rows[0];
}

/** Partial update of whitelisted plan columns. `documents_generated_at` does not bump updated_at. */
async function updatePlan(userId, fields, { touch = true } = {}) {
  const keys = Object.keys(fields).filter((k) => PLAN_COLUMNS.includes(k));
  if (!keys.length) return getPlan(userId);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  if (touch) sets.push('updated_at = NOW()');
  const { rows } = await pool.query(
    `UPDATE estate_plans SET ${sets.join(', ')} WHERE user_id = $1 RETURNING ${PLAN_SELECT}`,
    [userId, ...keys.map((k) => fields[k])]
  );
  return rows[0] || null;
}

async function touchPlan(userId, client = pool) {
  await client.query('UPDATE estate_plans SET updated_at = NOW() WHERE user_id = $1', [userId]);
}

async function listPeople(userId) {
  const { rows } = await pool.query(
    `SELECT id, name, is_executor, is_backup_executor, is_guardian, is_beneficiary, share_bps, position,
            email, phone, relationship
       FROM estate_people WHERE user_id = $1 ORDER BY position, id`,
    [userId]
  );
  return rows;
}

async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Upserts a person by name (case-insensitive) and returns their id. Contact info is kept.
async function upsertPerson(client, userId, name, position) {
  const { rows } = await client.query(
    `INSERT INTO estate_people (user_id, name, position) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()
     RETURNING id`,
    [userId, name, position]
  );
  return rows[0].id;
}

async function removeRoleless(client, userId) {
  await client.query(
    `DELETE FROM estate_people WHERE user_id = $1
       AND NOT (is_executor OR is_backup_executor OR is_guardian OR is_beneficiary)`,
    [userId]
  );
}

/** Replaces executors, backups and guardians in one transaction. */
async function setExecutors(userId, { executors, backups, guardians }) {
  return withTx(async (client) => {
    const lists = { executor: executors, backup: backups, guardian: guardians };
    await client.query(
      `UPDATE estate_people SET is_executor = FALSE, is_backup_executor = FALSE, is_guardian = FALSE, updated_at = NOW()
        WHERE user_id = $1`,
      [userId]
    );
    let pos = 0;
    for (const [role, names] of Object.entries(lists)) {
      for (const name of names) {
        const id = await upsertPerson(client, userId, name, pos++);
        await client.query(`UPDATE estate_people SET ${ROLE_COLUMNS[role]} = TRUE WHERE id = $1 AND user_id = $2`, [id, userId]);
      }
    }
    await removeRoleless(client, userId);
    await touchPlan(userId, client);
  });
}

/** Replaces beneficiaries and their shares (basis points) in one transaction. */
async function setBeneficiaries(userId, beneficiaries, mode) {
  return withTx(async (client) => {
    await client.query(
      'UPDATE estate_people SET is_beneficiary = FALSE, share_bps = NULL, updated_at = NOW() WHERE user_id = $1',
      [userId]
    );
    let pos = 100;
    for (const b of beneficiaries) {
      const id = await upsertPerson(client, userId, b.name, pos++);
      await client.query(
        'UPDATE estate_people SET is_beneficiary = TRUE, share_bps = $3 WHERE id = $1 AND user_id = $2',
        [id, userId, b.shareBps]
      );
    }
    await removeRoleless(client, userId);
    await client.query(
      'UPDATE estate_plans SET distribution_mode = $2, updated_at = NOW() WHERE user_id = $1',
      [userId, mode]
    );
  });
}

/** Contact details for one person. Returns the row, or null when it isn't this user's. */
async function updateContact(userId, personId, { email, phone, relationship }) {
  const { rows } = await pool.query(
    `UPDATE estate_people SET email = $3, phone = $4, relationship = $5, updated_at = NOW()
      WHERE id = $1 AND user_id = $2
      RETURNING id, name, is_executor, is_backup_executor, is_guardian, is_beneficiary, share_bps, position, email, phone, relationship`,
    [personId, userId, email, phone, relationship]
  );
  if (rows[0]) await touchPlan(userId);
  return rows[0] || null;
}

async function getSelections(userId) {
  const { rows } = await pool.query(
    'SELECT asset_key, included FROM estate_asset_selections WHERE user_id = $1',
    [userId]
  );
  return new Map(rows.map((r) => [r.asset_key, r.included]));
}

/** Saves the asset checklist and marks the assets step confirmed. */
async function setSelections(userId, entries) {
  return withTx(async (client) => {
    await client.query('DELETE FROM estate_asset_selections WHERE user_id = $1', [userId]);
    for (const [key, included] of entries) {
      await client.query(
        'INSERT INTO estate_asset_selections (user_id, asset_key, included) VALUES ($1, $2, $3)',
        [userId, key, included]
      );
    }
    await client.query(
      'UPDATE estate_plans SET assets_confirmed_at = NOW(), updated_at = NOW() WHERE user_id = $1',
      [userId]
    );
  });
}

async function listDocuments(userId) {
  const { rows } = await pool.query(
    `SELECT d.doc_key, d.vault_file_id, to_char(d.signed_on, 'YYYY-MM-DD') AS signed_on, d.witnessed,
            d.created_at, d.updated_at, v.filename, v.size_bytes
       FROM estate_documents d
       LEFT JOIN vault_files v ON v.id = d.vault_file_id AND v.user_id = d.user_id
      WHERE d.user_id = $1`,
    [userId]
  );
  return rows;
}

async function getDocument(userId, docKey) {
  const { rows } = await pool.query(
    'SELECT doc_key, vault_file_id FROM estate_documents WHERE user_id = $1 AND doc_key = $2',
    [userId, docKey]
  );
  return rows[0] || null;
}

/** Points a document slot at a Vault file; returns the previous vault_file_id (to delete). */
async function setDocument(userId, docKey, vaultFileId, { signedOn = null, witnessed = null } = {}) {
  const prev = await getDocument(userId, docKey);
  await pool.query(
    `INSERT INTO estate_documents (user_id, doc_key, vault_file_id, signed_on, witnessed)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, doc_key) DO UPDATE SET vault_file_id = EXCLUDED.vault_file_id,
       signed_on = EXCLUDED.signed_on, witnessed = EXCLUDED.witnessed, updated_at = NOW()`,
    [userId, docKey, vaultFileId, signedOn, witnessed]
  );
  return prev ? prev.vault_file_id : null;
}

async function deleteDocument(userId, docKey) {
  const { rows } = await pool.query(
    'DELETE FROM estate_documents WHERE user_id = $1 AND doc_key = $2 RETURNING vault_file_id',
    [userId, docKey]
  );
  return rows[0] ? rows[0].vault_file_id : null;
}

async function addConsent(userId, version, items) {
  const { rows } = await pool.query(
    'INSERT INTO estate_consents (user_id, consent_version, items) VALUES ($1, $2, $3) RETURNING id, consented_at',
    [userId, version, JSON.stringify(items)]
  );
  return rows[0];
}

const SUB_SELECT = 'id, reference_id, sandbox, status, note, submitted_at, status_updated_at, consent_id';

async function latestSubmission(userId) {
  const { rows } = await pool.query(
    `SELECT ${SUB_SELECT} FROM estate_submissions WHERE user_id = $1 ORDER BY submitted_at DESC, id DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function createSubmission(userId, { consentId, referenceId, sandbox, status }) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO estate_submissions (user_id, consent_id, reference_id, sandbox, status)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${SUB_SELECT}`,
      [userId, consentId, referenceId, sandbox, status]
    );
    await client.query(
      `INSERT INTO estate_submission_events (submission_id, user_id, status, source) VALUES ($1, $2, $3, 'submit')`,
      [rows[0].id, userId, status]
    );
    return rows[0];
  });
}

async function updateSubmissionStatus(userId, submissionId, status, note, source) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE estate_submissions SET status = $3, note = $4, status_updated_at = NOW()
        WHERE id = $1 AND user_id = $2 RETURNING ${SUB_SELECT}`,
      [submissionId, userId, status, note]
    );
    if (!rows[0]) return null;
    await client.query(
      'INSERT INTO estate_submission_events (submission_id, user_id, status, source) VALUES ($1, $2, $3, $4)',
      [submissionId, userId, status, source]
    );
    return rows[0];
  });
}

/** Webhook only: the reference is an opaque provider id; returns owner + status. */
async function findSubmissionByReference(referenceId) {
  const { rows } = await pool.query(
    'SELECT id, user_id, status FROM estate_submissions WHERE reference_id = $1',
    [referenceId]
  );
  return rows[0] || null;
}

async function listSubmissionEvents(userId, submissionId) {
  const { rows } = await pool.query(
    `SELECT status, source, created_at FROM estate_submission_events
      WHERE user_id = $1 AND submission_id = $2 ORDER BY created_at, id`,
    [userId, submissionId]
  );
  return rows;
}

module.exports = {
  getPlan, upsertPlanTier, updatePlan, touchPlan, listPeople, setExecutors, setBeneficiaries, updateContact,
  getSelections, setSelections, listDocuments, getDocument, setDocument, deleteDocument,
  addConsent, latestSubmission, createSubmission, updateSubmissionStatus, findSubmissionByReference, listSubmissionEvents,
};
