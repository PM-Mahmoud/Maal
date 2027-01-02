// Which files does every page load (the shell), and how big are they raw and brotli?
import { ORIGIN as O, ROOT, launch, signedIn } from './paths.mjs';
import fs from 'node:fs'; import zlib from 'node:zlib';
const pages = ['/app/settings/profile', '/app/advisor/', '/app', '/app/transactions', '/app/goals'];
const b = await launch(); const sets = {};
for (const p of pages) { const c = await signedIn(b); const g = await c.newPage(); const s = new Set(); g.on('request', (r) => { const u = r.url().replace(O, ''); if (/\.(js|css)$/.test(u)) s.add(u); }); await g.goto(O + p); await g.waitForLoadState('networkidle').catch(() => {}); sets[p] = s; await c.close(); }
await b.close();
const size = (u) => { const f = `${ROOT}/public` + (u.startsWith('/assets/') ? '/app' + u : u); const raw = fs.readFileSync(f); return { raw: raw.length, br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length, br11: zlib.brotliCompressSync(raw).length }; };
const common = [...sets[pages[0]]].filter((u) => pages.every((p) => sets[p].has(u)));
const tot = (list) => list.reduce((a, u) => { const s = size(u); a.raw += s.raw; a.br += s.br; a.br11 += s.br11; a.n += 1; return a; }, { n: 0, raw: 0, br: 0, br11: 0 });
const kb = (t) => `${t.n} files, ${Math.round(t.raw / 1024)} KB raw, ${Math.round(t.br / 1024)} KB brotli-5 (edge default-ish), ${Math.round(t.br11 / 1024)} KB brotli-11`;
console.log('shell JS (on every page):', kb(tot(common.filter((u) => u.endsWith('.js')))));
console.log('shell CSS (on every page):', kb(tot(common.filter((u) => u.endsWith('.css')))));
for (const p of pages) { const extra = [...sets[p]].filter((u) => !common.includes(u)); console.log(p, 'extra JS:', kb(tot(extra.filter((u) => u.endsWith('.js')))), '| extra CSS:', kb(tot(extra.filter((u) => u.endsWith('.css'))))); }
console.log('\nbiggest shell files:'); common.map((u) => [u, size(u)]).sort((a, b) => b[1].raw - a[1].raw).slice(0, 14).forEach(([u, s]) => console.log(`  ${String(Math.round(s.raw / 1024)).padStart(5)} KB raw ${String(Math.round(s.br11 / 1024)).padStart(4)} KB br  ${u}`));
const small = common.filter((u) => u.endsWith('.js') && size(u).raw < 2048).length; console.log('shell JS files under 2 KB:', small);
// If the whole shell were one file:
const all = Buffer.concat(common.filter((u) => u.endsWith('.js')).map((u) => fs.readFileSync(`${ROOT}/public/app` + u))); console.log('shell JS as one file, brotli-11:', Math.round(zlib.brotliCompressSync(all).length / 1024), 'KB');
