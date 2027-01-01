'use strict';
// Opt-in PostgreSQL contract test for db/share-accounts.js: connected shares
// reach Investments and net worth, the member's own choices survive an import,
// and disconnecting removes only what the connection brought. Runs in CI with
// test:bank-balances-db.
const assert = require('assert');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Share accounts PostgreSQL contract skipped: set DATABASE_URL to a migrated local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  const pool = require('../db/pool');
  const store = require('../db/share-accounts');
  const investDb = require('../db/invest-holdings');
  const { buildHoldings } = require('../lib/invest-holdings');
  const { setAccountPreference } = require('../db/account-preferences');
  const { getAssetSummary } = require('../db/assets');
  const users = [];
  const connectionOf = new Map();
  const addUser = async (n) => {
    const { rows } = await pool.query(`INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`shares-db-${n}@example.test`]);
    const id = Number(rows[0].id);
    users.push(id);
    const link = await pool.query(`INSERT INTO provider_connections (user_id, provider, access_token_encrypted) VALUES ($1, 'snaptrade', 'x') RETURNING id`, [id]);
    await pool.query(`INSERT INTO provider_end_users (user_id, provider, provider_user_id) VALUES ($1, 'snaptrade', $2)`, [id, `shares-db-${n}`]);
    connectionOf.set(id, link.rows[0].id);
    return id;
  };
  const holding = (id, extra = {}) => ({
    account_reference: `snaptrade:${id}`, account_name: 'Stake', name: 'CSL', kind: 'stock', symbol: 'CSL.AX', exchange: 'ASX',
    units: 1.5, value: 420, cost_basis: 300, unit_price: 280.123456, unit_cost: 200, ...extra,
  });
  const save = (userId, holdings, cash = [], unpriced = []) => store.replaceHoldings(userId, { holdings, cash, unpriced }, { connectionId: connectionOf.get(userId) });
  const cash = { account_reference: 'snaptrade:acc_cash', label: 'Stake cash', institution: 'Stake', balance: 55 };
  try {
    const me = await addUser(1);
    const other = await addUser(2);
    const byHand = await investDb.createManualHolding(me, { name: 'CSL', kind: 'stock', symbol: 'CSL.AX', units: 1, account_name: 'My broker', exchange: 'ASX', unit_cost: 100, purchase_date: null }, { value_whole: 100, cost_whole: 100, price: 100 });
    await save(other, [holding('theirs_i')]);
    await save(me, [holding('acc_i'), holding('acc_j', { symbol: null, name: 'Fund', kind: 'managed_fund', cost_basis: 0, unit_cost: null })], [cash]);

    const list = buildHoldings(await investDb.listHoldingRows(me));
    const csl = list.find((h) => h.account_key === 'snaptrade:acc' && h.symbol === 'CSL.AX');
    assert.deepEqual([csl.value, csl.cost_basis, csl.editable, csl.institution], [420.19, 300, false, 'Stake']);
    assert.deepEqual(await investDb.listManualAccountNames(me), ['My broker'], 'a connected broker is not a hand-entered account');
    assert.match(JSON.stringify(await getAssetSummary(me)), /940/, 'net worth counts 100 + 420 + 420 of investments');
    assert.deepEqual(await store.listDuplicates(me), [{ id: byHand, name: 'CSL', symbol: 'CSL.AX', value: 100, broker: 'Stake' }]);
    assert.deepEqual(await store.listDuplicates(other), []);

    // Only a hand-entered holding can be edited or deleted on Holdings.
    assert.equal(await investDb.deleteManualHolding(me, csl.id), false);

    // No price today: the last value stands. Cash at $0 keeps its row, and an account that never had any gets none.
    const [{ id: cashId }] = (await pool.query('SELECT id FROM cash_accounts WHERE user_id = $1', [me])).rows;
    assert.deepEqual(await save(me, [holding('acc_i')], [{ ...cash, balance: 0 }, { ...cash, account_reference: 'snaptrade:new_cash', balance: 0 }], ['snaptrade:acc_j', 'snaptrade:acc_never']), { kept: 1 });
    assert.equal((await pool.query(`SELECT 1 FROM investments WHERE user_id = $1 AND account_reference = 'snaptrade:acc_j' AND value = 420`, [me])).rowCount, 1);
    assert.deepEqual((await pool.query('SELECT id, balance::int FROM cash_accounts WHERE user_id = $1', [me])).rows, [{ id: cashId, balance: 0 }]);

    // A name and a choice to hide it survive the next import, in the same row. A sold holding goes, and the cash of an account no longer shared.
    await setAccountPreference(me, 'investments', csl.id, { displayName: 'My CSL', include: false });
    await save(me, [holding('acc_i', { units: 2, value: 560 })]);
    const { rows: after } = await pool.query(`SELECT id, name, value, include_in_net_worth FROM investments WHERE user_id = $1 AND source = 'connected'`, [me]);
    assert.deepEqual(after.map((r) => [String(r.id), r.name, Number(r.value), r.include_in_net_worth]), [[csl.id, 'My CSL', 560, false]]);
    assert.equal((await pool.query('SELECT 1 FROM cash_accounts WHERE user_id = $1', [me])).rowCount, 0);

    // Another member's reference is refused, and nothing changes.
    await assert.rejects(save(me, [holding('theirs_i', { value: 1 })]), /another member/);
    assert.equal((await pool.query('SELECT 1 FROM investments WHERE user_id = $1 AND value = 420', [other])).rowCount, 1);
    assert.equal((await pool.query(`SELECT 1 FROM investments WHERE user_id = $1 AND source = 'connected'`, [me])).rowCount, 1);

    // One connect or disconnect at a time.
    await store.withMemberLock(me, async () => {
      assert.equal(await store.withMemberLock(me, async () => 'ran'), null);
      assert.equal(await store.withMemberLock(other, async () => 'ran'), 'ran');
    });
    assert.equal(await store.withMemberLock(me, async () => 'ran'), 'ran');

    await store.removeConnection(me);
    await assert.rejects(save(me, [holding('acc_i')]), /No snaptrade provider connection/, 'a late import cannot bring it back');
    assert.deepEqual((await investDb.listHoldingRows(me)).map((r) => String(r.id)), [byHand]);
    for (const table of ['provider_connections', 'provider_end_users', 'account_preferences']) {
      assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [me])).rowCount, 0, table);
    }
    assert.equal((await investDb.listHoldingRows(other)).length, 1);
    console.log('✓ Share accounts PostgreSQL contract passed');
  } finally {
    await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [users]);
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
