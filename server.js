// server.js
// Application entry point. Wires middleware, mounts route groups, starts server.

// Error monitoring starts before anything else is loaded, so a crash while the
// app loads (a bad deploy) is reported too. Off unless SENTRY_DSN is set.
const monitoring = require('./lib/monitoring');
monitoring.init({ service: 'web' });
// ─── Process-level error handlers ─────────────────────────────────────────
// Log safely, report to error monitoring, and exit 1 on an uncaught
// exception once the report has had up to 2 seconds to leave. Installed
// before the other requires, so a module that fails to load is reported.
monitoring.installProcessHandlers();

const { safeError } = require('./lib/safe-log');
const express = require('express');
const expressLayouts = require('express-ejs-layouts');
const path = require('path');
const { sessionStore } = require('./db/auth');

const app = express();
// Reports a caught error when its request ends in a 5xx (lib/monitoring.js).
app.use(monitoring.requestMiddleware);
// HEL-228: log heap size + in-flight request paths when memory spikes.
const memoryWatchdog = require('./lib/memory-watchdog').createWatchdog();
app.use(memoryWatchdog.middleware);
app.use(require('./lib/origin-lock').createOriginLock());
const port = process.env.PORT || 3000;
const queryMetrics = require('./db/query-metrics');
if (queryMetrics.enabled) app.use('/api', queryMetrics.beginRequest);

// ─── Security headers (Helmet + nonce-based CSP + CSRF guard) ───────
// See lib/security-headers.js for what each piece does and why.
const browserMonitoring = monitoring.browserConfig();
require('./lib/security-headers').applySecurityHeaders(app, {
  reportLimiter: require('./lib/rate-limiters').cspReportLimiter,
  monitoringOrigin: browserMonitoring ? monitoring.ingestOrigin(browserMonitoring.dsn) : null,
});

// Trust Render's reverse proxy so req.secure is correct (needed for secure cookies)
app.set('trust proxy', 1);

if (!process.env.DATABASE_URL) {
  console.error('ERROR: DATABASE_URL environment variable is required');
  process.exit(1);
}

// ─── Middleware ────────────────────────────────────────────────────────────

// Skip JSON body parsing for /billing/webhook, which verifies its signature
// over the raw body. The route itself uses express.raw() instead.
app.use((req, res, next) => {
  if (req.path === '/billing/webhook') return next();
  express.json({ limit: '50kb' })(req, res, next);
});
app.use((req, res, next) => {
  if (req.path === '/billing/webhook') return next();
  express.urlencoded({ extended: true })(req, res, next);
});

// Session — 30-day persistence, stored in Postgres
// Fail fast in production if no secret is configured — a hardcoded fallback
// would let anyone forge session cookies. Dev keeps a throwaway default.
if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.error('FATAL: SESSION_SECRET is not set in production. Refusing to start.');
  process.exit(1);
}
// SECURITY: generate a random ephemeral secret if SESSION_SECRET is not set (dev only)
// Sessions won't persist across restarts without a fixed SECRET — set SESSION_SECRET in env.
const _sessionSecret = process.env.SESSION_SECRET || (() => {
  const s = require('crypto').randomBytes(32).toString('hex');
  console.warn('[WARN] SESSION_SECRET not set — using ephemeral secret. Sessions will not survive restarts. Set SESSION_SECRET env var.');
  return s;
})();
const sessionCookie = require('./lib/session-cookie');
const sessionMiddleware = require('express-session')({
  name: sessionCookie.name,
  store: sessionStore,
  secret: _sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    ...sessionCookie.options,
  },
});
// ─── Static assets (BEFORE session) ────────────────────────────────────────
// Served ahead of the session middleware on purpose: a logged-in browser sends
// the session cookie with every same-origin request, so serving the React
// bundle's JS chunks, favicons and images after the session middleware fired a
// Postgres session SELECT for each one — dozens of needless Neon round-trips per
// page load. Static files never need a session, so short-circuit them here.
// redirect:false — folder paths such as /app/assets (a SPA route that is also a
// folder under public/) fall through to the SPA instead of 301-ing to a slash.
require('./lib/static-assets').mountStatic(app, path.join(__dirname, 'public'));

