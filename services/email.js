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

// attachments: optional [{ filename, content }] where content is base64 (Resend's
// attachment shape). Used by the AI-generated-files feature (PR 11).
async function sendEmail({ to, subject, html, text, attachments, replyTo }) {
  // Local Docker (Stage 0): send to the Mailpit catcher instead of real inboxes.
  // Ignored in production so a stray variable can never divert live email.
  const catcherUrl = process.env.EMAIL_CATCHER_URL;
  if (catcherUrl && process.env.NODE_ENV !== 'production') {
    return sendToCatcher(catcherUrl, { to, subject, html, text, attachments, replyTo });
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
      },
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          const err = new Error(`Resend API error ${res.statusCode}: ${body}`);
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

async function sendToCatcher(baseUrl, { to, subject, html, text, attachments, replyTo }) {
  const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean).map(parseAddress);
  const body = {
    From: parseAddress(process.env.EMAIL_FROM || 'HelloMaal <hello@hellomaal.localhost>'),
    To: recipients,
    Subject: subject || '',
    HTML: html || '',
    Text: text || '',
  };
  if (replyTo) body.ReplyTo = [parseAddress(replyTo)];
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
  const url = escHtml(confirmUrl);
  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Confirm your email for the HelloMaal waitlist</title></head>
<body style="margin:0;padding:0;background:#0A0F0D;font-family:'DM Sans',system-ui,sans-serif;color:#F0EFE9;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0A0F0D;padding:40px 20px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#0F2E24;border:1px solid rgba(201,168,76,0.15);border-radius:16px;overflow:hidden;max-width:560px;width:100%;">
        <tr><td style="padding:40px 40px 32px;">
          <p style="margin:0 0 24px;font-size:1.5rem;font-weight:600;color:#C9A84C;"><img src="https://hellomaal.com/images/apple-touch-icon.png" width="28" height="28" alt="" style="display:inline-block;vertical-align:-6px;border-radius:6px;margin-right:6px;">HelloMaal</p>
          <h1 style="margin:0 0 16px;font-size:1.5rem;font-weight:600;color:#F0EFE9;">Confirm your email to join the HelloMaal waitlist.</h1>
          <p style="margin:0 0 24px;font-size:0.95rem;color:#8A8D83;line-height:1.7;">Someone asked to put this address on the HelloMaal waitlist. If that was you, click the button to confirm. The link works once and expires in 7 days.</p>
          <p style="margin:0 0 24px;"><a href="${url}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#C9A84C;color:#0A0F0D;font-size:0.95rem;font-weight:600;text-decoration:none;">Confirm my email</a></p>
          <p style="margin:0 0 20px;font-size:0.85rem;color:#8A8D83;line-height:1.6;">If you didn't ask for this, ignore this email and nothing will happen.</p>
          <p style="margin:0;font-size:0.85rem;color:rgba(138,141,131,0.6);line-height:1.5;">HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`.trim();

  return sendEmail({
    to: email,
    subject: 'Confirm your email for the HelloMaal waitlist',
    html,
    text: `Confirm your email to join the HelloMaal waitlist.\n\nSomeone asked to put this address on the HelloMaal waitlist. If that was you, open this link to confirm (it works once and expires in 7 days):\n${confirmUrl}\n\nIf you didn't ask for this, ignore this email and nothing will happen.\n\nMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.`,
  });
}

// ─── Outbound channels (PR 10) ─────────────────────────────────────────────
const BASE_URL = (process.env.BASE_URL || 'https://hellomaal.com').replace(/\/+$/, '');

// Free Maal Score result, sent from /score (incl. the event kiosk). `report` is
// lib/quick-score.computeQuickScore() output — recomputed server-side, never
// client-supplied text. `waitlisted` adds the "you're on the list" paragraph.
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function sendScoreReport(email, { name, report, waitlisted, confirmUrl }) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const hi = first ? `${escHtml(first)}, your` : 'Your';
  const pillarRows = report.pillars.map((p) => `
            <tr><td style="padding:6px 0;font-size:0.9rem;color:#F0EFE9;">${escHtml(p.label)}${p.key === 'protection' ? ' <span style="color:#8A8D83;font-size:0.8rem;">(estimate)</span>' : ''}</td>
                <td style="padding:6px 0;font-size:0.9rem;color:#C9A84C;text-align:right;font-weight:600;">${p.score}</td></tr>`).join('');
  const list = (items) => items.map((t) => `<li style="margin:0 0 6px;">${escHtml(t)}</li>`).join('');
  // One email, not two: a waitlist signup made alongside the score request
  // carries its confirm link here. Without a link (already confirmed) we just say so.
  const waitlistBox = (inner) => `<p style="margin:24px 0 0;padding:14px 16px;border:1px solid rgba(201,168,76,0.25);border-radius:10px;font-size:0.9rem;color:#F0EFE9;line-height:1.6;">${inner}</p>`;
  const waitlistHtml = confirmUrl
    ? waitlistBox(`<strong>One more step to join the HelloMaal waitlist.</strong> You asked to be on the list, so please <a href="${escHtml(confirmUrl)}" style="color:#C9A84C;font-weight:600;">confirm your email</a>. The link works once and expires in 7 days. Until you confirm, we won't email you an invite or updates. If this wasn't you, ignore this.`)
    : waitlisted
      ? waitlistBox("<strong>You're already on the HelloMaal waitlist.</strong> We'll email your invite as soon as your spot opens.")
      : '';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Your HelloMaal Score</title></head>
