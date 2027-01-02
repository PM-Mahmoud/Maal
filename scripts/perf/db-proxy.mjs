// A PostgreSQL wire proxy for timing work. Plain TCP (DATABASE_SSL=disable).
//
// It holds every message to the database back by a fixed delay, which stands in
// for the distance between the app and its database, and counts two things:
//   statements  SQL statements sent
//   roundTrips  times a connection went from idle to waiting. Statements sent
//               together down one connection (a pipeline) wait once.
//
//   node scripts/perf/db-proxy.mjs     6432 -> 5432, control on 6433
//   GET :6433/reset[?log=1]            zero the counters (and keep the SQL text)
//   GET :6433/stats                    the counters
//   GET :6433/delay?ms=2               change the delay
import net from 'node:net';
import http from 'node:http';

let delay = Number(process.env.DELAY_MS || 0);
const stats = { roundTrips: 0, statements: 0, bytesIn: 0, bytesOut: 0, peakBusy: 0, connections: 0, log: [] };
let busy = 0;
let keepLog = false;
const reset = () => Object.assign(stats, { roundTrips: 0, statements: 0, bytesIn: 0, bytesOut: 0, peakBusy: busy, log: [] });

/** Calls onMessage(type, body) for each whole message; keeps the rest for the next chunk. */
function messages(hasStartup, onMessage) {
  let pending = Buffer.alloc(0);
  let started = !hasStartup;
  return (chunk) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    for (;;) {
      const head = started ? 1 : 0; // the startup packet has no type byte
      if (pending.length < head + 4) return;
      const end = head + pending.readUInt32BE(head);
      if (pending.length < end) return;
      if (started) onMessage(String.fromCharCode(pending[0]), pending.subarray(5, end));
      else {
        const code = end >= 8 ? pending.readUInt32BE(4) : 0;
        started = code !== 80877103 && code !== 80877104; // not an SSL or GSS request
      }
      pending = pending.subarray(end);
    }
  };
}
const text = (body, from = 0) => body.subarray(from, body.indexOf(0, from)).toString('utf8');

net.createServer((client) => {
  const upstream = net.connect(Number(process.env.PGPORT || 5432), '127.0.0.1');
  stats.connections += 1;
  client.setNoDelay(true);
  upstream.setNoDelay(true);
  let waiting = 0; // ReadyForQuery messages still to come
  const parsed = new Map();
  let bound = '';
  const ask = () => {
    if (!waiting) { stats.roundTrips += 1; busy += 1; stats.peakBusy = Math.max(stats.peakBusy, busy); }
    waiting += 1;
  };
  const fromApp = messages(true, (type, body) => {
    // A named statement is parsed once and then bound by its name.
    if (type === 'P') parsed.set(text(body), text(body, body.indexOf(0) + 1));
    if (type === 'B') bound = text(body, body.indexOf(0) + 1);
    if (type === 'Q' || type === 'E') {
      stats.statements += 1;
      if (keepLog) stats.log.push(type === 'Q' ? text(body) : parsed.get(bound));
    }
    if (type === 'Q' || type === 'S') ask();
  });
  const fromDatabase = messages(false, (type) => {
    if (type === 'Z' && waiting) { waiting -= 1; if (!waiting) busy -= 1; }
  });
  client.on('data', (chunk) => {
    stats.bytesOut += chunk.length;
    fromApp(chunk);
    // Every chunk waits the same time, so they stay in order.
    if (delay > 0) setTimeout(() => upstream.write(chunk), delay); else upstream.write(chunk);
  });
  upstream.on('data', (chunk) => {
    stats.bytesIn += chunk.length;
    fromDatabase(chunk);
    client.write(chunk);
  });
  const close = () => { if (waiting) { busy -= 1; waiting = 0; } client.destroy(); upstream.destroy(); };
  for (const socket of [client, upstream]) socket.on('error', close).on('close', close);
}).listen(6432, '127.0.0.1');

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/reset') { keepLog = url.searchParams.get('log') === '1'; reset(); }
  if (url.pathname === '/delay') delay = Number(url.searchParams.get('ms') || 0);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ delay, ...stats }));
}).listen(6433, '127.0.0.1', () => console.log('database proxy on 6432, control on 6433, delay', delay, 'ms'));
