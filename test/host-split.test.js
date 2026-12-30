'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHostSplit, classifyPath, readConfig } = require('../lib/host-split');

const env = { APP_HOST: 'app.hellomaal.com', MARKETING_HOST: 'hellomaal.com' };

function run(split, { host, path, method = 'GET' }) {
  const [p] = path.split('?');
  const req = { method, path: p, originalUrl: path, get: (n) => (n.toLowerCase() === 'host' ? host : undefined) };
  const out = { passed: false };
  split(req, {
    locals: {},
    redirect(code, url) { out.code = code; out.url = url; },
    status(code) { out.code = code; return this; },
    type() { return this; },
    send(body) { out.body = body; },
  }, () => { out.passed = true; });
  return out;
}

test('off when APP_HOST is unset or names the marketing host', () => {
  assert.equal(readConfig({}), null);
  assert.equal(readConfig({ APP_HOST: 'hellomaal.com', MARKETING_HOST: 'hellomaal.com' }), null);
  assert.deepEqual(run(createHostSplit({}), { host: 'hellomaal.com', path: '/app' }), { passed: true });
});

test('MARKETING_HOST defaults to APP_HOST without its first label', () => {
  const cfg = readConfig({ APP_HOST: 'https://App.HelloMaal.com/' });
  assert.equal(cfg.appHost, 'app.hellomaal.com');
  assert.equal(cfg.marketingHost, 'hellomaal.com');
  assert.deepEqual([...cfg.publicHosts].sort(), ['app.hellomaal.com', 'hellomaal.com', 'www.hellomaal.com']);
});

test('paths are sorted into public, app and shared', () => {
  for (const p of ['/', '/pricing', '/terms', '/api/waitlist', '/api/waitlist/status', '/waitlist/confirm', '/robots.txt',
    '/llms.txt', '/score', '/score/calculate', '/score/quick-score.js', '/score/score-formula.js', '/guides/net-worth-australia']) {
    assert.equal(classifyPath(p), 'marketing', p);
  }
  for (const p of ['/app', '/app/home', '/login', '/signup', '/auth/google/callback', '/api/v1/me', '/billing/checkout', '/scores', '/guides', '/r/abc', '/admin', '/subscribe', '/welcome']) {
    assert.equal(classifyPath(p), 'app', p);
  }
  assert.equal(classifyPath('/health'), 'health');
  for (const p of ['/internal/health', '/billing/webhook', '/bank-feeds/bankfeed-a/webhook', '/.well-known/security.txt']) {
    assert.equal(classifyPath(p), 'shared', p);
  }
});

test('app paths on the marketing host go to the app host, keeping the query', () => {
  const split = createHostSplit(env);
  assert.deepEqual(run(split, { host: 'hellomaal.com', path: '/login?next=%2Fapp' }), {
    passed: false, code: 307, url: 'https://app.hellomaal.com/login?next=%2Fapp',
  });
  assert.equal(run(split, { host: 'hellomaal.com', path: '/api/v1/me', method: 'POST' }).code, 307);
});

test('public pages on the app host go to the marketing host; / opens the app', () => {
  const split = createHostSplit(env);
  assert.deepEqual(run(split, { host: 'app.hellomaal.com', path: '/pricing' }), {
    passed: false, code: 307, url: 'https://hellomaal.com/pricing',
  });
  assert.deepEqual(run(split, { host: 'app.hellomaal.com', path: '/' }), { passed: false, code: 302, url: '/app' });
  assert.equal(run(split, { host: 'app.hellomaal.com', path: '/robots.txt' }).body, 'User-agent: *\nDisallow: /\n');
});

test('each host serves its own pages, shared paths and other hosts pass through', () => {
  const split = createHostSplit(env);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/' }).passed, true);
  assert.equal(run(split, { host: 'app.hellomaal.com', path: '/app/home' }).passed, true);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/billing/webhook', method: 'POST' }).passed, true);
  assert.equal(run(split, { host: 'maal-x1.ondigitalocean.app', path: '/app' }).passed, true);
  assert.equal(run(split, { host: 'www.hellomaal.com', path: '/login' }).passed, true);
  assert.equal(run(split, { host: 'app.hellomaal.com:443', path: '/pricing' }).code, 307);
});

