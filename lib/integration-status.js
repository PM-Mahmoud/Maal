'use strict';
// Which outside services are set up: booleans only, never a key value. Read by
// /internal/health (behind a secret) and the admin App health page.
const has = (...names) => names.every((name) => Boolean((process.env[name] || '').trim()));

function integrationStatus() {
  return {
    bankfeedA: require('../services/bankfeed-a').isConfigured(),
    shareAccounts: require('../services/snaptrade').isConfigured(),
    advisor: require('../services/gateway').hasAnyProvider(),
    azure: has('AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_DEPLOYMENT'),
    stripe: has('STRIPE_SECRET_KEY'),
    // Stripe Checkout ALSO needs these two. Without BASE_URL the checkout
    // route cannot build redirect URLs and every upgrade fails with a generic
    // error, which is invisible from the outside — hence surfacing it here.
    stripeWebhook: has('STRIPE_WEBHOOK_SECRET'),
    baseUrl: has('BASE_URL'),
    email: has('RESEND_API_KEY'),
    // Sending needs a verified-domain EMAIL_FROM too. Without it Resend falls
    // back to its sandbox sender, which only delivers to the Resend account
    // owner — so verification/feedback/report emails silently never arrive.
    emailFrom: has('EMAIL_FROM'),
    isaacus: has('ISAACUS_API_KEY'),
    // When false, Vault stores file bytes in Postgres (bytea), which counts
    // against Neon's transfer allowance. Set the STORAGE_* vars (Cloudflare R2)
    // to move bytes to object storage.
    objectStorage: require('../services/storage').isConfigured(),
    // HEL-311: false with objectStorage true means production Vault uploads are refused.
    vaultEncryption: require('../services/vault-crypto').isConfigured(),
    verifier: require('../services/gateway').hasRole('verifier'),
    // True while Claude is skipped because its spend limit or credit balance ran out.
    anthropicPaused: require('../services/gateway').anthropicPaused(),
    exa: has('EXA_API_KEY'),
    // True only when pages use it: the key and TWELVE_DATA_ENABLED are both set.
    twelvedata: require('../services/twelvedata').isEnabled(),
    financialdatasets: has('FINANCIAL_DATASETS_API_KEY'),
  };
}

// 'live', 'test' or 'off', from the key's public prefix only.
function stripeMode() {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!key) return 'off';
  return /^(sk|rk)_live_/.test(key) ? 'live' : 'test';
}

module.exports = { integrationStatus, stripeMode };
