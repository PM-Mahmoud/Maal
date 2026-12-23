// GENERATED from shared/super-name.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
/**
 * A super account's name: the one the member gave it. Accounts still on a
 * stock name ("Super", "Super account") show their fund instead.
 */
function superName(row) {
  const label = String(row?.label || "").trim();
  const stock = !label || /^super(annuation)?( fund| account)?$/i.test(label);
  return (stock && row?.fund_name) || label || null;
}

module.exports = { superName };
