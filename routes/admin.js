// routes/admin.js — admin dashboard. lib/admin-gate.js runs first (host, IP and
// Cloudflare Access sign-in); ADMIN_PASSWORD is the second lock. Sessions are in
// lib/admin-session.js, and every sign-in, view, export and invite is recorded.

const { safeError } = require('../lib/safe-log');
const { releaseFromEnv } = require('../lib/monitoring');
const express = require('express');
const crypto = require('crypto');
const { adminLoginLimiter } = require('../lib/rate-limiters');
const { hasAdminSession, startAdminSession } = require('../lib/admin-session');
const { requireSameOriginIntent } = require('../lib/security-headers');
const securityEvents = require('../lib/security-events');

function safeEqual(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
const router = express.Router();
const metrics = require('../db/admin-metrics');
const ui = require('../lib/admin-ui');
const { keepEmailsReadable } = require('../lib/keep-emails-readable');
const pages = require('../lib/admin-pages');
const { esc } = ui;
const { getRecentFeedback } = require('../db/feedback');
const { listAdminEvents } = require('../db/security-events');
const { integrationStatus, stripeMode } = require('../lib/integration-status');
const { PLAN_LIMITS, periodKey } = require('../lib/plan-limits');

// Admin pages hold member data: never cached, indexed or framed, and no
// outside content. Stricter than the site-wide policy in lib/security-headers.js.
function adminHeaders(_req, res, next) {
  res.set({
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': [
      "default-src 'none'", `script-src 'nonce-${res.locals.cspNonce || ''}'`, "style-src 'self' 'unsafe-inline'",
      "font-src 'self'", "img-src 'self'", "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
      'report-uri /csp-report',
    ].join(';'),
  });
  next();
}
router.use('/admin', adminHeaders);

const audit = (req, type) => securityEvents.record(req, type, { actor: req.adminAccessEmail });

function requireAdmin(req, res, next) {
  // The gate already closes /admin without a password; never fall open here.
  if (!process.env.ADMIN_PASSWORD) return res.status(404).send('Not found');
  if (hasAdminSession(req)) return next();
  return showAdminLogin(req, res);
}

function showAdminLogin(req, res) {
  res.send(`${ui.head('Sign in')}<body class="adm adm-login"><main class="box">
<div class="login-logo">${ui.logo(34)}</div><h1>Admin</h1><p class="note">For HelloMaal staff only.</p>
${req.query.error ? '<div class="err" role="alert">Incorrect password.</div>' : ''}
<form method="POST" action="/admin/login"><label for="password">Admin password</label><input type="password" id="password" name="password" autocomplete="current-password" required autofocus><button>Sign in</button></form>
</main></body></html>`);
}

