// Interaction cost at 4x CPU slow-down: time from an input event to the next paint (event timing).
import { ORIGIN as O, launch, signedIn } from './paths.mjs';
const b = await launch();
const c = await signedIn(b);
const g = await c.newPage(); const cdp = await c.newCDPSession(g);
await g.addInitScript(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push([e.name, Math.round(e.duration), Math.round(e.processingEnd - e.processingStart)]); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); });
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU || 4) });
const report = async (label) => { await g.waitForTimeout(700); const ev = await g.evaluate(() => { const e = window.__ev; window.__ev = []; return e; }); const worst = ev.filter((e) => /key|click|pointer|input/.test(e[0])).sort((a, b) => b[1] - a[1]).slice(0, 4); console.log(label.padEnd(44), 'worst events (name, input-to-paint ms, handler ms):', JSON.stringify(worst)); };
await g.goto(O + '/app/transactions'); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(800);
const search = g.locator('input[type=search], input[placeholder*="earch" i]').first();
if (await search.count()) { await search.click(); await g.evaluate(() => { window.__ev = []; }); for (const ch of 'woolw') { await g.keyboard.type(ch); await g.waitForTimeout(250); } await report('transactions: type "woolw" in search'); } else console.log('no search box found');
await g.goto(O + '/app/spending'); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(800);
const btns = await g.locator('main button').allInnerTexts(); console.log('spending buttons:', JSON.stringify(btns.slice(0, 30)));
for (const name of ['Income', 'Net', 'Spend']) { const t = g.getByRole('button', { name, exact: true }).or(g.getByRole('tab', { name, exact: true })).first(); if (await t.count()) { await g.evaluate(() => { window.__ev = []; }); await t.click(); await report(`spending: click ${name}`); } }
await g.goto(O + '/app'); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(800);
const hb = await g.locator('main button').allInnerTexts(); console.log('home buttons:', JSON.stringify(hb.slice(0, 30)));
for (const name of ['1M', '3M', '1Y', 'All', 'Cash', 'Investments']) { const t = g.getByRole('button', { name, exact: true }).or(g.getByRole('tab', { name, exact: true })).first(); if (await t.count()) { await g.evaluate(() => { window.__ev = []; }); await t.click().catch(() => {}); await report(`home: click ${name}`); } }
// scroll smoothness on transactions: frame times while scrolling
await g.goto(O + '/app/transactions'); await g.waitForLoadState('networkidle').catch(() => {}); await g.waitForTimeout(800);
const frames = await g.evaluate(async () => { const el = document.scrollingElement; const times = []; let last = performance.now(); return await new Promise((res) => { let n = 0; const step = () => { const now = performance.now(); times.push(now - last); last = now; window.scrollBy(0, 120); document.querySelectorAll('main, [data-scroll], .app-main').forEach((e) => e.scrollBy && e.scrollBy(0, 120)); if (++n < 90) requestAnimationFrame(step); else res(times); }; requestAnimationFrame(step); }); });
frames.sort((a, b) => a - b); console.log('transactions scroll: frame ms median', frames[45].toFixed(1), 'p95', frames[85].toFixed(1), 'max', frames[89].toFixed(1), '| frames over 16.7 ms:', frames.filter((f) => f > 17.5).length, 'of 90');
await b.close();
