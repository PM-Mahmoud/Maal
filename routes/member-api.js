'use strict';
// Two of the website's own addresses, also served under /api (mounted there)
// because the iPhone app's key works nowhere else (lib/app-sign-in.js).
//   GET  /v1/membership   same handler as GET /billing/membership, read only
//   POST /v1/feedback     same handlers and limit as POST /feedback
//
// Never mount routes/billing.js here: its other routes start, change and cancel
// payments, which stay on the website.
const express = require('express');
const { requireAuthJson, membershipHandler } = require('./billing');
const { feedbackHandlers } = require('./feedback');

const router = express.Router();
router.get('/v1/membership', requireAuthJson, membershipHandler);
router.post('/v1/feedback', feedbackHandlers);

module.exports = router;
