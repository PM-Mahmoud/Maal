'use strict';
// How a bank account becomes a balance in net worth and the score, when each
// bank's permission runs out, and the runner that does the imports. No
// database, no provider.

const { test } = require('node:test');
const assert = require('node:assert');
const { assetRow } = require('../lib/bankfeed-balances');
const { trackBanks, earliestExpiry, banksToRemind, markReminded } = require('../lib/bank-consents');
const mapping = require('../lib/bankfeed-a-mapping');
const { createImportRunner, start: startRunner, stop: stopRunner } = require('../services/import-runner');
const { sendDueBankReminders } = require('../services/bank-consent-reminders');
const { createProviderImportHandler } = require('../services/provider-import-job');
const { createBankfeedSync } = require('../services/bankfeed-sync');

const row = (product_category, current_balance, extra = {}) => {
  const entry = assetRow(mapping.mapAccount(
    { account_id: 'x', display_name: 'My account', institution_name: 'NAB', product_category, open_status: 'OPEN', ...extra },
    { current_balance, currency: extra.currency || 'AUD' }
  ));
  return entry && { table: entry.table, ...entry.row };
};

test('each kind of bank account lands in the right table with the right sign', () => {
  assert.deepStrictEqual(row('TRANS_AND_SAVINGS_ACCOUNTS', '1234.50'), {
    table: 'cash_accounts', account_reference: 'bankfeed-a:x', include_in_net_worth: true,
    label: 'My account', institution: 'NAB', account_ending: null, account_type: 'transaction', currency: 'AUD', balance: 1235,
  });
  // Owed is a negative balance at the bank and a positive amount in debts.
  assert.deepStrictEqual(row('RESIDENTIAL_MORTGAGES', '-522912.48'), {
    table: 'debts', account_reference: 'bankfeed-a:x', include_in_net_worth: true,
    label: 'My account', institution: 'NAB', account_ending: null, kind: 'mortgage', balance: 522912,
  });
  for (const [category, kind] of [['CRED_AND_CHRG_CARDS', 'credit_card'], ['PERS_LOANS', 'personal'], ['BUY_NOW_PAY_LATER', 'other'], ['MARGIN_LOANS', 'other']]) {
    const debt = row(category, '-60.00');
    assert.deepStrictEqual([debt.table, debt.kind, debt.balance], ['debts', kind, 60], category);
  }
  // A card in credit owes nothing. It must not show as money owed.
  assert.strictEqual(row('CRED_AND_CHRG_CARDS', '25.00').balance, 0);
  assert.ok(Object.is(row('CRED_AND_CHRG_CARDS', '0.00').balance, 0), 'no minus zero');
  // An overdrawn everyday account stays a bank account, below zero.
  const overdrawn = row('TRANS_AND_SAVINGS_ACCOUNTS', '-12.40');
  assert.deepStrictEqual([overdrawn.table, overdrawn.balance], ['cash_accounts', -12]);
});

test('savings, offset and term deposit accounts are told apart', () => {
  const type = (category, name) => row(category, '10', { display_name: name }).account_type;
  assert.strictEqual(type('TRANS_AND_SAVINGS_ACCOUNTS', 'NetBank Saver'), 'savings');
  assert.strictEqual(type('TRANS_AND_SAVINGS_ACCOUNTS', 'Holiday savings'), 'savings');
  assert.strictEqual(type('TRANS_AND_SAVINGS_ACCOUNTS', 'Mortgage Offset Account'), 'offset');
  assert.strictEqual(type('TERM_DEPOSITS', 'Six months'), 'term_deposit');
  assert.strictEqual(type('TRANS_AND_SAVINGS_ACCOUNTS', 'Smart Access'), 'transaction');
});

test('an account id with other characters still makes a reference the app recognises', () => {
  const { isProviderReference } = require('../lib/account-preferences');
  assert.strictEqual(mapping.accountReference('acc_1-A'), 'bankfeed-a:acc_1-A');
  for (const id of ['a.b/c+d==', 'x y']) assert.ok(isProviderReference(mapping.accountReference(id)), id);
  assert.notStrictEqual(mapping.accountReference('a.b'), mapping.accountReference('a/b'));
});

