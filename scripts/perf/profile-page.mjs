// CPU profile of one cold page load in Chrome, summed by script file and by function.
import { ORIGIN as O, launch, signedIn } from './paths.mjs';

const path = process.argv[2] || '/app';
const b = await launch();
const c = await signedIn(b);
const g = await c.newPage(); const cdp = await c.newCDPSession(g);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start');
await g.goto(O + path); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(500);
const { profile: p } = await cdp.send('Profiler.stop');
const byId = new Map(p.nodes.map((n) => [n.id, n])); const self = new Map(); let total = 0;
p.samples.forEach((id, i) => { const d = p.timeDeltas[i] || 0; total += d; self.set(id, (self.get(id) || 0) + d); });
const file = new Map(), fn = new Map();
for (const [id, t] of self) { const n = byId.get(id); const f = n.callFrame.url.replace(O, '') || `(${n.callFrame.functionName})`; file.set(f, (file.get(f) || 0) + t); const k = `${n.callFrame.functionName || '(anon)'} ${f}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`; fn.set(k, (fn.get(k) || 0) + t); }
const show = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).forEach(([k, t]) => console.log(`${(t / 1000).toFixed(1).padStart(7)} ms  ${k}`));
console.log('total sampled', (total / 1000).toFixed(0), 'ms'); console.log('== by file'); show(file, 22); console.log('== by function'); show(fn, 25);
await b.close();