// app.hellomaal.com serves the app, hellomaal.com the public site (APP_HOST,
// lib/host-split.js). Before the session so a redirect costs no query.
const appRoutes = require('./lib/app-routes');
const appUrls = require('./lib/app-urls');
const routeManifest = appRoutes.loadRouteManifest(path.join(__dirname, 'public', 'app', 'route-manifest.json'));
app.use(require('./lib/host-split').createHostSplit(process.env, {
  sections: appUrls.sectionsFrom((routeManifest || []).map((r) => r.raw)),
}));

app.use(sessionMiddleware);
app.use(require('./lib/session-credentials'));

// Make session available in all templates
app.use((req, res, next) => {
  res.locals.session = req.session;
  // Navbar shows "Join waitlist" instead of "Sign up" while signups are invite-only.
  res.locals.waitlistGated = require('./lib/waitlist-gate').isGateOn();
  // Pricing facts for templates (one source: lib/membership.js).
  res.locals.membership = require('./lib/membership');
  next();
});

// ─── Views ─────────────────────────────────────────────────────────────────

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Layout engine (every view passes layout: false; kept for express-ejs-layouts compatibility)
app.use(expressLayouts);

// ─── Health (no DB) ───────────────────────────────────────────────────────

// The DB ping is cached briefly so a flood of unauthenticated /health hits
// costs at most one query per HEALTH_DB_CACHE_MS, not one per request.
const HEALTH_DB_CACHE_MS = 5000;
let healthDbCheck = { at: 0, ok: false, pending: null };
async function healthDbOk() {
  if (healthDbCheck.pending) return healthDbCheck.pending;
  if (Date.now() - healthDbCheck.at < HEALTH_DB_CACHE_MS) return healthDbCheck.ok;
  healthDbCheck.pending = require('./db/pool').query('SELECT 1')
    .then(() => true, (e) => { console.error('Health check DB error:', safeError(e)); return false; })
    .then((ok) => { healthDbCheck = { at: Date.now(), ok, pending: null }; return ok; });
  return healthDbCheck.pending;
}

// Public liveness check for the host's health probe and uptime monitors: up or
// down, nothing else. Which integrations are configured is useful to an
// attacker, so that lives behind a secret at /internal/health.
app.get('/health', async (_req, res) => {
  const dbOk = await healthDbOk();
  res.set('Cache-Control', 'no-store');
  if (!dbOk) return res.status(503).json({ status: 'unhealthy' });
  res.json({ status: 'healthy' });
});

// Detailed health: Authorization: Bearer <HEALTH_CHECK_SECRET>. 404 without it,
// so the route is not discoverable. Integration flags are booleans only —
// never expose key values.
app.get('/internal/health', async (req, res) => {
  if (!require('./lib/cron-auth').checkCronSecret(req, 'HEALTH_CHECK_SECRET')) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'no-store');
  const dbOk = await healthDbOk();
  if (!dbOk) {
    return res.status(503).json({ status: 'unhealthy', db: false });
  }
  res.json({
    status: 'healthy',
    db: true,
    integrations: {
      bankfeedA: require('./services/bankfeed-a').isConfigured(),
      bankfeedB: require('./services/bankfeed-b').isConfigured(),
      advisor: !!((process.env.AZURE_OPENAI_API_KEY || process.env.GROQ_API_KEY || process.env.AI_API_KEY || '').trim()),
      azure: !!((process.env.AZURE_OPENAI_API_KEY || '').trim() && (process.env.AZURE_OPENAI_ENDPOINT || '').trim() && (process.env.AZURE_OPENAI_DEPLOYMENT || '').trim()),
      stripe: !!(process.env.STRIPE_SECRET_KEY || '').trim(),
      // Stripe Checkout ALSO needs these two. Without BASE_URL the checkout
      // route cannot build redirect URLs and every upgrade fails with a generic
      // error, which is invisible from the outside — hence surfacing it here.
      stripeWebhook: !!(process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
      baseUrl: !!(process.env.BASE_URL || '').trim(),
      email: !!(process.env.RESEND_API_KEY || '').trim(),
      // Sending needs a verified-domain EMAIL_FROM too. Without it Resend falls
      // back to its sandbox sender, which only delivers to the Resend account
      // owner — so verification/feedback/report emails silently never arrive.
      emailFrom: !!(process.env.EMAIL_FROM || '').trim(),
      isaacus: !!(process.env.ISAACUS_API_KEY || '').trim(),
      // When false, Vault stores file bytes in Postgres (bytea), which counts
      // against Neon's transfer allowance. Set the STORAGE_* vars (Cloudflare R2)
      // to move bytes to object storage.
      objectStorage: require('./services/storage').isConfigured(),
      // HEL-311: false with objectStorage true means production Vault uploads are refused.
      vaultEncryption: require('./services/vault-crypto').isConfigured(),
      verifier: require('./services/gateway').hasRole('verifier'),
      // True while Claude is skipped because its spend limit or credit balance ran out.
      anthropicPaused: require('./services/gateway').anthropicPaused(),
      exa: !!(process.env.EXA_API_KEY || '').trim(),
      financialdatasets: !!(process.env.FINANCIAL_DATASETS_API_KEY || '').trim(),
    },
  });
});

