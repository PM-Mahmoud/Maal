// Prints the request waterfall of one cold page load: when each file was asked for and finished.
import { ORIGIN as O, launch, signedIn } from './paths.mjs';

const path = process.argv[2] || '/app';
const b = await launch();
const c = await signedIn(b);
const g = await c.newPage(); const cdp = await c.newCDPSession(g);
await cdp.send('Network.enable');
const reqs = new Map(); let t0 = 0;
cdp.on('Network.requestWillBeSent', (e) => { if (!t0) t0 = e.timestamp; reqs.set(e.requestId, { url: e.request.url.replace(O, ''), start: e.timestamp, init: e.initiator?.type, prio: e.request.initialPriority }); });
cdp.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (r) r.ttfb = e.timestamp; });
cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) { r.end = e.timestamp; r.wire = e.encodedDataLength; } });
await g.goto(O + path, { waitUntil: 'load' }); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(500);
const ms = (t) => String(Math.round((t - t0) * 1000)).padStart(5);
// Group requests into waves by start time (10 ms buckets) to show the depth of the chain.
const rows = [...reqs.values()].sort((a, b) => a.start - b.start);
const waves = [];
for (const r of rows) { const last = waves[waves.length - 1]; if (last && (r.start - last.start) * 1000 < 12) { last.items.push(r); last.endMax = Math.max(last.endMax, r.end || 0); } else waves.push({ start: r.start, items: [r], endMax: r.end || 0 }); }
for (const w of waves) {
  const kinds = {}; for (const r of w.items) { const k = r.url.includes('/api/') ? 'api' : /\.js/.test(r.url) ? 'js' : /\.css/.test(r.url) ? 'css' : /woff2/.test(r.url) ? 'font' : /\.(png|svg|jpg|webp)/.test(r.url) ? 'img' : 'doc'; kinds[k] = (kinds[k] || 0) + 1; }
  console.log(`${ms(w.start)} -> ${ms(w.endMax)}  ${w.items.length} requests ${JSON.stringify(kinds)}  ${w.items.slice(0, 3).map((r) => r.url.slice(0, 50)).join(' , ')}`);
}
const paints = await g.evaluate(() => performance.getEntriesByType('paint').map((p) => [p.name, Math.round(p.startTime)]));
console.log(JSON.stringify(paints));
await b.close();
