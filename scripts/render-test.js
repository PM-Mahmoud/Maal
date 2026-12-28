// scripts/render-test.js
// Renders every EJS view with realistic mock locals to catch template crashes
// (undefined variables, bad property access) without needing a database.
// Run: node scripts/render-test.js

const { safeError } = require('../lib/safe-log');
const ejs = require('ejs');
const { existsSync } = require('node:fs');
const path = require('path');

const VIEWS = path.join(__dirname, '..', 'views');

const session = { userId: 1, name: 'Mahmoud Sair', email: 'test@example.com' };
const user = {
  id: 1, email: 'test@example.com', name: 'Mahmoud Sair', provider: 'credentials',
  email_verified: true, created_at: new Date(), plan: 'free', phone: null,
  two_factor_enabled: false,
};
const profile = {
  user_id: 1, profession: 'Teacher', years_in_practice: 3,
  annual_income: 95000, hecs_balance: 40000, super_balance: 35000,
  investment_portfolio: 20000, property_value: 0, total_debt: 5000,
  cash_savings: 15000, monthly_expenses: 4000,
  goals: [], prefers_halal: false, prefers_esg: false, has_smsf: false,
  has_private_health: true, practice_owner: false, insurance_cover: 'partial',
  retirement_age: 65, onboarding_data: {}, completed_onboarding: true,
};
const base = { session, user, profile, pageTitle: 'Test' };

// Per-view locals mirroring what each route passes (routes/*.js).
// NOTE: the legacy EJS dashboard-*.ejs views are retired (superseded by the
// React app at /app) and intentionally no longer rendered here.
const cases = {
  'waitlist': { user: null },
  'waitlist-confirm': { success: true },
  'score': { kiosk: false },
  'auth-google-link': { email: 'test@example.invalid' },
  'auth-app-sign-in': { name: 'Test Member', email: 'test@example.invalid' },
  'auth-login': { error: null, email: '' },
  'auth-signup': { error: null, email: '', name: '', membership: require('../lib/membership') },
  'pricing': { user: null, membership: require('../lib/membership') },
  'about': { user: null },
  'security': { user: null, ...require('../lib/hellomaal-docs').securityLocals() },
  'ai-transparency': {},
  'contact': { user: null, success: false, name: '', email: '', message: '' },
  'terms': require('../lib/public-terms').termsLocals(''),
  'privacy': require('../lib/public-terms').termsLocals(''),
  'auth-forgot-password': { error: null, sent: false, email: '' },
  'auth-reset-password': { error: null, success: null, token: 'tok' },
  'auth-verify-otp': { email: 'test@example.com', error: null },
  'auth-verify-email': { success: true, error: null },
  'auth-unlock-account': { success: false, error: null, token: 'fixture' },
  'error': { message: 'Test error' },
  'not-found': { signedIn: false },
};

async function main() {
  if (existsSync(path.join(VIEWS, "onboarding.ejs"))) {
    throw new Error("The retired onboarding template must not be rendered.");
  }
  let failed = 0;
  for (const [view, locals] of Object.entries(cases)) {
    const file = path.join(VIEWS, view + '.ejs');
    try {
      await ejs.renderFile(file, locals, { async: false });
      console.log('  OK   ' + view);
    } catch (err) {
      if (err.code === 'ENOENT') { console.log('  SKIP ' + view + ' (no such view)'); continue; }
      failed++;
      console.error(`  FAIL ${view}`, safeError(err));
    }
  }
  // Extra states of the auth pages (each state is its own branch of the view).
  const variants = [
    ['auth-login', { error: 'Email or password is incorrect', notice: 'You’ve been logged out.', email: 'a@b.co', next: '/app/goals' }],
    ['contact', { user: null, success: true, name: '', email: '', message: '' }],
    ['contact', { user: null, success: false, name: 'A', email: 'a@b.co', message: 'Hi', error: 'We couldn’t send your message just now.' }],
    ['auth-forgot-password', { error: null, sent: true, email: '' }],
    ['auth-forgot-password', { error: 'Please enter a valid email address.', sent: false, email: 'x' }],
    ['auth-reset-password', { error: 'Password must contain at least one number.', success: null, token: 'tok' }],
    ['auth-reset-password', { error: 'This reset link is invalid or has expired.', success: null, token: '' }],
    ['auth-reset-password', { error: null, success: true, token: '' }],
    ['auth-verify-otp', { email: 'test@example.com', error: 'Invalid or expired code.', purpose: 'login' }],
    ['auth-verify-otp', { email: '', error: null, purpose: 'totp', heading: 'Enter your authenticator code', subtitle: 'Open your authenticator app.', action: '/login/totp', resend: false, sms: false }],
    ['auth-verify-email', { success: false, error: null }],
    ['auth-login', { current: { name: 'Alex Morgan', email: 'alex@example.com' }, next: '' }],
    ['auth-login', { current: { name: 'Alex Morgan', email: 'alex@example.com' }, next: '/app/accounts?hm_member=7', fromApp: true, otherAccount: true }],
    ['auth-login', { error: 'Email or password is incorrect', errorKind: 'credentials', email: 'a@b.co' }],
    ['auth-signup', { closed: true, gated: true, membership: require('../lib/membership') }],
    ['auth-signup', { notInvited: true, email: 'a@b.co', membership: require('../lib/membership') }],
    ['auth-signup', { error: 'Password must contain at least one number.', email: 'a@b.co', name: 'A', gated: true, publicTermsUrl: '/terms' }],
    ['auth-verify-otp', { email: 'alex@example.com', maskedEmail: 'a•••@example.com', error: null, purpose: 'twofactor' }],
    ['auth-verify-otp', { email: 'alex@example.com', error: null, purpose: 'signup' }],
    ['auth-verify-otp', { email: 'alex@example.com', error: null, purpose: 'signup', gated: true }],
    ['auth-unlock-account', { success: true }],
    ['auth-unlock-account', { error: 'This unlock link is invalid or has expired.' }],
    ['auth-google-link', { email: 'a@b.co', error: 'That password isn’t right.' }],
    ['waitlist-confirm', { success: false }],
    ['waitlist-confirm', { pending: true, token: 'a'.repeat(64) }],
    ['not-found', { signedIn: true, cspNonce: 'n0nce' }],
  ];
  for (const [view, locals] of variants) {
    try {
      await ejs.renderFile(path.join(VIEWS, view + '.ejs'), locals, { async: false });
      console.log('  OK   ' + view + ' (state)');
    } catch (err) {
      failed++;
      console.error(`  FAIL ${view}`, safeError(err));
    }
  }
  console.log(failed ? `\n${failed} view(s) failed` : '\nAll views rendered cleanly');
  process.exit(failed ? 1 : 0);
}

main();