test('foreign currency starts outside net worth, and a closed account is left out', () => {
  assert.strictEqual(row('TRAVEL_CARDS', '300', { currency: 'USD' }).include_in_net_worth, false);
  assert.strictEqual(row('TRANS_AND_SAVINGS_ACCOUNTS', '300', { open_status: 'CLOSED' }), null);
  assert.strictEqual(assetRow(null), null);
});

const NOW = new Date('2026-12-24T00:00:00Z');
const bank = (name, expires_at = null) => ({ name, expires_at });

test('a bank that stops while another is live is remembered as ended', () => {
  const first = trackBanks({}, [bank('NAB', '2027-12-01T00:00:00Z'), bank('ANZ', '2026-12-20T00:00:00Z')], NOW);
  assert.deepStrictEqual(first.ended, []);
  const second = trackBanks(first, [bank('NAB', '2027-12-01T00:00:00Z')], NOW);
  assert.deepStrictEqual(second.banks.map((b) => b.name), ['NAB']);
  assert.deepStrictEqual(second.ended, [{ name: 'ANZ', ended_at: NOW.toISOString() }]);
  // The date stays as first seen, clears on reconnecting, and lapses after 90 days.
  const later = new Date('2027-01-10T00:00:00Z');
  assert.deepStrictEqual(trackBanks(second, [bank('NAB')], later).ended, second.ended);
  assert.deepStrictEqual(trackBanks(second, [bank('NAB'), bank('anz ')], later).ended, []);
  assert.deepStrictEqual(trackBanks(second, [bank('NAB')], new Date('2027-06-01T00:00:00Z')).ended, []);
});

test('two permissions for one bank show the earlier end date, the one Renew extends', () => {
  const { banks } = trackBanks({}, [bank('NAB', '2027-01-02T00:00:00Z'), bank('NAB', '2028-01-02T00:00:00Z'), bank('ANZ', '2027-06-01T00:00:00Z'), bank('ING', 'not a date')], NOW);
  assert.deepStrictEqual(banks.map((b) => b.expires_at), ['2027-01-02T00:00:00.000Z', '2027-06-01T00:00:00.000Z', null]);
  assert.strictEqual(earliestExpiry(banks), '2027-01-02T00:00:00.000Z');
  assert.strictEqual(earliestExpiry([]), null);
});

test('a renewal reminder goes out once per bank and end date', async () => {
  const soon = bank('NAB', '2027-01-05T00:00:00.000Z');
  const details = { banks: [soon, bank('ANZ', '2027-06-01T00:00:00.000Z'), bank('ING', '2026-12-23T00:00:00.000Z')] };
  assert.deepStrictEqual(banksToRemind(details, NOW), [soon], 'not the far one, not the one already over');
  assert.deepStrictEqual(banksToRemind({ ...details, reminded: markReminded(details, [soon]) }, NOW), []);
  assert.deepStrictEqual(banksToRemind({ banks: [bank('NAB', '2027-01-06T00:00:00.000Z')], reminded: { nab: soon.expires_at } }, NOW).length, 1, 'a renewed permission is reminded again');

  const emails = [];
  const merged = [];
  const deps = {
    now: NOW,
    registry: { DEFINITIONS: { 'bankfeed-a': {}, 'other-feed': {} }, isEnabled: (id) => id === 'bankfeed-a', isAllowlisted: (email) => email !== 'no@x.test' },
    healthStore: {
      listExpiringConsents: async (provider) => {
        assert.strictEqual(provider, 'bankfeed-a', 'a feed that is off sends nothing');
        return [{ user_id: 7, email: 'yes@x.test', details }, { user_id: 8, email: 'no@x.test', details }];
      },
      mergeDetails: async (userId, provider, patch) => { merged.push([userId, provider, patch]); },
    },
    sendEmail: async (message) => { emails.push(message); },
  };
  assert.deepStrictEqual(await sendDueBankReminders(deps), { sent: 1, failed: 0 });
  assert.strictEqual(emails[0].to, 'yes@x.test');
  assert.match(emails[0].subject, /NAB/);
  assert.match(emails[0].text, /ends on 5 January 2027/);
  assert.deepStrictEqual(merged, [[7, 'bankfeed-a', { reminded: { nab: soon.expires_at } }]]);

  // Not marked as sent when the email fails, so tomorrow tries again.
  const error = console.error;
  console.error = () => {};
  try {
    assert.deepStrictEqual(await sendDueBankReminders({ ...deps, sendEmail: async () => { throw new Error('down'); } }), { sent: 0, failed: 1 });
  } finally { console.error = error; }
  assert.strictEqual(merged.length, 1);
});

