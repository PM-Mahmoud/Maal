// db/advisor-memory.js — synthesized cross-session advisor memory + the user's
// authored custom instructions. All queries scoped by user_id (IDOR rule).

const pool = require('./pool');
const { storable } = require('../lib/advisor-threads');
const { getProfileByUserId, upsertProfile } = require('./profiles');

// ─── Memory doc (inferred) ────────────────────────────────────────────────────

async function getMemory(userId) {
  const { rows } = await pool.query(
    `SELECT content, last_merged_at, updated_at FROM advisor_memory WHERE user_id = $1`,
    [userId]
  );
  return rows[0] || { content: '', last_merged_at: null, updated_at: null };
}

/** Returns the text as it was stored. */
async function saveMemory(userId, content) {
  const text = storable(String(content || '').slice(0, 6000));
  await pool.query(
    `INSERT INTO advisor_memory (user_id, content, last_merged_at, updated_at)
     VALUES ($1, $2, NOW(), NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET content = EXCLUDED.content, last_merged_at = NOW(), updated_at = NOW()`,
    [userId, text]
  );
  return text;
}

// Clearing leaves an EMPTY row rather than deleting it, so it bumps updated_at.
// That lets saveMergedMemory detect a clear that happened while a deferred merge
// was running (see below) instead of resurrecting the cleared memory.
async function clearMemory(userId) {
  await pool.query(
    `INSERT INTO advisor_memory (user_id, content, last_merged_at, updated_at)
     VALUES ($1, '', NULL, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET content = '', last_merged_at = NULL, updated_at = NOW()`,
    [userId]
  );
}

// Write a deferred merge result only if the memory row is exactly as it was when
// the merge began (compare-and-set on updated_at, ms precision to survive the JS
// Date round-trip). `expectedUpdatedAt` is the row's updated_at at read time, or
// null when there was no row. A clear, a manual edit or another merge in between
// changes updated_at, so the stale merge is dropped. Returns true if written.
async function saveMergedMemory(userId, content, expectedUpdatedAt) {
  const text = String(content || '').slice(0, 6000);
  if (!expectedUpdatedAt) {
    const r = await pool.query(
      `INSERT INTO advisor_memory (user_id, content, last_merged_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (user_id) DO NOTHING`,
      [userId, text]
    );
    return r.rowCount > 0;
  }
  const r = await pool.query(
    `UPDATE advisor_memory
        SET content = $2, last_merged_at = NOW(), updated_at = NOW()
      WHERE user_id = $1 AND date_trunc('milliseconds', updated_at) = $3::timestamptz`,
    [userId, text, new Date(expectedUpdatedAt)]
  );
  return r.rowCount > 0;
}

// ─── Custom instructions (authored) ───────────────────────────────────────────
// Stored in user_profiles.onboarding_data.custom_instructions so no new column
// is needed. Capped at 500 chars (matches the UI).

async function getCustomInstructions(userId) {
  const p = (await getProfileByUserId(userId)) || {};
  const od = (p.onboarding_data && typeof p.onboarding_data === 'object') ? p.onboarding_data : {};
  return String(od.custom_instructions || '');
}

async function setCustomInstructions(userId, text) {
  const current = (await getProfileByUserId(userId)) || {};
  const currentOd = (current.onboarding_data && typeof current.onboarding_data === 'object') ? current.onboarding_data : {};
  const value = storable(String(text || '').slice(0, 500));
  // Merge over the FULL current row (like patchProfile) so upsertProfile doesn't
  // reset the profile's other columns to defaults.
  const merged = { ...current, onboarding_data: { ...currentOd, custom_instructions: value } };
  await upsertProfile(userId, merged);
  return value;
}

module.exports = { getMemory, saveMemory, saveMergedMemory, clearMemory, getCustomInstructions, setCustomInstructions };
