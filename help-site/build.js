#!/usr/bin/env node
'use strict';
// help-site/build.js: builds the static help centre for help.hellomaal.com (HEL-214).
//
// No dependencies. Reads articles/*.md (front matter + a small Markdown subset),
// wraps each in the shared page chrome and writes plain HTML to dist/.
// Cloudflare Pages runs `node build.js` with help-site/ as the root directory
// and serves dist/. Fonts are copied from ../public/fonts so there is one copy.
//
// Placeholders in articles: {{APP}} = the signed-in app's base URL,
// {{SITE}} = the public website, {{CONTACT}} = the contact form,
// {{LOGIN}} = the log in page. Set HELP_APP_URL and HELP_LOGIN_URL when the
// app moves to app.hellomaal.com (Cloudflare Pages > Settings > Variables).

const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const SITE_URL = 'https://help.hellomaal.com';

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

// Order and names of the article groups on the home page.
const COLLECTIONS = [
  { key: 'start', title: 'Getting started', blurb: 'Set up HelloMaal and add what you own and owe.' },
  { key: 'score', title: 'HelloMaal Score', blurb: 'How your score is worked out and what moves it.' },
  { key: 'billing', title: 'Membership and billing', blurb: 'Your trial, membership, cancelling and refunds.' },
  { key: 'data', title: 'Bank connections and your data', blurb: 'Open banking, privacy and deleting your data.' },
  { key: 'account', title: 'Account and security', blurb: 'Signing in, two-step verification and getting help.' },
];

const FONTS = ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2', 'lora-latin-wght-normal.woff2', 'lora-latin-ext-wght-normal.woff2', 'instrument-sans-latin-wght-normal.woff2'];

function config(env = process.env) {
  const trim = (u) => String(u).replace(/\/+$/, '');
  const site = trim(env.HELP_SITE_URL || 'https://www.hellomaal.com');
  return {
    app: trim(env.HELP_APP_URL || `${site}/app`),
    site,
    contact: trim(env.HELP_CONTACT_URL || `${site}/contact`),
    login: trim(env.HELP_LOGIN_URL || `${site}/login`),
  };
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Front matter + Markdown subset ──────────────────────────────────────────
// Supports: ## and ### headings, paragraphs, - and 1. lists, **bold**,
// [text](url), and "> " lines as a single callout block. Nothing else.

function parseArticle(file, text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) throw new Error(`${file}: missing front matter`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  for (const key of ['title', 'summary', 'collection', 'order']) {
    if (!meta[key]) throw new Error(`${file}: front matter needs "${key}"`);
  }
  if (!COLLECTIONS.some((c) => c.key === meta.collection)) throw new Error(`${file}: unknown collection "${meta.collection}"`);
  return { slug: path.basename(file, '.md'), ...meta, order: Number(meta.order), body: m[2] };
}

function fill(text, cfg) {
  return text.replace(/\{\{(APP|SITE|CONTACT|LOGIN)\}\}/g, (_, k) => cfg[k.toLowerCase()]);
}

function inline(text) {
  let out = escapeHtml(text);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const external = /^https?:\/\//.test(href) && !href.startsWith(SITE_URL);
    return `<a href="${href}"${external ? ' rel="noopener"' : ''}>${label}</a>`;
  });
  return out;
}

