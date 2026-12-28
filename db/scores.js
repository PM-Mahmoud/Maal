// db/scores.js
// Query functions for financial_scores table.

const { pool } = require('./auth');

async function getScoresByUserId(userId, limit = 10) {
  const result = await pool.query(
    `SELECT * FROM financial_scores
     WHERE user_id = $1
     ORDER BY calculated_at DESC
     LIMIT $2`,
    [userId, limit]
  );
  return result.rows;
}

// Pure: reduce financial_scores rows to the Maal Score history series, oldest
// first, for charting. Kept pure (no DB) so it's deterministically testable.
function shapeScoreHistory(rows, scoreType = 'maal_score') {
  return (rows || [])
    .filter((r) => r && r.score_type === scoreType && r.score_value != null)
    .map((r) => ({ value: Number(r.score_value), at: r.calculated_at }))
    .filter((p) => Number.isFinite(p.value))
    .reverse();
}

module.exports = { getScoresByUserId, shapeScoreHistory };