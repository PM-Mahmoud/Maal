'use strict';

// Waitlist emails: confirm your address, your free score, your invite. They use
// the shared template in services/auth-emails.js, so all our emails look the
// same. Pure functions: tested in test/waitlist-emails.test.js. Sending is in
// services/email.js.

const { TRIAL_DAYS, MEMBERSHIP, formatAud } = require('../lib/membership');
const { INVITED_SIGNUP_PATH } = require('../lib/waitlist-gate');
const { BRAND, SANS, baseUrl, esc, firstName, textVersion, renderEmail } = require('./auth-emails');

const ASKED = 'You’re getting this because someone entered this address on hellomaal.com.';
const ON_LIST = 'You’re getting this because you joined the HelloMaal waitlist.';

const row = (inner) => `
          <tr><td style="padding:0 40px 20px;">${inner}</td></tr>`;
const label = (t) => `<p class="hm-ink" style="margin:0 0 8px;font-family:${SANS};font-size:15px;line-height:22px;font-weight:600;color:${BRAND.ink};">${esc(t)}</p>`;
const list = (tag, items) => `<${tag} class="hm-ink2" style="margin:0;padding-left:20px;font-family:${SANS};font-size:15px;line-height:23px;color:${BRAND.ink2};">${items.map((t) => `<li style="margin:0 0 6px;">${esc(t)}</li>`).join('')}</${tag}>`;

// Double opt-in. The address isn't on the list until its owner uses this link.
function confirmEmail({ confirmUrl }) {
  const body = 'Tap the button to join the HelloMaal waitlist. The link works once and expires in 7 days.';
  const note = 'Didn’t ask for this? Ignore this email and we won’t add you.';
  return {
    subject: 'Confirm your email for the HelloMaal waitlist',
    html: renderEmail({ preheader: 'One tap and you’re on the list.', icon: 'mail', heading: 'Confirm your email', body, button: { label: 'Confirm my email', url: confirmUrl }, notes: [note], reason: ASKED }),
    text: textVersion([body, '', confirmUrl, '', note, ASKED]),
  };
}

// The free score. A waitlist signup made with it carries its confirm link here,
// so people get one email rather than two.
function scoreEmail({ name, report, waitlisted, confirmUrl }) {
  const first = firstName(name);
  const heading = `${first ? `${first}, your` : 'Your'} HelloMaal Score is ${report.total} out of 100`;
  const body = `That puts you in the “${report.band}” band. It’s an estimate from six answers, which cover ${report.measured} of the 5 parts. The others are left out instead of guessed.`;
  const partScore = (p) => (p.included ? p.score : 'Not included yet');
  const parts = report.pillars.map((p, i) => `<tr>
              <td class="hm-ink hm-line" style="padding:10px 16px;font-family:${SANS};font-size:15px;line-height:20px;color:${BRAND.ink};${i ? `border-top:1px solid ${BRAND.line};` : ''}">${esc(p.label)}</td>
              <td class="hm-ink hm-line" align="right" style="padding:10px 16px;font-family:${SANS};font-size:15px;line-height:20px;font-weight:600;color:${BRAND.ink};${i ? `border-top:1px solid ${BRAND.line};` : ''}">${esc(partScore(p))}</td></tr>`).join('');
  const sections = [
    ['What’s helping', 'ul', report.helping],
    ['What’s holding you back', 'ul', report.holdingBack],
    ['Three things to understand next', 'ol', report.nextSteps],
  ].filter(([, , items]) => items.length);
  const detail = row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hm-muted" style="background:${BRAND.muted};border:1px solid ${BRAND.line};border-radius:10px;">${parts}</table>`)
    + sections.map(([title, tag, items]) => row(label(title) + list(tag, items))).join('');
  const waitlistNote = confirmUrl
    ? 'One more step: you asked to join the waitlist, so please confirm your email with the button above. The link works once and expires in 7 days. If this wasn’t you, ignore this email.'
    : waitlisted ? 'You’re already on the HelloMaal waitlist. We’ll email your invite as soon as your spot opens.' : null;
  return {
    subject: `Your HelloMaal Score: ${report.total} out of 100`,
    html: renderEmail({
      preheader: 'See what’s helping and what to look at next.', icon: 'shield', heading, body, detail,
      button: confirmUrl ? { label: 'Join the waitlist', url: confirmUrl } : undefined,
      notes: waitlistNote ? [waitlistNote] : [], reason: ASKED,
    }),
    text: textVersion([
      `${heading}.`, body, '',
      ...report.pillars.map((p) => `${p.label}: ${partScore(p)}`),
      ...sections.flatMap(([title, tag, items]) => ['', `${title}:`, ...items.map((t, i) => (tag === 'ol' ? `${i + 1}. ${t}` : `- ${t}`))]),
      ...(waitlistNote ? ['', confirmUrl ? waitlistNote.replace('the button above', 'this link') : waitlistNote, confirmUrl] : []),
      '', ASKED,
    ]),
  };
}

