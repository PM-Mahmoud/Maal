'use strict';
// db/ai-usage.js: daily AI token totals (HEL-300). Totals only: no member id,
// message text or request detail is stored. Days are Sydney days.

const pool = require('./pool');

const TODAY = "(NOW() AT TIME ZONE 'Australia/Sydney')::date";

/** Add one call to today's totals. `estimated` = the provider gave no full count; `cost` null = no price. */
async function addCall({ feature, role, model, usage, estimated, cost }) {
  await pool.query(
    `INSERT INTO ai_usage_daily
       (day, feature, role, model, calls, uncounted_calls, unpriced_calls, input_tokens, cached_tokens, output_tokens, cost_usd)
     VALUES (${TODAY}, $1, $2, $3, 1, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (day, feature, role, model) DO UPDATE SET
       calls = ai_usage_daily.calls + 1,
       uncounted_calls = ai_usage_daily.uncounted_calls + EXCLUDED.uncounted_calls,
       unpriced_calls = ai_usage_daily.unpriced_calls + EXCLUDED.unpriced_calls,
       input_tokens = ai_usage_daily.input_tokens + EXCLUDED.input_tokens,
       cached_tokens = ai_usage_daily.cached_tokens + EXCLUDED.cached_tokens,
       output_tokens = ai_usage_daily.output_tokens + EXCLUDED.output_tokens,
       cost_usd = ai_usage_daily.cost_usd + EXCLUDED.cost_usd`,
    [feature, role, model, usage && !estimated ? 0 : 1, usage && cost === null ? 1 : 0,
      usage?.input || 0, usage?.cached || 0, usage?.output || 0, cost || 0]
  );
}

/** What a feature has cost today, in US dollars: { day, usd }. */
async function spentToday(feature) {
  const { rows } = await pool.query(
    `SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS day, COALESCE(SUM(cost_usd), 0)::float8 AS usd
       FROM ai_usage_daily WHERE day = ${TODAY} AND feature = $1`,
    [feature]
  );
  return { day: rows[0].day, usd: Number(rows[0].usd) };
}

module.exports = { addCall, spentToday };
