// db/feedback.js
// In-app feedback submissions (Settings → sidebar "Share Feedback").

const { pool } = require('./auth');

async function addFeedback(userId, message, page) {
  await pool.query(
    `INSERT INTO feedback (user_id, message, page) VALUES ($1, $2, $3)`,
    [userId || null, message, page || null]
  );
}

// Recent submissions for the admin dashboard, newest first, with the submitter's
// email joined in. This is the ONLY read path for feedback — before it existed,
// anything submitted (including the whole pre-email-notification backlog) was
// only visible via a direct Postgres query.
// Coming-soon taps share the table, so they are left out here, before the limit.
async function getRecentFeedback(limit = 100, type = 'all') {
  const result = await pool.query(
    `SELECT f.id, f.message, f.page, f.created_at, u.email
     FROM feedback f
     LEFT JOIN users u ON u.id = f.user_id
     WHERE f.message NOT LIKE '[service-interest] %'
       AND ($2 = 'all' OR (COALESCE(f.page, '') LIKE 'support:%') = ($2 = 'support'))
     ORDER BY f.created_at DESC
     LIMIT $1`,
    [limit, type]
  );
  return result.rows;
}

// Services the user asked to hear about (Coming soon waitlists), newest tag
// rows only for this user. Keys come from `[service-interest] <key>` rows.
async function listServiceInterest(userId) {
  const result = await pool.query(
    `SELECT DISTINCT substring(message from 20) AS key
     FROM feedback
     WHERE user_id = $1 AND message LIKE '[service-interest] %'`,
    [userId]
  );
  return result.rows.map((r) => r.key).filter(Boolean).sort();
}

module.exports = { addFeedback, getRecentFeedback, listServiceInterest };