test('/health is hidden on the public hostnames and kept for the platform probe', () => {
  const split = createHostSplit(env);
  for (const host of ['hellomaal.com', 'www.hellomaal.com', 'app.hellomaal.com']) {
    assert.equal(run(split, { host, path: '/health' }).body, 'Not found', host);
  }
  assert.equal(run(split, { host: 'maal-x1.ondigitalocean.app', path: '/health' }).passed, true);
  assert.equal(run(split, { host: '10.0.0.5:8080', path: '/health' }).passed, true);
  assert.equal(run(createHostSplit({}), { host: 'hellomaal.com', path: '/health' }).passed, true, 'off without APP_HOST');
});

// ── Clean addresses and the admin host ─────────────────────────────────────

const appUrls = require('../lib/app-urls');
const manifest = require('../public/app/route-manifest.json').paths;
const sections = appUrls.sectionsFrom(manifest);
const full = { ...env, MARKETING_HOST: 'www.hellomaal.com', ADMIN_HOST: 'admin.hellomaal.com' };

function visit(path, { host = 'app.hellomaal.com', method = 'GET', cfg = full } = {}) {
  const req = { method, path: path.split('?')[0], url: path, originalUrl: path, get: (n) => (n.toLowerCase() === 'host' ? host : undefined) };
  const out = {};
  const res = {
    locals: {},
    redirect(code, url) { out.code = code; out.url = url; },
    status(code) { out.code = code; return this; },
    type() { return this; },
    send(body) { out.body = body; },
  };
  createHostSplit(cfg, { sections })(req, res, () => { out.served = req.url; out.original = req.originalUrl; });
  return out;
}

test('app pages are served without /app on the app host', () => {
  assert.equal(visit('/').served, '/app');
  assert.equal(visit('/?tab=accounts').served, '/app?tab=accounts');
  assert.equal(visit('/goals/12?x=1').served, '/app/goals/12?x=1');
  assert.equal(visit('/goals/12?x=1').original, '/app/goals/12?x=1');
  assert.equal(visit('/settings/membership', { method: 'HEAD' }).served, '/app/settings/membership');
});

test('old /app addresses go to the clean one, keeping the query', () => {
  assert.deepEqual(visit('/app'), { code: 302, url: '/' });
  assert.deepEqual(visit('/app/'), { code: 302, url: '/' });
  assert.deepEqual(visit('/app?tab=accounts'), { code: 302, url: '/?tab=accounts' });
  assert.deepEqual(visit('/app/settings/membership?billing=success&plan=member'), {
    code: 302, url: '/settings/membership?billing=success&plan=member',
  });
});

test('every app route round-trips without a loop', () => {
  for (const p of manifest.filter((r) => r.startsWith('/app'))) {
    const pub = appUrls.toPublic(p, sections);
    if (!pub) {
      assert.ok(appUrls.KEEP_PREFIX.has(p.split('/')[2]), `${p} keeps /app only when its name is taken`);
      assert.equal(visit(p).served, p);
      continue;
    }
    const want = p === '/app/' ? '/app' : p;
    assert.equal(appUrls.toInternal(pub, sections), want);
    assert.equal(visit(pub).served, want);
  }
});

test('server routes, public pages and unsafe paths are not treated as app pages', () => {
  for (const p of ['/login', '/api/v1/me', '/billing/checkout', '/onboarding', '/assets/x.js', '/welcome', '/subscribe', '/nope']) {
    assert.equal(visit(p).served, p, p);
  }
  for (const p of ['/app//evil.com', '/app/nope', '/app/billing?billing=success']) assert.equal(visit(p).served, p, p);
  assert.equal(visit('/goals', { method: 'POST' }).served, '/goals');
  assert.equal(visit('/pricing').url, 'https://www.hellomaal.com/pricing');
});

