// Read-only endpoints the load test calls (HEL-242). Kept in its own file so
// test/load-test-endpoints.test.js can check each one still exists.
//
// `group` splits the results: the pages a member waits on (dashboard) and the
// calls the app makes while a bank import runs (bank-sync).

export const DASHBOARD = [
  '/api/v1/profile',
  '/api/v1/score',
  '/api/v1/wealth-summary',
  '/api/v1/home-insights',
  '/api/v1/transactions',
  '/api/v1/goals',
];

// `:provider` is filled from the BANK_FEED_PROVIDER environment variable.
// Left unset, the bank-sync group is skipped.
export const BANK_SYNC = [
  '/api/v1/bank-feeds/:provider/status',
];

// No session and no database query for the static file; one `SELECT 1` for
// /health. The gap between the two is the app-to-database round trip.
export const BASELINE = ['/favicon.png', '/health'];