function slugify(s) {
  return s.toLowerCase().replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function markdown(src) {
  const html = [];
  const headings = [];
  const blocks = src.trim().split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const h = /^(#{2,3})\s+(.*)$/.exec(lines[0]);
    if (h && lines.length === 1) {
      const level = h[1].length;
      const id = slugify(h[2]);
      if (level === 2) headings.push({ id, text: h[2] });
      html.push(`<h${level} id="${id}">${inline(h[2])}</h${level}>`);
    } else if (lines.every((l) => /^- /.test(l))) {
      html.push(`<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`);
    } else if (lines.every((l) => /^\d+\. /.test(l))) {
      html.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`);
    } else if (lines.every((l) => /^> ?/.test(l))) {
      html.push(`<div class="hc-callout" role="note"><p>${inline(lines.map((l) => l.replace(/^> ?/, '')).join(' '))}</p></div>`);
    } else {
      html.push(`<p>${inline(lines.join(' '))}</p>`);
    }
  }
  return { html: html.join('\n'), headings };
}

// ── Page chrome ─────────────────────────────────────────────────────────────

function logo() {
  const read = (f) => fs.readFileSync(path.join(ROOT, 'assets', f), 'utf8').trim();
  // Full lockup on wider screens, the icon alone on phones (help.css).
  return read('logo.svg') + read('logo-icon.svg');
}

function page({ title, description, pathName, body, cfg, noindex }) {
  const canonical = SITE_URL + pathName;
  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
${noindex ? '  <meta name="robots" content="noindex">\n' : `  <link rel="canonical" href="${canonical}">\n  <meta property="og:title" content="${escapeHtml(title)}">\n  <meta property="og:description" content="${escapeHtml(description)}">\n  <meta property="og:url" content="${canonical}">\n  <meta property="og:image" content="https://www.hellomaal.com/images/og.png">\n`}  <meta name="theme-color" content="#F8F9F6" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0B110F" media="(prefers-color-scheme: dark)">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <script src="/canonical-host.js"></script>
  <link rel="stylesheet" href="/help.css">
</head>
<body>
  <a class="hc-skip" href="#main">Skip to content</a>
  <header class="hc-top">
    <div class="hc-top-inner">
      <div class="hc-brand">
        <a class="hc-brand-logo" href="${cfg.site}/" aria-label="HelloMaal main site">${logo()}</a>
        <a class="hc-brand-tag" href="/">Help Centre</a>
      </div>
      <nav class="hc-top-links" aria-label="HelloMaal">
        <a class="hc-main-link" href="${cfg.site}/"><span aria-hidden="true">←</span> <span class="hc-main-long">Back to main site</span><span class="hc-main-short">Main site</span></a>
        <a class="hc-btn hc-btn-secondary" href="${cfg.login}">Log in</a>
      </nav>
    </div>
  </header>
  <main id="main">
${body}
  </main>
  <footer class="hc-foot">
    <div class="hc-foot-inner">
      <nav class="hc-foot-links" aria-label="Footer">
        <a href="/">Help Centre</a>
        <a href="${cfg.contact}">Contact us</a>
        <a href="${cfg.site}/security">Security</a>
        <a href="${cfg.site}/terms">Terms of Service</a>
        <a href="${cfg.site}/privacy">Privacy Policy</a>
      </nav>
      <p class="hc-disclaimer">${DISCLAIMER}</p>
      <p class="hc-fine">© ${new Date().getFullYear()} HelloMaal Pty Ltd · ACN 704 715 597 · ABN 84 704 715 597. All rights reserved.</p>
    </div>
  </footer>
</body>
</html>
`;
}

function stuck(cfg) {
  return `<aside class="hc-stuck" aria-labelledby="hc-stuck-h">
        <h2 id="hc-stuck-h">Still stuck?</h2>
        <p>Send us a message and we’ll get back to you at the email you give us.</p>
        <a class="hc-btn hc-btn-primary" href="${cfg.contact}">Contact us</a>
      </aside>`;
}

function articlePage(a, all, cfg) {
  const { html, headings } = markdown(fill(a.body, cfg));
  const col = COLLECTIONS.find((c) => c.key === a.collection);
  const related = all.filter((b) => b.collection === a.collection && b.slug !== a.slug).sort((x, y) => x.order - y.order);
  const toc = headings.length >= 3
    ? `<nav class="hc-toc" aria-labelledby="hc-toc-h"><h2 id="hc-toc-h" class="hc-eyebrow">On this page</h2><ol>${headings.map((h) => `<li><a href="#${h.id}">${inline(h.text)}</a></li>`).join('')}</ol></nav>`
    : '';
  const relatedHtml = related.length
    ? `<nav class="hc-related" aria-labelledby="hc-related-h"><h2 id="hc-related-h" class="hc-eyebrow">More in ${escapeHtml(col.title)}</h2><ul>${related.map((b) => `<li><a href="/${b.slug}/">${escapeHtml(b.title)}</a></li>`).join('')}</ul></nav>`
    : '';
  const body = `    <div class="hc-wrap hc-article-wrap">
      <nav class="hc-crumbs" aria-label="Breadcrumb"><a href="/">Help Centre</a><span aria-hidden="true">›</span><a href="/#${col.key}">${escapeHtml(col.title)}</a></nav>
      <article class="hc-article">
        <header>
          <h1>${escapeHtml(a.title)}</h1>
          <p class="hc-lead">${escapeHtml(a.summary)}</p>
        </header>
        ${toc}
        <div class="hc-prose">
${html}
        </div>
      </article>
      ${stuck(cfg)}
      ${relatedHtml}
    </div>`;
  return page({ title: `${a.title} · HelloMaal Help Centre`, description: a.summary, pathName: `/${a.slug}/`, body, cfg });
}

function homePage(all, cfg) {
  const sections = COLLECTIONS.map((c) => {
    const items = all.filter((a) => a.collection === c.key).sort((x, y) => x.order - y.order);
    if (!items.length) return '';
    return `      <section class="hc-col" id="${c.key}" aria-labelledby="hc-col-${c.key}">
        <h2 id="hc-col-${c.key}">${escapeHtml(c.title)}</h2>
        <p class="hc-col-blurb">${escapeHtml(c.blurb)}</p>
        <ul class="hc-cards">
${items.map((a) => `          <li class="hc-card" data-search="${escapeHtml(`${a.title} ${a.summary} ${a.keywords || ''}`.toLowerCase())}"><a href="/${a.slug}/"><span class="hc-card-title">${escapeHtml(a.title)}</span><span class="hc-card-sum">${escapeHtml(a.summary)}</span></a></li>`).join('\n')}
        </ul>
      </section>`;
  }).join('\n');
  const body = `    <section class="hc-hero">
      <div class="hc-wrap">
        <p class="hc-eyebrow">Help Centre</p>
        <h1>How can we help?</h1>
        <p class="hc-lead">Short answers about HelloMaal: getting started, your score, membership, your data and your account.</p>
        <form class="hc-search" role="search" action="/">
          <label for="hc-q">Search help articles</label>
          <input id="hc-q" type="search" autocomplete="off" placeholder="For example: cancel, score, delete">
        </form>
        <p class="hc-search-empty" id="hc-empty" hidden>No articles match that. Try another word, or <a href="${cfg.contact}">contact us</a>.</p>
      </div>
    </section>
    <div class="hc-wrap hc-home">
${sections}
      ${stuck(cfg)}
    </div>
    <script src="/search.js" defer></script>`;
  return page({ title: 'HelloMaal Help Centre', description: 'Answers to common questions about HelloMaal: getting started, the HelloMaal Score, membership and billing, bank connections, privacy and your account.', pathName: '/', body, cfg });
}

function notFoundPage(cfg) {
  const body = `    <div class="hc-wrap hc-404">
      <p class="hc-eyebrow">Page not found</p>
      <h1>We can’t find that page</h1>
      <p class="hc-lead">It may have moved. Head back to the Help Centre, or send us a message.</p>
      <p class="hc-actions"><a class="hc-btn hc-btn-primary" href="/">Help Centre home</a><a class="hc-btn hc-btn-secondary" href="${cfg.contact}">Contact us</a></p>
    </div>`;
  return page({ title: 'Page not found · HelloMaal Help Centre', description: 'This help page could not be found.', pathName: '/404', body, cfg, noindex: true });
}

// ── Build ───────────────────────────────────────────────────────────────────

function loadArticles(dir = path.join(ROOT, 'articles')) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()
    .map((f) => parseArticle(f, fs.readFileSync(path.join(dir, f), 'utf8')));
}

function build({ out = path.join(ROOT, 'dist'), env = process.env } = {}) {
  const cfg = config(env);
  const articles = loadArticles();
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });

  const write = (rel, content) => {
    const file = path.join(out, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };

  write('index.html', homePage(articles, cfg));
  for (const a of articles) write(path.join(a.slug, 'index.html'), articlePage(a, articles, cfg));
  write('404.html', notFoundPage(cfg));
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', ...articles.map((a) => `/${a.slug}/`)].map((p) => `  <url><loc>${SITE_URL}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`);

  for (const f of ['help.css', 'search.js', 'canonical-host.js', '_headers']) fs.copyFileSync(path.join(ROOT, 'assets', f), path.join(out, f));
  const pub = path.join(ROOT, '..', 'public');
  for (const f of FONTS) fs.copyFileSync(path.join(pub, 'fonts', f), path.join(out, 'fonts', f));
  fs.copyFileSync(path.join(pub, 'images', 'favicon-32.png'), path.join(out, 'favicon-32.png'));
  fs.copyFileSync(path.join(pub, 'images', 'apple-touch-icon.png'), path.join(out, 'apple-touch-icon.png'));

  return { out, cfg, articles };
}

if (require.main === module) {
  const { out, articles, cfg } = build();
  console.log(`Built ${articles.length} articles into ${path.relative(process.cwd(), out) || '.'} (app: ${cfg.app})`);
}

module.exports = { build, config, markdown, parseArticle, loadArticles, COLLECTIONS, DISCLAIMER, escapeHtml };
