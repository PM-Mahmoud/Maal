'use strict';
// Numbers for the admin dashboards (routes/admin.js). Counts only: no query
// here returns a balance, a transaction, chat text or anyone's name or email.
//
// Every read runs in a READ ONLY transaction with a time limit, one after
// another on one connection, with a limit for the whole page too, so opening a
// dashboard cannot change data or starve the app of connections.
const pool = require('./pool');
const { safeError } = require('../lib/safe-log');
const { MONTHLY_FEATURES } = require('../lib/plan-limits');

const READ_LIMIT_MS = 5000;
const PAGE_LIMIT_MS = 15000;
const REUSE_MS = 15000;
const TODAY = "(NOW() AT TIME ZONE 'Australia/Sydney')::date";
const dayOf = (column) => `(${column} AT TIME ZONE 'Australia/Sydney')::date`;

// Midnight in Sydney at the start of an N-day period that ends today, so tiles
// and daily charts for the same period always agree.
const since = (days) => `((${TODAY} - (${days} - 1))::timestamp AT TIME ZONE 'Australia/Sydney')`;
const PERIOD = since('$1::int');

// queries: { name: [sql, params, pick] }. A tracker that fails comes back as
// null and the page shows the rest.
async function readAll(queries, db = pool) {
  const out = {};
  const client = await db.connect();
  const deadline = Date.now() + PAGE_LIMIT_MS;
  let broken = null;
  try {
    for (const [name, [sql, params = [], pick = (rows) => rows]] of Object.entries(queries)) {
      const left = Math.min(READ_LIMIT_MS, deadline - Date.now());
      if (broken || left <= 0) { out[name] = null; continue; }
      try {
        await client.query(`BEGIN READ ONLY; SET LOCAL statement_timeout = ${left}`);
        const { rows } = await client.query(sql, params);
        await client.query('COMMIT');
        out[name] = pick(rows);
      } catch (error) {
        console.error(`[admin-metrics] ${name} failed:`, safeError(error));
        out[name] = null;
        // A connection that cannot roll back is not reused.
        await client.query('ROLLBACK').catch((e) => { broken = e; });
      }
    }
  } finally {
    client.release(broken || undefined);
  }
  return out;
}

// Refreshing a page joins the read already running, or reuses one from the last
// few seconds. Tests pass their own `db` and are never served a shared result.
const recent = new Map();
function shared(name, read) {
  return (...args) => {
    if (args.length > read.length - 1 && args[read.length - 1]) return read(...args);
    const key = `${name}:${JSON.stringify(args)}`;
    const hit = recent.get(key);
    if (hit && Date.now() - hit.at < REUSE_MS) return hit.result;
    const result = read(...args);
    recent.set(key, { at: Date.now(), result });
    result.catch(() => recent.delete(key));
    return result;
  };
}

const first = (rows) => rows[0];

// One row per Sydney day, oldest first, with zeros for quiet days. `columns`
// and `from` are literals in this file, never request input.
function daily(days, { from, at, columns, where = 'TRUE' }) {
  return [`
    WITH days AS (SELECT generate_series(${TODAY} - ($1::int - 1), ${TODAY}, INTERVAL '1 day')::date AS day),
         hits AS (SELECT ${dayOf(at)} AS day, ${columns.map(([name, sql]) => `${sql} AS ${name}`).join(', ')}
                    FROM ${from}
                   WHERE ${at} >= ${PERIOD} AND ${where}
                   GROUP BY 1)
    SELECT to_char(days.day, 'YYYY-MM-DD') AS day, ${columns.map(([name]) => `COALESCE(hits.${name}, 0)::int AS ${name}`).join(', ')}
      FROM days LEFT JOIN hits USING (day) ORDER BY days.day`, [days]];
}

const PAID = "LOWER(COALESCE(u.plan, 'free')) IN ('member', 'pro', 'max')";
const PLAN_MIX = [`
  SELECT COUNT(*) FILTER (WHERE ${PAID})::int AS paid,
         COUNT(*) FILTER (WHERE NOT ${PAID} AND t.ends_at > NOW())::int AS trial,
         COUNT(*) FILTER (WHERE NOT ${PAID} AND t.ends_at <= NOW())::int AS ended,
         COUNT(*) FILTER (WHERE NOT ${PAID} AND t.user_id IS NULL)::int AS none,
         COUNT(*) FILTER (WHERE NOT ${PAID} AND t.ends_at > NOW() AND t.ends_at <= NOW() + INTERVAL '3 days')::int AS ending_soon,
         COUNT(*) FILTER (WHERE ${PAID} AND t.user_id IS NOT NULL)::int AS converted
    FROM users u LEFT JOIN user_trials t ON t.user_id = u.id`, [], first];

