/**
 * Email service — uses Resend for reliable transactional delivery.
 *
 * Required environment variable:
 *   RESEND_API_KEY  — get one free at https://resend.com (100 emails/day free)
 *
 * Setup:
 *   1. Sign up at resend.com
 *   2. Create an API key (Sending access)
 *   3. Add RESEND_API_KEY to your Render environment variables
 *   4. Optional: verify your domain in Resend for custom from address
 *
 * If RESEND_API_KEY is missing, emails are skipped (app still works) but an
 * error is logged loudly — users will be stuck at /verify-email.
 */

const { safeError } = require('../lib/safe-log');
const https = require('https');
const waitlistEmails = require('./waitlist-emails');
const { unsubscribeUrl, unsubscribeHeaders } = require('../lib/waitlist-unsubscribe');
const { digestUnsubscribeUrl } = require('../lib/digest-unsubscribe');

// attachments: optional [{ filename, content }] where content is base64 (Resend's
// attachment shape). Used by the AI-generated-files feature (PR 11).
// idempotencyKey: the provider sends one email per key within 24 hours, so a
// retry after a timeout can't reach someone twice.
// A refusal rejects with `status` (HTTP) and `providerError` (its error name).
async function sendEmail({ to, subject, html, text, attachments, replyTo, headers, idempotencyKey }) {
  // Local Docker (Stage 0): send to the Mailpit catcher instead of real inboxes.
  // Ignored in production so a stray variable can never divert live email.
  const catcherUrl = process.env.EMAIL_CATCHER_URL;
  if (catcherUrl && process.env.NODE_ENV !== 'production') {
    return sendToCatcher(catcherUrl, { to, subject, html, text, attachments, replyTo, headers });
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('[email] RESEND_API_KEY not set — email NOT sent. Set RESEND_API_KEY (and EMAIL_FROM with a verified domain) in the host env or users will be stuck at /verify-email.');
    return;
  }
  if ((process.env.EMAIL_FROM || '').trim() === '') {
    console.warn('[email] EMAIL_FROM not set — using Resend sandbox sender, which only delivers to the Resend account owner. Set EMAIL_FROM to a verified domain address.');
  }

  const fromAddress = process.env.EMAIL_FROM || 'HelloMaal <onboarding@resend.dev>';

  const body = { from: fromAddress, to, subject, html, text };
  // Lets a notification be answered by simply hitting Reply (e.g. replying to a
  // feedback alert goes straight to the user who sent it, not back to Maal).
  if (replyTo) body.reply_to = replyTo;
  if (headers) body.headers = headers;
  if (Array.isArray(attachments) && attachments.length) body.attachments = attachments;
  const payload = JSON.stringify(body);

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
    }, (res) => {
      let body = '';
      // A connection lost mid-answer fires no 'end' and no request error.
      res.on('error', reject);
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          const err = new Error(`Resend API error ${res.statusCode}: ${body}`);
          err.status = res.statusCode;
          try { err.providerError = JSON.parse(body).name; } catch { /* not JSON */ }
          console.error('[email] Send failed:', safeError(err));
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(new Error('Request timeout')); });
    req.write(payload);
    req.end();
  });
}

// Mailpit's send API (https://mailpit.axllent.org/docs/api-v1/). Local only.
function parseAddress(raw) {
  const m = String(raw || '').match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { Name: m[1].replace(/^"|"$/g, ''), Email: m[2] } : { Email: String(raw || '').trim() };
}

async function sendToCatcher(baseUrl, { to, subject, html, text, attachments, replyTo, headers }) {
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean).map(parseAddress);
  const body = {
    From: parseAddress(process.env.EMAIL_FROM || 'HelloMaal <hello@hellomaal.localhost>'),
    To: recipients,
    Subject: subject || '',
    HTML: html || '',
    Text: text || '',
  };
  if (replyTo) body.ReplyTo = [parseAddress(replyTo)];
  if (headers) body.Headers = headers;
  if (Array.isArray(attachments) && attachments.length) {
    body.Attachments = attachments.map(a => ({ Filename: a.filename, Content: a.content }));
  }
  const res = await fetch(new URL('/api/v1/send', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = new Error(`Email catcher error ${res.status}`);
    console.error('[email] Local catcher send failed:', safeError(err));
    throw err;
  }
  return res.json();
}

// Double opt-in: the address is not on the waitlist until its owner clicks this
// link. `confirmUrl` is built by lib/waitlist-confirm.js; the raw token is never
// stored or logged.
async function sendWaitlistConfirmation(email, { confirmUrl } = {}) {
  return sendEmail({ to: email, ...waitlistEmails.confirmEmail({ confirmUrl }) });
}

// ─── Outbound channels (PR 10) ─────────────────────────────────────────────
const BASE_URL = (process.env.BASE_URL || 'https://hellomaal.com').replace(/\/+$/, '');

