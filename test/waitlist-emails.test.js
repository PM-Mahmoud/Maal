'use strict';
// Waitlist emails use the shared template, carry the full disclaimer, and the
// invite can always be unsubscribed from.
const test = require('node:test');
const assert = require('node:assert/strict');
const { confirmEmail, scoreEmail, inviteEmail } = require('../services/waitlist-emails');
const { computeQuickScore } = require('../lib/quick-score');
const { TRIAL_DAYS } = require('../lib/membership');

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';
const report = computeQuickScore({ age: 35, income: 95000, assets: 250000, debts: 80000, superBalance: 90000 });
const confirmUrl = 'https://www.hellomaal.com/waitlist/confirm?token=abc';
const unsubscribeUrl = 'https://www.hellomaal.com/waitlist/unsubscribe?token=def';
const mails = {
  confirm: confirmEmail({ confirmUrl }),
  score: scoreEmail({ name: 'Alex Morgan', report }),
  scoreJoining: scoreEmail({ name: '', report, waitlisted: true, confirmUrl }),
  scoreListed: scoreEmail({ report, waitlisted: true }),
  invite: inviteEmail({ name: 'Alex Morgan', unsubscribeUrl }),
};

test('every email uses the shared template and the full disclaimer', () => {
  for (const [name, m] of Object.entries(mails)) {
    for (const part of [m.html, m.text]) {
      assert.ok(part.includes(DISCLAIMER), name);
      assert.doesNotMatch(part, /\bMaal\b|undefined|null|security email|—/, name);
    }
    assert.match(m.html, /prefers-color-scheme: dark/, name);
    assert.doesNotMatch(m.html, /#C9A84C|#0F2E24/i, `${name}: old gold and dark green`);
  }
});

test('only the invite has an unsubscribe link, in both parts', () => {
  assert.ok(mails.invite.html.includes(`href="${unsubscribeUrl}"`));
  assert.ok(mails.invite.text.includes(`Unsubscribe: ${unsubscribeUrl}`));
  for (const k of ['confirm', 'score', 'scoreJoining', 'scoreListed']) assert.doesNotMatch(mails[k].text, /unsubscribe/i);
});

test('the score email shows every part and the confirm link only when needed', () => {
  assert.match(mails.score.html, new RegExp(`Alex, your HelloMaal Score is ${report.total} out of 100`));
  for (const p of report.pillars) assert.ok(mails.score.text.includes(p.label) && mails.score.text.includes(p.included ? `: ${p.score}` : 'Not included yet'), p.label);
  assert.doesNotMatch(mails.score.text + mails.score.html, /null|undefined/);
  assert.ok(mails.scoreJoining.html.includes(confirmUrl) && mails.scoreJoining.text.includes(confirmUrl));
  assert.ok(!mails.score.html.includes('/waitlist/confirm'));
  assert.match(mails.scoreListed.text, /already on the HelloMaal waitlist/);
});

test('the invite states the trial from the membership settings, and names are escaped', () => {
  assert.ok(mails.invite.text.includes(`${TRIAL_DAYS} days to try everything`));
  assert.doesNotMatch(inviteEmail({ name: '<b>x</b>', unsubscribeUrl }).html, /<b>x/);
  assert.doesNotMatch(scoreEmail({ name: '<b>x</b>', report }).html, /<b>x/);
});

test('the sender passes the unsubscribe headers and reply address to the mail provider', async () => {
  const sent = [];
  const realFetch = global.fetch;
  process.env.EMAIL_CATCHER_URL = 'http://catcher.test';
  global.fetch = async (_url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true, json: async () => ({}) }; };
  try {
    await require('../services/email').sendWaitlistInvite('a@example.com', { name: 'Alex', unsubscribeToken: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90' });
  } finally { global.fetch = realFetch; delete process.env.EMAIL_CATCHER_URL; }
  assert.match(sent[0].Headers['List-Unsubscribe'], /^<https?:\/\/[^>]+\/waitlist\/unsubscribe\?token=3f2a9c1e/);
  assert.equal(sent[0].Headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal(sent[0].ReplyTo[0].Email, 'hello@hellomaal.com');
});
