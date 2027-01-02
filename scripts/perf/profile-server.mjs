// Summarises a V8 .cpuprofile: self time by function and by file, and inclusive time by function.
import fs from 'node:fs';
const p = JSON.parse(fs.readFileSync(process.argv[2]));
const top = Number(process.argv[3] || 35);
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const self = new Map();
const dt = p.timeDeltas; let total = 0;
for (let i = 0; i < p.samples.length; i++) { const d = dt[i] || 0; total += d; self.set(p.samples[i], (self.get(p.samples[i]) || 0) + d); }
const parent = new Map(); for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.replace(/^file:\/\/.*\/maal\//, '').replace(/^.*node_modules\//, 'nm/')}:${n.callFrame.lineNumber + 1}`;
const fSelf = new Map(), fileSelf = new Map(), incl = new Map();
for (const [id, t] of self) {
  const n = byId.get(id); const k = name(n); fSelf.set(k, (fSelf.get(k) || 0) + t);
  const file = n.callFrame.url.replace(/^file:\/\/.*\/maal\//, '').replace(/^.*node_modules\/((@[^/]+\/)?[^/]+).*/, 'nm/$1') || '(native)'; fileSelf.set(file, (fileSelf.get(file) || 0) + t);
  const seen = new Set(); let cur = id;
  while (cur != null) { const kk = name(byId.get(cur)); if (!seen.has(kk)) { seen.add(kk); incl.set(kk, (incl.get(kk) || 0) + t); } cur = parent.get(cur); }
}
const idle = [...fSelf].filter(([k]) => /^\((idle|program)\)/.test(k)).reduce((a, [, t]) => a + t, 0);
const busy = total - idle;
const show = (title, m, filter = () => true) => { console.log(`\n== ${title}`); [...m].filter(([k]) => filter(k)).sort((a, b) => b[1] - a[1]).slice(0, top).forEach(([k, t]) => console.log(`${(t / 1000).toFixed(0).padStart(7)} ms ${(100 * t / busy).toFixed(1).padStart(5)}%  ${k}`)); };
console.log(`total ${(total / 1000).toFixed(0)} ms, busy ${(busy / 1000).toFixed(0)} ms`);
show('self time by function', fSelf, (k) => !/^\((idle|program)\)/.test(k));
show('self time by file', fileSelf);
show('inclusive time, app code only', incl, (k) => !/nm\/|node:|^\(/.test(k) && / (db|lib|routes|services|shared|server)/.test(k));
