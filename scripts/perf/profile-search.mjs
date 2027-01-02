import { ORIGIN as O, launch, signedIn } from './paths.mjs';

const b = await launch();
const c = await signedIn(b);
const g = await c.newPage(); const cdp = await c.newCDPSession(g);
await g.goto(O + '/app/transactions'); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(800);
await g.locator('input[type=search]').first().click();
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start');
for (const ch of 'woolw') { await g.keyboard.type(ch); await g.waitForTimeout(400); }
const { profile: p } = await cdp.send('Profiler.stop');
const byId = new Map(p.nodes.map((n) => [n.id, n])); const self = new Map(); let total = 0;
p.samples.forEach((id, i) => { const d = p.timeDeltas[i] || 0; total += d; self.set(id, (self.get(id) || 0) + d); });
const parent = new Map(); for (const n of p.nodes) for (const ch of n.children || []) parent.set(ch, n.id);
const nm = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.replace(O, '')}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
const fn = new Map(), incl = new Map();
for (const [id, t] of self) { const k = nm(byId.get(id)); fn.set(k, (fn.get(k) || 0) + t); const seen = new Set(); let cur = id; while (cur != null) { const kk = nm(byId.get(cur)); if (!seen.has(kk)) { seen.add(kk); incl.set(kk, (incl.get(kk) || 0) + t); } cur = parent.get(cur); } }
const show = (m, n, f = () => true) => [...m].filter(([k]) => f(k)).sort((a, b) => b[1] - a[1]).slice(0, n).forEach(([k, t]) => console.log(`${(t / 1000).toFixed(1).padStart(7)} ms  ${k}`));
console.log('5 keystrokes, no CPU slow-down. total sampled', (total / 1000).toFixed(0)); console.log('== self'); show(fn, 14, (k) => !k.startsWith('(idle)')); console.log('== inclusive (non-index chunks)'); show(incl, 16, (k) => !/index-CSHL|^\(/.test(k));
await b.close();
