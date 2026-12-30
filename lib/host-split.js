'use strict';
// Serves the signed-in app on its own host (app.hellomaal.com) and the public
// site on the marketing host (hellomaal.com). Off unless APP_HOST is set, so it
// can ship before DNS is ready.
//
//   APP_HOST        e.g. app.hellomaal.com. Unset or empty = no split.
//   MARKETING_HOST  e.g. hellomaal.com. Where public pages are sent from the
//                   app host. Defaults to APP_HOST without its first label.
//   ADMIN_HOST      e.g. admin.hellomaal.com. With the split on, that host
//                   serves /admin and nothing else.
//
// App pages drop their /app prefix on the app host (lib/app-urls.js).
//
// The host comes from lib/origin-lock.js visitorHost(): behind Cloudflare it is
// the verified X-Maal-Host header, since DigitalOcean sees its own hostname.
// Requests on any other host (the host's temporary URL, www before it
// redirects, localhost) pass through untouched. Redirects are temporary (307)
// so a mistake is not cached by browsers; promote them once the split is
// settled. Mounted after the static files and before the session, so a
// redirect costs no database query. test/host-split.test.js covers it.

// Public pages. Everything else belongs to the app.
const MARKETING_PATHS = new Set([
  '/', '/pricing', '/about', '/security', '/contact', '/terms', '/privacy',
  '/waitlist', '/ai-transparency', '/account-deleted', '/financial-wellbeing-score',
  '/sitemap.xml', '/robots.txt', '/llms.txt',
  // The free score and the guides are public, crawlable pages (lib/seo.js
  // PUBLIC_PATHS). On the app host they sat behind its Disallow-all robots.txt.
  '/score',
]);
const MARKETING_PREFIXES = ['/api/waitlist/', '/waitlist/', '/unsubscribe/', '/score/', '/guides/'];

// Answered on every host: cron calls and signed webhooks keep working
// whichever hostname they were registered with.
const { RAW_BODY_PATHS: SHARED_PATHS } = require('./webhook-paths');

// The host's own liveness probe. Off the public hostnames once the split is on:
// the platform probe reaches the container directly (DigitalOcean) and uptime
// monitors use /internal/health with HEALTH_CHECK_SECRET.
const HEALTH_PATH = '/health';
const SHARED_PREFIXES = ['/internal/', '/.well-known/'];

function normalHost(value) {
  return String(value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

function classifyPath(path) {
  const p = String(path || '/');
  if (p === HEALTH_PATH) return 'health';
  if (SHARED_PATHS.has(p) || SHARED_PREFIXES.some((pre) => p.startsWith(pre))) return 'shared';
  if (MARKETING_PATHS.has(p) || p === '/api/waitlist' || MARKETING_PREFIXES.some((pre) => p.startsWith(pre))) {
    return 'marketing';
  }
  return 'app';
}

function readConfig(env = process.env) {
  const appHost = normalHost(env.APP_HOST);
  if (!appHost) return null;
  const marketingHost = normalHost(env.MARKETING_HOST) || appHost.split('.').slice(1).join('.');
  if (!marketingHost || marketingHost === appHost) return null;
  const adminHost = normalHost(env.ADMIN_HOST);
  const publicHosts = new Set([appHost, marketingHost, `www.${marketingHost.replace(/^www\./, '')}`, marketingHost.replace(/^www\./, '')]);
  return {
    appHost,
    marketingHost,
    publicHosts,
    // A shared host would lose its own pages, so it doesn't count.
    adminHost: adminHost && !publicHosts.has(adminHost) ? adminHost : null,
  };
}

/** Where to send this request, or null to serve it here. */
function redirectTarget(config, { host, path, originalUrl }) {
  if (!config) return null;
  const h = normalHost(host).replace(/:\d+$/, '');
  const kind = classifyPath(path);
  if (kind === 'shared' || kind === 'health') return null;
  if (h === config.marketingHost && kind === 'app') {
    return `https://${config.appHost}${originalUrl}`;
  }
  if (h === config.appHost && kind === 'marketing') {
    if (path === '/' || path === '/robots.txt') return null; // handled in the middleware
    return `https://${config.marketingHost}${originalUrl}`;
  }
  return null;
}

const { visitorHost } = require('./origin-lock');
const { isAdminPath } = require('./admin-gate');
const appUrls = require('./app-urls');

function createHostSplit(env = process.env, { sections = new Set() } = {}) {
  const config = readConfig(env);
  return function hostSplit(req, res, next) {
    if (!config) return next();
    const host = normalHost(visitorHost(req)).replace(/:\d+$/, '');
    if (req.path === HEALTH_PATH && config.publicHosts.has(host)) return res.status(404).send('Not found');
    // The bare domain goes to www. Render did this itself; DigitalOcean doesn't.
    if (config.marketingHost === `www.${host}` && classifyPath(req.path) !== 'shared') {
      return res.redirect(req.method === 'GET' || req.method === 'HEAD' ? 301 : 307, `https://${config.marketingHost}${req.originalUrl}`);
    }
    if (config.adminHost) {
      if (host === config.adminHost) {
        if (req.path === '/') return res.redirect(302, '/admin');
        return isAdminPath(req.path) ? next() : res.status(404).send('Not found');
      }
      // Elsewhere /admin is treated like any unknown address, so it doesn't
      // stand out: the public site redirects it, and the admin gate answers 404.
    }
    if (host === config.appHost) {
      if (req.path === '/robots.txt') return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
      // No route manifest (a broken client build): keep /app addresses.
      if (!sections.size) {
        if (req.path === '/') return res.redirect(302, '/app');
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        const publicUrl = appUrls.toPublic(req.originalUrl, sections);
        if (publicUrl) return res.redirect(302, publicUrl);
        const internalUrl = appUrls.toInternal(req.originalUrl, sections);
        if (internalUrl) {
          // Both: the sign-in check matches on url, the app shell on originalUrl.
          req.url = internalUrl;
          req.originalUrl = internalUrl;
          res.locals.appSections = sections;
          return next();
        }
      }
      res.locals.appSections = sections;
    }
    const target = redirectTarget(config, { host, path: req.path, originalUrl: req.originalUrl });
    if (!target) return next();
    return res.redirect(307, target);
  };
}

module.exports = { createHostSplit, classifyPath, readConfig, redirectTarget };
