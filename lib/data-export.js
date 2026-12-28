// Settings → "Download my data" (HEL-207): turns the rows from
// db/data-export.js into the CSV files of the export zip. Pure and
// deterministic, so test/data-export.test.js can pin the output.
//
// User isolation is enforced twice: the SQL filters by user_id, and this
// builder drops any row whose user_id is not the caller's before writing it.
const { csvCell } = require('./financial-export');
const { PROVIDER_SOURCES } = require('./data-quality');
const { autoCategorize } = require('./transaction-categories');
const { detectTransactionRelationships, indexRelationships } = require('../services/transaction-relationships');

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. '
  + 'You should do your own research. Investing is risky and you can lose all of your money.';

// Excel reads a CSV as UTF-8 only when it starts with a byte order mark.
const BOM = '\uFEFF';
const NUMERIC = /^-?\d+(\.\d+)?$/;

/** One CSV cell. Text that a spreadsheet would run as a formula gets a leading apostrophe. */
function exportCell(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return csvCell(JSON.stringify(value));
  const text = String(value);
  if (NUMERIC.test(text)) return text;
  return csvCell(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
}

function toCsv(columns, rows) {
  const lines = [columns.map((c) => exportCell(c.label)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => exportCell(row[c.key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

const col = (key, label) => ({ key, label });

function ownRows(userId, rows) {
  const id = String(userId);
  return (rows || []).filter((row) => row && row.user_id !== undefined && row.user_id !== null && String(row.user_id) === id);
}

function sourceLabel(source) {
  if (!source || source === 'manual') return 'Manual';
  if (PROVIDER_SOURCES.has(source)) return 'Connected bank account';
  return String(source);
}

function accountsCsv(data, userId) {
  const linked = ownRows(userId, data.linked_accounts).map((a) => ({
    source: 'Bank connection', name: a.institution_name, institution: a.institution_name, account_type: a.institution_type,
    balance: a.balance, currency: 'AUD', status: a.connection_status, account_reference: a.account_reference,
    last_synced_at: a.last_synced_at, created_at: a.created_at,
  }));
  const manual = ownRows(userId, data.cash_accounts).map((a) => ({
    source: sourceLabel(a.source), name: a.label, institution: a.institution,
    account_type: a.account_type, balance: a.balance, currency: a.currency || 'AUD', status: '',
    account_reference: a.account_reference, last_synced_at: '', created_at: a.created_at,
  }));
  return toCsv([
    col('source', 'Source'), col('name', 'Name'), col('institution', 'Institution'), col('account_type', 'Account type'),
    col('balance', 'Balance'), col('currency', 'Currency'), col('status', 'Status'), col('account_reference', 'Account reference'),
    col('last_synced_at', 'Last synced (UTC)'), col('created_at', 'Added (UTC)'),
  ], [...linked, ...manual]);
}

function transactionsCsv(data, userId) {
  const own = ownRows(userId, data.transactions);
  const relationships = indexRelationships(detectTransactionRelationships(own));
  const rows = own.map((t) => {
    if (t.category_group) return t;
    const auto = autoCategorize(t.description, t.amount, relationships.get(String(t.id))?.type);
    return auto ? { ...t, category_group: auto.group, category: auto.category, category_source: 'auto' } : t;
  });
  return toCsv([
    col('post_date', 'Date'), col('description', 'Description'), col('amount', 'Amount'), col('status', 'Status'),
    col('category_group', 'Category group'), col('category', 'Category'), col('category_source', 'Category source'),
    col('account_reference', 'Account reference'), col('id', 'Transaction ID'),
  ], rows);
}

function goalsCsv(data, userId) {
  return toCsv([
    col('name', 'Name'), col('type', 'Type'), col('category', 'Category'), col('target_amount', 'Target amount'),
    col('current_amount', 'Current amount'), col('target_date', 'Target date'), col('description', 'Description'),
    col('created_at', 'Created (UTC)'),
  ], ownRows(userId, data.goals));
}

// Cash comes from cash_accounts, which also holds the synced copy of each
// connected bank account, so linked_accounts is left out here to avoid
// counting the same balance twice (it is listed in accounts.csv).
function assetsLiabilitiesCsv(data, userId) {
  const rows = [];
  for (const a of ownRows(userId, data.cash_accounts)) {
    rows.push({ side: 'Asset', category: 'Cash', name: a.label, type: a.account_type, value: a.balance, details: a.institution, updated_at: a.created_at });
  }
  for (const i of ownRows(userId, data.investments)) {
    const details = [i.ticker, i.units !== null && i.units !== undefined && i.units !== '' ? `${i.units} units` : '', i.cost_basis ? `cost base ${i.cost_basis}` : '']
      .filter(Boolean).join('; ');
    rows.push({ side: 'Asset', category: 'Investment', name: i.name, type: i.kind, value: i.value, details, updated_at: i.updated_at });
  }
  for (const p of ownRows(userId, data.properties)) {
    rows.push({ side: 'Asset', category: 'Property', name: p.label, type: p.property_type, value: p.value,
      details: Number(p.rental_income) ? `rental income ${p.rental_income}` : '', updated_at: p.updated_at });
    if (Number(p.mortgage_balance)) {
      rows.push({ side: 'Liability', category: 'Mortgage', name: `${p.label} mortgage`, type: 'mortgage', value: p.mortgage_balance, details: '', updated_at: p.updated_at });
    }
  }
  for (const s of ownRows(userId, data.super_accounts)) {
    rows.push({ side: 'Asset', category: 'Super', name: s.label, type: 'super', value: s.balance, details: s.fund_name, updated_at: s.updated_at });
  }
  for (const o of ownRows(userId, data.other_assets)) {
    rows.push({ side: 'Asset', category: 'Other', name: o.label, type: o.kind, value: o.value, details: '', updated_at: o.updated_at });
  }
  for (const d of ownRows(userId, data.debts)) {
    const details = [Number(d.interest_rate) ? `${d.interest_rate}% interest` : '', Number(d.min_payment) ? `min payment ${d.min_payment}` : '']
      .filter(Boolean).join('; ');
    rows.push({ side: 'Liability', category: 'Debt', name: d.label, type: d.kind, value: d.balance, details, updated_at: d.updated_at });
  }
  return toCsv([
    col('side', 'Asset or liability'), col('category', 'Category'), col('name', 'Name'), col('type', 'Type'),
    col('value', 'Value'), col('details', 'Details'), col('updated_at', 'Updated (UTC)'),
  ], rows);
}

function budgetsCsv(data, userId) {
  const rows = ownRows(userId, data.budgets).map((b) => ({ ...b, category_group: b.category_group || 'Total monthly budget' }));
  return toCsv([
    col('category_group', 'Category group'), col('monthly_amount', 'Monthly amount'), col('updated_at', 'Updated (UTC)'),
  ], rows);
}

function readme(exportedAt) {
  return [
    'Your HelloMaal data export',
    `Created ${exportedAt} (UTC).`,
    '',
    'Files',
    '- accounts.csv: connected bank accounts and manual cash accounts.',
    '- transactions.csv: every transaction with its category. "auto" categories are HelloMaal\'s best guess.',
    '- goals.csv: your goals and progress.',
    '- assets-and-liabilities.csv: cash, investments, property, super, other assets, mortgages and debts.',
    '- budgets.csv: your monthly budgets by category group.',
    '',
    'Amounts are in Australian dollars as stored in HelloMaal. Times are in UTC.',
    'This file holds personal financial information. Store it somewhere safe.',
    '',
    DISCLAIMER,
    '',
  ].join('\r\n');
}

/**
 * @param {number|string} userId  the signed-in user (req.session.userId)
 * @param {object} data           rows from db/data-export.js loadDataExport()
 * @param {{ now?: Date }} [options]
 * @returns {{ exportedAt: string, files: Array<{ name: string, content: string }> }}
 */
function buildDataExportFiles(userId, data = {}, options = {}) {
  if (userId === undefined || userId === null || userId === '') throw new Error('A user id is required.');
  const exportedAt = (options.now || new Date()).toISOString().slice(0, 19) + 'Z';
  return {
    exportedAt,
    files: [
      { name: 'README.txt', content: readme(exportedAt) },
      { name: 'accounts.csv', content: BOM + accountsCsv(data, userId) },
      { name: 'transactions.csv', content: BOM + transactionsCsv(data, userId) },
      { name: 'goals.csv', content: BOM + goalsCsv(data, userId) },
      { name: 'assets-and-liabilities.csv', content: BOM + assetsLiabilitiesCsv(data, userId) },
      { name: 'budgets.csv', content: BOM + budgetsCsv(data, userId) },
    ],
  };
}

module.exports = { buildDataExportFiles, exportCell, toCsv, ownRows, DISCLAIMER };