test('an import saves which banks are shared and when that ends', async () => {
  let health;
  const run = (sync, getHealth = async () => ({ details: { banks: [bank('ANZ')] } })) => createProviderImportHandler({
    provider: 'p', sync,
    imports: { startImportRun: async () => ({ status: 'running' }), completeImportRun: async (_r, _u, _a, summary) => assert.deepStrictEqual(summary, { accounts: 1, transactions: 0 }), failImportRun: async () => {} },
    healthStore: { getHealth, upsertHealth: async (_u, _p, patch) => { health = patch; } }, eventStore: {},
  })({ id: 1, attempts: 1, max_attempts: 3, payload: { import_run_id: 1, user_id: 7 } });
  await run(async () => ({ accounts: 1, transactions: 0, banks: [bank('NAB', '2027-12-01T00:00:00Z')] }));
  assert.strictEqual(health.consentExpiresAt, '2027-12-01T00:00:00.000Z');
  assert.strictEqual(health.replaceConsent, true);
  assert.deepStrictEqual(health.details.ended.map((b) => b.name), ['ANZ']);
  // A provider that can't list banks changes nothing here.
  await run(async () => ({ accounts: 1, transactions: 0 }), async () => { throw new Error('not needed'); });
  assert.ok(!('replaceConsent' in health) && !('banks' in health.details));
});

test('the sync passes on the banks its adapter lists', async () => {
  const saved = [];
  const sync = createBankfeedSync({
    providerId: 'bankfeed-a', mapping,
    adapter: {
      getAccounts: async () => [{ account_id: 'a', display_name: 'Everyday', product_category: 'TRANS_AND_SAVINGS_ACCOUNTS' }],
      getBalance: async () => ({ current_balance: '5.00' }), getTransactions: async () => [], listBanks: async () => [bank('NAB')],
    },
    connectionStore: { getConnection: async () => ({ access_token: 't' }) },
    store: { replaceAccounts: async (userId, accounts) => { saved.push([userId, accounts[0].balance]); }, upsertTransactions: async () => {} },
  });
  assert.deepStrictEqual(await sync(7), { accounts: 1, transactions: 0, banks: [bank('NAB')] });
  assert.deepStrictEqual(saved, [[7, 5]]);
});

test('the runner empties the queue, then sleeps until woken', async () => {
  const results = ['succeeded', 'queued', 'idle'];
  let calls = 0;
  const runner = createImportRunner({
    worker: { runOnce: async () => { calls += 1; return { status: results.shift() || 'idle' }; } },
    nextDueAt: async () => null,
  });
  assert.strictEqual(runner.wake(), null, 'nothing before start');
  await runner.start();
  assert.strictEqual(calls, 3);
  results.push('succeeded');
  await runner.wake();
  assert.strictEqual(calls, 5);
  runner.stop();
  assert.strictEqual(runner.wake(), null);
});

test('a wake during a pass is not lost, and jobs never run side by side', async () => {
  let running = 0;
  let queue = 1;
  let done = 0;
  const runner = createImportRunner({
    worker: {
      runOnce: async () => {
        if (!queue) return { status: 'idle' };
        queue -= 1; running += 1;
        assert.strictEqual(running, 1);
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (!done) { queue += 1; runner.wake(); }
        running -= 1; done += 1;
        return { status: 'succeeded' };
      },
    },
    nextDueAt: async () => null,
  });
  await runner.start();
  runner.stop();
  assert.strictEqual(done, 2);
});