<body style="margin:0;padding:0;background:#0A0F0D;font-family:'DM Sans',system-ui,sans-serif;color:#F0EFE9;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0A0F0D;padding:40px 20px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#0F2E24;border:1px solid rgba(201,168,76,0.15);border-radius:16px;overflow:hidden;max-width:560px;width:100%;">
        <tr><td style="padding:40px 40px 32px;">
          <p style="margin:0 0 24px;font-size:1.5rem;font-weight:600;color:#C9A84C;">HelloMaal</p>
          <h1 style="margin:0 0 8px;font-size:1.4rem;font-weight:600;color:#F0EFE9;">${hi} HelloMaal Score is ${report.total} / 100</h1>
          <p style="margin:0 0 24px;font-size:0.95rem;color:#8A8D83;">Band: <strong style="color:#F0EFE9;">${escHtml(report.band)}</strong></p>
          <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid rgba(201,168,76,0.15);border-bottom:1px solid rgba(201,168,76,0.15);margin:0 0 24px;">${pillarRows}
          </table>
          <p style="margin:0 0 6px;font-size:0.85rem;font-weight:600;color:#7ED4A6;">What's helping</p>
          <ul style="margin:0 0 18px;padding-left:18px;font-size:0.9rem;color:#F0EFE9;line-height:1.6;">${list(report.helping)}</ul>
          ${report.holdingBack.length ? `<p style="margin:0 0 6px;font-size:0.85rem;font-weight:600;color:#E0A070;">What's holding you back</p>
          <ul style="margin:0 0 18px;padding-left:18px;font-size:0.9rem;color:#F0EFE9;line-height:1.6;">${list(report.holdingBack)}</ul>` : ''}
          <p style="margin:0 0 6px;font-size:0.85rem;font-weight:600;color:#C9A84C;">Your next 3 things to understand</p>
          <ol style="margin:0;padding-left:18px;font-size:0.9rem;color:#F0EFE9;line-height:1.6;">${list(report.nextSteps)}</ol>
          ${waitlistHtml}
          <p style="margin:28px 0 0;font-size:0.8rem;color:rgba(138,141,131,0.75);line-height:1.6;">This is a quick estimate from the answers you gave, not a full assessment. HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`.trim();
  const text = [
    `${first ? first + ', your' : 'Your'} HelloMaal Score is ${report.total} / 100 (${report.band}).`,
    '',
    ...report.pillars.map((p) => `${p.label}: ${p.score}${p.key === 'protection' ? ' (estimate)' : ''}`),
    '',
    "What's helping:", ...report.helping.map((t) => '- ' + t),
    ...(report.holdingBack.length ? ['', "What's holding you back:", ...report.holdingBack.map((t) => '- ' + t)] : []),
    '', 'Your next 3 things to understand:', ...report.nextSteps.map((t, i) => `${i + 1}. ${t}`),
    ...(confirmUrl
      ? ['', 'One more step to join the HelloMaal waitlist: confirm your email using this link (works once, expires in 7 days). Until you confirm, we won\'t email you an invite or updates. If this wasn\'t you, ignore this.', confirmUrl]
      : waitlisted ? ['', "You're already on the HelloMaal waitlist. We'll email your invite as soon as your spot opens."] : []),
    '', 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only.',
  ].join('\n');
  return sendEmail({ to: email, subject: `Your HelloMaal Score: ${report.total} / 100`, html, text });
}

// Invite from the waitlist: the link goes to /signup, where this email is now
// allowed through the invite-only gate (services/waitlist-access.js).
async function sendWaitlistInvite(email, name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const safeFirst = first.replace(/[<>&"']/g, '');
  const link = BASE_URL + '/signup';
  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Your HelloMaal invite is here</title></head>
<body style="margin:0;padding:0;background:#0A0F0D;font-family:'DM Sans',system-ui,sans-serif;color:#F0EFE9;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0A0F0D;padding:40px 20px;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#0F2E24;border:1px solid rgba(201,168,76,0.15);border-radius:16px;overflow:hidden;max-width:560px;width:100%;">
        <tr><td style="padding:40px 40px 32px;">
          <p style="margin:0 0 24px;font-size:1.5rem;font-weight:600;color:#C9A84C;">HelloMaal</p>
          <h1 style="margin:0 0 16px;font-size:1.5rem;font-weight:600;color:#F0EFE9;">${safeFirst ? safeFirst + ', your' : 'Your'} spot is ready.</h1>
          <p style="margin:0 0 24px;font-size:0.95rem;color:#8A8D83;line-height:1.7;">You're off the waitlist. Create your HelloMaal account with this email address to get your HelloMaal Score and personalised plan.</p>
          <p style="margin:0 0 28px;"><a href="${link}" style="display:inline-block;background:#C9A84C;color:#0A0F0D;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:8px;">Create my account</a></p>
          <p style="margin:0;font-size:0.85rem;color:rgba(138,141,131,0.6);line-height:1.5;">HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`.trim();
  return sendEmail({
    to: email,
    subject: 'Your HelloMaal invite is here',
    html,
    text: `${first ? first + ', your' : 'Your'} spot is ready.\n\nYou're off the HelloMaal waitlist. Create your account with this email address: ${link}\n\nMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only.`,
  });
}
const { LINE: COMPANY_LINE } = require('../lib/company');
const AUD = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU');
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// Daily portfolio-summary digest. `model` comes from lib/digest.buildDigestModel.
async function sendPortfolioDigest(user, model) {
  if (!user || !user.email || !model) return;
  const m = model;
  const arrow = m.direction === 'up' ? '▲' : (m.direction === 'down' ? '▼' : '–');
  const changeLine = m.weekChangeAbs == null
    ? 'Not enough history yet to show a weekly change.'
    : `${arrow} ${AUD(Math.abs(m.weekChangeAbs))} (${m.weekChangePct == null ? '' : (m.weekChangePct > 0 ? '+' : '') + m.weekChangePct + '%'}) over the past week`;
  const scoreLine = m.score == null ? '' : `<p style="margin:0 0 6px;color:#6B6F76;font-size:0.85rem;">HelloMaal Score: <b>${m.score}/100</b> (${esc(m.band)})</p>`;
  const runwayBasis = m.runwayFromTransactions ? ' (estimated from visible spending over the past 30 days)' : '';
  const runwayLine = m.runwayMonths == null ? '' : `<p style="margin:0;color:#6B6F76;font-size:0.85rem;">Cash runway: <b>${m.runwayMonths} months</b>${runwayBasis}</p>`;

  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto;">
    <p style="font-size:1.2rem;font-weight:700;color:#12B5A6;margin:0 0 4px;"><img src="https://hellomaal.com/images/apple-touch-icon.png" width="28" height="28" alt="" style="display:inline-block;vertical-align:-6px;border-radius:6px;margin-right:6px;">HelloMaal</p>
    <h1 style="font-size:1.25rem;font-weight:700;color:#0E0E10;margin:0 0 14px;">Your daily snapshot</h1>
    <p style="margin:0 0 4px;color:#6B6F76;font-size:0.8rem;text-transform:uppercase;letter-spacing:0.08em;">Net worth</p>
    <p style="margin:0 0 4px;font-size:1.8rem;font-weight:700;color:#0E0E10;">${AUD(m.netWorth)}</p>
    <p style="margin:0 0 16px;color:${m.direction === 'down' ? '#C0392B' : '#12B5A6'};font-size:0.9rem;">${esc(changeLine)}</p>
    <p style="margin:0 0 6px;color:#6B6F76;font-size:0.85rem;">Cash ${AUD(m.cash)} · Investments ${AUD(m.investments)} · Super ${AUD(m.superBalance)} · Debts ${AUD(m.debts)}</p>
    ${scoreLine}${runwayLine}
    <p style="margin:20px 0;"><a href="${BASE_URL}/app" style="background:#0E0E10;color:#fff;padding:0.6rem 1.2rem;border-radius:8px;text-decoration:none;font-size:0.9rem;">Open HelloMaal</a></p>
    <p style="font-size:0.72rem;color:#888;">Education only — not financial advice. You can turn off this digest in Settings.<br>${COMPANY_LINE}</p>
  </div>`;
  const text = `HelloMaal — your daily snapshot\nNet worth: ${AUD(m.netWorth)}\n${changeLine}\nCash ${AUD(m.cash)} · Investments ${AUD(m.investments)} · Super ${AUD(m.superBalance)} · Debts ${AUD(m.debts)}\n${BASE_URL}/app\n\nEducation only — not financial advice.\n${COMPANY_LINE}`;
  return sendEmail({ to: user.email, subject: 'Your HelloMaal daily snapshot', html, text });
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

module.exports = { sendEmail, sendWaitlistConfirmation, sendWaitlistInvite, sendScoreReport, sendPortfolioDigest, sendResearchComplete, sendGeneratedFile, sendTeamNotification };