// Free HelloMaal Score result, sent from /score (incl. the event kiosk). `report`
// is lib/quick-score.computeQuickScore() output, worked out on the server and
// never client-supplied text.
async function sendScoreReport(email, { name, report, waitlisted, confirmUrl }) {
  return sendEmail({ to: email, ...waitlistEmails.scoreEmail({ name, report, waitlisted, confirmUrl }) });
}

// Invite from the waitlist: the link goes to /signup, where this email is now
// allowed through the invite-only gate (services/waitlist-access.js).
async function sendWaitlistInvite(email, { name, unsubscribeToken }) {
  const url = unsubscribeUrl(unsubscribeToken);
  return sendEmail({ to: email, replyTo: 'hello@hellomaal.com', headers: unsubscribeHeaders(url), ...waitlistEmails.inviteEmail({ name, unsubscribeUrl: url }) });
}
const { LINE: COMPANY_LINE } = require('../lib/company');
const AUD = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU');
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// Daily portfolio-summary digest. `model` comes from lib/digest.buildDigestModel.
function portfolioDigestEmail(m, { unsubscribeUrl: stopUrl }) {
  const { BRAND, SANS, renderEmail, textVersion, baseUrl } = require('./auth-emails');
  const money = (n) => (Math.round(Number(n) || 0) < 0 ? '-' : '') + AUD(Math.abs(Number(n) || 0));
  const pct = m.weekChangePct == null ? '' : ` (${m.weekChangePct > 0 ? '+' : ''}${m.weekChangePct}%)`;
  const change = m.weekChangeAbs == null ? 'There isn’t enough history yet to show a weekly change.'
    : m.direction === 'flat' ? 'That’s the same as a week ago.'
      : `That’s ${m.direction} ${AUD(Math.abs(m.weekChangeAbs))}${pct} over the past week.`;
  const body = `Your net worth is ${money(m.netWorth)}. ${change}`;
  const rows = [
    ['Cash', money(m.cash)], ['Investments', money(m.investments)], ['Super', money(m.superBalance)], ['Debts', money(m.debts)],
    m.score != null && ['HelloMaal Score', `${m.score}/100 (${m.band})`],
    m.runwayMonths != null && ['Cash runway', `${m.runwayMonths} months`],
  ].filter(Boolean);
  const cell = `padding:12px 0;border-bottom:1px solid ${BRAND.line};font-family:${SANS};font-size:15px;line-height:22px;`;
  const detail = `
          <tr><td style="padding:0 40px 20px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([label, value]) => `
              <tr><td class="hm-ink2 hm-line" style="${cell}color:${BRAND.ink2};padding-left:0 !important;">${esc(label)}</td><td align="right" class="hm-ink hm-line" style="${cell}font-weight:500;color:${BRAND.ink};padding-right:0 !important;">${esc(value)}</td></tr>`).join('')}
            </table>
          </td></tr>`;
  const notes = m.runwayMonths != null && m.runwayFromTransactions ? ['Cash runway is estimated from the spending we could see over the past 30 days.'] : [];
  const reason = 'You’re receiving this because you turned on the daily portfolio summary in Settings.';
  const url = `${baseUrl()}/app`;
  return {
    subject: 'Your HelloMaal daily snapshot',
    html: renderEmail({ preheader: body, icon: 'mail', heading: 'Your daily snapshot', body, detail, button: { label: 'Open HelloMaal', url }, notes, reason, unsubscribeUrl: stopUrl }),
    text: textVersion([body, '', ...rows.map(([label, value]) => `${label}: ${value}`), '', url, '', ...notes, reason, `Unsubscribe: ${stopUrl}`]),
  };
}

async function sendPortfolioDigest(user, model, { idempotencyKey } = {}) {
  if (!user || !user.email || !model) return;
  const url = digestUnsubscribeUrl(user.id);
  return sendEmail({ to: user.email, idempotencyKey, headers: unsubscribeHeaders(url), ...portfolioDigestEmail(model, { unsubscribeUrl: url }) });
}

