'use strict';

// Side-by-side sandbox comparison for one allow-listed test user.
//   node scripts/bankfeed-compare.js --email test@example.com [--days 90] [--json]
// Reads the user's stored provider connections (so each provider must have been
// connected through the app first). Prints counts and percentages only.

const registry = require('../lib/bank-feed-registry');
const { summarise, formatTable } = require('../lib/bankfeed-compare');

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

async function timed(latencies, fn) {
  const start = Date.now();
  try { return await fn(); } finally { latencies.push(Date.now() - start); }
}

async function runProvider(providerId, connection, days) {
  const adapter = registry.adapterFor(providerId);
  const mapping = registry.mappingFor(providerId);
  const latenciesMs = [];
  const errors = [];
  const accounts = [];
  const transactions = [];
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  try {
    const raw = await timed(latenciesMs, () => adapter.getAccounts(connection));
    for (const account of raw) {
      const accountId = account.account_id ?? account.accountId ?? account.id;
      let balance = {};
      try { balance = await timed(latenciesMs, () => adapter.getBalance(connection, accountId)); } catch (e) { errors.push(`balance:${e.status || 'error'}`); }
      try {
        const rows = await timed(latenciesMs, () => adapter.getTransactions(connection, accountId, { from }));
        transactions.push(...rows.map((row) => mapping.mapTransaction(row, accountId)).filter(Boolean));
      } catch (e) { errors.push(`transactions:${e.status || 'error'}`); }
      const mapped = mapping.mapAccount(account, balance);
      if (mapped) accounts.push(mapped);
    }
  } catch (e) {
    errors.push(`accounts:${e.status || 'error'}`);
  }
  return summarise({ accounts, transactions, latenciesMs, errors, windowDays: days });
}

async function main() {
  const email = arg('email');
  const days = Number(arg('days')) || 90;
  if (!email) throw new Error('Usage: node scripts/bankfeed-compare.js --email <test user email>');
  if (!registry.isAllowlisted(email)) throw new Error('Email is not in BANKFEED_TEST_EMAILS');
  const users = require('../db/users');
  const connections = require('../db/provider-connections');
  const user = await users.findUserByEmail(email);
  if (!user) throw new Error('No such user');
  const results = {};
  for (const providerId of Object.keys(registry.DEFINITIONS)) {
    const adapter = registry.adapterFor(providerId);
    if (!adapter.isConfigured()) { results[providerId] = { skipped: 'not configured' }; continue; }
    const connection = await connections.getConnection(user.id, providerId);
    if (!connection) { results[providerId] = { skipped: 'not connected' }; continue; }
    results[providerId] = await runProvider(providerId, connection, days);
  }
  console.log(process.argv.includes('--json') ? JSON.stringify(results, null, 2) : formatTable(results));
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((error) => { console.error(error.message); process.exit(1); });
}

module.exports = { runProvider };