const SIGN_UPS = (days) => daily(days, { from: 'users', at: 'created_at', columns: [['n', 'COUNT(*)']] });
const SIGN_INS = (days) => daily(days, {
  from: 'security_events', at: 'created_at',
  where: "user_id IS NOT NULL AND event_type IN ('sign_in', 'sign_in_failed')",
  columns: [['ok', "COUNT(*) FILTER (WHERE outcome = 'success')"], ['failed', "COUNT(*) FILTER (WHERE outcome = 'failure')"]],
});

const OPEN_JOBS = [`
  SELECT COUNT(*) FILTER (WHERE status = 'queued')::int AS queued,
         COUNT(*) FILTER (WHERE status = 'running')::int AS running,
         COUNT(*) FILTER (WHERE status = 'succeeded' AND completed_at >= NOW() - INTERVAL '24 hours')::int AS succeeded,
         COUNT(*) FILTER (WHERE status = 'dead' AND completed_at >= NOW() - INTERVAL '24 hours')::int AS dead
    FROM background_jobs`, [], first];
const STRIPE_STUCK = [`
  SELECT COUNT(*)::int AS n FROM stripe_webhook_events
   WHERE processed_at IS NULL AND claimed_at < NOW() - INTERVAL '15 minutes'`, [], (rows) => rows[0].n];

const overview = (days, db) => readAll({
  members: [`
    SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE created_at >= ${PERIOD})::int AS recent,
           COUNT(*) FILTER (WHERE created_at >= ${since('2 * $1::int')}
                              AND created_at < ${PERIOD})::int AS previous,
           COUNT(*) FILTER (WHERE last_login_at >= NOW() - INTERVAL '7 days')::int AS signed_in_7d,
           COUNT(*) FILTER (WHERE locked_until > NOW())::int AS locked
      FROM users`, [days], first],
  plans: PLAN_MIX,
  signUps: SIGN_UPS(days),
  signIns: SIGN_INS(days),
  journey: [`
    SELECT COUNT(*)::int AS signed_up,
           COUNT(*) FILTER (WHERE u.email_verified)::int AS verified,
           COUNT(*) FILTER (WHERE p.completed_onboarding)::int AS onboarded,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM cash_accounts a WHERE a.user_id = u.id)
                               OR EXISTS (SELECT 1 FROM investments a WHERE a.user_id = u.id)
                               OR EXISTS (SELECT 1 FROM properties a WHERE a.user_id = u.id)
                               OR EXISTS (SELECT 1 FROM debts a WHERE a.user_id = u.id))::int AS added_money,
           COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM usage_counters c
                               WHERE c.user_id = u.id AND c.feature = 'advisor_messages' AND c.used > 0))::int AS asked,
           COUNT(*) FILTER (WHERE ${PAID})::int AS paid
      FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id`, [], first],
  attention: [`
    SELECT (SELECT COUNT(*)::int FROM operational_alerts WHERE status = 'open') AS alerts,
           (SELECT COUNT(*)::int FROM feedback WHERE page LIKE 'support:%' AND created_at >= NOW() - INTERVAL '7 days') AS support,
           (SELECT COUNT(*)::int FROM provider_connection_health h JOIN provider_connections c USING (user_id, provider)
                WHERE h.status IN ('degraded', 'expiring', 'reauthorization_required')) AS connections,
           (SELECT COUNT(*)::int FROM waitlist_emails WHERE status = 'pending' AND confirmed_at IS NOT NULL) AS waiting,
           (SELECT COUNT(*)::int FROM security_events WHERE event_type = 'admin_sign_in_failed' AND created_at >= NOW() - INTERVAL '7 days') AS admin_failures`,
    [], first],
  jobs: OPEN_JOBS,
  stripeStuck: STRIPE_STUCK,
}, db);

// Trials that set HelloMaal up in their first week: an account added and a
// budget set by day 7 of the trial. Set-up from before the trial row counts too,
// because that row is only written on the first access check. Trials younger than
// 7 days are left out: they still have time. Deleted rows no longer count.
const inFirstWeek = (table) =>
  `EXISTS (SELECT 1 FROM ${table} x WHERE x.user_id = t.user_id AND x.created_at < t.started_at + INTERVAL '7 days')`;
