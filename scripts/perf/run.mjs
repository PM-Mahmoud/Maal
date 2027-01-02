// npm run perf: measures the signed-in website on this machine and prints it
// beside scripts/perf/budgets.mjs. See README.md for what it needs.
//
// It makes its own database (maal_perf) on a local PostgreSQL, so nothing it
// does can reach real members.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { API, PAGES } from './budgets.mjs';
import { ORIGIN, PID_FILE, ROOT, WORK, proxy } from './paths.mjs';

const USER = process.env.PGUSER || 'postgres';
const PASSWORD = process.env.PGPASSWORD || 'postgres';
const NAME = 'maal_perf';
const DELAY = Number(process.env.DELAY_MS || 2);
const PORT = new URL(ORIGIN).port || '3100';
const local = (port) => `postgresql://127.0.0.1:${port}/${NAME}`;
// Only what the kit needs: a hosted database address or a live key in this shell
// must not reach the server or the migrations it starts.
const shell = Object.fromEntries(['PATH', 'HOME', 'LANG', 'MAAL_CHROMIUM_PATH', 'LIST', 'N'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const env = {
  ...shell, PERF_DIR: WORK, DATABASE_URL: local(6432), MIGRATION_DATABASE_URL: local(6432), PGPORT: process.env.PGPORT || '5432', PGUSER: USER, PGPASSWORD: PASSWORD, DATABASE_SSL: 'disable', SEED_SAMPLE_MEMBER: 'true',
  WAITLIST_GATE: 'off', PORT, NODE_ENV: 'development', TZ: 'UTC', SESSION_SECRET: 'perf-kit-local-only-not-a-real-secret',
};
const script = (name) => path.join(ROOT, 'scripts/perf', name);
const node = (args, extra = {}, quiet = false) => {
  const run = spawnSync(process.execPath, args, { cwd: ROOT, env: { ...env, ...extra }, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`${args[0]} failed\n${run.stderr || ''}`);
};
const psql = (db, ...args) => execFileSync('psql', ['-h', '127.0.0.1', '-p', process.env.PGPORT || '5432', '-U', USER, '-qAt', '-v', 'ON_ERROR_STOP=1', db, ...args],
  { env: { ...shell, PGPASSWORD: PASSWORD }, encoding: 'utf8' });
const answers = async (url) => { try { await fetch(url, { headers: { connection: 'close' } }); return true; } catch { return false; } };
const until = async (url, child) => {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`${child.spawnargs.at(-1)} stopped. Its log is in ${WORK}.`);
    try { await fetch(url, { headers: { connection: 'close' } }); return; } catch { await new Promise((done) => setTimeout(done, 100)); }
  }
  throw new Error(`Nothing answered on ${url}`);
};

const running = [];
const start = (args, log) => {
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', fs.openSync(path.join(WORK, log), 'w'), fs.openSync(path.join(WORK, `${log}.err`), 'w')] });
  running.push(child);
  return child;
};

function table(title, results, budgets) {
  console.log(`\n${title}`);
  let over = 0;
  for (const [name, { limit = {}, goal = {} }] of Object.entries(budgets)) {
    const row = results.find((r) => r.path === name);
    if (!row) continue;
    const cells = [...new Set([...Object.keys(limit), ...Object.keys(goal)])].map((key) => {
      const bad = limit[key] !== undefined && row[key] > limit[key];
      if (bad) over += 1;
      return `${key} ${row[key]}${limit[key] !== undefined ? ` of ${limit[key]}` : ''}${goal[key] !== undefined ? ` (goal ${goal[key]})` : ''}${bad ? ' OVER' : ''}`;
    });
    console.log(`  ${name}\n    ${cells.join(' | ')}`);
  }
  return over;
}
const results = (name) => JSON.parse(fs.readFileSync(path.join(WORK, `results-${name}.json`)));

if (!['localhost', '127.0.0.1'].includes(new URL(ORIGIN).hostname)) throw new Error('npm run perf measures this machine only.');
for (const url of ['http://127.0.0.1:6433/stats', ORIGIN]) {
  if (await answers(url)) throw new Error(`Something already answers on ${url}. Stop it first, or its figures would be taken for these.`);
}

try {
  await until('http://127.0.0.1:6433/stats', start([script('db-proxy.mjs')], 'db-proxy.log'));
  if (!process.env.KEEP_DATA) {
    psql('postgres', '-c', `DROP DATABASE IF EXISTS ${NAME}`);
    psql('postgres', '-c', `CREATE DATABASE ${NAME}`);
    node(['migrate.js'], {}, true);
    node(['scripts/seed-local.js'], {}, true);
    psql(NAME, '-f', script('grow-sample-member.sql'));
  }
  const server = start([...(process.env.SERVER_FLAGS || '').split(' ').filter(Boolean), 'server.js'], 'server.log');
  fs.writeFileSync(PID_FILE, String(server.pid));
  await until(`${ORIGIN}/login`, server);
  node([script('pages.mjs'), 'login'], {}, true);
  await proxy(`/delay?ms=${DELAY}`);

  const only = process.env.ONLY || 'api,pages,interact';
  let over = 0;
  if (only.includes('api')) {
    node([script('api.mjs'), 'perf']);
    over += table(`API calls, ${DELAY} ms per database round trip`, results('api-perf'), API);
  }
  if (only.includes('pages')) {
    if (!fs.existsSync(path.join(WORK, 'h2.key'))) {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=localhost',
        '-keyout', path.join(WORK, 'h2.key'), '-out', path.join(WORK, 'h2.crt')], { stdio: 'ignore' });
    }
    start([script('edge-proxy.mjs')], 'edge-proxy.log');
    await new Promise((done) => setTimeout(done, 500));
    const cold = { ORIGIN: 'https://localhost:3443', PAGES: Object.keys(PAGES).join(',') };
    // Perth to Sydney is about 50 ms. The phone is 4x slower with a mobile connection.
    node([script('pages.mjs'), 'pages', 'perf-laptop'], { ...cold, NET: '50,50,20' });
    over += table('First visit, laptop in Perth', results('pages-perf-laptop'), PAGES);
    node([script('pages.mjs'), 'pages', 'perf-phone'], { ...cold, NET: '60,20,10', CPU: '4' });
  }
  if (only.includes('interact')) node([script('interact.mjs')]);
  console.log(over ? `\n${over} over budget.` : '\nEverything is inside its budget.');
  process.exitCode = over ? 1 : 0;
} finally {
  for (const child of running) child.kill();
}
