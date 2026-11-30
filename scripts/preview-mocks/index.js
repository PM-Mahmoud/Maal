'use strict';
// Loads every per-part mock module in this folder (redesign sessions 3 and 4).
// Each part agent owns exactly one file here and exports (app) => void,
// registering Express handlers for the endpoints its pages call.
const fs = require('fs');
const path = require('path');

module.exports = function registerPreviewMocks(app) {
  for (const f of fs.readdirSync(__dirname).sort()) {
    if (f === 'index.js' || !f.endsWith('.js')) continue;
    require(path.join(__dirname, f))(app);
  }
};
