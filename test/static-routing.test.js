'use strict';
// Deterministic tests for lib/static-assets.js (the static mounts server.js uses).
// A temp public/ folder mirrors the real layout; a catch-all stands in for the
// SPA handler. No database or network beyond a loopback server.
//  - /app/assets (a SPA route that is also a folder) must reach the SPA, not 301
//  - real files under public/ and /assets/* still serve 200
//  - missing files under the files-only folders are a plain 404 (HEL-110)

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { mountStatic, IMMUTABLE } = require('../lib/static-assets');

let passed = 0;
let failed = 0;

function makePublic() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maal-static-'));
  fs.mkdirSync(path.join(dir, 'app', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'css'));
  fs.writeFileSync(path.join(dir, 'app', 'index.html'), '<div id="root"></div>');
  fs.writeFileSync(path.join(dir, 'app', 'assets', 'app-abc.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'css', 'theme.css'), 'body{}');
  fs.writeFileSync(path.join(dir, 'favicon.png'), 'png');
  fs.mkdirSync(path.join(dir, 'fonts', 'LICENSES'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fonts', 'inter-latin.woff2'), 'woff2');
  fs.writeFileSync(path.join(dir, 'fonts', 'LICENSES', 'inter.txt'), 'OFL');
  fs.writeFileSync(path.join(dir, 'css', 'fonts.css'), '@font-face{}');
  return dir;
}

async function run() {
  const dir = makePublic();
  const app = express();
  mountStatic(app, dir, { sharedDir: path.join(__dirname, '..', 'shared') });
  app.use('*', (req, res) => res.status(200).send('SPA:' + req.originalUrl));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p) => {
    const res = await fetch(base + p, { redirect: 'manual' });
    return {
      status: res.status, body: await res.text(), location: res.headers.get('location'),
      cache: res.headers.get('cache-control'),
    };
  };

  const cases = [
    ['/app/assets reaches the SPA (no 301 to a trailing slash)', async () => {
      const r = await get('/app/assets');
      assert.strictEqual(r.status, 200, `got ${r.status} location=${r.location}`);
      assert.strictEqual(r.body, 'SPA:/app/assets');
    }],
    ['/app/assets/ (trailing slash) reaches the SPA', async () => {
      const r = await get('/app/assets/');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body, 'SPA:/app/assets/');
    }],
    ['/app and /css folders fall through instead of redirecting', async () => {
      assert.strictEqual((await get('/app')).body, 'SPA:/app');
      assert.strictEqual((await get('/css')).body, 'SPA:/css');
    }],
    ['bundle chunk served from /assets/*', async () => {
      const r = await get('/assets/app-abc.js');
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.body, 'console.log(1)');
    }],
    ['other static files still serve', async () => {
      assert.strictEqual((await get('/css/theme.css')).body, 'body{}');
      assert.strictEqual((await get('/favicon.png')).body, 'png');
      assert.strictEqual((await get('/app/assets/app-abc.js')).body, 'console.log(1)');
    }],
    ['hashed bundle files are cached for a year, immutable', async () => {
      assert.strictEqual((await get('/assets/app-abc.js')).cache, IMMUTABLE);
      assert.strictEqual((await get('/app/assets/app-abc.js')).cache, IMMUTABLE);
    }],
    ['missing bundle files are a 404, not the app page', async () => {
      for (const p of ['/app/assets/index-gone.js', '/assets/chunk-gone.css', '/css/gone.css', '/images/gone.png', '/js/gone.js']) {
        const r = await get(p);
        assert.strictEqual(r.status, 404, `${p} → ${r.status}`);
        assert.ok(!r.body.startsWith('SPA:'), `${p} reached the SPA`);
      }
    }],
    ['the 404 page animation module is served as JavaScript', async () => {
      const res = await fetch(base + '/js/collapsing-mark.mjs');
      assert.strictEqual(res.status, 200);
      assert.match(res.headers.get('content-type'), /javascript/);
      assert.match(await res.text(), /export function mountCollapsingMark/);
    }],
    ['self-hosted woff2 fonts are cached for a year; fonts.css and licences are not', async () => {
      assert.strictEqual((await get('/fonts/inter-latin.woff2')).cache, IMMUTABLE);
      assert.strictEqual((await get('/css/fonts.css')).cache, 'public, max-age=0');
      assert.strictEqual((await get('/fonts/LICENSES/inter.txt')).cache, 'public, max-age=0');
    }],
    ['/app/index.html redirects to /app instead of serving the un-nonced build file', async () => {
      const r = await get('/app/index.html');
      assert.strictEqual(r.status, 301);
      assert.strictEqual(r.location, '/app');
      const q = await get('/app/index.html?ref=x');
      assert.strictEqual(q.status, 301);
      assert.strictEqual(q.location, '/app?ref=x');
    }],
    ['unhashed static files keep revalidating (max-age=0)', async () => {
      assert.strictEqual((await get('/css/theme.css')).cache, 'public, max-age=0');
      assert.strictEqual((await get('/favicon.png')).cache, 'public, max-age=0');
    }],
  ];

  for (const [name, fn] of cases) {
    try { await fn(); passed++; console.log(`  ok  ${name}`); }
    catch (e) { failed++; console.error(`  FAIL ${name}\n       ${e.message}`); }
  }
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nstatic-routing: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
