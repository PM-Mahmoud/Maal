// Times the signed-in app page by page against a local server.
//   node scripts/perf/pages.mjs login            save the sample member's sign-in
//   node scripts/perf/pages.mjs pages <label>    cold load of each page (empty browser cache)
//   node scripts/perf/pages.mjs nav <label>      in-app moves from Home to each page
// Env: CPU=4 slows the browser's CPU 4x; NET="rttMs,downMbps,upMbps" shapes the network.
import { ORIGIN as O, SIGN_IN, launch, signedIn, proxy, save } from './paths.mjs';

const mode = process.argv[2];
const label = process.argv[3] || 'run';
const CPU = Number(process.env.CPU || 1);
const NET = process.env.NET ? process.env.NET.split(',').map(Number) : null;
const PAGES = (process.env.PAGES || '/app,/app/spending,/app/transactions,/app/spending/budget,/app/spending/recurring,/app/spending/reports,/app/invest,/app/invest/holdings,/app/goals,/app/forecast,/app/financial-health,/app/accounts/,/app/advisor/,/app/services/zakat,/app/vault,/app/settings/profile').split(',');

const b = await launch();

if (mode === 'login') {
  const c = await b.newContext(); const g = await c.newPage();
  await g.goto(O + '/login');
  await g.fill('input[type=email]', 'alex.morgan@example.com');
  await g.fill('input[type=password]', 'HelloMaal-demo-1');
  await g.locator('form button[type=submit]').first().click();
  await g.waitForTimeout(3000);
  const me = await g.request.get(O + '/api/me');
  if (new URL(g.url()).pathname === '/login' || !me.ok()) throw new Error('The sample member could not sign in.');
  await c.storageState({ path: SIGN_IN }); await b.close(); process.exit(0);
}

async function instrument(c) {
  const g = await c.newPage();
  const cdp = await c.newCDPSession(g);
  await cdp.send('Network.enable'); await cdp.send('Performance.enable');
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  if (NET) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: NET[0], downloadThroughput: NET[1] * 125000, uploadThroughput: NET[2] * 125000 });
  const reqs = new Map();
  cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, { url: e.request.url, method: e.request.method, type: e.type, start: e.timestamp }));
  cdp.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.ttfb = e.timestamp; r.fromCache = e.response.fromDiskCache || e.response.fromPrefetchCache; r.mime = e.response.mimeType; } });
  cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) { r.end = e.timestamp; r.wire = e.encodedDataLength; } });
  cdp.on('Network.dataReceived', (e) => { const r = reqs.get(e.requestId); if (r) r.body = (r.body || 0) + e.dataLength; });
  await g.addInitScript(() => {
    window.__lcp = 0; window.__long = 0; window.__longN = 0; window.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__long += Math.max(0, e.duration - 50); window.__longN += 1; } }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  return { g, cdp, reqs };
}
const perf = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
function summarise(reqs, t0) {
  const all = [...reqs.values()].filter((r) => r.url.startsWith(O));
  const api = all.filter((r) => r.url.includes('/api/'));
  const js = all.filter((r) => /\.js(\?|$)/.test(r.url));
  const css = all.filter((r) => /\.css(\?|$)/.test(r.url));
  const sum = (a, k) => a.reduce((n, r) => n + (r[k] || 0), 0);
  const lastApi = Math.max(0, ...api.map((r) => r.end || r.ttfb || 0));
  return {
    requests: all.length, api: api.length, jsFiles: js.length, cssFiles: css.length,
    jsBodyKB: Math.round(sum(js, 'body') / 1024), cssBodyKB: Math.round(sum(css, 'body') / 1024), apiBodyKB: Math.round(sum(api, 'body') / 1024),
    lastApiMs: lastApi ? Math.round((lastApi - t0) * 1000) : 0,
    apiList: api.map((r) => `${r.method} ${r.url.slice(O.length)} ${r.status} ${Math.round(((r.end || r.ttfb) - r.start) * 1000)}ms ${Math.round((r.body || 0) / 1024 * 10) / 10}KB`),
  };
}