const FIRST_WEEK = `
  SELECT COUNT(*)::int AS trials,
         COUNT(*) FILTER (WHERE (${['cash_accounts', 'investments', 'properties', 'debts', 'super_accounts'].map(inFirstWeek).join(' OR ')})
                            AND ${inFirstWeek('budgets')})::int AS set_up
    FROM user_trials t WHERE t.started_at <= NOW() - INTERVAL '7 days'`;

const membership = (days, db) => readAll({
  plans: PLAN_MIX,
  trials: daily(days, { from: 'user_trials', at: 'started_at', columns: [['n', 'COUNT(*)']] }),
  ending: [`
    SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COUNT(u.id)::int AS n
      FROM generate_series(${TODAY}, ${TODAY} + 13, INTERVAL '1 day') AS d(day)
      LEFT JOIN user_trials t ON t.ends_at > NOW() AND ${dayOf('t.ends_at')} = d.day::date
      LEFT JOIN users u ON u.id = t.user_id AND NOT ${PAID}
     GROUP BY 1 ORDER BY 1`],
  firstWeek: [FIRST_WEEK, [], first],
  stripeEvents: [`
    SELECT event_type, COUNT(*)::int AS n, MAX(created_at) AS last_at
      FROM stripe_webhook_events WHERE created_at >= ${PERIOD}
     GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`, [days]],
  stripeStuck: STRIPE_STUCK,
  referrals: [`
    SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'paid')::int AS paid FROM referrals`, [], first],
}, db);

const ai = (days, { period, heavyUse }, db) => readAll({
  messages: daily(days, { from: 'advisor_messages', at: 'created_at', where: "role = 'user'", columns: [['n', 'COUNT(*)']] }),
  people: [`
    SELECT COUNT(DISTINCT s.user_id)::int AS n
      FROM advisor_messages m JOIN advisor_sessions s ON s.id = m.session_id
     WHERE m.role = 'user' AND m.created_at >= ${PERIOD}`, [days], (rows) => rows[0].n],
  ratings: [`
    SELECT COUNT(*) FILTER (WHERE rating = 'up')::int AS up, COUNT(*) FILTER (WHERE rating = 'down')::int AS down
      FROM advisor_message_feedback WHERE updated_at >= ${PERIOD}`, [days], first],
  usage: [`
    SELECT feature, SUM(used)::int AS used, COUNT(*) FILTER (WHERE used > 0)::int AS people
      FROM usage_counters WHERE period = $1 AND feature = ANY($2::text[]) GROUP BY 1`, [period, MONTHLY_FEATURES]],
  heavyUsers: [`
    SELECT COUNT(*)::int AS n FROM usage_counters
     WHERE period = $1 AND feature = 'advisor_messages' AND used >= $2`, [period, heavyUse], (rows) => rows[0].n],
}, db);

// How many members have at least one row for each feature.
const FEATURES = [
  ['Bank and cash accounts', 'cash_accounts'], ['Investments', 'investments'], ['Property', 'properties'],
  ['Debts', 'debts'], ['Transactions', 'transactions'], ['Goals', 'goals'], ['Budgets', 'budgets'],
  ['Bills and subscriptions', 'recurring_items'], ['Ask HelloMaal chats', 'advisor_sessions'], ['Vault files', 'vault_files'],
  ['Forecasts', 'forecast_scenarios'], ['Zakat', 'zakat_records'], ['Equity grants', 'equity_grants'],
  ['Wills', 'estate_wills'], ['Watchlist', 'market_watchlist'], ['Radars', 'radars'],
];
// Answers from the /welcome questions, counted per option. Their figures are never read here.
const WELCOME_GOALS = `
  SELECT g.id, COUNT(*)::int AS n
    FROM user_profiles p
   CROSS JOIN LATERAL jsonb_array_elements_text(
     CASE WHEN jsonb_typeof(p.onboarding_data->'goals') = 'array' THEN p.onboarding_data->'goals' ELSE '[]'::jsonb END) AS g(id)
   GROUP BY 1`;
const WELCOME_HEARD = `
  SELECT onboarding_data->>'heard_from' AS id, COUNT(*)::int AS n
    FROM user_profiles WHERE onboarding_data->>'heard_from' IS NOT NULL GROUP BY 1`;