function inviteEmail({ name, unsubscribeUrl }) {
  const first = firstName(name);
  const heading = `${first ? `${first}, your` : 'Your'} spot is ready`;
  const body = `Create your account with this email address and you’ll have ${TRIAL_DAYS} days to try everything. No card needed.`;
  const steps = [
    'Add what you own and what you owe, including your super.',
    'Upload a bank statement (CSV) to see where your money goes.',
    'Ask HelloMaal AI a question about your numbers.',
  ];
  const note = 'You’re one of the first people in, so you may find a rough edge. Reply to this email and we’ll look into it.';
  const url = `${baseUrl()}${INVITED_SIGNUP_PATH}`;
  return {
    subject: 'Your HelloMaal invite is here',
    html: renderEmail({ preheader: `Your ${TRIAL_DAYS}-day free trial starts when you sign up.`, icon: 'mail', heading, body, detail: row(label('A good way to start') + list('ol', steps)), button: { label: 'Create my account', url }, notes: [note], reason: ON_LIST, unsubscribeUrl }),
    text: textVersion([`${heading}.`, body, '', 'A good way to start:', ...steps.map((s, i) => `${i + 1}. ${s}`), '', `Create your account: ${url}`, '', note, '', ON_LIST, `Unsubscribe: ${unsubscribeUrl}`]),
  };
}

// ─── To the whole waitlist (sent from /admin/waitlist/emails) ───────────────
// Wording approved by Mahmoud, 22 Dec 2026.
const TEAM = 'The HelloMaal team';
const para = (t) => `<p class="hm-ink2" style="margin:0;font-family:${SANS};font-size:17px;line-height:26px;color:${BRAND.ink2};">${esc(t)}</p>`;

function waitlistWide({ name, unsubscribeUrl, subject, preheader, paragraphs, button, after = [] }) {
  const first = firstName(name);
  const hi = first ? `Hi ${first},` : 'Hi,';
  const notes = [...after, TEAM];
  return {
    subject,
    html: renderEmail({ preheader, icon: 'mail', heading: subject, body: hi, detail: paragraphs.map((t) => row(para(t))).join(''), button, notes, reason: ON_LIST, unsubscribeUrl }),
    text: textVersion([hi, '', ...paragraphs.flatMap((t) => [t, '']), `${button.label}: ${button.url}`, '', ...notes.flatMap((t) => [t, '']), ON_LIST, `Unsubscribe: ${unsubscribeUrl}`]),
  };
}

function updateEmail({ name, unsubscribeUrl }) {
  return waitlistWide({
    name, unsubscribeUrl, subject: 'HelloMaal opens in February', preheader: 'Your invite may come sooner.',
    paragraphs: [
      'Thanks for joining the HelloMaal waitlist. We open to everyone in February, and we’re sending invites in small groups before then.',
      'HelloMaal is one place to make sense of your money. You can see your cash flow, assets and debts in one dashboard, plan for things like a house deposit or retirement, and ask questions about your own numbers.',
      'Today you add accounts yourself or upload a bank statement as a CSV file. Automated, read-only Open Banking is coming soon.',
      'While you wait, the HelloMaal Score is free and open now.',
    ],
    button: { label: 'Get your free HelloMaal Score', url: `${baseUrl()}/score` },
    after: ['Is there something you’d like HelloMaal to help with? Reply and tell us. We read every email.'],
  });
}

function reminderEmail({ name, unsubscribeUrl }) {
  return waitlistWide({
    name, unsubscribeUrl, subject: 'Your HelloMaal spot is still open', preheader: 'Sign up with this email address.',
    paragraphs: [`Your invite is still here if you’d like it. Sign up with this email address and your ${TRIAL_DAYS}-day free trial starts that day. No card needed.`],
    button: { label: 'Create my account', url: `${baseUrl()}${INVITED_SIGNUP_PATH}` },
    after: ['If now isn’t a good time, that’s fine. This is the only reminder we’ll send about your invite.'],
  });
}

function openingEmail({ name, unsubscribeUrl }) {
  return waitlistWide({
    name, unsubscribeUrl, subject: 'HelloMaal is open', preheader: `Try it free for ${TRIAL_DAYS} days, no card needed.`,
    paragraphs: [
      'HelloMaal is open to everyone today. Thanks for waiting.',
      'See everything you own and owe in one place, plan for what’s ahead, and ask questions about your own numbers.',
      `It’s free for ${TRIAL_DAYS} days, with no card needed. After that, membership is ${formatAud(MEMBERSHIP.monthCents)} a month or ${formatAud(MEMBERSHIP.yearCents)} a year. The HelloMaal Score stays free.`,
    ],
    button: { label: 'Start your free trial', url: `${baseUrl()}/signup` },
  });
}

module.exports = { confirmEmail, scoreEmail, inviteEmail, updateEmail, reminderEmail, openingEmail };
