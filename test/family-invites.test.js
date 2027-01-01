'use strict';
// HEL-406: the email a partner gets, who it lets sign up, and its limits.
const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');

const users = require('../db/users');
const emailService = require('../services/email');
const waitlistDb = require('../db/waitlist');
const collaborationDb = require('../db/collaboration');
const { familyInviteEmail, sendFamilyInvite, senderName } = require('../services/family-invites');
const { signupAccess } = require('../services/waitlist-access');

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';
let sent; let member; let invited;
beforeEach(() => { sent = []; member = null; invited = async () => false; delete process.env.WAITLIST_GATE; });
emailService.sendEmail = async (mail) => { sent.push(mail); return { id: 'x' }; };
users.findUserByEmail = async (email) => (member && member.email === email ? member : null);
waitlistDb.listByDomains = async () => [];
collaborationDb.hasPendingInvite = (email) => invited(email);

test('the email opens sign-up for a new person and the invite for a member', () => {
  const fresh = familyInviteEmail({ from: 'Sam Lee', member: false });
  const known = familyInviteEmail({ from: 'Sam Lee', member: true });
  assert.equal(fresh.subject, 'Sam invited you to HelloMaal');
  assert.match(fresh.text, /\/signup\?invited=1/);
  assert.match(known.text, /\/app\/settings\/family/);
  for (const part of [fresh.html, fresh.text, known.html, known.text]) {
    assert.ok(part.includes(DISCLAIMER));
    assert.doesNotMatch(part, /undefined|null|security email|—/);
  }
});

test('a sender’s name can’t carry a link or a message', () => {
  for (const bad of ['https://evil.example/win now', 'evil\ua4f8com', 'evil\ua78fcom', 'evil\u1427com', '\u3164', 'x'.repeat(21), 'a’b’c']) assert.equal(senderName(bad), 'Someone');
  assert.equal(senderName('Your-bank-is-locked-call-us'), 'Your');
  assert.equal(senderName('Mary-Jane Lee'), 'Mary');
  assert.equal(senderName('محمد'), 'محمد');
  assert.equal(senderName('Zoë Smith'), 'Zoë');
  assert.equal(senderName('O’Brien'), 'O’Brien');
  assert.equal(senderName('12345'), 'Someone');
  assert.equal(senderName(null), 'Someone');
});

test('it goes to the address as typed, and finds a login stored in the form sign-up uses', async () => {
  member = { email: 'saralee@gmail.com', email_verified: true };
  assert.equal(await sendFamilyInvite({ from: { name: 'Sam', email: 'sam1@example.com' }, to: 'sara.lee@gmail.com' }), true);
  assert.equal(sent[0].to, 'sara.lee@gmail.com');
  assert.match(sent[0].text, /\/app\/settings\/family/);
});

test('one inbox gets two a day, one sender ten, and a failed send is reported', async () => {
  const from = { name: 'Sam', email: 'sam2@example.com' };
  for (const expected of [true, true, false]) assert.equal(await sendFamilyInvite({ from, to: 'target@example.com' }), expected);
  // The refused one counts towards the sender's ten too.
  for (let i = 0; i < 7; i++) assert.equal(await sendFamilyInvite({ from, to: `p${i}@example.com` }), true);
  assert.equal(await sendFamilyInvite({ from, to: 'p9@example.com' }), false);
  assert.equal(sent.length, 9);
  // A sender over their ten doesn't use up anyone's two.
  assert.equal(await sendFamilyInvite({ from: { name: 'Ann', email: 'ann3@example.com' }, to: 'p9@example.com' }), true);
  assert.equal(await sendFamilyInvite({ from: { name: 'Ann', email: 'ann3@example.com' }, to: 'p9@example.com' }), true);
});

test('a pending invite lets that address sign up while the waitlist is on, and a failed check lets nobody in', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(await signupAccess('sara@example.com'), null);
  invited = async (email) => email === 'sara@example.com';
  assert.deepEqual(await signupAccess('sara@example.com'), { referral: null });
  assert.equal(await signupAccess('someone@example.com'), null);
  invited = async () => { throw new Error('down'); };
  assert.equal(await signupAccess('sara@example.com'), null);
});
