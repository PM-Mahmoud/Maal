'use strict';

// Sign-in and security emails (Figma page 14 "Auth emails": Email / Header 69:31,
// Email / Footer 69:48, template spec 69:441). One template for every email:
// page #F8F9F6, centred 560px white card (1px border), lockup header, icon tile,
// Lora heading, body, then a code block OR an ink-green button with a paste-able
// link, a divider, safety notes, and the shared footer. Email-safe: table layout,
// inline styles, no gradients or blur. Dark inboxes get a matching stylesheet via
// prefers-color-scheme. Pure functions: tested in test/auth-emails.test.js.

const BRAND = {
  page: '#F8F9F6', card: '#FFFFFF', muted: '#F1F2EF', line: '#E4E5E2',
  ink: '#192C26', ink2: '#5F6B65', ink3: '#667069', accent: '#07583F',
};
const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';
const { LINE: COMPANY_LINE } = require('../lib/company');
const SAFETY = 'HelloMaal will never ask for your password or code by phone, text or email.';

const SECURITY_REASON = 'You’re receiving this security email because of activity on your HelloMaal account.';

function baseUrl() {
  return (process.env.BASE_URL || 'https://www.hellomaal.com').replace(/\/+$/, '');
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const SERIF = "Lora,Georgia,'Times New Roman',serif";
const SANS = "Inter,Helvetica,Arial,sans-serif";

// blocks: { icon, heading, body, code?, codeNote?, detail?, button?: { label, url }, notes: [primary, ...] }
// detail is ready-made table rows: its caller escapes anything it didn't write.
// reason is the footer's "why you got this" line; unsubscribeUrl adds the link after it.
function renderEmail({ preheader, icon, heading, body, code, codeNote, detail = '', button, notes = [], reason = SECURITY_REASON, unsubscribeUrl }) {
  const base = baseUrl();
  const img = (file) => `${base}/images/email/${file}`;
  const codeBlock = code ? `
          <tr><td style="padding:0 40px 20px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hm-muted" style="background:${BRAND.muted};border:1px solid ${BRAND.line};border-radius:10px;">
              <tr><td align="center" style="padding:24px;">
                <p class="hm-ink" style="margin:0;font-family:${SANS};font-size:32px;line-height:36px;font-weight:600;letter-spacing:6px;color:${BRAND.ink};">${esc(code.slice(0, 3))}<span style="display:inline-block;width:14px;"></span>${esc(code.slice(3))}</p>
                <p class="hm-ink2" style="margin:8px 0 0;font-family:${SANS};font-size:13px;line-height:18px;color:${BRAND.ink2};">${esc(codeNote || 'Expires in 10 minutes.')}</p>
              </td></tr>
            </table>
          </td></tr>` : '';
  const buttonBlock = button ? `
          <tr><td style="padding:0 40px 20px;">
            <table role="presentation" cellpadding="0" cellspacing="0"><tr>
              <td class="hm-btn" bgcolor="${BRAND.ink}" style="border-radius:10px;background:${BRAND.ink};">
                <a href="${esc(button.url)}" class="hm-btn-a" style="display:inline-block;padding:15px 28px;font-family:${SANS};font-size:16px;line-height:22px;font-weight:500;color:#FFFFFF;text-decoration:none;border-radius:10px;">${esc(button.label)}</a>
              </td>
            </tr></table>
          </td></tr>
          <tr><td style="padding:0 40px 20px;">
            <p class="hm-ink3" style="margin:0;font-family:${SANS};font-size:13px;line-height:18px;color:${BRAND.ink3};">Button not working? Paste this link into your browser:<br><a href="${esc(button.url)}" class="hm-accent" style="color:${BRAND.accent};text-decoration:underline;word-break:break-all;">${esc(button.url)}</a></p>
          </td></tr>` : '';
  const noteRows = [...notes, SAFETY].map((n, i) => `
          <tr><td style="padding:0 40px ${i === notes.length ? 40 : 20}px;">
            <p class="${i === notes.length ? 'hm-ink3' : 'hm-ink2'}" style="margin:0;font-family:${SANS};font-size:13px;line-height:18px;color:${i === notes.length ? BRAND.ink3 : BRAND.ink2};">${esc(n)}</p>
          </td></tr>`).join('');
  const footerLinks = [`<a href="${base}/contact" class="hm-ink2" style="color:${BRAND.ink2};text-decoration:none;">Help</a>`];
  if (require('../lib/public-terms').publicTermsUrl()) footerLinks.push(`<a href="${base}/privacy" class="hm-ink2" style="color:${BRAND.ink2};text-decoration:none;">Privacy</a>`);
  footerLinks.push(`<a href="${base}/security" class="hm-ink2" style="color:${BRAND.ink2};text-decoration:none;">Security</a>`);

  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(heading)}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .hm-page { background:#0B110F !important; }
    .hm-card { background:#121A17 !important; border-color:#24302B !important; }
    .hm-muted { background:#19231F !important; border-color:#24302B !important; }
    .hm-rule { background:#24302B !important; }
    .hm-line { border-color:#24302B !important; }
    .hm-ink { color:#F2F5F3 !important; }
    .hm-ink2 { color:#A9B5AF !important; }
    .hm-ink3 { color:#8A9791 !important; }
    .hm-accent { color:#DCE4DE !important; }
    .hm-btn { background:#F2F5F3 !important; }
    .hm-btn-a { color:#0F1A16 !important; }
    .hm-logo-light { display:none !important; }
    .hm-logo-dark { display:inline-block !important; }
  }
  @media (max-width: 600px) {
    .hm-card td { padding-left: 24px !important; padding-right: 24px !important; }
  }
</style>
</head>
<body class="hm-page" style="margin:0;padding:0;background:${BRAND.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hm-page" style="background:${BRAND.page};">
  <tr><td align="center" style="padding:0 16px;">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;">
      <tr><td align="center" style="padding:40px 0 24px;">
        <a href="${base}/" style="text-decoration:none;"><img src="${img('logo.png')}" width="148" height="32" alt="HelloMaal" class="hm-logo-light" style="display:inline-block;border:0;"><img src="${img('logo-dark.png')}" width="148" height="32" alt="HelloMaal" class="hm-logo-dark" style="display:none;border:0;"></a>
      </td></tr>
      <tr><td>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hm-card" style="background:${BRAND.card};border:1px solid ${BRAND.line};border-radius:16px;">
          <tr><td style="padding:40px 40px 20px;">
            <img src="${img(`icon-${icon}.png`)}" width="44" height="44" alt="" style="display:block;border:0;border-radius:10px;">
          </td></tr>
          <tr><td style="padding:0 40px 20px;">
            <h1 class="hm-ink" style="margin:0 0 10px;font-family:${SERIF};font-size:30px;line-height:36px;font-weight:400;color:${BRAND.ink};">${esc(heading)}</h1>
            <p class="hm-ink2" style="margin:0;font-family:${SANS};font-size:17px;line-height:26px;color:${BRAND.ink2};">${esc(body)}</p>
          </td></tr>${codeBlock}${detail}${buttonBlock}
          <tr><td style="padding:0 40px 20px;"><div class="hm-rule" style="height:1px;line-height:1px;font-size:1px;background:${BRAND.line};">&nbsp;</div></td></tr>${noteRows}
        </table>
      </td></tr>
      <tr><td align="center" style="padding:24px 0 40px;font-family:${SANS};">
        <p class="hm-ink2" style="margin:0 0 10px;font-size:13px;line-height:18px;color:${BRAND.ink2};">${footerLinks.join(' &nbsp;·&nbsp; ')}</p>
        <p class="hm-ink3" style="margin:0 auto 10px;max-width:480px;font-size:12px;line-height:18px;color:${BRAND.ink3};">${esc(reason)}${unsubscribeUrl ? ` <a href="${esc(unsubscribeUrl)}" class="hm-ink2" style="color:${BRAND.ink2};text-decoration:underline;">Unsubscribe</a>` : ''}</p>
        <p class="hm-ink3" style="margin:0 auto 10px;max-width:480px;font-size:12px;line-height:18px;color:${BRAND.ink3};">${esc(DISCLAIMER)}</p>
        <p class="hm-ink3" style="margin:0;font-size:12px;line-height:18px;color:${BRAND.ink3};">© ${new Date().getFullYear()} ${COMPANY_LINE}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

function textVersion(lines) {
  return [...lines.filter((l) => l != null), '', SAFETY, '', DISCLAIMER, '', COMPANY_LINE].join('\n');
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

// 1. Verification code (new account)
function verificationCodeEmail({ name, code }) {
  const first = firstName(name);
  const body = `${first ? `Hi ${first}, enter` : 'Enter'} this code to finish creating your HelloMaal account.`;
  return {
    subject: 'Your HelloMaal verification code',
    html: renderEmail({ preheader: 'Enter this code to finish creating your account.', icon: 'mail', heading: 'Confirm your email', body, code, codeNote: 'Expires in 10 minutes.', notes: ['Didn’t sign up for HelloMaal? You can ignore this email.'] }),
    text: textVersion([body, '', `Your code: ${code}`, 'Expires in 10 minutes.', '', 'Didn’t sign up for HelloMaal? You can ignore this email.']),
  };
}

// 2. Sign-in code (passwordless and email two-step)
function signInCodeEmail({ code }) {
  const body = 'Use this code to log in to HelloMaal. We also send it when two-step sign-in is on.';
  return {
    subject: 'Your HelloMaal sign-in code',
    html: renderEmail({ preheader: 'Use this code to log in. It expires in 10 minutes.', icon: 'key', heading: 'Your sign-in code', body, code, codeNote: 'Expires in 10 minutes. Never share this code.', notes: ['Didn’t try to log in? Ignore this email and consider changing your password.'] }),
    text: textVersion([body, '', `Your code: ${code}`, 'Expires in 10 minutes. Never share this code.', '', 'Didn’t try to log in? Ignore this email and consider changing your password.']),
  };
}

// 3. Security code (turning two-step sign-in on or off)
function securityCodeEmail({ code, purpose = 'enable' }) {
  const body = `Use this code to turn ${purpose === 'disable' ? 'off' : 'on'} two-step sign-in for your HelloMaal account.`;
  return {
    subject: 'Your HelloMaal security code',
    html: renderEmail({ preheader: 'Confirm a change to your sign-in settings.', icon: 'shield', heading: 'Confirm this change', body, code, codeNote: 'Expires in 10 minutes. Never share this code.', notes: ['Didn’t ask for this? Ignore this email. Nothing changes without the code.'] }),
    text: textVersion([body, '', `Your code: ${code}`, 'Expires in 10 minutes. Never share this code.', '', 'Didn’t ask for this? Ignore this email. Nothing changes without the code.']),
  };
}

// Same template: a password or two-step change that has already happened.
function changedEmail({ subject, heading, body, icon }) {
  const url = `${baseUrl()}/forgot-password`;
  const note = 'Wasn’t you? Reset your password straight away, then email support@hellomaal.com.';
  return {
    subject,
    html: renderEmail({ preheader: body, icon, heading, body, button: { label: 'Reset password', url }, notes: ['Was this you? There’s nothing to do.', note] }),
    text: textVersion([body, '', 'Was this you? There’s nothing to do.', note, url]),
  };
}

function passwordChangedEmail() {
  return changedEmail({
    subject: 'Your HelloMaal password was changed', heading: 'Your password was changed', icon: 'key',
    body: 'The password for your HelloMaal account was just changed, and your other devices were logged out.',
  });
}

function twoFactorChangedEmail({ enabled }) {
  const state = enabled ? 'on' : 'off';
  return changedEmail({
    subject: `Two-step verification is ${state} for your HelloMaal account`, heading: `Two-step verification is ${state}`, icon: 'shield',
    body: `Two-step verification was just turned ${state} for your HelloMaal account, and your other devices were logged out.`,
  });
}

// 4. Reset password
function resetPasswordEmail({ url }) {
  const body = 'Choose a new password with the button below. The link works once and expires in 1 hour.';
  return {
    subject: 'Reset your HelloMaal password',
    html: renderEmail({ preheader: 'This link works once and expires in 1 hour.', icon: 'reset', heading: 'Reset your password', body, button: { label: 'Reset password', url }, notes: ['Didn’t ask to reset your password? Ignore this email and it stays the same.'] }),
    text: textVersion([body, '', url, '', 'Didn’t ask to reset your password? Ignore this email and it stays the same.']),
  };
}

// 5. Unlock account
function unlockAccountEmail({ url }) {
  const body = 'There were several unsuccessful attempts to log in, so we paused sign-in to keep your account safe. This single-use link unlocks it and expires in 15 minutes.';
  return {
    subject: 'Unlock your HelloMaal account',
    html: renderEmail({ preheader: 'We paused sign-in after several unsuccessful attempts.', icon: 'unlock', heading: 'Unlock your account', body, button: { label: 'Unlock account', url }, notes: ['Didn’t try to log in? You can ignore this email. Consider changing your password.'] }),
    text: textVersion([body, '', url, '', 'Didn’t try to log in? You can ignore this email. Consider changing your password.']),
  };
}

// 6. Account deleted
function accountDeletedEmail() {
  const body = 'Your HelloMaal account and the financial data in it have been permanently deleted, and any active membership has been cancelled.';
  return {
    subject: 'Your HelloMaal account has been deleted',
    html: renderEmail({ preheader: 'Your account and its data have been permanently deleted.', icon: 'bye', heading: 'Your account has been deleted', body, notes: ['Didn’t ask for this? Reply to this email straight away.'] }),
    text: textVersion([body, '', 'Didn’t ask for this? Reply to this email straight away.']),
  };
}

// Same template: the reminder a member asked for in the cancel flow ("Remind
// me 30 days before my membership renews", Figma page 33). renewsOn is a
// display date ("14 November 2027"); price the renewal price ("$49.99").
function renewalReminderEmail({ renewsOn, price } = {}) {
  const when = renewsOn ? `on ${renewsOn}` : 'in 30 days';
  const body = `Your HelloMaal membership renews ${when}${price ? ` for ${price} AUD` : ''}. You asked us to remind you. Nothing to do if you’d like to keep it; to stop it renewing, open Settings, then Membership.`;
  const url = `${baseUrl()}/app/settings/membership`;
  return {
    subject: 'Your HelloMaal membership renews soon',
    html: renderEmail({ preheader: `Your membership renews ${when}.`, icon: 'mail', heading: 'Your membership renews soon', body, button: { label: 'Open Membership', url }, notes: ['You’re getting this because you asked for a renewal reminder.'] }),
    text: textVersion([body, '', url, '', 'You’re getting this because you asked for a renewal reminder.']),
  };
}

// Same template: a bank's permission is about to run out (services/bank-consent-reminders.js).
// banks: [{ name, endsOn }], endsOn a display date ("14 November 2027").
function bankRenewalEmail({ banks }) {
  const one = banks.length === 1;
  const list = banks.map((bank) => `${bank.name} on ${bank.endsOn}`).join(', ');
  const body = one
    ? `Your permission for ${banks[0].name} to share your accounts with HelloMaal ends on ${banks[0].endsOn}. After that your balances and transactions stop updating. To keep them current, renew it in Accounts. If you’d rather stop, you don’t need to do anything.`
    : `Your permission for these banks to share your accounts with HelloMaal ends soon: ${list}. After that your balances and transactions stop updating. To keep them current, renew each one in Accounts. If you’d rather stop, you don’t need to do anything.`;
  const url = `${baseUrl()}/app/accounts`;
  const note = 'HelloMaal never asks for your bank password. You approve sharing with your bank, not with us.';
  return {
    subject: one ? `Your ${banks[0].name} connection ends soon` : 'Your bank connections end soon',
    html: renderEmail({ preheader: `Sharing ends ${one ? `on ${banks[0].endsOn}` : 'soon'}.`, icon: 'mail', heading: one ? 'Your bank connection ends soon' : 'Your bank connections end soon', body, button: { label: 'Open Accounts', url }, notes: [note], reason: 'You’re receiving this email because you connected a bank to HelloMaal.' }),
    text: textVersion([body, '', url, '', note]),
  };
}

// Same template, no Figma frame of its own: sign-up for an address that already has an account.
function existingAccountEmail() {
  const body = 'This address already has a HelloMaal account. Log in, or reset your password from the log-in page.';
  return {
    subject: 'Continue to HelloMaal',
    html: renderEmail({ preheader: 'This address already has a HelloMaal account.', icon: 'key', heading: 'You already have an account', body, button: { label: 'Log in', url: `${baseUrl()}/login` }, notes: ['Didn’t ask for this? You can ignore this email.'] }),
    text: textVersion([body, '', `${baseUrl()}/login`, '', 'Didn’t ask for this? You can ignore this email.']),
  };
}

// Same template: signup for an address whose waitlist spot isn't open (HEL-347).
function notInvitedEmail() {
  const body = 'Thanks for your interest in HelloMaal. We’re opening accounts from a waitlist, and this email address doesn’t have a spot yet. Join the waitlist and we’ll email you when it opens.';
  return {
    subject: 'Your HelloMaal sign-up',
    html: renderEmail({ preheader: 'This email address doesn’t have a spot yet.', icon: 'mail', heading: 'Your spot isn’t open yet', body, button: { label: 'Join the waitlist', url: `${baseUrl()}/waitlist` }, notes: ['Already invited? Sign up with the address we sent the invite to.', 'Didn’t ask for this? You can ignore this email.'] }),
    text: textVersion([body, '', `${baseUrl()}/waitlist`, '', 'Already invited? Sign up with the address we sent the invite to.', 'Didn’t ask for this? You can ignore this email.']),
  };
}

// Same template: someone asked for a passwordless code on a two-step account.
function twoFactorPasswordNoticeEmail() {
  const body = 'Someone asked for a sign-in code for your HelloMaal account. Two-step sign-in is on, so we only send codes after you log in with your password or Google.';
  const noPassword = 'Never set a password? Choose “Forgot your password?” on the log-in page to create one.';
  return {
    subject: 'Log in to HelloMaal with your password or Google',
    html: renderEmail({ preheader: 'Two-step sign-in is on for your account.', icon: 'shield', heading: 'Log in with your password or Google', body, button: { label: 'Log in', url: `${baseUrl()}/login` }, notes: [noPassword, 'Wasn’t you? You can ignore this email. Your account is safe.'] }),
    text: textVersion([body, '', `${baseUrl()}/login`, '', noPassword, 'Wasn’t you? You can ignore this email. Your account is safe.']),
  };
}

module.exports = {
  bankRenewalEmail,
  BRAND, SANS, baseUrl, esc, firstName, textVersion, renderEmail, verificationCodeEmail, signInCodeEmail, securityCodeEmail, passwordChangedEmail, twoFactorChangedEmail, resetPasswordEmail,
  unlockAccountEmail, accountDeletedEmail, existingAccountEmail, notInvitedEmail, twoFactorPasswordNoticeEmail, renewalReminderEmail,
};