// Internal cron endpoints authenticate with Authorization: Bearer (lib/cron-auth.js).
const { checkCronSecret } = require('./lib/cron-auth');

// ─── Radar cron sweep ──────────────────────────────────────────────────────
// Hit by an external scheduler (e.g. cron-job.org) on whatever cadence you
// like, e.g. hourly, with header: Authorization: Bearer <RADAR_CRON_SECRET>.
// Evaluates every radar whose frequency interval has elapsed and emails
// alerts. Protected by a shared secret; returns 403 if unset or mismatched.
app.get('/internal/radar/run', async (req, res) => {
  if (!checkCronSecret(req, 'RADAR_CRON_SECRET')) return res.status(403).json({ error: 'forbidden' });
  try {
    const { runDueRadars } = require('./services/radar');
    const result = await runDueRadars();
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('radar cron error:', safeError(e));
    res.status(500).json({ error: 'radar sweep failed' });
  }
});

// ─── AU constants drift-check ──────────────────────────────────────────────
// Hit monthly by an external scheduler (same secret as the radar sweep):
// GET /internal/constants/drift with header Authorization: Bearer <RADAR_CRON_SECRET>.
// Compares lib/au-constants.js against official ATO sources (via Exa + the
// cheap model) and REPORTS discrepancies — propose-only, a human confirms
// every constants change. Degrades gracefully when EXA_API_KEY is unset.
app.get('/internal/constants/drift', async (req, res) => {
  if (!checkCronSecret(req, 'RADAR_CRON_SECRET')) return res.status(403).json({ error: 'forbidden' });
  try {
    const { runDriftCheck } = require('./services/constants-audit');
    const report = await runDriftCheck();
    res.json({ ok: true, ...report });
  } catch (e) {
    console.error('constants drift-check error:', safeError(e));
    res.status(500).json({ error: 'drift check failed' });
  }
});

// ─── Knowledge ingest trigger (one-time HTTP trigger, no shell needed) ─────
// GET /internal/ingest-knowledge with header Authorization: Bearer <INGEST_SECRET>
// Fires the RAG ingest pipeline in the background; returns immediately.
// Watch Render logs for progress. Protected by INGEST_SECRET env var.
app.get('/internal/ingest-knowledge', (req, res) => {
  if (!checkCronSecret(req, 'INGEST_SECRET')) return res.status(403).json({ error: 'forbidden' });
  // Respond immediately — ingest runs in background (takes several minutes)
  res.json({ ok: true, message: 'Ingest started — watch Render logs for progress' });
  // Fire-and-forget: run after response is flushed
  setImmediate(async () => {
    try {
      const { runIngest } = require('./scripts/ingest-knowledge');
      await runIngest({ verbose: true });
      console.log('[ingest] Knowledge base ingest completed successfully');
    } catch (e) {
      console.error('[ingest] Knowledge base ingest failed:', safeError(e));
    }
  });
});

