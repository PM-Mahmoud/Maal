const pool = require('./pool');

const accountTables = [
  ['cash', 'cash_accounts'],
  ['investments', 'investments'],
  ['super', 'super_accounts'],
  ['properties', 'properties'],
  ['debts', 'debts'],
  ['other', 'other_assets'],
];

async function captureAccountSnapshots(client, userId, date) {
  const { rows } = await client.query(
    accountTables.map(([kind, table]) =>
      `SELECT '${kind}' AS kind, to_jsonb(account) || jsonb_build_object('id', account.id::text) AS account
         FROM ${table} account WHERE account.user_id = $1`
    ).join(' UNION ALL '),
    [userId]
  );
  const accountsByKind = {};
  for (const { kind, account } of rows) {
    (accountsByKind[kind] ||= []).push(account);
  }
  const assets = require('./assets');
  const { rows: [profile] } = await client.query(`SELECT ${assets.TYPED_COLUMNS} FROM user_profiles WHERE user_id = $1`, [userId]);
  const { cash, investments, super: superAccounts, properties, debts, other } = accountsByKind;
  accountsByKind.typed = assets.typedAmounts(profile, assets.summarizeWithDetail({
    cashAccounts: cash, investments, superAccounts, properties, debts, otherAssets: other,
  }));
  const { buildHomeAccounts, accountSnapshotValues } = await import('../shared/home-accounts.mjs');
  const values = accountSnapshotValues(buildHomeAccounts(accountsByKind));
  if (!values.length) return;
  await client.query(
    `INSERT INTO account_net_worth_snapshots (user_id, snap_date, account_key, net_worth)
     SELECT $1, $2::date, snapshot.account_key, snapshot.net_worth
       FROM jsonb_to_recordset($3::jsonb) AS snapshot(account_key text, net_worth numeric)
     ON CONFLICT (user_id, account_key, snap_date) DO NOTHING`,
    [userId, date, JSON.stringify(values)]
  );
}

async function listAccountSnapshotSeries(userId, accountKeys, days) {
  const { rows } = await pool.query(
    `SELECT snap_date::text AS date, SUM(net_worth) AS value
       FROM account_net_worth_snapshots
      WHERE user_id = $1 AND account_key = ANY($2::text[])
        AND snap_date >= (NOW() AT TIME ZONE 'Australia/Perth')::date - $3::int
      GROUP BY snap_date
      ORDER BY snap_date`,
    [userId, accountKeys, days]
  );
  return rows.map(({ date, value }) => ({ date, value: Number(value) }));
}

/**
 * Net worth now and about a year ago, but only when the same accounts were
 * recorded on both days. Adding or removing an account changes the total
 * without the member's money changing, so those years return null.
 */
async function yearOnYearNetWorth(userId) {
  const { rows } = await pool.query(
    `WITH latest AS (
       SELECT MAX(snap_date) AS day FROM account_net_worth_snapshots WHERE user_id = $1
     ), base AS (
       SELECT MAX(s.snap_date) AS day
         FROM account_net_worth_snapshots s, latest
        WHERE s.user_id = $1 AND s.snap_date BETWEEN latest.day - 400 AND latest.day - 345
     )
     SELECT (s.snap_date = latest.day) AS is_latest,
            SUM(s.net_worth) AS total, ARRAY_AGG(s.account_key ORDER BY s.account_key) AS account_keys
       FROM account_net_worth_snapshots s, latest, base
      WHERE s.user_id = $1 AND s.snap_date IN (latest.day, base.day)
      GROUP BY s.snap_date, latest.day`,
    [userId]
  );
  const now = rows.find((r) => r.is_latest);
  const then = rows.find((r) => !r.is_latest);
  if (!now || !then || now.account_keys.join('|') !== then.account_keys.join('|')) return null;
  return { now: Number(now.total), then: Number(then.total) };
}

module.exports = { captureAccountSnapshots, listAccountSnapshotSeries, yearOnYearNetWorth };
