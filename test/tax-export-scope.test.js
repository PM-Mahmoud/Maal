'use strict';

// HEL-231: a tax-scoped grantee (for example an accountant) gets tax records
// for one financial year, not the owner's whole portability dataset.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const pool = require('../db/pool');

const queries = [];
pool.query = async (sql, params) => {
  queries.push({ sql, params });
  if (/FROM users/.test(sql)) return { rows: [{ name: 'Fixture owner' }] };
  if (/FROM transactions\b/.test(sql) && !/JOIN/.test(sql)) return { rows: [{ id: 5, post_date: '2026-01-10' }] };
  if (/FROM transaction_categories/.test(sql)) return { rows: [{ transaction_id: 5 }, { transaction_id: 99 }] };
  if (/FROM supporting_documents/.test(sql)) return { rows: [{ id: 1, vault_file_id: 7, tax_year: 2026 }, { id: 2, vault_file_id: 8, tax_year: 2025 }] };
  if (/FROM vault_files/.test(sql)) return { rows: [{ id: 7 }, { id: 8 }] };
  return { rows: [{ id: 1 }] };
};

const { loadTaxReadyExport } = require('../db/financial-export');

const ALLOWED = [
  'tax_year', 'tax_year_start', 'tax_year_end',
  'users', 'incomes', 'transactions', 'transaction_categories',
  'supporting_documents', 'vault_files',
  'properties', 'investments', 'holdings', 'instruments', 'valuations', 'debts', 'super_accounts',
].sort();

test('the tax export holds only allow-listed, tax-relevant data', async () => {
  queries.length = 0;
  const data = await loadTaxReadyExport(42, 2026, { includeDocuments: true });
  assert.deepEqual(Object.keys(data).sort(), ALLOWED);
  // Owner identity is limited to a name.
  assert.deepEqual(data.users, [{ name: 'Fixture owner' }]);
  // Year-scoped records only.
  assert.deepEqual(data.transaction_categories.map((r) => r.transaction_id), [5]);
  assert.deepEqual(data.supporting_documents.map((r) => r.id), [1]);
  assert.deepEqual(data.vault_files.map((r) => r.id), [7]);
});

test('every tax export query is scoped to the owner', async () => {
  queries.length = 0;
  await loadTaxReadyExport(42, 2026, { includeDocuments: true });
  for (const { sql, params } of queries) {
    assert.match(sql, /user_id\s*=\s*\$1|\bid\s*=\s*\$1/, sql);
    assert.equal(params[0], 42);
  }
  // None of the app-internal tables are read at all.
  for (const table of ['user_profiles', 'linked_accounts', 'research_reports', 'raw_financial_records', 'background_jobs', 'provider_connection_events', 'goals', 'access_grants']) {
    assert.ok(!queries.some(({ sql }) => new RegExp(`FROM ${table}\\b`).test(sql)), `${table} should not be read`);
  }
});

test('the tax year is validated', async () => {
  await assert.rejects(() => loadTaxReadyExport(42, 'abc'), /four-digit year/);
});

test('document metadata is withheld unless the documents scope is held', async () => {
  queries.length = 0;
  const data = await loadTaxReadyExport(42, 2026);
  assert.equal('supporting_documents' in data, false);
  assert.equal('vault_files' in data, false);
  assert.ok(!queries.some(({ sql }) => /supporting_documents|vault_files/.test(sql)));
});