// ─── Daily portfolio digest sweep (PR 10) ─────────────────────────────────
// Hit once a day by an external scheduler (same shared-secret pattern as the
// radar sweep): GET /internal/digest/run with Authorization: Bearer
// <RADAR_CRON_SECRET>. Emails a snapshot to every user who opted into the digest.
app.get('/internal/digest/run', async (req, res) => {
  if (!checkCronSecret(req, 'RADAR_CRON_SECRET')) return res.status(403).json({ error: 'forbidden' });
  try {
    const { runDailyDigest } = require('./services/digest');
    await require('./services/daily-snapshots').captureDailySnapshots();
    const result = await runDailyDigest();
    // Zakat date reminders ride on the same daily sweep (best-effort).
    const zakatReminders = await require('./services/zakat-api').sendDueReminders()
      .catch((e) => { console.error('zakat reminder sweep error:', safeError(e)); return { sent: 0, failed: 0 }; });
    // Membership renewal reminders members asked for (Settings › Membership).
    const renewalReminders = await require('./services/renewal-reminders').sendDueRenewalReminders()
      .catch((e) => { console.error('renewal reminder sweep error:', safeError(e)); return { sent: 0, failed: 0 }; });
    res.json({ ok: true, ...result, zakatReminders, renewalReminders });
  } catch (e) {
    console.error('digest sweep error:', safeError(e));
    res.status(500).json({ error: 'digest sweep failed' });
  }
});

// (Static assets are served earlier, before the session middleware — see above.)

// ─── Route mounts ──────────────────────────────────────────────────────────

app.use(require('./routes/auth'));
app.use(require('./routes/oauth'));
app.use(require('./lib/admin-gate').createAdminGate());
app.use(require('./routes/admin'));
app.use(require('./routes/reset'));
app.use(require('./routes/feedback'));

// ─── EJS dashboard RETIRED → redirect to the React app (/app/*) ────────────
// The legacy EJS /dashboard/* is fully superseded by the canonical React app at
// /app/*. React uses /api/v1/* exclusively (no /dashboard HTTP endpoint is still
// called), so we redirect the whole /dashboard/* surface — mapping the main
// pages to their React equivalents so old bookmarks keep working, everything
// else to /app. Unauthenticated users then hit the /app auth gate → /auth.
// (The EJS dashboard views/routes/*.ejs remain on disk as dead code for now;
// deleting them is a separate cleanup.)
app.use('/dashboard', require('./routes/dashboard-redirect'));

app.use('/billing', require('./routes/billing'));
app.use(require('./routes/bank-feeds'));
app.use('/onboarding', require('./routes/onboarding-redirect'));
app.use('/score', require('./routes/score'));
app.use('/api/waitlist', require('./routes/waitlist'));
app.use('/waitlist/confirm', require('./routes/waitlist-confirm'));
app.use(require('./routes/referrals'));

// Public pages
const { publicTermsUrl, termsLocals } = require('./lib/public-terms');
app.locals.publicTermsUrl = publicTermsUrl();

// Crawler files (lib/seo.js). /terms joins the sitemap once the terms are approved.
const seo = require('./lib/seo');
app.get('/robots.txt', (_req, res) => res.type('text/plain').send(seo.robotsTxt()));
app.get('/sitemap.xml', (_req, res) => {
  res.type('application/xml').send(seo.sitemapXml({ includeTerms: !!publicTermsUrl() }));
});

app.get('/terms', (_req, res) => {
  const terms = termsLocals();
  if (terms.draft) {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  }
  res.render('terms', { layout: false, ...terms });
});

app.get('/privacy', (_req, res) => {
  const terms = termsLocals();
  if (terms.draft) {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' });
  }
  res.render('privacy', { layout: false, ...terms });
});

app.get('/pricing', (req, res) => {
  res.render('pricing', { layout: false,
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
  });
});

app.get('/waitlist', (req, res) => {
  res.render('waitlist', { layout: false,
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
  });
});

app.get('/about', (req, res) => {
  res.render('about', { layout: false,
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
  });
});

// Stage 2b: the wellbeing score explainer is now part of the free score page.
app.get('/financial-wellbeing-score', (_req, res) => res.redirect(301, '/score'));

// Public guides (lib/guides.js): plain server-rendered pages AI search can read.
const guides = require('./lib/guides');
app.get('/guides/:slug', (req, res, next) => {
  const guide = guides.GUIDES.find((g) => g.slug === req.params.slug);
  if (!guide) return next();
  res.render(`guides/${guide.slug}`, { layout: false, guide,
    example: guides.netWorthExample(), hecs: guides.hecsFacts(new Date()) });
});

