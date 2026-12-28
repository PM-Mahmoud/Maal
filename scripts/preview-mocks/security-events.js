'use strict';
// Static-preview mock for Settings → Security → Recent activity (HEL-284).
// Example rows for design review; never shown in production.
const { present } = require('../../lib/security-events');

module.exports = function register(app) {
  const ago = (hours) => new Date(Date.now() - hours * 3600 * 1000);
  const rows = [
    ['sign_in', 'success', 'password', 'Chrome on macOS', 1],
    ['data_export', 'success', 'full', 'Chrome on macOS', 5],
    ['sign_in_failed', 'failure', 'password', 'Firefox on Windows', 30],
    ['two_factor_enabled', 'success', null, 'Safari on iOS', 52],
    ['bank_connection_added', 'success', null, 'Safari on iOS', 53],
    ['sign_in', 'success', 'google', 'Safari on iOS', 54],
  ].map(([event_type, outcome, method, device, hours], i) => present({
    id: 100 - i, event_type, outcome, method, device, network: outcome === 'failure' ? '198.51.100.x' : '203.0.113.x', created_at: ago(hours),
  }));
  app.get('/api/v1/security/events', (_req, res) => res.json({ events: rows, retentionDays: 400 }));
};