// Tell the admins about every password attempt, so a sign-in nobody expected
// is noticed. Never blocks the sign-in.
function alertAdmins(req, ok) {
  const to = String(process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim()).filter(Boolean);
  if (!to.length) return;
  const { device, network } = securityEvents.buildEvent(req, 'admin_sign_in');
  const when = new Date().toLocaleString('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'medium', timeStyle: 'short' });
  const what = ok ? 'New sign-in to HelloMaal admin' : 'Wrong password on HelloMaal admin';
  const lines = [
    `Who: ${req.adminAccessEmail || 'unknown'}`, `When: ${when} (Sydney)`,
    `Device: ${device || 'unknown'}`, `Network: ${network || 'unknown'}`,
    "If this wasn't you, change ADMIN_PASSWORD and remove the person in Cloudflare Access.",
  ];
  const { sendEmail } = require('../services/email');
  for (const address of to) {
    Promise.resolve()
      .then(() => sendEmail({ to: address, subject: what, text: lines.join('\n'), html: lines.map((l) => `<p>${esc(l)}</p>`).join('') }))
      .catch((e) => console.error('[admin] Sign-in alert failed:', safeError(e)));
  }
}

router.post('/admin/login', adminLoginLimiter, (req, res, next) => {
  if (!safeEqual(req.body.password, process.env.ADMIN_PASSWORD)) {
    audit(req, 'admin_sign_in_failed');
    alertAdmins(req, false);
    return res.redirect('/admin?error=1');
  }
  return startAdminSession(req, (err) => {
    if (err) return next(err);
    audit(req, 'admin_sign_in');
    alertAdmins(req, true);
    return res.redirect('/admin');
  });
});

// ─── Dashboards ─────────────────────────────────────────────────────────────
// Numbers come from db/admin-metrics.js and HTML from lib/admin-pages.js.
const send = (req, res, page) => res.send(keepEmailsReadable(ui.shell({ ...page, who: req.adminAccessEmail, nonce: res.locals.cspNonce })));
const page = (path, build) => router.get(path, requireAdmin, async (req, res, next) => {
  try { send(req, res, { path, ...await build(req) }); } catch (err) { next(err); }
});

page('/admin', async (req) => {
  const days = ui.range(req.query.days);
  return { title: 'Overview', days, body: pages.overview(await metrics.overview(days), { days }) };
});

page('/admin/members', async (req) => {
  const show = Object.hasOwn(metrics.MEMBER_FILTERS, String(req.query.show)) ? String(req.query.show) : 'all';
  const rows = await metrics.listMembers(show);
  audit(req, 'admin_members_viewed');
  return { title: 'Members', intro: 'Who has joined and how far they are. Their money is never shown here.', body: pages.members(rows, { show, limit: metrics.MEMBER_LIMIT }) };
});

page('/admin/membership', async (req) => {
  const days = ui.range(req.query.days);
  return { title: 'Membership', days, body: pages.membership(await metrics.membership(days), { days, stripeMode: stripeMode() }) };
});

page('/admin/features', async () => ({ title: 'Features', body: pages.features(await metrics.features()) }));

page('/admin/ai', async (req) => {
  const days = ui.range(req.query.days);
  const heavyUse = Math.round(PLAN_LIMITS.member.advisor_messages * 0.8);
  return { title: 'Ask HelloMaal', days, body: pages.ai(await metrics.ai(days, { period: periodKey(), heavyUse }), { days, heavyUse }) };
});

page('/admin/feedback', async (req) => {
  const type = ['support', 'feedback'].includes(req.query.type) ? req.query.type : 'all';
  const rows = await getRecentFeedback(300, type);
  audit(req, 'admin_feedback_viewed');
  return { title: 'Feedback', intro: 'Support requests and ideas sent from inside the app, newest first.', body: pages.feedback(rows, { type }) };
});

page('/admin/health', async () => ({
  title: 'App health',
  body: pages.health(await metrics.health(), {
    services: integrationStatus(), uptimeSeconds: process.uptime(), memoryBytes: process.memoryUsage().rss,
    commit: String(releaseFromEnv() || '').slice(0, 7),
  }),
}));

page('/admin/security', async (req) => {
  const days = ui.range(req.query.days);
  const activity = await listAdminEvents(100).catch((e) => { console.error('[admin] Activity failed:', safeError(e)); return null; });
  audit(req, 'admin_security_viewed');
  return { title: 'Security', days, body: pages.security(await metrics.security(days), activity, { days }) };
});

// ─── Waitlist: view, export, invite ─────────────────────────────────────────
const waitlistDb = require('../db/waitlist');
const waitlistGate = require('../lib/waitlist-gate');

page('/admin/waitlist', async (req) => {
  const status = waitlistGate.normaliseStatus(req.query.status);
  const source = req.query.source ? waitlistGate.normaliseSource(req.query.source) : null;
  const [rows, counts, daily] = await Promise.all([
    waitlistDb.listWaitlist({ status, source }),
    waitlistDb.waitlistCounts(),
    metrics.waitlist(30),
  ]);
  audit(req, 'admin_waitlist_viewed');
  const flash = req.query.invited != null
    ? `<div class="flash">Invited ${esc(req.query.invited)} ${req.query.invited === '1' ? 'person' : 'people'}${Number(req.query.failed) ? ` · ${esc(req.query.failed)} email(s) failed to send (they are still marked invited)` : ''}.</div>`
    : '';
  const badge = { pending: 'warn', invited: 'creds', joined: 'ok' };
  const qs = (o) => '?' + Object.entries(o).filter(([, v]) => v).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const tab = (label, s) => `<a class="tab${status === s ? ' on' : ''}" href="/admin/waitlist${qs({ status: s, source })}">${label}</a>`;
  const body = rows.length ? rows.map((r) => `<tr>
      <td>${r.status === 'pending' && r.confirmed_at ? `<input type="checkbox" name="ids" value="${esc(r.id)}" form="invite-form">` : ''}</td>
      <td><strong>${esc(r.name) || '—'}</strong><br><span class="muted">${esc(r.email)}</span></td>
      <td><span class="badge ${badge[r.status] || 'creds'}">${esc(r.status)}</span></td>
      <td><a class="muted" href="/admin/waitlist${qs({ status, source: r.source })}">${esc(r.source)}</a></td>
      <td>${r.consent_contact ? '✓' : '<span class="muted">no</span>'}</td>
      <td>${r.confirmed_at ? '✓' : `<span class="muted">${r.unsubscribed_at ? 'unsubscribed' : 'unconfirmed'}</span>`}</td>
      <td>${r.score == null ? '<span class="muted">—</span>' : esc(r.score)}</td>
      <td class="muted">${ui.date(r.created_at)}</td>
      <td class="muted">${ui.date(r.invited_at)}</td>
    </tr>`).join('') : '<tr><td colspan="9" class="muted">Nobody here yet.</td></tr>';

  const gate = waitlistGate.isGateOn();
  return {
    title: 'Waitlist',
    intro: `Sign-ups are <strong>${gate ? 'invite-only' : 'open to everyone'}</strong>. An invite emails the person a link to create their account. Only people who confirmed their email can be invited.`,
    body: `  ${flash}
  ${ui.tiles(
    ui.tile('Waiting', counts.pending), ui.tile('Invited', counts.invited), ui.tile('Joined', counts.joined),
    ui.tile('Confirmed their email', counts.confirmed),
  )}
  <div class="cards">${ui.card('Joined the waitlist per day', ui.dayChart(daily.joined, [{ key: 'n', name: 'Joined', tone: 'c1' }], 'Joined the waitlist per day'), { wide: true, note: 'Last 30 days.' })}</div>
  <div class="bar">
    ${tab('All', null)}${tab('Waiting', 'pending')}${tab('Invited', 'invited')}${tab('Joined', 'joined')}
    ${source ? `<span class="muted">source: ${esc(source)} · <a class="muted" href="/admin/waitlist${qs({ status })}">clear</a></span>` : ''}
    <span class="spacer"></span>
    <a class="btn ghost" href="/admin/waitlist/emails">Email the waitlist</a>
    <a class="btn ghost" href="/admin/waitlist.csv${qs({ status, source })}">Export CSV</a>
    <form id="invite-form" method="POST" action="/admin/waitlist/invite">
      <button class="btn" type="submit">Invite selected</button>
    </form>
  </div>
  <div class="table-wrap"><table>
    <thead><tr><th><input type="checkbox" aria-label="Select all waiting" id="select-all"></th><th>Person</th><th>Status</th><th>Source</th><th>Consent</th><th>Confirmed</th><th>Score</th><th>Joined list</th><th>Invited</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div>`,
  };
});

router.get('/admin/waitlist.csv', requireSameOriginIntent, requireAdmin, async (req, res) => {
  const status = waitlistGate.normaliseStatus(req.query.status);
  const source = req.query.source ? waitlistGate.normaliseSource(req.query.source) : null;
  const rows = await waitlistDb.listWaitlist({ status, source });
  audit(req, 'admin_waitlist_exported');
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="maal-waitlist-${stamp}.csv"`);
  res.send(waitlistGate.toCsv(rows));
});

router.post('/admin/waitlist/invite', requireAdmin, async (req, res) => {
  const raw = [].concat(req.body.ids || []);
  const ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  const invited = await waitlistDb.markInvited(ids);
  audit(req, 'admin_waitlist_invited');
  const { sendWaitlistInvite } = require('../services/email');
  let failed = 0;
  for (const row of invited) {
    try { await sendWaitlistInvite(row.email, { name: row.name, unsubscribeToken: row.unsubscribe_token }); }
    catch (e) { failed++; console.error('[admin] Invite email failed:', safeError(e)); }
  }
  res.redirect(`/admin/waitlist?status=invited&invited=${invited.length}&failed=${failed}`);
});

// ─── Emails to the whole waitlist ───────────────────────────────────────────
// Preview, test, then send. The sending itself is services/waitlist-campaigns.js.
const campaigns = require('../services/waitlist-campaigns');
const waitlistSends = require('../db/waitlist-sends');
const EMAILS_PATH = '/admin/waitlist/emails';
const testAddress = (req) => req.adminAccessEmail || String(process.env.ADMIN_EMAILS || '').split(',')[0].trim();
const EMAIL_FLASH = {
  tested: 'Test sent. Check your inbox.',
  test_failed: 'The test didn’t send. Check that email is set up on this server.',
  busy: 'A send is already under way.',
  count: 'Nothing was sent. Type a number from 1 up to the number of people still to email.',
  blocked: 'Nothing was sent. That email can’t go out yet.',
};

page(EMAILS_PATH, async (req) => {
  const run = campaigns.current();
  if (run?.running) req.res.set('Refresh', `5; url=${EMAILS_PATH}`);
  const members = await waitlistSends.memberIds();
  const list = await Promise.all(Object.entries(campaigns.CAMPAIGNS).map(async ([id, c]) => ({
    id, title: c.title, who: c.who, subject: c.build({ unsubscribeUrl: '' }).subject, blocked: c.blocked(),
    counts: await waitlistSends.counts(id, members), run: run?.id === id ? run : null,
  })));
  const flash = Object.hasOwn(EMAIL_FLASH, String(req.query.result)) ? EMAIL_FLASH[req.query.result] : '';
  return {
    title: 'Email the waitlist',
    intro: 'Each person gets each email once, and only if they confirmed their address and haven’t unsubscribed. Nothing sends until you type a number and press Send.',
    body: pages.waitlistEmails(list, { flash, path: EMAILS_PATH, testTo: testAddress(req), busy: Boolean(run?.running) }),
  };
});

const withCampaign = (req, res, next) => (campaigns.campaign(req.params.id) ? next() : res.status(404).send('Not found'));
const backToEmails = (res, result) => res.redirect(EMAILS_PATH + (result ? `?result=${result}` : ''));

// The email exactly as it is sent. Its images may be on the public site's address.
router.get(`${EMAILS_PATH}/:id/preview`, requireAdmin, withCampaign, (req, res) => {
  const { html } = campaigns.sample(req.params.id);
  const images = new URL(process.env.BASE_URL || 'https://www.hellomaal.com').origin;
  res.set('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' ${images}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  res.send(html);
});

router.post(`${EMAILS_PATH}/stop`, requireAdmin, (_req, res) => {
  campaigns.stop();
  backToEmails(res);
});

router.post(`${EMAILS_PATH}/:id/test`, requireAdmin, withCampaign, async (req, res) => {
  const to = testAddress(req);
  try {
    if (!to) throw new Error('No admin address');
    await campaigns.sendTest(req.params.id, to);
  } catch (e) {
    console.error('[admin] Test waitlist email failed:', safeError(e));
    return backToEmails(res, 'test_failed');
  }
  audit(req, 'admin_waitlist_email_tested');
  return backToEmails(res, 'tested');
});

router.post(`${EMAILS_PATH}/:id/send`, requireAdmin, withCampaign, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (campaigns.campaign(id).blocked()) return backToEmails(res, 'blocked');
    const typed = String(req.body.count || '').trim();
    const { waiting } = await waitlistSends.counts(id, await waitlistSends.memberIds());
    if (!/^[1-9]\d{0,6}$/.test(typed) || Number(typed) > waiting) return backToEmails(res, 'count');
    const { started } = await campaigns.start(id, Number(typed));
    if (!started) return backToEmails(res, 'busy');
    audit(req, 'admin_waitlist_emailed');
    return backToEmails(res);
  } catch (err) { return next(err); }
});

// Signs out of Cloudflare Access too, when it is in front.
router.get('/admin/logout', requireSameOriginIntent, (req, res, next) => {
  const onAccess = Boolean(req.adminAccessEmail);
  if (req.session.admin) audit(req, 'admin_sign_out');
  req.session.destroy((err) => (err ? next(err) : res.redirect(onAccess ? '/cdn-cgi/access/logout' : '/admin')));
});

router.get('/admin/operations', requireAdmin, async (_req, res) => {
  try {
    const alerts = await require('../db/operational-resilience').listOpenAlerts();
    res.json({ alerts });
  } catch (error) {
    res.status(500).json({ error: 'Could not load operational alerts.' });
  }
});

module.exports = router;
