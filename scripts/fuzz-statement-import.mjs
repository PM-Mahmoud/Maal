// Fuzzes the bank statement import: the `upkeep` skill's fuzz job. Not part of npm test.
//   node scripts/fuzz-statement-import.mjs <repo> [files=10000] [seed=20270102]
// Files are built from known rows in whole cents, so the right answer never comes from the code under test.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const m = await import(pathToFileURL(path.join(path.resolve(process.argv[2]), 'shared/transactions-list.mjs')));
const files = Number(process.argv[3]) || 10000;
let state = Number(process.argv[4]) || 20270102;
function random() { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const int = (n) => Math.floor(random() * n), pick = (l) => l[int(l.length)], chance = (p) => random() < p;
const faults = {}; const seen = {};
const fault = (k, i, g, w) => (faults[k] ??= []).push(`${JSON.stringify(i).slice(0, 330)}\n     got ${JSON.stringify(g)?.slice(0, 260)}\n    want ${JSON.stringify(w)?.slice(0, 260)}`);
const today = new Date(Date.UTC(2027, 0, 2, 12));
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const p2 = (n) => String(n).padStart(2, '0');
function read(text, opts = {}) { // the same steps as readStatementFile, upload and showPreview
  const cells = m.parseCsv(text.trimStart(), { rejectUnclosedQuotes: true });
  if (!cells.length) return { error: 'empty' };
  const s = m.statementColumns(cells[0], true), header = s.date >= 0;
  const columns = opts.columns ?? (header ? s : m.statementColumns(undefined, false));
  return m.parseMappedStatement(cells, { hasHeader: header, columns, split: columns.amount < 0 && columns.debit >= 0 && columns.credit >= 0, today });
}
const WORDS = ['COLES 0423','Café Zoë','Rent, unit 4','O’Brien & Co','7-ELEVEN','Transfer to savings','PAYPAL *STEAM','Salary','ATM 12/11','Smith; J','Line\nbreak','say "hi"','6" SUB','Credit interest','Opening balance fee refund','=1+1','ü'];
function makeRow() {
  const d = new Date(Date.UTC(2020 + int(6), int(12), 1 + int(31)));
  const y = d.getUTCFullYear(), mo = d.getUTCMonth(), day = d.getUTCDate();
  const cents = pick([() => int(1000), () => int(1e6), () => int(1e9), () => 1 + int(99)])() || 1;
  return { iso: `${y}-${p2(mo + 1)}-${p2(day)}`, y, mo, day, desc: Array.from({ length: 1 + int(2) }, () => pick(WORDS)).join(' '), cents, out: chance(.6) };
}
const dateText = (r, st) => [r.iso, `${p2(r.day)}/${p2(r.mo+1)}/${r.y}`, `${r.day}/${r.mo+1}/${String(r.y).slice(2)}`, `${p2(r.day)} ${MON[r.mo]} ${r.y}`, `${r.day}-${MON[r.mo]}-${String(r.y).slice(2)}`, `${p2(r.day)}.${p2(r.mo+1)}.${r.y}`][st];
function money(c, commas, cur) { let w = String(Math.floor(c / 100)); if (commas) w = w.replace(/\B(?=(\d{3})+$)/g, ','); return `${cur}${w}.${p2(c % 100)}`; }
const signed = (r, st, com, cur) => { const a = money(r.cents, com, cur); return st === 0 ? (r.out ? '-' + a : a) : st === 1 ? (r.out ? `(${a})` : a) : st === 2 ? `${a} ${r.out ? 'DR' : 'CR'}` : (r.out ? '-' : '+') + a; };
const tuples = (rows) => rows.map((r) => [r.occurred_on, r.description, Math.round(r.amount * 100)]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (let f = 0; f < files; f++) {
  const rows = Array.from({ length: 1 + int(8) }, makeRow);
  const split = chance(.4), ds = int(6), st = int(4), com = chance(.5), cur = pick(['', '', '$', 'AUD ']);
  const eol = pick(['\n', '\r\n', '\r']), always = chance(.4), header = split || chance(.7);
  const zero = pick(['', '0.00']), debitMinus = chance(.3);
  let cols = split ? ['date','desc','debit','credit'] : ['date','desc','amount'];
  if (header) { cols = [...cols, ...(chance(.5) ? ['balance'] : []), ...(chance(.3) ? ['ref'] : [])].map((c) => [random(), c]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); }
  else if (chance(.5)) cols.push('balance');
  const H = { date: ['Date','Transaction Date','posting_date'], desc: ['Description','Narration','Transaction Details'], amount: ['Amount','Amount (AUD)'], debit: ['Debit','Withdrawals','Debit Amount'], credit: ['Credit','Deposits','Credit Amount'], balance: ['Balance'], ref: ['Reference'] };
  const q = (v) => (always || /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = header ? [cols.map((c) => q(pick(H[c]))).join(',')] : [];
  for (const r of rows) lines.push(cols.map((c) => q({ date: () => dateText(r, ds), desc: () => r.desc, amount: () => signed(r, st, com, cur), debit: () => r.out ? (debitMinus ? '-' : '') + money(r.cents, com, cur) : zero, credit: () => r.out ? zero : money(r.cents, com, cur), balance: () => money(int(1e7), com, cur), ref: () => String(int(1e6)) }[c]())).join(','));
  if (chance(.2)) lines.push('Closing balance'); if (chance(.2)) lines.push('');
  const text = (chance(.3) ? '\ufeff' : '') + lines.join(eol) + (chance(.7) ? eol : '');
  const want = rows.map((r) => [r.iso, r.desc.trim().slice(0, 160), r.out ? -r.cents : r.cents]);
  const kind = split ? 'two columns' : 'one column';
  let got; try { got = read(text); } catch (e) { fault('crash on a good file', text, e.message, want); continue; }
  if (got.error) fault(`good file refused, ${kind}`, text, got.error, want);
  else if (!same(tuples(got.rows), want)) fault(`wrong rows, ${kind}`, text, tuples(got.rows), want);
  else { const again = m.previewStatementRows(got.rows, got.rows.map(m.rowFingerprint)); if (again.rows.length || again.skipped !== rows.length) fault('second upload adds rows', text, again.rows.length, 0); }
  seen[kind] = (seen[kind] || 0) + 1;
  // A file with an unquoted inch mark or quote inside a description must be read right or refused, never lose rows.
  const plain = rows.map((r) => [dateText(r, ds), chance(.4) ? '6" SUB' : 'SHOP', money(r.cents, false, '')].join(','));
  let loose; try { loose = read(plain.join('\n')); } catch { loose = { error: 1 }; }
  if (!loose.error && loose.rows.length !== rows.length) fault('quote mark inside a description loses rows', plain.join('\n'), loose.rows.length, rows.length);
  // Damage: change, drop or add one character, or pure junk. Whatever is accepted must be a real date and a real amount.
  const at = int(text.length), ch = pick([...'0123456789.,-()"$\n\r\t eE+x٣０/']);
  for (const bad of [text.slice(0, at) + ch + text.slice(at + 1), text.slice(0, at) + text.slice(at + 1), Array.from({ length: int(60) }, () => pick([...'0123456789.,,,-()"$\n\n/ DRCRaudJan'])).join('')]) {
    let g; try { g = read(bad); } catch (e) { if (!/unclosed/.test(e.message)) fault('crash on a damaged file', bad, e.message, 'refused'); continue; }
    for (const r of g.rows ?? []) if (!/^\d{4}-\d\d-\d\d$/.test(r.occurred_on) || !Number.isFinite(r.amount) || !r.description || r.occurred_on > '2027-01-02') fault('bad row accepted', bad, r, 'refused');
  }
}
// The direction word wins over the column it sits in, or the row is refused.
for (const [line, want] of [['1/11/2026,Refund,10.00 CR,', 10], ['1/11/2026,Reversal,,10.00 DR', -10]]) {
  const g = read('Date,Description,Debit,Credit\n' + line); if (!g.error && g.rows[0].amount !== want) fault('DR/CR against its column', line, g.rows[0].amount, want);
}
const t0 = performance.now();
for (const t of ['"'.repeat(2e6), ','.repeat(2e6), '1/1/2026,a,' + '1,111'.repeat(4e5), '1/1/2026,a,' + ' '.repeat(2e6) + 'x', '1/1/2026,a,"' + '1,111'.repeat(4e5) + 'x"', '1/1/2026,a,1' + ' '.repeat(2e5) + 'x']) { try { read(t); } catch {} }
const ms = Math.round(performance.now() - t0); if (ms > 5000) fault('slow', 'very long cells', ms, 'under 5000 ms');
const total = Object.values(faults).reduce((n, l) => n + l.length, 0);
console.log(`${files} good files (${JSON.stringify(seen)} ok), ${files} loose, ${files * 3} damaged; long text ${ms} ms: ${total} faults`);
for (const [k, l] of Object.entries(faults)) console.log(`\n${k}: ${l.length}\n  ${l.sort((a, b) => a.length - b.length).slice(0, 3).join('\n  ')}`);
process.exitCode = total ? 1 : 0;
