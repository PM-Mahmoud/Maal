'use strict';
// Deterministic tests for the subscribe flow helpers in routes/billing.js:
// the price copy the subscribe screens print (GST-inclusive AUD, "90% off"),
// the whitelisted Checkout return targets, and how a retrieved Stripe Checkout
// session is classified while the Payment processing screen polls.

const assert = require('assert');
const billing = require('../routes/billing');
const membership = require('../lib/membership');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

console.log('\nsubscribe flow: offer copy (cents, AUD, GST-inclusive)');

test('offer is $14.99/month or $149.90/year, from lib/membership.js', () => {
  const o = billing.offerSummary();
  assert.strictEqual(o.monthCents, 1499);
  assert.strictEqual(o.yearCents, 14990);
  assert.strictEqual(o.month, '$14.99');
  assert.strictEqual(o.year, '$149.90');
  assert.strictEqual(o.monthCents, membership.MEMBERSHIP.monthCents);
  assert.strictEqual(o.yearCents, membership.MEMBERSHIP.yearCents);
  assert.strictEqual(o.yearlyFreeMonths, 2);
  assert.strictEqual(o.yearlySavingCents, 2998);
  assert.strictEqual(o.defaultInterval, 'year');
  assert.strictEqual(o.currency, 'AUD');
  assert.strictEqual(o.gstInclusive, true);
  assert.strictEqual(o.firstYear, undefined);
});

test('printed prices equal what Stripe charges for each interval', () => {
  const o = billing.offerSummary();
  assert.strictEqual(billing.resolvePrice('member', 'month').amount, o.monthCents);
  assert.strictEqual(billing.resolvePrice('member', 'year').amount, o.yearCents);
});

test('GST included in a GST-inclusive price is 1/11, rounded to the cent', () => {
  assert.strictEqual(billing.gstIncludedCents(1100), 100);
  assert.strictEqual(billing.gstIncludedCents(1499), 136);   // 136.27…
  assert.strictEqual(billing.gstIncludedCents(14990), 1363); // 1362.72…
  assert.strictEqual(billing.gstIncludedCents(0), 0);
  const o = billing.offerSummary();
  assert.strictEqual(o.monthGstCents, 136);
  assert.strictEqual(o.yearGstCents, 1363);
});

test('client fallback offer mirrors the server offer', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'client', 'src', 'components', 'maal', 'checkout', 'offer.ts'), 'utf8');
  const o = billing.offerSummary();
  for (const k of ['monthCents', 'yearCents', 'monthGstCents', 'yearGstCents', 'yearlySavingCents', 'yearlyFreeMonths', 'trialDays']) {
    assert.ok(src.includes(`${k}: ${o[k]},`), `offer.ts FALLBACK_OFFER.${k} should be ${o[k]}`);
  }
  assert.ok(src.includes(`month: "${o.month}"`) && src.includes(`year: "${o.year}"`));
});

test('trial length shown on the screens is the 14-day trial', () => {
  assert.strictEqual(billing.offerSummary().trialDays, 14);
});

console.log('\nsubscribe flow: Checkout return targets');

test('only whitelisted targets are accepted; anything else is billing', () => {
  assert.strictEqual(billing.resolveReturnTarget('subscribe'), 'subscribe');
  assert.strictEqual(billing.resolveReturnTarget('SUBSCRIBE'), 'subscribe');
  assert.strictEqual(billing.resolveReturnTarget('billing'), 'billing');
  assert.strictEqual(billing.resolveReturnTarget(undefined), 'billing');
  assert.strictEqual(billing.resolveReturnTarget('https://evil.example/'), 'billing');
  assert.strictEqual(billing.resolveReturnTarget('//evil.example'), 'billing');
});

test('subscribe target returns to /subscribe processing with the session id', () => {
  const u = billing.checkoutUrls('https://www.hellomaal.com', 'member', 'subscribe');
  assert.strictEqual(u.success_url, 'https://www.hellomaal.com/subscribe?status=processing&session_id={CHECKOUT_SESSION_ID}');
  assert.strictEqual(u.cancel_url, 'https://www.hellomaal.com/subscribe?status=cancel');
});

test('default target keeps the original /billing/success + Settings › Membership URLs', () => {
  const u = billing.checkoutUrls('https://www.hellomaal.com', 'member', undefined);
  assert.strictEqual(u.success_url, 'https://www.hellomaal.com/billing/success?session_id={CHECKOUT_SESSION_ID}&plan=member');
  assert.strictEqual(u.cancel_url, 'https://www.hellomaal.com/app/settings/membership?billing=cancel');
});

test('no-Stripe redirects: demo walks the processing screen, errors are explicit', () => {
  assert.strictEqual(billing.noStripeRedirect('subscribe', 'demo', 'member'), '/subscribe?status=processing&demo=1');
  assert.strictEqual(billing.noStripeRedirect('subscribe', 'error', 'member'), '/subscribe?status=error&reason=config');
  assert.strictEqual(billing.noStripeRedirect('billing', 'demo', 'member'), '/app/settings/membership?billing=demo&plan=member');
  assert.strictEqual(billing.noStripeRedirect('billing', 'error', 'member'), '/app/settings/membership?billing=error_config');
});

console.log('\nsubscribe flow: Checkout session classification');

const sess = (over) => Object.assign({ metadata: { userId: '42', plan: 'member' }, payment_status: 'paid', status: 'complete' }, over);

test('paid session belonging to the user → paid', () => {
  assert.strictEqual(billing.classifySession(sess(), 42), 'paid');
  assert.strictEqual(billing.classifySession(sess({ payment_status: 'no_payment_required' }), '42'), 'paid');
});

test('unpaid but open session → pending (keep polling)', () => {
  assert.strictEqual(billing.classifySession(sess({ payment_status: 'unpaid', status: 'open' }), 42), 'pending');
});

test("another user's session is never accepted", () => {
  assert.strictEqual(billing.classifySession(sess({ metadata: { userId: '7', plan: 'member' } }), 42), 'invalid');
});

test('unknown plan, expired or missing session → invalid', () => {
  assert.strictEqual(billing.classifySession(sess({ metadata: { userId: '42', plan: 'gold' } }), 42), 'invalid');
  assert.strictEqual(billing.classifySession(sess({ payment_status: 'unpaid', status: 'expired' }), 42), 'invalid');
  assert.strictEqual(billing.classifySession(null, 42), 'invalid');
  assert.strictEqual(billing.classifySession({}, 42), 'invalid');
});


console.log('\nsubscribe flow: "Paid today" on the success screen');

test('paidTodayLabel prints the AUD amount Stripe charged', () => {
  assert.strictEqual(billing.paidTodayLabel({ amount_total: 1499, currency: 'aud' }), '$14.99');
  assert.strictEqual(billing.paidTodayLabel({ amount_total: 14990, currency: 'AUD' }), '$149.90');
  assert.strictEqual(billing.paidTodayLabel({ amount_total: 0, currency: 'aud' }), '$0.00');
});

test('paidTodayLabel never invents an amount', () => {
  assert.strictEqual(billing.paidTodayLabel(null), null);
  assert.strictEqual(billing.paidTodayLabel({ currency: 'aud' }), null);
  assert.strictEqual(billing.paidTodayLabel({ amount_total: 499, currency: 'usd' }), null);
  assert.strictEqual(billing.paidTodayLabel({ amount_total: 4.99, currency: 'aud' }), null);
  assert.strictEqual(billing.paidTodayLabel({ amount_total: -1, currency: 'aud' }), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
