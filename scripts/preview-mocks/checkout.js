'use strict';
// Onboarding & checkout (Figma page 34): the Confirming / Success / Still
// confirming states of /subscribe and the /welcome Refer + All set steps.
// /billing/status: ?pay=active (default) | pending | failed, read from the
// page URL. Local fixtures only; never calls Stripe.
module.exports = function registerCheckoutMocks(app) {
  const pick = (req) => String(req.query.pay || ((req.headers.referer || '').match(/[?&]pay=([a-z]+)/) || [])[1] || 'active');
  app.get('/billing/status', (req, res) => {
    const pay = pick(req);
    if (pay === 'pending') return res.json({ state: 'pending', plan: 'free', demo: false });
    if (pay === 'failed') return res.json({ state: 'failed', plan: 'free', demo: false });
    // A short delay so the Confirming dialog is visible in the preview.
    setTimeout(() => res.json({ state: 'active', plan: 'member', demo: false, paidToday: '$149.90' }), 1500);
  });
};
