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
    const viaHead = /include\('(\.\.\/)?partials\/hm-head', \{/.test(src) && src.includes(`path: '${p}'`) && !/noindex: true/.test(src);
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

test('guide pages and the score page render with their figures', async () => {
  const guides = require('../lib/guides');
  const settings = { views: path.join(__dirname, '../views') };
  const render = (name, locals) => ejs.renderFile(view(name), { settings, layout: false, ...locals });
  const date = new Date('2026-12-21');
  const hecs = guides.hecsFacts(date);
  assert.equal(hecs.fy, '2026–27');
  assert.equal(hecs.threshold, '$69,528');
  // 15c on each dollar over $69,528: $100,000 → $4,571 (lib/au-constants.js).
  assert.deepEqual(hecs.rows.find((r) => r.income === '$100,000'), { income: '$100,000', yearly: '$4,571', fortnightly: '$176' });
  assert.equal(hecs.rows[0].yearly, '$0');

  const ex = guides.netWorthExample();
  assert.equal(ex.netWorth, '$336,000');

  for (const g of guides.GUIDES) {
    const html = await render(`guides/${g.slug}`, { guide: g, example: ex, hecs });
    assert.ok(html.includes(`<title>${g.title.replace(/&/g, '&amp;')}</title>`) || html.includes(g.title.split(' |')[0]), g.slug);
    assert.ok(html.includes('HelloMaal does not provide financial advice.'), `${g.slug} disclaimer`);
    assert.ok(seo.PUBLIC_PATHS.includes(`/guides/${g.slug}`), `${g.slug} in sitemap`);
  }
  const hecsPage = await render('guides/pay-off-hecs-or-invest', { guide: guides.GUIDES[1], example: ex, hecs });
  assert.ok(hecsPage.includes('$4,571') && hecsPage.includes('2.8%'));

  const score = await render('score', { asfa: guides.ASFA_STANDARD, faq: guides.SCORE_FAQ, faqJsonLd: guides.faqJsonLd(guides.SCORE_FAQ) });
  assert.match(score, /Free financial health check: <em>am I on track for my age\?<\/em>/);
  assert.ok(score.includes('$630,000'));
  const ld = JSON.parse(score.match(/<script type="application\/ld\+json"[^>]*>([^<]*)<\/script>/)[1]);
  assert.equal(ld['@type'], 'FAQPage');
  assert.equal(ld.mainEntity.length, guides.SCORE_FAQ.length);
  // Kiosk mode keeps the event tablet page short.
  const kiosk = await render('score', { kiosk: true, asfa: guides.ASFA_STANDARD, faq: guides.SCORE_FAQ, faqJsonLd: '{}' });
  assert.doesNotMatch(kiosk, /\$630,000|FAQPage/);
});
