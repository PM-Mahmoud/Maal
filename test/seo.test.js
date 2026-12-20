'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ejs = require('ejs');
const seo = require('../lib/seo');

const view = (name) => path.join(__dirname, '../views', name + '.ejs');

test('robots.txt keeps crawlers out of private paths and points to the sitemap', () => {
  const robots = seo.robotsTxt();
  assert.match(robots, /^User-agent: \*$/m);
  for (const p of ['/api/', '/app/', '/admin', '/internal/']) assert.ok(robots.includes(`Disallow: ${p}\n`), p);
  assert.doesNotMatch(robots, /^Disallow: \/$/m);
  assert.match(robots, /^Sitemap: https:\/\/www\.hellomaal\.com\/sitemap\.xml$/m);
});

test('the sitemap lists the public pages and adds /terms only once approved', () => {
  const draft = seo.sitemapXml();
  for (const p of seo.PUBLIC_PATHS) assert.ok(draft.includes(`<loc>${seo.SITE_ORIGIN}${p}</loc>`), p);
  assert.doesNotMatch(draft, /\/terms|\/app|\/login|\/api/);
  assert.match(seo.sitemapXml({ includeTerms: true }), /<loc>https:\/\/www\.hellomaal\.com\/terms<\/loc>/);
});

test('the head partial renders title, description, canonical and Open Graph tags', async () => {
  const html = await ejs.renderFile(view('partials/seo-meta'), {
    title: 'Pricing | Maal', path: '/pricing', description: 'Tom & "Jerry"',
  });
  assert.match(html, /<title>Pricing \| Maal<\/title>/);
  assert.match(html, /name="description" content="Tom &amp; &#34;Jerry&#34;"/);
  assert.ok(html.includes(`<link rel="canonical" href="${seo.canonicalUrl('/pricing')}">`));
  assert.ok(html.includes(`property="og:url" content="${seo.canonicalUrl('/pricing')}"`));
  assert.match(html, /property="og:description" content="Tom &amp;/);
  assert.ok(html.includes(`property="og:image" content="${seo.OG_IMAGE}"`));

  const bare = await ejs.renderFile(view('partials/seo-meta'), { title: 'T', path: '/x', ogDescription: 'Social copy' });
  assert.doesNotMatch(bare, /name="description"/);
  assert.match(bare, /og:description" content="Social copy"/);
});

test('every server-rendered page in the sitemap uses the head partial with its own path', () => {
  for (const p of seo.PUBLIC_PATHS.filter((x) => x !== '/')) {
    const src = fs.readFileSync(view(p.slice(1)), 'utf8');
    // Old pages call seo-meta directly; Stage 2b pages go through hm-head (which calls seo-meta).
    const viaSeo = src.includes(`include('partials/seo-meta', {`) && src.includes(`path: "${p}"`);
    const viaHead = src.includes(`include('partials/hm-head', {`) && src.includes(`path: '${p}'`) && !/noindex: true/.test(src);
    assert.ok(viaSeo || viaHead, p);
    assert.doesNotMatch(src, /<title>/, `${p} should not set its own <title>`);
  }
});

test('the homepage shell gains canonical and Open Graph tags from its own title and description', () => {
  const shell = fs.readFileSync(path.join(__dirname, '../client/index.html'), 'utf8');
  const title = shell.match(/<title>([^<]*)<\/title>/)[1];
  const html = seo.withHomeMeta(shell);
  assert.ok(html.includes('<link rel="canonical" href="https://www.hellomaal.com/" />'));
  assert.ok(html.includes(`<meta property="og:title" content="${title}" />`));
  assert.match(html, /property="og:description" content="[^"]+"/);
  assert.equal(html.match(/<\/head>/g).length, 1);
  assert.equal(seo.withHomeMeta('<p>no head</p>'), '<p>no head</p>');
});

test('the homepage shell carries readable homepage text and JSON-LD for crawlers that skip JavaScript', () => {
  const shell = fs.readFileSync(path.join(__dirname, '../client/index.html'), 'utf8');
  const html = seo.withHomeMeta(shell);
  const root = html.slice(html.indexOf('<div id="root">'));
  const text = root.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(text.length > 1500, `only ${text.length} characters of text`);
  assert.ok(text.includes('Ask anything about your money.'));
  assert.ok(text.includes('HelloMaal does not provide financial advice.'), 'disclaimer');
  assert.match(text, /\$14\.99 a month/);
  assert.ok(text.includes('Join the waitlist'));
  assert.ok(seo.withHomeMeta(shell, { gated: false }).includes('Start your free trial'));
  assert.doesNotMatch(text, /interest-free/i);

  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)[1]);
  const types = ld['@graph'].map((n) => n['@type']);
  assert.deepEqual(types, ['Organization', 'WebSite', 'WebApplication']);
  const prices = ld['@graph'][2].offers.map((o) => o.price);
  assert.deepEqual(prices, ['0', '14.99', '149.90']);
});

test('the crawler text says the same as the React homepage (no cloaking)', () => {
  const { HOME } = require('../lib/home-static');
  const tsx = fs.readFileSync(path.join(__dirname, '../client/src/routes/index.tsx'), 'utf8').replace(/\s+/g, ' ');
  const shell = fs.readFileSync(path.join(__dirname, '../client/index.html'), 'utf8');
  const strings = [HOME.badge, HOME.h1, HOME.h1Em, HOME.sub, HOME.scoreCta, HOME.closing, ...HOME.askExamples];
  for (const s of HOME.sections) {
    strings.push(s.eyebrow, s.h2, s.h2Em);
    if (s.lead) strings.push(s.lead);
    for (const [h, p] of s.items) strings.push(h, p);
  }
  for (const s of strings) assert.ok(tsx.includes(s), `index.tsx is missing: ${s}`);
  // The shell's title and description match the React route's head.
  const title = shell.match(/<title>([^<]*)<\/title>/)[1];
  const description = shell.match(/<meta name="description" content="([^"]*)"/)[1];
  assert.ok(tsx.includes(`{ title: "${title}" }`));
  assert.ok(tsx.includes(`content: "${description}"`));
});

test('llms.txt describes HelloMaal and links the public pages', () => {
  const txt = seo.llmsTxt();
  assert.match(txt, /^# HelloMaal\n\n> /);
  for (const p of seo.PUBLIC_PATHS.filter((x) => x !== '/waitlist')) assert.ok(txt.includes(`(${seo.canonicalUrl(p)})`), p);
  assert.ok(txt.includes('https://help.hellomaal.com/'));
});
