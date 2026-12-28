'use strict';
// Static-preview stub for GET /api/v1/logos (HEL-320). The real route
// (routes/logos.js) serves Logo.dev images cached on HelloMaal's server; the
// preview has no key and no network, so known keys get a small brand-coloured
// SVG stand-in and everything else 404s, exactly like a missing logo, so the
// asset-class icon fallback shows too. Preview only; never served in production.
const { resolveLogoKey } = require('../../lib/logo-keys');

// Cache key → [label, background, text colour]. Stand-ins, not real artwork.
const STAND_INS = {
  'domain:vanguard.com.au': ['V', '#96151D', '#fff'],
  'domain:betashares.com.au': ['B', '#00205B', '#fff'],
  'ticker:CBA.AX': ['CBA', '#FFCC00', '#000'],
  'ticker:BHP.AX': ['BHP', '#E65400', '#fff'],
  'ticker:BHP': ['BHP', '#E65400', '#fff'],
  'ticker:AAPL': ['A', '#111', '#fff'],
  'ticker:NVDA': ['NV', '#76B900', '#fff'],
  'ticker:MSFT': ['MS', '#00A4EF', '#fff'],
  'ticker:TSLA': ['T', '#CC0000', '#fff'],
  'ticker:AMZN': ['a', '#FF9900', '#111'],
  'ticker:COST': ['C', '#E31837', '#fff'],
  'ticker:ORCL': ['O', '#C74634', '#fff'],
  'ticker:ADBE': ['A', '#FA0F00', '#fff'],
  'crypto:BTC': ['₿', '#F7931A', '#fff'],
  'crypto:ETH': ['Ξ', '#627EEA', '#fff'],
  'crypto:SOL': ['S', '#9945FF', '#fff'],
  'domain:woolworths.com.au': ['W', '#178841', '#fff'],
  'domain:netflix.com': ['N', '#000', '#E50914'],
  'domain:spotify.com': ['S', '#1DB954', '#000'],
};

function svg([label, bg, fg]) {
  const size = label.length > 2 ? 22 : 30;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>` +
    `<text x="32" y="33" fill="${fg}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
}

module.exports = function registerLogoMocks(app) {
  app.get('/api/v1/logos', (req, res) => {
    const q = req.query || {};
    const key = typeof q.kind === 'string' && typeof q.q === 'string'
      ? resolveLogoKey(q.kind, q.q, typeof q.exchange === 'string' ? q.exchange : undefined) : null;
    const hit = key && STAND_INS[key];
    if (!hit) return res.status(404).json({ error: 'no_logo' });
    res.set('Cache-Control', 'no-store').type('image/svg+xml').send(svg(hit));
  });
};
