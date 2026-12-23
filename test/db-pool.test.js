// The shared pg pool keeps connections warm between page views, and survives
// the database closing an idle one (HEL-172). Runs against a small fake
// PostgreSQL server in a child process, so it needs no database.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const FAKE_SERVER = `
  const net = require('node:net');
  const sockets = [];
  const message = (type, body) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const ready = message('Z', Buffer.from('I'));
  const server = net.createServer((socket) => {
    sockets.push(socket);
    let started = false;
    socket.on('error', () => {});
    socket.on('data', (data) => {
      if (!started) {
        started = true;
        socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready]));
      } else if (data[0] === 0x51) { // Q: simple query
        socket.write(Buffer.concat([message('C', Buffer.from('SELECT 0\\0')), ready]));
      }
    });
  });
  // What PostgreSQL sends when it shuts an idle connection.
  const terminate = (socket) => socket.end(message('E', Buffer.from(
    'SFATAL\\0C57P01\\0Mterminating connection due to administrator command\\0\\0')));
`;

function runChild(body) {
  return spawnSync(process.execPath, ['-e', `${FAKE_SERVER}
    server.listen(0, '127.0.0.1', async () => {
      process.env.DATABASE_URL = 'postgresql://u@127.0.0.1:' + server.address().port + '/d';
      const pool = require('./db/pool');
      ${body}
    });`], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 20_000 });
}

test('idle connections stay open for minutes, with TCP keepalive on', () => {
  const child = runChild(`
    const setKeepAlive = net.Socket.prototype.setKeepAlive;
    let keepAlive;
    net.Socket.prototype.setKeepAlive = function (...args) { keepAlive = args; return setKeepAlive.apply(this, args); };
    await pool.query('SELECT 1');
    console.log(JSON.stringify({ idle: pool.options.idleTimeoutMillis, keepAlive }));
    process.exit(0);`);
  assert.equal(child.status, 0, child.stderr);
  const { idle, keepAlive } = JSON.parse(child.stdout);
  assert.ok(idle >= 5 * 60_000 && idle <= 10 * 60_000, `idle timeout was ${idle}ms`);
  assert.equal(keepAlive[0], true);
  assert.ok(keepAlive[1] > 0 && keepAlive[1] < idle, 'the first probe goes out while the connection is idle');
});

test('the database closing an idle connection does not end the process', () => {
  const child = runChild(`
    await pool.query('SELECT 1');
    const removed = new Promise((resolve) => pool.once('remove', resolve));
    terminate(sockets[0]);
    await removed;
    await new Promise((resolve) => setImmediate(resolve));
    await pool.query('SELECT 1');
    console.log('connections: ' + sockets.length);
    process.exit(0);`);
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /connections: 2/);
  assert.match(child.stderr, /Idle database connection lost:.*57P01/);
  assert.doesNotMatch(child.stderr, /administrator command/, 'only the name and code are logged');
});

test('a finished script exits without waiting for the idle timeout', () => {
  const child = runChild(`
    await pool.query('SELECT 1');
    server.close();
    sockets.forEach((socket) => socket.unref());
    console.log('done');`);
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /done/);
});
