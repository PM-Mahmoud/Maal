'use strict';

/**
 * Public-site SEO — owns: robots.txt, sitemap.xml, llms.txt, canonical URLs and
 * the homepage's canonical/Open Graph/JSON-LD tags (the homepage is the React shell).
 * Does NOT own: per-page titles and descriptions (each view passes its own to
 * views/partials/seo-meta.ejs).
 */

// The apex domain redirects to www, so www is the canonical host. Fixed rather
// than read from BASE_URL so preview deploys never claim to be canonical.
const homeStatic = require('./home-static');

const SITE_ORIGIN = 'https://www.hellomaal.com';
const OG_IMAGE = `${SITE_ORIGIN}/images/og.png`;

// Indexable public pages, in sitemap order. /terms is added only once the
// terms are approved (it is noindex while they are a draft).
const PUBLIC_PATHS = [
  '/',
  '/pricing',
  '/about',
  '/security',
  '/ai-transparency',
  '/score',
  '/contact',
  '/waitlist',
  '/guides/net-worth-australia',
  '/guides/pay-off-hecs-or-invest',
];

// Signed-out /app/* pages only redirect to /login. The client bundle is
// served from /assets, so crawlers can still render the homepage.
const DISALLOWED = ['/api/', '/app/', '/admin', '/internal/'];

function canonicalUrl(path) {
  return SITE_ORIGIN + path;
}

// Cloudflare's AI Training policy (Bot Preference Sync) prepends
// "User-agent: Google-Extended / Disallow: /" to this file, and it can't
// exempt one crawler. Google merges groups for the same user agent and, when
// an Allow and a Disallow match equally, uses the less restrictive one, so the
// Allow: / below lets Gemini use the public pages. Other training crawlers stay
// disallowed.
function robotsTxt() {
  const privatePaths = DISALLOWED.map((p) => `Disallow: ${p}`);
  return [
    'User-agent: *',
    ...privatePaths,
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    ...privatePaths,
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}

function sitemapXml({ includeTerms = false } = {}) {
  const paths = includeTerms ? [...PUBLIC_PATHS, '/terms', '/privacy'] : PUBLIC_PATHS;
  const urls = paths.map((p) => `  <url><loc>${canonicalUrl(p)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

// Adds canonical, Open Graph and JSON-LD tags to the React shell for the
// homepage, reusing the shell's own title and description so the copy lives in
// one place, and fills the empty <div id="root"> with the homepage text
// (lib/home-static.js) for crawlers that don't run JavaScript. React replaces
// that text when it mounts. termsApproved adds a flag the React footer reads
// before it links Terms and Privacy; gated picks the waitlist wording.
function withHomeMeta(html, { termsApproved = false, gated = true } = {}) {
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
  const description = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1];
  if (!title || !html.includes('</head>')) return html;
  const tags = [
    `<link rel="canonical" href="${canonicalUrl('/')}" />`,
    `<meta property="og:title" content="${title}" />`,
    description ? `<meta property="og:description" content="${description}" />` : '',
    `<meta property="og:url" content="${canonicalUrl('/')}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="HelloMaal" />',
    `<meta property="og:image" content="${OG_IMAGE}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:image" content="${OG_IMAGE}" />`,
    termsApproved ? '<meta name="hm-terms" content="approved" />' : '',
    `<script type="application/ld+json">${homeStatic.homeJsonLd()}</script>`,
  ].filter(Boolean).join('\n    ');
  return html
    .replace('</head>', `  ${tags}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${homeStatic.homeBodyHtml({ gated })}</div>`);
}

// /llms.txt (llmstxt.org): a short plain-text map of the site for AI tools.
function llmsTxt() {
  const page = (p, what) => `- [${p}](${canonicalUrl(p)}): ${what}`;
  return [
    '# HelloMaal',
    '',
    '> One place to make sense of your money. See your cash flow, assets and debts in one clean dashboard, map out your path to retirement, and ask questions about your money with AI that uses Australian tax and super rules. General information, not financial advice.',
    '',
    'HelloMaal is run by HelloMaal Pty Ltd in Australia. Australian tax, super and HECS-HELP rules are worked out in tested code and reviewed each financial year. Sign-ups open gradually from a waitlist, with public sign-up planned for February 2027. The HelloMaal Score is free for everyone.',
    '',
    '## Pages',
    '',
    page('/', 'what HelloMaal does: net worth, cash flow, portfolio and equity tracking, forecasting, goals, the Financial Health Score, zakat, HelloMaal AI, an encrypted document vault and a guided will builder (beta)'),
    page('/score', 'the free 0–100 HelloMaal Score, an estimate of financial health from debt, super and wealth; the full score in HelloMaal adds liquidity and protection'),
    page('/pricing', 'HelloMaal Membership price and the 14-day free trial'),
    page('/about', 'the company'),
    page('/security', 'how member data is protected'),
    page('/ai-transparency', 'which AI models HelloMaal uses and how answers are checked'),
    page('/contact', 'how to reach HelloMaal'),
    '',
    '## Guides',
    '',
    page('/guides/net-worth-australia', 'how to work out your net worth in Australia, with a worked example'),
    page('/guides/pay-off-hecs-or-invest', 'whether to pay off HECS-HELP early or invest, with this year\'s repayment table'),
    '',
    '## Help',
    '',
    '- [Help centre](https://help.hellomaal.com/): how-to articles, billing, refunds and account questions',
    '',
  ].join('\n');
}

module.exports = { SITE_ORIGIN, OG_IMAGE, PUBLIC_PATHS, canonicalUrl, robotsTxt, sitemapXml, withHomeMeta, llmsTxt };
