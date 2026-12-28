'use strict';
// Accounts page (Stage 3, Figma page 22): "Include in spending" choices.
const express = require('express');
const { validateSpendingInput } = require('../../lib/account-settings');

module.exports = function registerAccountsMocks(app) {
  let excluded = [];
  app.get('/api/v1/account-spending', (_req, res) => res.json({ excluded }));
  app.put('/api/v1/account-spending', express.json(), (req, res) => {
    const v = validateSpendingInput(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    excluded = v.include ? excluded.filter((k) => k !== v.key) : [...new Set([...excluded, v.key])];
    res.json({ excluded });
  });
};
