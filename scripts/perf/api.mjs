// Times each API call on its own, one at a time, as the sample member.
//   node scripts/perf/api.mjs <label>     every call in api-list.txt
//   LIST=/api/v1/home?from=2026-02-01 N=40 node scripts/perf/api.mjs home
// Prints the median and fastest of N, the database round trips and statements,
// the body size, and how long the server's own process was busy.
import fs from 'node:fs';
import { ORIGIN, PID_FILE, SIGN_IN, median, proxy, save } from './paths.mjs';

const N = Number(process.env.N || 15);
const cookie = JSON.parse(fs.readFileSync(SIGN_IN)).cookies.map((c) => `${c.name}=${c.value}`).join('; ');
const list = (process.env.LIST || fs.readFileSync(new URL('./api-list.txt', import.meta.url), 'utf8'))
  .split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
const pid = Number(fs.readFileSync(PID_FILE, 'utf8'));
// Milliseconds of processor time so far (the clock ticks 100 times a second).
// Linux only: elsewhere the figure is left at 0.
const cpu = () => {
  if (!fs.existsSync(`/proc/${pid}/stat`)) return 0;
  const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(fields[11]) + Number(fields[12])) * 10;
};

const rows = [];
let failed = 0;
for (const path of list) {
  const call = async () => {
    const started = performance.now();
    const res = await fetch(ORIGIN + path, { headers: { cookie, 'accept-encoding': 'identity' } });
    const body = await res.arrayBuffer();
    return { ms: performance.now() - started, bytes: body.byteLength, status: res.status };
  };
  await call(); // the first call compiles code
  await proxy('/reset');
  const before = cpu();
  const runs = [];
  for (let i = 0; i < N; i++) runs.push(await call());
  const db = await proxy('/stats');
  if (runs.some((r) => r.status !== 200)) failed += 1;
  const row = {
    path, status: runs[0].status,
    medianMs: +median(runs.map((r) => r.ms)).toFixed(1), minMs: +Math.min(...runs.map((r) => r.ms)).toFixed(1),
    trips: +(db.roundTrips / N).toFixed(1), statements: +(db.statements / N).toFixed(1),
    dbKB: Math.round(db.bytesIn / N / 1024), bodyKB: +(runs[0].bytes / 1024).toFixed(1), cpuMs: +((cpu() - before) / N).toFixed(1),
  };
  rows.push(row);
  console.log(`${path.padEnd(70)} ${row.status} | median ${String(row.medianMs).padStart(6)} ms, fastest ${String(row.minMs).padStart(6)} | `
    + `trips ${String(row.trips).padStart(4)}, statements ${String(row.statements).padStart(4)}, ${String(row.dbKB).padStart(5)} KB | body ${String(row.bodyKB).padStart(7)} KB | cpu ${row.cpuMs} ms`);
}
if (failed) { console.error(`${failed} calls failed, so their times mean nothing.`); process.exitCode = 1; }
save(`api-${process.argv[2] || 'run'}`, rows);
