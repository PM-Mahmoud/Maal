'use strict';

// Signed webhooks from other companies' servers. They verify a signature over
// the raw body (so server.js must not parse it) and answer on every hostname
// (lib/host-split.js).
const RAW_BODY_PATHS = new Set(['/billing/webhook', '/bank-feeds/bankfeed-a/webhook']);

module.exports = { RAW_BODY_PATHS };