// Research-complete notification — a report finished rendering.
async function sendResearchComplete(user, report) {
  if (!user || !user.email || !report) return;
  const title = report.question || report.topic || 'Your research report';
  const link = `${BASE_URL}/app/research`;
  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto;">
    <p style="font-size:1.2rem;font-weight:700;color:#12B5A6;margin:0 0 4px;"><img src="https://hellomaal.com/images/apple-touch-icon.png" width="28" height="28" alt="" style="display:inline-block;vertical-align:-6px;border-radius:6px;margin-right:6px;">HelloMaal</p>
    <h1 style="font-size:1.2rem;font-weight:700;color:#0E0E10;margin:0 0 12px;">Your research is ready</h1>
    <p style="margin:0 0 16px;color:#333;font-size:0.95rem;line-height:1.6;">“${esc(title)}” has finished. Open HelloMaal to read the full report and download the PDF.</p>
    <p style="margin:0 0 20px;"><a href="${esc(link)}" style="background:#0E0E10;color:#fff;padding:0.6rem 1.2rem;border-radius:8px;text-decoration:none;font-size:0.9rem;">View report</a></p>
    <p style="font-size:0.72rem;color:#888;">Education only — not financial advice.<br>${COMPANY_LINE}</p>
  </div>`;
  const text = `Your HelloMaal research is ready\n"${title}" has finished.\n${link}\n\nEducation only — not financial advice.\n${COMPANY_LINE}`;
  return sendEmail({ to: user.email, subject: 'Your HelloMaal research is ready', html, text });
}

// Email a generated data file (CSV / Excel / PDF) as an attachment (PR 11).
async function sendGeneratedFile(user, file) {
  if (!user || !user.email || !file || !file.base64) return;
  const title = file.title || 'Your HelloMaal export';
  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto;">
    <p style="font-size:1.2rem;font-weight:700;color:#12B5A6;margin:0 0 4px;"><img src="https://hellomaal.com/images/apple-touch-icon.png" width="28" height="28" alt="" style="display:inline-block;vertical-align:-6px;border-radius:6px;margin-right:6px;">HelloMaal</p>
    <h1 style="font-size:1.2rem;font-weight:700;color:#0E0E10;margin:0 0 12px;">${esc(title)}</h1>
    <p style="margin:0 0 16px;color:#333;font-size:0.95rem;line-height:1.6;">Your file is attached (<b>${esc(file.filename)}</b>), generated from your own HelloMaal data.</p>
    <p style="margin:0 0 20px;"><a href="${BASE_URL}/app" style="background:#0E0E10;color:#fff;padding:0.6rem 1.2rem;border-radius:8px;text-decoration:none;font-size:0.9rem;">Open HelloMaal</a></p>
    <p style="font-size:0.72rem;color:#888;">Education only — not financial advice.<br>${COMPANY_LINE}</p>
  </div>`;
  const text = `${title}\nYour file is attached (${file.filename}), generated from your own HelloMaal data.\n${BASE_URL}/app\n\nEducation only — not financial advice.\n${COMPANY_LINE}`;
  return sendEmail({
    to: user.email,
    subject: title,
    html,
    text,
    attachments: [{ filename: file.filename, content: file.base64 }],
  });
}

// ─── Internal notification ────────────────────────────────────────────────
// Every other sender in this file writes to a USER. This one writes to us:
// in-app feedback, support reports and public contact-form messages, so nobody
// has to poll the `feedback` table to notice someone asked for help.
//
// Callers must treat this as best-effort — the submission is already durable in
// Postgres before this is invoked, so a mail outage must never fail the request.
// Feedback remains saved even when the optional notification is unavailable.
let warnedMissingFeedbackInbox = false;

async function sendTeamNotification({ kind, message, from, page, replyTo }) {
  const inbox = (process.env.FEEDBACK_EMAIL || '').trim();
  if (!inbox) {
    if (!warnedMissingFeedbackInbox) {
      warnedMissingFeedbackInbox = true;
      console.warn('[feedback] FEEDBACK_EMAIL is unset. Team notifications are skipped.');
    }
    return;
  }
  const when = new Date().toISOString();
  const html = `<div style="font-family:system-ui,sans-serif;line-height:1.6;max-width:600px;">
    <h2 style="margin:0 0 12px;font-size:1rem;">New ${esc(kind)}</h2>
    <p style="margin:0 0 4px;color:#555;font-size:0.8rem;"><b>From:</b> ${esc(from)}</p>
    <p style="margin:0 0 4px;color:#555;font-size:0.8rem;"><b>Page:</b> ${esc(page || 'unknown')}</p>
    <p style="margin:0 0 16px;color:#555;font-size:0.8rem;"><b>When:</b> ${esc(when)}</p>
    <div style="padding:16px;background:#f5f5f5;border-radius:8px;white-space:pre-wrap;font-size:0.9rem;">${esc(message)}</div>
  </div>`;
  const text = `New ${kind}\nFrom: ${from}\nPage: ${page || 'unknown'}\nWhen: ${when}\n\n${message}`;
  return sendEmail({ to: inbox, subject: `[HelloMaal ${kind}] from ${from}`, html, text, replyTo });
}

// The provider has already accepted this key: the email went out, but the answer
// never reached us, and its wording or figures have changed since.
const alreadyDelivered = (e) => e.status === 409 && e.providerError === 'invalid_idempotent_request';

module.exports = { sendEmail, alreadyDelivered, sendWaitlistConfirmation, sendWaitlistInvite, sendScoreReport, portfolioDigestEmail, sendPortfolioDigest, sendResearchComplete, sendGeneratedFile, sendTeamNotification };
