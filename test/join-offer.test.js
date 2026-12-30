// The Join pop-up's timing, the yearly saving and the locked screen's saved line
// (shared/join-offer.mjs), and one benefits list in every place it shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MEMBERSHIP, TRIAL_DAYS } = require('../lib/membership');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let j;
test.before(async () => { j = await import('../shared/join-offer.mjs'); });

const trial = (daysLeft) => ({ active: daysLeft > 0, daysLeft, endsAt: '2027-01-08T00:00:00.000Z' });

test('no pop-up before 3 days are left', () => {
  for (let d = TRIAL_DAYS; d > 3; d -= 1) assert.equal(j.joinOfferDue(trial(d), null), false, `${d} days left`);
  assert.equal(j.joinOfferDue(trial(3), null), true);
  assert.equal(j.joinOfferDue(trial(0), null), false);
  assert.equal(j.joinOfferDue(null, null), false);
});

test('shown once with 3 or 2 days left, once more with 1', () => {
  const seen3 = { endsAt: trial(3).endsAt, stage: 3 };
  assert.equal(j.joinOfferDue(trial(3), seen3), false);
  assert.equal(j.joinOfferDue(trial(2), seen3), false);
  assert.equal(j.joinOfferDue(trial(1), seen3), true);
  assert.equal(j.joinOfferDue(trial(1), { ...seen3, stage: 1 }), false);
  assert.equal(j.joinOfferDue(trial(2), null), true);
});

test('another trial in the same browser starts again', () => {
  assert.equal(j.joinOfferDue(trial(3), { endsAt: '2026-12-01T00:00:00.000Z', stage: 1 }), true);
});

test('the yearly saving comes from the prices', () => {
  assert.equal(j.yearlySaving(MEMBERSHIP), 'A$12.49 a month, A$29.98 less than paying monthly');
  assert.equal(j.yearlySaving({ monthCents: 1000, yearCents: 9000 }), 'A$7.50 a month, A$30.00 less than paying monthly');
});

test('the locked screen names what is saved, never an amount that is hidden or not above zero', () => {
  assert.equal(j.savedLine({ netWorth: 102059.4, goals: 6 }), 'Your A$102,059 and 6 goals are saved.');
  assert.equal(j.savedLine({ netWorth: 102059, goals: 1 }), 'Your A$102,059 and 1 goal are saved.');
  assert.equal(j.savedLine({ netWorth: 102059, goals: 0 }), 'Your A$102,059 is saved.');
  assert.equal(j.savedLine({ netWorth: 102059, goals: 6, hidden: true }), 'Your accounts and 6 goals are saved.');
  assert.equal(j.savedLine({ netWorth: -5000, goals: 2 }), 'Your accounts and 2 goals are saved.');
  assert.equal(j.savedLine({ netWorth: 0.2, goals: null }), 'Your accounts, goals and chats are saved.');
  assert.equal(j.savedLine(), 'Your accounts, goals and chats are saved.');
});

test('checkout, Membership, the pop-up and the pricing page share one benefits list', () => {
  for (const f of ['checkout/CheckoutPage.tsx', 'checkout/MembershipPrompts.tsx', 'settings/MembershipTab.tsx']) {
    assert.match(read(`client/src/components/maal/${f}`), /shared\/membership-benefits\.json/, f);
  }
  assert.match(read('views/pricing.ejs'), /m\.BENEFITS/);
  assert.equal(require('../shared/membership-benefits.json').length, 4);
});