app.get('/ai-transparency', (_req, res) => res.render('ai-transparency', { layout: false }));

app.get('/security', (req, res) => {
  res.render('security', { layout: false, ...require('./lib/hellomaal-docs').securityLocals(),
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
  });
});

app.get('/contact', (req, res) => {
  res.render('contact', { layout: false,
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
    success: false, name: '', email: '', message: '',
  });
});

app.post('/contact', require('./lib/rate-limiters').formLimiter, async (req, res) => {
  const { addFeedback } = require('./db/feedback');
  // Cap field lengths so one submission can't store or email a huge message.
  const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const name = clip(req.body.name, 100);
  const email = clip(req.body.email, 254);
  const message = clip(req.body.message, 5000);
  const renderArgs = { layout: false,
    user: req.session && req.session.userId ? { id: req.session.userId } : null,
    success: false, name: name || '', email: email || '', message: message || '',
  };
  if (!name || !email || !message) {
    return res.render('contact', renderArgs);
  }
  try {
    const userId = req.session && req.session.userId ? req.session.userId : null;
    await addFeedback(userId, `Name: ${name}\nEmail: ${email}\n\n${message}`, 'contact');
    // Best-effort notification — the message is already durable in Postgres, so
    // a mail outage must not turn a successful submission into an error page.
    const { sendTeamNotification } = require('./services/email');
    sendTeamNotification({
      kind: 'contact message',
      message,
      from: `${name} <${email}>`,
      page: 'contact form',
      replyTo: email, // hitting Reply answers the sender directly
    }).catch(err => console.error(
      "[contact] Notification email failed (message IS saved in Postgres):", safeError(err)
    ));
    res.render('contact', { ...renderArgs, success: true, name: '', email: '', message: '' });
  } catch (err) {
    console.error('[contact] Failed to save message:', safeError(err));
    res.status(500).render('contact', { ...renderArgs,
      error: 'We couldn’t send your message just now. Please try again, or email hello@hellomaal.com.' });
  }
});

// ─── JSON API for React SPA ──────────────────────────────────────────────
app.use('/api/v1/briefs', require('./routes/briefs'));
app.use('/api', require('./routes/extensibility'));
app.use('/api', require('./routes/advisor-threads'));
app.use('/api', require('./routes/account-security'));
app.use('/api', require('./routes/risk-profile'));
app.use('/api', require('./routes/spending-settings'));
// Redesign session 3 part routers (scaffold).
app.use('/api', require('./routes/invest'));
app.use('/api', require('./routes/market-watch'));
app.use('/api', require('./routes/forecast'));
app.use('/api', require('./routes/equity'));
app.use('/api', require('./routes/logos'));
app.use('/api', require('./routes/api'));

// ─── Server-side gate for the React app shell ─────────────────────────────
// The React /auth page is RETIRED — /login and /signup (EJS) are the only auth
// surfaces. Redirect the bare path; /auth/google* (OAuth) is registered earlier
// and never reaches this handler.
app.get('/auth', (req, res) => res.redirect(301, '/login'));

// The authenticated React dashboard lives at /app/*. Its route guard is
// client-side only, so without this the SPA shell was served 200 to anyone
// (data is still protected server-side by /api/v1 user_id scoping, but the shell
// shouldn't render for logged-out users). Redirect unauthenticated /app/* to the
// login — same target as the client guard (_authenticated/route.tsx → /login),
// which sends the user on to /app after sign-in. Authenticated requests fall
// through to the SPA catch-all below.
app.get(/^\/app(\/.*)?$/, (req, res, next) => {
  if (!req.session.userId) return res.redirect('/login');
  next();
});