test('no clean section hides a server route or a folder under public/', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const taken = new Set(fs.readdirSync(path.join(root, 'public')));
  // Routers mounted at the root, plus every path server.js names itself.
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const rootRouters = [...server.matchAll(/app\.use\(require\('\.\/(routes\/[\w-]+)'\)\)/g)].map((m) => m[1]);
  assert.ok(rootRouters.length > 3);
  for (const src of [server, ...rootRouters.map((f) => fs.readFileSync(path.join(root, `${f}.js`), 'utf8'))]) {
    for (const m of src.matchAll(/(?:app|router)\.(?:get|post|use|all)\(\[?['"]\/([a-z0-9-]+)/g)) taken.add(m[1]);
  }
  for (const s of sections) assert.ok(!taken.has(s), `/${s} is also a server route: add it to KEEP_PREFIX`);
});

test('without a route manifest the app keeps its /app addresses', () => {
  assert.deepEqual(run(createHostSplit(env), { host: 'app.hellomaal.com', path: '/' }), { passed: false, code: 302, url: '/app' });
});

test('the browser maps addresses the same way as the server', async () => {
  const before = globalThis.document;
  globalThis.document = { querySelector: () => ({ getAttribute: () => [...sections].join(' ') }) };
  try {
    const client = await import('../client/src/lib/app-url.ts');
    for (const p of ['/app', '/app/', '/app/goals', '/app/goals/1', '/app/billing', '/app/nope', '/app//evil.com', '/login', '/welcome']) {
      assert.equal(client.publicPath(p), appUrls.toPublic(p, sections) ?? p, p);
    }
    for (const p of ['/', '/goals', '/Goals/1', '/billing', '/welcome', '/login', '/nope']) {
      assert.equal(client.internalPath(p), appUrls.toInternal(p, sections) ?? p, p);
    }
  } finally { globalThis.document = before; }
});

test('the section list goes into the shell only when there is one', () => {
  const html = '<html><head><title>x</title></head></html>';
  assert.equal(appUrls.withSectionsMeta(html, undefined), html);
  assert.match(appUrls.withSectionsMeta(html, new Set(['goals', 'vault'])), /^<html><head>\s+<meta name="hm-app-sections" content="goals vault" \/>/);
});

test('the admin host opens /admin and serves nothing else', () => {
  const host = 'admin.hellomaal.com';
  assert.deepEqual(visit('/', { host }), { code: 302, url: '/admin' });
  assert.equal(visit('/admin/login', { host, method: 'POST' }).served, '/admin/login');
  for (const p of ['/login', '/app', '/pricing', '/health', '/api/v1/me', '/billing/webhook']) {
    assert.deepEqual(visit(p, { host }), { code: 404, body: 'Not found' }, p);
  }
  // Elsewhere /admin gets the same answer as an address that does not exist;
  // on the app host the admin gate then answers 404.
  for (const p of ['/admin', '/nope']) {
    assert.deepEqual(visit(p, { host: 'www.hellomaal.com' }), { code: 307, url: `https://app.hellomaal.com${p}` });
    assert.equal(visit(p).served, p);
  }
  // An admin host that is also a public host would lose its own pages.
  assert.equal(visit('/pricing', { host: 'www.hellomaal.com', cfg: { ...full, ADMIN_HOST: 'www.hellomaal.com' } }).served, '/pricing');
});

test('the bare domain goes to www, except webhooks and cron calls', () => {
  const split = createHostSplit(full);
  assert.deepEqual(run(split, { host: 'hellomaal.com', path: '/pricing?a=1' }), { passed: false, code: 301, url: 'https://www.hellomaal.com/pricing?a=1' });
  assert.equal(run(split, { host: 'hellomaal.com', path: '/api/waitlist', method: 'POST' }).code, 307);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/billing/webhook', method: 'POST' }).passed, true);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/internal/digest/run' }).passed, true);
  assert.equal(run(split, { host: 'hellomaal.com', path: '/health' }).code, 404);
  assert.equal(run(split, { host: 'www.hellomaal.com', path: '/' }).passed, true);
});

test('the build script needs no database: DigitalOcean runs it on every build', () => {
  assert.doesNotMatch(require('../package.json').scripts.build, /migrate/);
});
