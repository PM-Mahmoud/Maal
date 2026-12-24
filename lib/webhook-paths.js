'use strict';

// Webhooks from other companies' servers. They verify a signature over the raw
// body (so server.js must not parse it) or a secret key in the address, and
// answer on every hostname (lib/host-split.js).
const RAW_BODY_PATHS = new Set(['/billing/webhook', '/bank-feeds/bankfeed-a/webhook', '/bank-feeds/bankfeed-b/webhook']);

module.exports = { RAW_BODY_PATHS };