test('the runner comes back for a retry when it is due, and after an error', async () => {
  let calls = 0;
  const errors = [];
  const runner = createImportRunner({
    worker: { runOnce: async () => { calls += 1; if (calls === 1) throw new Error('database down'); return { status: 'idle' }; } },
    nextDueAt: async () => new Date(Date.now() - 1000), // clamped to a second
    onError: (error) => errors.push(error.message), retryMs: 5, fallbackMs: 20,
  });
  await runner.start();
  assert.deepStrictEqual(errors, ['database down']);
  await new Promise((resolve) => setTimeout(resolve, 80));
  runner.stop();
  assert.ok(calls >= 3, `ran ${calls} times`);
  const atStop = calls;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.strictEqual(calls, atStop, 'stops for good');
});

test('the runner starts only in production with a feed switched on', () => {
  let built = 0;
  const build = () => { built += 1; return { start() {}, stop() {}, wake() {} }; };
  const registry = (on) => ({ DEFINITIONS: { 'bankfeed-a': {} }, isEnabled: () => on });
  assert.strictEqual(startRunner({ env: { NODE_ENV: 'development' }, build, registry: registry(true) }), false);
  assert.strictEqual(startRunner({ env: { NODE_ENV: 'production' }, build, registry: registry(false) }), false);
  assert.strictEqual(built, 0);
  assert.strictEqual(startRunner({ env: { NODE_ENV: 'production' }, build, registry: registry(true) }), true);
  stopRunner();
});

test('the Accounts screen says the one thing that matters about the banks', async () => {
  const { connectionNotice, sharingDate } = await import('../shared/bank-connections.mjs');
  const connection = (extra) => ({ state: 'connected', updated_at: '2026-12-20T00:00:00Z', banks: [bank('NAB', '2027-11-01T00:00:00Z')], ended: [], ...extra });
  const notice = (extra) => connectionNotice(connection(extra), NOW);
  assert.strictEqual(sharingDate('2027-01-04T14:00:00Z'), '5 January 2027', 'the day in Sydney');
  assert.strictEqual(connectionNotice(null, NOW), null);
  assert.strictEqual(notice({}), null);
  assert.strictEqual(notice({ banks: [bank('NAB')] }), null, 'no end date known');
  const ending = notice({ banks: [bank('NAB', '2027-01-20T00:00:00Z'), bank('ANZ', '2027-01-05T00:00:00Z')] });
  assert.deepStrictEqual([ending.kind, ending.title, ending.action], ['ending', 'Sharing with ANZ ends on 5 January 2027', 'Renew']);
  const ended = notice({ banks: ending && [bank('NAB', '2027-01-20T00:00:00Z')], ended: [{ name: 'ANZ', ended_at: '2026-12-20T00:00:00Z' }] });
  assert.strictEqual(ended.title, 'ANZ has stopped sharing');
  assert.strictEqual(notice({ ended: [{ name: 'ANZ', ended_at: '2026-11-01T00:00:00Z' }] }), null, 'old news after 30 days');
  const all = notice({ state: 'reconnect', banks: [bank('NAB'), bank('ANZ')] });
  assert.match(all.text, /^NAB and ANZ no longer share .* What you see is from 20 December 2026\.$/);
});

