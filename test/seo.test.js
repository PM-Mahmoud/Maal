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
  // Gemini (Google-Extended) may use public pages, despite Cloudflare's managed Disallow.
  const gext = robots.split('\n\n').find((g) => g.startsWith('User-agent: Google-Extended'));
  assert.ok(gext && /^Allow: \/$/m.test(gext) && gext.includes('Disallow: /api/'), 'Google-Extended group');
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
