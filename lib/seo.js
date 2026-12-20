'use strict';

/**
 * Public-site SEO — owns: robots.txt, sitemap.xml, canonical URLs and the
 * homepage's canonical/Open Graph tags (the homepage is the React shell).
 * Does NOT own: per-page titles and descriptions (each view passes its own to
 * views/partials/seo-meta.ejs).
 */

// The apex domain redirects to www, so www is the canonical host. Fixed rather
// than read from BASE_URL so preview deploys never claim to be canonical.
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

// Adds canonical and Open Graph tags to the React shell for the homepage,
// reusing the shell's own title and description so the copy lives in one place.
// termsApproved adds a flag the React footer reads before it links Terms and Privacy.
function withHomeMeta(html, { termsApproved = false } = {}) {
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
  ].filter(Boolean).join('\n    ');
  return html.replace('</head>', `  ${tags}\n  </head>`);
}

module.exports = { SITE_ORIGIN, OG_IMAGE, PUBLIC_PATHS, canonicalUrl, robotsTxt, sitemapXml, withHomeMeta };