test('an account added by hand is offered as a possible duplicate only for the same bank and kind', async () => {
  const { possibleDuplicates } = await import('../shared/bank-connections.mjs');
  const account = (id, source, kind, institution, subtype) => ({ id, source, kind, institution, subtype });
  const key = (name) => ({ 'Commonwealth Bank': 'cba', CommBank: 'cba' }[name] || name);
  const bankAccount = account('cash:9', 'connected', 'cash', 'Commonwealth Bank', 'savings');
  const loan = account('debt:9', 'connected', 'debt', 'Commonwealth Bank', 'mortgage');
  const pairs = possibleDuplicates([
    bankAccount, loan,
    account('cash:1', 'manual', 'cash', 'CommBank', 'transaction'),
    account('cash:2', 'manual', 'cash', 'NAB', 'transaction'),
    account('debt:1', 'manual', 'debt', 'CommBank', 'mortgage'),
    account('debt:2', 'manual', 'debt', 'CommBank', 'credit_card'),
    account('cash:3', 'manual', 'cash', null, 'cash'),
    account('profile:cash', 'profile', 'cash', 'CommBank', null),
  ], key);
  assert.deepStrictEqual(pairs.map((p) => [p.manual.id, p.connected.map((c) => c.id)]), [['cash:1', ['cash:9']], ['debt:1', ['debt:9']]]);
  assert.deepStrictEqual(possibleDuplicates([account('cash:1', 'manual', 'cash', 'CommBank')], key), []);
  // A debt typed in has no bank, so its name stands in for one.
  const typed = { ...account('debt:3', 'manual', 'debt', 'Our loan', 'mortgage'), name: 'Our loan' };
  assert.deepStrictEqual(possibleDuplicates([loan, typed, { ...typed, id: 'debt:4', subtype: 'car_loan' }], key).map((p) => p.manual.id), ['debt:3']);
  // A home loan typed on a property, which has no bank of its own.
  const home = (id, debts) => ({ ...account(id, 'manual', 'property', null, 'ppor'), categories: { debts } });
  assert.deepStrictEqual(possibleDuplicates([loan, home('property:1', 500000), home('property:2', 0), home('profile:home', 9)], key).map((p) => p.manual.id), ['property:1']);
  assert.deepStrictEqual(possibleDuplicates([bankAccount, home('property:1', 500000)], key), []);
});

test('a home loan added as a debt and typed on a property is one to check', async () => {
  const { homeLoansTwice, homeLoanNote } = await import('../shared/bank-connections.mjs');
  const { buildHomeAccounts } = await import('../shared/home-accounts.mjs');
  // Money arrives as text, as PostgreSQL sends BIGINT.
  const home = { id: 1, label: 'Home', value: '850000', mortgage_balance: '420000', property_type: 'ppor', source: 'manual' };
  const loan = { id: 5, label: 'Our loan', kind: 'mortgage', balance: '420000', source: 'manual' };
  const pairs = (properties, debts) => homeLoansTwice(buildHomeAccounts({ properties, debts })).map((p) => [p.debt.id, p.properties.map((x) => x.id)]);

  assert.deepStrictEqual(pairs([home], [loan]), [['debt:5', ['property:1']]]);
  // The add form's "Other", named as a home loan, is one too.
  assert.deepStrictEqual(pairs([home], [{ ...loan, kind: 'other', label: 'Home loan' }]), [['debt:5', ['property:1']]]);
  // Nothing to say: no loan on the property, another kind of debt, a paid-off loan, or one that doesn't count.
  assert.deepStrictEqual(pairs([{ ...home, mortgage_balance: '0' }], [loan]), []);
  assert.deepStrictEqual(pairs([home], [{ ...loan, kind: 'car', label: 'Car loan' }]), []);
  assert.deepStrictEqual(pairs([home], [{ ...loan, balance: '0' }]), []);
  assert.deepStrictEqual(pairs([home], [{ ...loan, include_in_net_worth: false }]), []);
  assert.deepStrictEqual(pairs([{ ...home, include_in_net_worth: false }], [loan]), []);
  // A loan the bank shares has its own notice, and amounts from Financial health are never accounts.
  assert.deepStrictEqual(pairs([home], [{ ...loan, source: 'connected' }]), []);
  assert.deepStrictEqual(homeLoansTwice(buildHomeAccounts({ properties: [home], typed: { homeLoan: 5 } })), []);

  // The line in the form names what is there. A bank's loan counts here too.
  const accounts = buildHomeAccounts({ properties: [home], debts: [{ ...loan, source: 'connected' }] });
  assert.equal(homeLoanNote('property', accounts), 'Our loan is already in your debts. If it’s the same loan, leave this blank.');
  assert.equal(homeLoanNote('debt', accounts), 'Home already has a home loan. If it’s the same loan, it counts twice.');
  assert.equal(homeLoanNote('property', buildHomeAccounts({ properties: [home] })), null);
  assert.equal(homeLoanNote('debt', buildHomeAccounts({ debts: [loan] })), null);
  assert.equal(homeLoanNote('debt', undefined), null);
});