const features = async (db) => {
  const read = await readAll({
    total: ['SELECT COUNT(*)::int AS n FROM users', [], (rows) => rows[0].n],
    goals: [WELCOME_GOALS],
    heardFrom: [WELCOME_HEARD],
    interest: [`
      SELECT substring(message from 20) AS key, COUNT(DISTINCT COALESCE(user_id, -id))::int AS n
        FROM feedback WHERE message LIKE '[service-interest] %' GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`],
    ...Object.fromEntries(FEATURES.map(([, table]) => [
      `t_${table}`,
      [`SELECT COUNT(*)::int AS n FROM users u WHERE EXISTS (SELECT 1 FROM ${table} x WHERE x.user_id = u.id)`, [], (rows) => rows[0].n],
    ])),
  }, db);
  return {
    total: read.total,
    interest: read.interest,
    goals: read.goals,
    heardFrom: read.heardFrom,
    adoption: FEATURES.map(([label, table]) => ({ label, n: read[`t_${table}`] })),
  };
};

const health = (db) => readAll({
  database: ['SELECT pg_database_size(current_database())::float8 AS bytes', [], (rows) => rows[0].bytes],
  alerts: [`
    SELECT severity, category, summary, first_seen_at, last_seen_at FROM operational_alerts WHERE status = 'open'
     ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, last_seen_at DESC LIMIT 50`],
  jobs: OPEN_JOBS,
  failedJobs: [`
    SELECT job_type, COUNT(*)::int AS n, MAX(completed_at) AS last_at FROM background_jobs
     WHERE status = 'dead' AND completed_at >= NOW() - INTERVAL '30 days' GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`],
  backup: ['SELECT status, started_at, completed_at FROM backup_verification_runs ORDER BY started_at DESC LIMIT 1', [], (rows) => rows[0] || {}],
  connections: [`
    SELECT c.provider, COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE h.status = 'healthy')::int AS healthy,
           COUNT(*) FILTER (WHERE h.status IN ('degraded', 'expiring', 'reauthorization_required'))::int AS attention
      FROM provider_connections c
      LEFT JOIN provider_connection_health h ON h.user_id = c.user_id AND h.provider = c.provider
     GROUP BY 1 ORDER BY total DESC, 1`],
}, db);

const security = (days, db) => readAll({
  signIns: SIGN_INS(days),
  accounts: [`
    SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE two_factor_enabled)::int AS two_factor,
           COUNT(*) FILTER (WHERE locked_until > NOW())::int AS locked,
           COUNT(*) FILTER (WHERE provider = 'google')::int AS google
      FROM users`, [], first],
  events: [`
    SELECT event_type, COUNT(*)::int AS n FROM security_events
     WHERE user_id IS NOT NULL AND created_at >= ${PERIOD}
     GROUP BY 1 ORDER BY n DESC, 1 LIMIT 20`, [days]],
}, db);

const waitlist = (days, db) => readAll({
  joined: daily(days, { from: 'waitlist_emails', at: 'created_at', columns: [['n', 'COUNT(*)']] }),
}, db);

// The members table: who they are and where they are up to. No financial data.
const MEMBER_FILTERS = {
  all: 'TRUE',
  paid: PAID,
  trial: `NOT ${PAID} AND t.ends_at > NOW()`,
  ended: `NOT ${PAID} AND t.ends_at <= NOW()`,
  unfinished: 'NOT COALESCE(p.completed_onboarding, FALSE)',
  locked: 'u.locked_until > NOW()',
};
const MEMBER_LIMIT = 1000;
async function listMembers(filter = 'all', db = pool) {
  const where = Object.hasOwn(MEMBER_FILTERS, filter) ? MEMBER_FILTERS[filter] : MEMBER_FILTERS.all;
  const { members } = await readAll({ members: [`
    SELECT u.id, u.email, u.name, u.provider, u.email_verified, u.two_factor_enabled, u.failed_attempts, u.locked_until,
           u.last_login_at, u.created_at, u.plan, t.started_at AS trial_started_at, t.ends_at AS trial_ends_at,
           COALESCE(p.completed_onboarding, FALSE) AS completed_onboarding
      FROM users u
      LEFT JOIN user_profiles p ON p.user_id = u.id
      LEFT JOIN user_trials t ON t.user_id = u.id
     WHERE ${where}
     ORDER BY u.created_at DESC LIMIT ${MEMBER_LIMIT}`] }, db);
  if (!members) throw new Error('The member list could not load');
  return members;
}

module.exports = {
  readAll, listMembers, MEMBER_FILTERS, MEMBER_LIMIT,
  overview: shared('overview', overview), membership: shared('membership', membership), ai: shared('ai', ai),
  features: shared('features', features), health: shared('health', health), security: shared('security', security),
  waitlist: shared('waitlist', waitlist),
};