// ─── React SPA catch-all ──────────────────────────────────────────────────
// Serve React app for all routes not already handled by Express. Real 404s
// (HEL-110): lib/app-routes.js checks the path against the client's route
// manifest (public/app/route-manifest.json, written by the client build).
// Known client routes get the shell with 200; unknown /app/* paths get the
// shell with 404 (React renders the not-found page in the app shell); other
// unknown paths get the server-rendered not-found page with 404; file-like
// paths get a plain 404. No manifest → the old behaviour (200), logged once.
const reactBuild = path.join(__dirname, 'public', 'app', 'index.html');
const fs = require('fs');
app.use('*', (req, res, next) => {
  // Skip API, dashboard (EJS), billing, score, onboarding, admin paths
  const skip = ['/api/', '/dashboard', '/billing', '/onboarding', '/score', '/login', '/signup', '/logout', '/forgot-password', '/reset-password', '/verify-email', '/admin', '/health', '/feedback', '/internal'];
  if (skip.some(p => req.originalUrl.startsWith(p))) return next();
  const kind = appRoutes.classifyRequest(routeManifest, req.originalUrl);
  if (kind === 'asset') return res.status(404).type('text/plain').send('Not found');
  if (kind === 'public-404') {
    return res.status(404).render('not-found', { layout: false, signedIn: !!(req.session && req.session.userId) });
  }
  if (fs.existsSync(reactBuild)) {
    if (kind === 'spa-404') res.status(404);
    // The homepage is the only indexable page the shell serves.
    const homeMeta = req.path === '/' && kind !== 'spa-404'
      ? (html) => seo.withHomeMeta(html, { termsApproved: !!publicTermsUrl() })
      : (html) => html;
    const transform = (html) => appUrls.withSectionsMeta(
      monitoring.withMonitoringMeta(homeMeta(html), browserMonitoring), res.locals.appSections);
    return require('./lib/security-headers').sendShell(res, reactBuild, transform);
  }
  // No client build on disk (a broken deploy): say so plainly rather than
  // serving a stale page. Run `cd client && npm run build`.
  console.error('[spa] public/app/index.html is missing');
  res.status(503).render('error', { layout: false, code: 503, message: 'HelloMaal is updating. Please try again in a minute.' });
});

// ─── Start ─────────────────────────────────────────────────────────────────

// ─── Global error handler ─────────────────────────────────────────────────
// Must be registered after all routes. Catches any error passed to next(err)
// or thrown in a synchronous route handler.
app.use((err, req, res, next) => {
  console.error('Unhandled error:', safeError(err));
  monitoring.captureRequestError(err, req); // skips 4xx errors such as bad JSON
  if (res.headersSent) return next(err);
  res.status(500).render('error', { layout: false });
});

const server = app.listen(port, () => {
  console.log(`Server running on port ${port}`);
  monitoring.markReady();
  require('./services/advisor-analytics').preload();
  memoryWatchdog.start();
  // Zakat date reminders: an in-process sweep every 6 hours (production only).
  require('./services/zakat-reminder-scheduler').start();
  // Daily net-worth snapshots: an in-process sweep every 3 hours (production
  // only), so balance history does not depend on an external cron.
  require('./services/snapshot-scheduler').start();
  // AU library: weekly refresh of the official pages the advisor searches, plus
  // 1 July / 20 March / 20 September (production with embeddings only).
  require('./services/au-library-scheduler').start();
  // HEL-283: say so in the log when the app is connected with a database role
  // that can change the schema. Never blocks start-up; no role name is logged.
  if (process.env.NODE_ENV === 'production') {
    require('./lib/db-role').inspectRole(require('./db/pool'))
      .then((role) => { if (!role.leastPrivilege) console.warn(`[db-role] the app database role is not least-privilege: it ${role.reasons.join('; ')}. See DEPLOY.md, "Database roles".`); })
      .catch((e) => console.error('[db-role] could not inspect the database role:', safeError(e)));
  }
  // Deep-research jobs run in-process (PR 8). A job left 'running' after a
  // restart is an orphan from a killed process — reap them so the client can
  // offer a retry instead of polling forever. Best-effort (pre-migration safe).
  require('./db/research').markOrphanJobsFailed()
    .then((n) => { if (n) console.log(`[research] reaped ${n} orphaned job(s) on boot`); })
    .catch((e) => console.error('[research] orphan reap failed:', safeError(e)));
});

// ─── Graceful shutdown on SIGTERM (Render redeploys) ──────────────────────
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  const pool = require('./db/pool');
  server.close(() => {
    require('./services/advisor-analytics').shutdown().finally(() => pool.end(() => process.exit(0)));
  });
  setTimeout(() => process.exit(1), 10000);
});
