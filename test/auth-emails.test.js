'use strict';
// Figma page 14 auth emails: one template, six emails (+ two helper notices).
const test = require('node:test');
const assert = require('node:assert');
const emails = require('../services/auth-emails');

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

const cases = {
  verification: emails.verificationCodeEmail({ name: 'Alex Morgan', code: '764516' }),
  signIn: emails.signInCodeEmail({ code: '318042' }),
  security: emails.securityCodeEmail({ code: '590227' }),
  reset: emails.resetPasswordEmail({ url: 'https://www.hellomaal.com/reset-password?token=abc' }),
  unlock: emails.unlockAccountEmail({ url: 'https://www.hellomaal.com/unlock-account?token=def' }),
  deleted: emails.accountDeletedEmail(),
  existing: emails.existingAccountEmail(),
  notInvited: emails.notInvitedEmail(),
  twoFactorNotice: emails.twoFactorPasswordNoticeEmail(),
  passwordChanged: emails.passwordChangedEmail(),
  twoFactorOff: emails.twoFactorChangedEmail({ enabled: false }),
};

test('subjects match the signed-off designs', () => {
  assert.strictEqual(cases.verification.subject, 'Your HelloMaal verification code');
  assert.strictEqual(cases.signIn.subject, 'Your HelloMaal sign-in code');
  assert.strictEqual(cases.security.subject, 'Your HelloMaal security code');
  assert.strictEqual(cases.reset.subject, 'Reset your HelloMaal password');
  assert.strictEqual(cases.unlock.subject, 'Unlock your HelloMaal account');
  assert.strictEqual(cases.deleted.subject, 'Your HelloMaal account has been deleted');
});

test('every email carries the disclaimer, dark-mode support and a plain-text part', () => {
  for (const [name, mail] of Object.entries(cases)) {
    assert.ok(mail.html.includes(DISCLAIMER), `${name}: html disclaimer`);
    assert.ok(mail.text.includes(DISCLAIMER), `${name}: text disclaimer`);
    assert.match(mail.html, /name="color-scheme" content="light dark"/, `${name}: color-scheme`);
    assert.match(mail.html, /prefers-color-scheme: dark/, `${name}: dark stylesheet`);
    assert.match(mail.html, /alt="HelloMaal"/, `${name}: logo alt`);
    assert.doesNotMatch(mail.html, /gradient|backdrop-filter/, `${name}: email-safe`);
  }
});

test('codes are in the html and text; links are in both too', () => {
  assert.ok(cases.verification.html.includes('764') && cases.verification.html.includes('516'));
  assert.match(cases.verification.text, /764516/);
  assert.match(cases.verification.html, /Hi Alex, enter this code/);
  assert.match(cases.security.html, /turn on two-step sign-in/);
  assert.match(emails.securityCodeEmail({ code: '1', purpose: 'disable' }).html, /turn off two-step sign-in/);
  assert.match(cases.reset.text, /reset-password\?token=abc/);
  assert.match(cases.reset.html, /href="https:\/\/www\.hellomaal\.com\/reset-password\?token=abc"/);
  assert.match(cases.unlock.text, /unlock-account\?token=def/);
});

test('names are escaped', () => {
  const mail = emails.verificationCodeEmail({ name: '<script>x</script>', code: '123456' });
  assert.doesNotMatch(mail.html, /<script>x/);
});