const out = [];
if (mode === 'pages') {
  for (const path of PAGES) {
    const c = await signedIn(b);
    if (process.env.WARM) { const w = await c.newPage(); await w.goto(O + path, { waitUntil: 'load' }); await w.waitForLoadState('networkidle').catch(() => {}); await w.waitForTimeout(500); await w.close(); }
    const { g, cdp, reqs } = await instrument(c);
    await proxy('/reset');
    const t0wall = Date.now();
    let t0 = 0; cdp.once('Network.requestWillBeSent', (e) => { t0 = e.timestamp; });
    await g.goto(O + path, { waitUntil: 'load' });
    await g.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await g.waitForTimeout(800);
    const idleMs = Date.now() - t0wall - 800;
    const web = await g.evaluate(() => ({ lcp: Math.round(window.__lcp), tbt: Math.round(window.__long), longTasks: window.__longN, cls: +window.__cls.toFixed(3),
      fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0), dom: document.querySelectorAll('*').length,
      nav: (() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; })() }));
    const m = await perf(cdp); const db = await proxy('/stats');
    const row = { path, ...web, idleMs, scriptMs: Math.round(m.ScriptDuration * 1000), layoutMs: Math.round(m.LayoutDuration * 1000), styleMs: Math.round(m.RecalcStyleDuration * 1000), taskMs: Math.round(m.TaskDuration * 1000), heapMB: Math.round(m.JSHeapUsedSize / 1048576),
      dbRoundTrips: db.roundTrips, dbStatements: db.statements, dbPeakBusy: db.peakBusy, dbBytesKB: Math.round(db.bytesIn / 1024), ...summarise(reqs, t0) };
    out.push(row);
    console.log(path.padEnd(28), `fcp ${row.fcp} lcp ${row.lcp} lastApi ${row.lastApiMs} idle ${row.idleMs} | req ${row.requests} api ${row.api} js ${row.jsFiles}/${row.jsBodyKB}KB css ${row.cssBodyKB}KB apiBody ${row.apiBodyKB}KB | db trips ${row.dbRoundTrips} peak ${row.dbPeakBusy} ${row.dbBytesKB}KB | script ${row.scriptMs} layout ${row.layoutMs} style ${row.styleMs} task ${row.taskMs} tbt ${row.tbt} dom ${row.dom} heap ${row.heapMB}`);
    await c.close();
  }
}
if (mode === 'nav') {
  // One tab: load Home, let it settle, then move inside the app to each page and back.
  const c = await signedIn(b);
  const { g, cdp, reqs } = await instrument(c);
  await g.goto(O + '/app', { waitUntil: 'load' }); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(1500);
  for (const path of PAGES.filter((p) => p !== '/app').concat(['/app'])) {
    reqs.clear(); await proxy('/reset'); const before = await perf(cdp);
    await g.evaluate(() => { window.__long = 0; window.__longN = 0; });
    const t0 = Date.now();
    const cdpT0 = (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'Timestamp').value;
    await g.evaluate((p) => { window.history.pushState({}, '', p); window.dispatchEvent(new PopStateEvent('popstate')); }, path);
    await g.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await g.waitForTimeout(800);
    const idleMs = Date.now() - t0 - 800;
    const after = await perf(cdp); const db = await proxy('/stats');
    const web = await g.evaluate(() => ({ tbt: Math.round(window.__long), longTasks: window.__longN, dom: document.querySelectorAll('*').length, url: location.pathname }));
    const s = summarise(reqs, cdpT0);
    const row = { path, ...web, idleMs, scriptMs: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000), layoutMs: Math.round((after.LayoutDuration - before.LayoutDuration) * 1000), styleMs: Math.round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000), taskMs: Math.round((after.TaskDuration - before.TaskDuration) * 1000),
      dbRoundTrips: db.roundTrips, dbPeakBusy: db.peakBusy, dbBytesKB: Math.round(db.bytesIn / 1024), ...s };
    out.push(row);
    console.log(path.padEnd(28), `-> ${web.url} idle ${row.idleMs} lastApi ${row.lastApiMs} | req ${row.requests} api ${row.api} js ${row.jsFiles}/${row.jsBodyKB}KB apiBody ${row.apiBodyKB}KB | db trips ${row.dbRoundTrips} peak ${row.dbPeakBusy} | script ${row.scriptMs} layout ${row.layoutMs} style ${row.styleMs} task ${row.taskMs} tbt ${row.tbt} dom ${row.dom}`);
  }
  await c.close();
}
save(`${mode}-${label}`, out);
await b.close();
