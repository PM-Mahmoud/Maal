/**
 * Migration: ai_usage_daily (HEL-300)
 *
 * AI token counts and their estimated cost, one row per Sydney day, feature,
 * role and model. Totals only: no member id, message text or request detail.
 * services/ai-usage.js writes it, and the daily spend cap reads it.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one new
 * table, no foreign keys). Nothing ALTERs users / linked_accounts /
 * transactions / session.
 */
module.exports = {
  name: 'ai_usage_daily',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ai_usage_daily (
        day             DATE NOT NULL,
        feature         TEXT NOT NULL,
        role            TEXT NOT NULL,
        model           TEXT NOT NULL,
        calls           INTEGER NOT NULL DEFAULT 0,
        uncounted_calls INTEGER NOT NULL DEFAULT 0,
        unpriced_calls  INTEGER NOT NULL DEFAULT 0,
        input_tokens    BIGINT NOT NULL DEFAULT 0,
        cached_tokens   BIGINT NOT NULL DEFAULT 0,
        output_tokens   BIGINT NOT NULL DEFAULT 0,
        cost_usd        NUMERIC(14,6) NOT NULL DEFAULT 0,
        PRIMARY KEY (day, feature, role, model)
      )
    `);
  },
};
