'use strict';
// help.hellomaal.com static help centre (HEL-214): builds help-site/ into a
// temp folder and checks every page keeps the rules the public site keeps.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const help = require('../help-site/build.js');

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'help-site-'));
const { articles, cfg } = help.build({ out, env: {} });
const pages = ['index.html', '404.html', ...articles.map((a) => path.join(a.slug, 'index.html'))];
const read = (rel) => fs.readFileSync(path.join(out, rel), 'utf8');

test.after(() => fs.rmSync(out, { recursive: true, force: true }));

test('builds about ten articles across every collection', () => {
  assert.ok(articles.length >= 10, `only ${articles.length} articles`);
  for (const c of help.COLLECTIONS) assert.ok(articles.some((a) => a.collection === c.key), `${c.key} has no articles`);
  const slugs = articles.map((a) => a.slug);
  assert.strictEqual(new Set(slugs).size, slugs.length);
  for (const s of slugs) assert.match(s, /^[a-z0-9-]+$/);
});

test('every page carries the mandatory disclaimer word for word', () => {
  assert.strictEqual(help.DISCLAIMER, 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.');
  for (const p of pages) assert.ok(read(p).includes(help.DISCLAIMER), `${p} is missing the disclaimer`);
});

test('every article ends with "Still stuck?" linking to the contact form', () => {
  for (const a of articles) {
    const html = read(path.join(a.slug, 'index.html'));
    assert.match(html, /Still stuck\?/, a.slug);
    assert.ok(html.includes(`href="${cfg.contact}"`), `${a.slug} has no contact link`);
  }
});

test('no placeholder is left unfilled and internal links resolve', () => {
  const slugs = new Set(articles.map((a) => a.slug));
  for (const p of pages) {
    const html = read(p);
    assert.ok(!/\{\{[A-Z]+\}\}/.test(html), `${p} has an unfilled placeholder`);
    for (const [, href] of html.matchAll(/href="(\/[^"#]*)(?:#[^"]*)?"/g)) {
      if (href === '/' || /\.(css|png|woff2)$/.test(href)) continue;
      const slug = href.replace(/^\/|\/$/g, '');
      assert.ok(slugs.has(slug), `${p} links to missing page ${href}`);
    }
  }
});

test('copy names no providers or partners', () => {
  const banned = /\b(stripe|basiq|lunch ?flow|fiskil|talefin|azure|openai|anthropic|claude|groq|exa|isaacus|resend|cloudflare|render|sentry)\b/i;
  for (const a of articles) {
    const m = banned.exec(`${a.title} ${a.summary} ${a.body}`);
    assert.strictEqual(m, null, `${a.slug} names "${m && m[0]}"`);
  }
});

test('prices match lib/membership.js', () => {
  const { MEMBERSHIP, TRIAL_DAYS } = require('../lib/membership');
  const billing = articles.find((a) => a.slug === 'membership-and-billing').body;
  assert.ok(billing.includes(`$${(MEMBERSHIP.monthCents / 100).toFixed(2)} a month`));
  assert.ok(billing.includes(`$${(MEMBERSHIP.yearCents / 100).toFixed(2)} a year`));
  assert.ok(articles.find((a) => a.slug === 'free-trial').body.includes(`${TRIAL_DAYS}-day free trial`));
});

test('pages run no inline script, so the strict CSP in _headers holds', () => {
  const headers = read('_headers');
  assert.match(headers, /script-src 'self'/);
  assert.ok(!/unsafe-inline/.test(headers));
  for (const p of pages) {
    const html = read(p);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), `${p} has an inline script`);
    assert.ok(!/\son[a-z]+="/.test(html), `${p} has an inline event handler`);
  }
});

test('markdown escapes HTML and only links what it is given', () => {
  const { html } = help.markdown('A <script>x</script> & [link](/x/) with **bold**');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<a href="/x/">link</a>'));
  assert.ok(html.includes('<strong>bold</strong>'));
});

test('URLs follow env so the app can move to app.hellomaal.com', () => {
  const c = help.config({ HELP_APP_URL: 'https://app.hellomaal.com/', HELP_LOGIN_URL: 'https://app.hellomaal.com/login' });
  assert.strictEqual(c.app, 'https://app.hellomaal.com');
  assert.strictEqual(c.login, 'https://app.hellomaal.com/login');
  assert.strictEqual(help.config({}).contact, 'https://www.hellomaal.com/contact');
});

test('header: logo goes to the main site, "Help Centre" to the help home', () => {
  for (const p of pages) {
    const html = read(p);
    assert.ok(html.includes(`class="hc-brand-logo" href="${cfg.site}/"`), `${p} logo link`);
    assert.ok(html.includes('class="hc-brand-tag" href="/"'), `${p} Help Centre link`);
    assert.match(html, /Back to main site/, p);
  }
});

test('phones get the icon-only logo and the production pages.dev host redirects', () => {
  const html = read('index.html');
  assert.match(html, /class="hc-logo-icon"/);
  assert.match(html, /<script src="\/canonical-host.js"><\/script>/);
  assert.match(read('canonical-host.js'), /help\.hellomaal\.com/);
  assert.match(read('_headers'), /https:\/\/:version\.:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex/);
});

test('the trial article states the trial message allowance from lib/plan-limits.js', () => {
  const { TRIAL_ADVISOR_MESSAGES_DEFAULT } = require('../lib/plan-limits');
  const trial = articles.find((a) => a.slug === 'free-trial').body;
  assert.ok(trial.includes(`${TRIAL_ADVISOR_MESSAGES_DEFAULT} Ask HelloMaal messages`));
});
