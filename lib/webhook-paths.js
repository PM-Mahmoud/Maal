'use strict';

// Signed webhooks from other companies' servers. Each reads its own body (most
// verify a signature over it raw, so server.js must not parse it) and answers on every hostname
// (lib/host-split.js).
const RAW_BODY_PATHS = new Set(['/billing/webhook', '/bank-feeds/bankfeed-a/webhook', '/app-store/notifications']);

module.exports = { RAW_BODY_PATHS };
