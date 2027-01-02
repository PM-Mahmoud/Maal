'use strict';
// One connection for a request's reads, against a real database. Run by
// npm run test:goals-db.
const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const { withReadLane } = require('../db/read-lane');

const TABLE = `read_lane_test_${process.pid}`;
test.before(() => pool.query(`CREATE TABLE ${TABLE} (id int)`));
test.after(async () => { await pool.query(`DROP TABLE ${TABLE}`); await pool.end(); });

const connection = 'SELECT pg_backend_pid() AS pid, $1::int AS n';

test('reads side by side share one connection, and each gets its own answer', async () => {
  const answers = await withReadLane(() => Promise.all(Array.from({ length: 30 }, (_, n) => pool.query(connection, [n]))));
  assert.deepEqual(answers.map(({ rows }) => rows[0].n), Array.from({ length: 30 }, (_, n) => n));
  assert.equal(new Set(answers.map(({ rows }) => rows[0].pid)).size, 1);
  assert.equal(pool.idleCount, pool.totalCount, 'and it goes back to the pool');
});

test('a read that fails leaves the others, and the connection, alone', async () => {
  const [before, bad, after] = await withReadLane(() => Promise.allSettled([
    pool.query(connection, [1]), pool.query('SELECT 1 / $1::int AS n', [0]), pool.query(connection, [2])]));
  assert.equal(bad.reason.code, '22012');
  assert.deepEqual([before.value.rows[0].n, after.value.rows[0].n], [1, 2]);
  assert.equal(pool.idleCount, pool.totalCount);
});

test('a column added by a migration does not break a read planned before it', async () => {
  const read = () => withReadLane(() => pool.query(`SELECT * FROM ${TABLE}`));
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await read()).fields.map((f) => f.name), ['id']);
  await pool.query(`ALTER TABLE ${TABLE} ADD COLUMN extra int`);
  assert.deepEqual((await read()).fields.map((f) => f.name), ['id', 'extra']);
});

test('a lost connection fails the reads on it, and the next ones get a new one', async () => {
  await assert.rejects(withReadLane(() => pool.query('SELECT pg_terminate_backend(pg_backend_pid()), $1::int', [1])));
  assert.equal((await withReadLane(() => pool.query(connection, [7]))).rows[0].n, 7);
});

test('a broken connection goes back once its slower reads are done', async () => {
  const unsendable = {};
  unsendable.self = unsendable;
  for (let i = 0; i < 12; i += 1) {
    await withReadLane(async () => {
      const slow = pool.query('SELECT pg_sleep($1::float8)', [0.05]);
      await assert.rejects(pool.query('SELECT $1::json', [unsendable]));
      assert.equal((await pool.query(connection, [i])).rows[0].n, i);
      await slow.catch(() => {});
    });
  }
  assert.equal(pool.idleCount, pool.totalCount);
  assert.equal((await withReadLane(() => pool.query(connection, [7]))).rows[0].n, 7);
});

test('a write in its own database transaction does not join the lane', async () => {
  await withReadLane(async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO ${TABLE} (id) VALUES (1)`);
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${TABLE}`)).rows[0].n, 0);
      await client.query('ROLLBACK');
    } finally { client.release(); }
  });
});
