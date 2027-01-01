const pool = require('./pool');
const DIRECT_TABLES = [
  'user_profiles','cash_accounts','investments','properties','debts','super_accounts','incomes','other_assets',
  'linked_accounts','transactions','goals','account_reconciliations','account_reconciliation_adjustments',
  'net_worth_snapshots','monthly_financial_closes','radars','research_reports',
  'financial_scores','maal_score_snapshots','recommendations','raw_financial_records','calculation_audits',
  'calculation_audit_sources','data_quality_findings','data_quality_runs','import_runs',
  'provider_connection_health','transaction_sync_cursors','transaction_category_feedback','background_jobs',
  'financial_accounts','instruments','holdings','valuations','ownership_interests','canonical_account_links',
  'provider_connection_events','household_account_shares',
];
// Keep the portability allow-list and field projections explicit.
const FINANCIAL_EXPORT_QUERIES = {
  ...Object.fromEntries(DIRECT_TABLES.map(table => [table, `SELECT * FROM ${table} WHERE user_id = $1`])),
  users: `SELECT id,email,name,plan,created_at FROM users WHERE id=$1`,
  radar_events: `SELECT e.* FROM radar_events e JOIN radars r ON r.id=e.radar_id WHERE r.user_id=$1 ORDER BY e.id`,
  transaction_categories: `SELECT c.* FROM transaction_categories c JOIN transactions t ON t.id=c.transaction_id WHERE t.user_id=$1 ORDER BY c.transaction_id`,
  transaction_provider_details: `SELECT * FROM transaction_provider_details WHERE user_id=$1 ORDER BY transaction_id`,
  transaction_rules: `SELECT * FROM transaction_rules WHERE user_id=$1 ORDER BY id`,
  supporting_documents: `SELECT id,user_id,vault_file_id,tax_year,document_type,entity_type,entity_id,created_at FROM supporting_documents WHERE user_id=$1 ORDER BY id`,
  notifications: `SELECT id,type,title,body,data,read_at,created_at FROM notifications WHERE user_id=$1 ORDER BY id`,
  activity_ledger: `SELECT * FROM activity_ledger WHERE subject_user_id=$1 ORDER BY id`,
  vault_files: `SELECT id,kind,filename,mime,size_bytes,created_at FROM vault_files WHERE user_id=$1 ORDER BY id`,
  households: `SELECT h.id,h.name,h.created_by,h.created_at,hm.role,hm.ownership
       FROM households h
       JOIN household_members hm ON hm.household_id=h.id
      WHERE hm.user_id=$1 AND hm.status='active' ORDER BY h.id`,
  household_members: `SELECT hm.household_id,hm.user_id,hm.role,hm.ownership,hm.joined_at
       FROM household_members hm
      WHERE hm.status='active'
        AND hm.household_id IN (SELECT household_id FROM household_members WHERE user_id=$1 AND status='active')
      ORDER BY hm.household_id,hm.user_id`,
  access_grants: `SELECT id,owner_user_id,grantee_email,
             CASE WHEN status = 'active' THEN grantee_user_id END AS grantee_user_id,
             role,scopes,status,expires_at,created_at,revoked_at
        FROM access_grants WHERE owner_user_id=$1 ORDER BY id`,
};
const EXPORT_BATCH_SIZE = 32;

async function* streamFinancialExport(userId, signal) {
  const client = await pool.connect();
  let cleanupError;
  try {
    signal?.throwIfAborted();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '30s'");
    for (const [table, sql] of Object.entries(FINANCIAL_EXPORT_QUERIES)) {
      signal?.throwIfAborted();
      await client.query(`DECLARE financial_export NO SCROLL CURSOR FOR ${sql}`, [userId]);
      async function* records() {
        for (;;) {
          signal?.throwIfAborted();
          const { rows } = await client.query(`FETCH FORWARD ${EXPORT_BATCH_SIZE} FROM financial_export`);
          yield* rows;
          if (rows.length < EXPORT_BATCH_SIZE) return;
        }
      }
      yield [table, records()];
      await client.query('CLOSE financial_export');
    }
  } finally {
    // Also closes the cursor on disconnect or serialization failure. Discard
    // the connection if we can't reliably restore it for the shared pool.
    try { await client.query('ROLLBACK'); } catch (error) { cleanupError = error; }
    client.release(cleanupError);
  }
}

// HEL-231: tax-scoped grantees (for example an accountant) get an allow-list
// of tax records for one financial year, never the full portability export.
// Add a table here only if a tax return genuinely needs it.
const TAX_TABLES = [
  'incomes', 'properties', 'investments', 'holdings', 'instruments', 'valuations', 'debts', 'super_accounts',
];

// Supporting-document links and Vault file metadata (names, types, sizes) are the
// `documents` scope's data, so they are only included when the caller holds it.
async function loadTaxReadyExport(userId, taxYear, { includeDocuments = false } = {}) {
  const year = Number(taxYear);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) {
    throw new Error('Tax year must be a four-digit year.');
  }
  const start = `${year - 1}-07-01`;
  const end = `${year}-07-01`;

  const data = {};
  // Owner identity is limited to a name.
  data.users = (await pool.query(`SELECT name FROM users WHERE id=$1`, [userId])).rows;
  for (const table of TAX_TABLES) {
    data[table] = (await pool.query(`SELECT * FROM ${table} WHERE user_id = $1`, [userId])).rows;
  }
  data.transactions = (await pool.query(
    `SELECT * FROM transactions
      WHERE user_id=$1 AND post_date >= $2::date AND post_date < $3::date
      ORDER BY post_date,id`, [userId, start, end]
  )).rows;
  const transactionIds = new Set(data.transactions.map((row) => String(row.id)));
  data.transaction_categories = (await pool.query(
    `SELECT c.* FROM transaction_categories c JOIN transactions t ON t.id=c.transaction_id
      WHERE t.user_id=$1 AND t.post_date >= $2::date AND t.post_date < $3::date
      ORDER BY c.transaction_id`, [userId, start, end]
  )).rows.filter((row) => transactionIds.has(String(row.transaction_id)));
  if (!includeDocuments) return { tax_year: year, tax_year_start: start, tax_year_end: end, ...data };
  data.supporting_documents = (await pool.query(
    `SELECT id,vault_file_id,tax_year,document_type,entity_type,entity_id,created_at
       FROM supporting_documents WHERE user_id=$1 AND tax_year=$2 ORDER BY id`, [userId, year]
  )).rows.filter((row) => Number(row.tax_year) === year);
  const documentFileIds = new Set(data.supporting_documents.map((row) => String(row.vault_file_id)));
  data.vault_files = (await pool.query(
    `SELECT id,kind,filename,mime,size_bytes,created_at FROM vault_files WHERE user_id=$1 ORDER BY id`, [userId]
  )).rows.filter((row) => documentFileIds.has(String(row.id)));
  return { tax_year: year, tax_year_start: start, tax_year_end: end, ...data };
}
module.exports = { streamFinancialExport, loadTaxReadyExport };
