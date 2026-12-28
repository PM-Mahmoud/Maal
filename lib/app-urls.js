'use strict';
// Clean addresses on the app host: app.hellomaal.com/goals, not /app/goals.
//
// The React routes and every link in the code keep their internal /app/…
// paths. On the app host only, the first segment after /app is hidden in the
// address bar when it is a known app section (from the client's route
// manifest). lib/host-split.js maps addresses on the way in, and
// client/src/lib/app-url.ts does the same in the router, using the section
// list this server puts in <meta name="hm-app-sections">.
//
// Sections that share a name with a server route or a static folder keep their
// /app prefix. All three are old links that only redirect elsewhere.

const KEEP_PREFIX = new Set(['assets', 'billing', 'onboarding']);

/** Section names that can be shown without /app, from the manifest's paths. */
function sectionsFrom(paths) {
  const out = new Set();
  for (const p of paths || []) {
    const m = /^\/app\/([a-z0-9-]+)(?:\/|$)/.exec(p);
    if (m && !KEEP_PREFIX.has(m[1])) out.add(m[1]);
  }
  return out;
}

function splitUrl(url) {
  const i = url.search(/[?#]/);
  return i === -1 ? [url, ''] : [url.slice(0, i), url.slice(i)];
}

const firstSegment = (path) => path.split('/')[1].toLowerCase();

/** '/goals?x=1' → '/app/goals?x=1', '/' → '/app'. Null when not an app page. */
function toInternal(url, sections) {
  const [path, rest] = splitUrl(url);
  if (path === '/') return `/app${rest}`;
  return path.startsWith('/') && sections.has(firstSegment(path)) ? `/app${path}${rest}` : null;
}

/** '/app/goals?x=1' → '/goals?x=1', '/app' → '/'. Null when it keeps /app. */
function toPublic(url, sections) {
  const [path, rest] = splitUrl(url);
  if (path === '/app' || path === '/app/') return `/${rest}`;
  if (!path.startsWith('/app/')) return null;
  const bare = path.slice(4);
  // The section check also rules out '//evil.com', which would leave the site.
  return sections.has(firstSegment(bare)) ? `${bare}${rest}` : null;
}

/** Tells the React router which sections to show without /app. */
function withSectionsMeta(html, sections) {
  if (!sections || !sections.size || typeof html !== 'string') return html;
  const tag = `<meta name="hm-app-sections" content="${[...sections].join(' ')}" />`;
  // First in <head>: the theme script there reads it before the first paint.
  return html.replace(/<head[^>]*>/, (head) => `${head}\n    ${tag}`);
}

module.exports = { KEEP_PREFIX, sectionsFrom, toInternal, toPublic, withSectionsMeta };
