'use strict';

const express = require('express');

const serviceInterestMessages = new Set([
  '[service-interest] brokerage-cash',
  '[service-interest] brokerage-index',
  '[service-interest] brokerage-bundles',
  '[service-interest] tax-agent',
]);

module.exports = function register(app) {
  app.post('/feedback', express.json(), (req, res, next) => {
    if (!serviceInterestMessages.has(req.body?.message)) return next();
    res.json({ ok: true });
  });
};
