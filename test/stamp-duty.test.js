'use strict';
// Deterministic tests for the stamp duty estimate (lib/stamp-duty.js) used by
// the Forecast "Buy a home" event. Expected values are worked by hand from the
// revenue office tables in shared/au-constants.json (forecast.stampDuty).
const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateStampDuty } = require('../lib/stamp-duty');

const AS_OF = '2026-12-14';
const duty = (state, price, firstHomeBuyer = false) => estimateStampDuty({ state, price, firstHomeBuyer, asOf: AS_OF });

test('general duty by state matches the published tables', () => {
  assert.equal(duty('NSW', 850000).duty, 11602 + Math.round(0.045 * 463000)); // $32,437
  assert.equal(duty('VIC', 500000).duty, 18370 + 0.06 * 60000); // PPR rates up to $550,000
  assert.equal(duty('VIC', 800000).duty, 2870 + 0.06 * 670000); // general rates above $550,000
  assert.equal(duty('VIC', 1000000).duty, 55000); // 5.5% of the whole value from $960,000
  assert.equal(duty('QLD', 700000).duty, 10150 + 0.045 * 160000); // home concession rates
  assert.equal(duty('WA', 700000).duty, Math.round(11115 + 0.0475 * 340000));
  assert.equal(duty('SA', 600000).duty, 21330 + 0.055 * 100000);
  assert.equal(duty('TAS', 600000).duty, Math.round(12935 + 0.0425 * 225000));
  assert.equal(duty('ACT', 800000).duty, 19208 + 0.059 * 50000);
  assert.equal(duty('ACT', 200000).duty, Math.round(0.0028 * 200000));
  assert.equal(duty('NT', 500000).duty, Math.round(0.06571441 * 500 * 500 + 15 * 500));
  assert.equal(duty('NT', 600000).duty, Math.round(0.0495 * 600000));
});

test('first home buyer relief: exemptions, sliding concessions and states without relief', () => {
  assert.deepEqual([duty('NSW', 780000, true).duty, duty('NSW', 780000, true).relief], [0, 'exempt']);
  const nsw = duty('NSW', 900000, true);
  assert.equal(nsw.relief, 'reduced');
  assert.equal(nsw.duty, Math.round(nsw.fullDuty * 0.5)); // halfway between $800,000 and $1,000,000
  assert.equal(duty('NSW', 1000000, true).duty, duty('NSW', 1000000).duty);
  assert.equal(duty('VIC', 600000, true).duty, 0);
  assert.equal(duty('QLD', 700000, true).duty, 0); // $17,350 deduction covers it
  assert.equal(duty('QLD', 795000, true).duty, duty('QLD', 795000).duty - 1735);
  assert.equal(duty('WA', 700000, true).duty, Math.round(0.1615 * 100000));
  assert.equal(duty('ACT', 1500000, true).duty, 0);
  assert.equal(duty('SA', 500000, true).duty, duty('SA', 500000).duty);
  assert.equal(duty('TAS', 500000, true).relief, 'none');
});

test('a new home uses the state\'s new-home relief for a first home buyer (HEL-376)', () => {
  const fresh = (state, price, firstHomeBuyer = true) => estimateStampDuty({ state, price, firstHomeBuyer, newHome: true, asOf: AS_OF });
  // The benchmark question: a new $780,000 apartment in Queensland is duty-free, with no price cap.
  assert.deepEqual([fresh('QLD', 780000).duty, fresh('QLD', 780000).relief], [0, 'exempt']);
  assert.equal(fresh('QLD', 1500000).duty, 0);
  assert.match(fresh('QLD', 780000).firstHomeText, /new home, with no price cap/);
  assert.equal(fresh('QLD', 780000).fullDuty, duty('QLD', 780000).duty);
  assert.equal(duty('QLD', 780000, true).duty, duty('QLD', 780000).duty - 3470); // established home unchanged
  assert.equal(fresh('SA', 900000).duty, 0);
  // No separate new-home rule here, so the ordinary relief applies (off-the-plan concessions are not modelled).
  for (const st of ['NSW', 'VIC', 'WA', 'ACT', 'TAS']) assert.equal(fresh(st, 700000).duty, duty(st, 700000, true).duty, st);
  assert.equal(fresh('NT', 600000), null); // depends on the package, so no figure
  // Not a first home buyer: a new home changes nothing.
  for (const st of ['QLD', 'SA', 'NT']) assert.equal(fresh(st, 600000, false).duty, duty(st, 600000).duty, st);
});

test('unknown state gives no estimate', () => {
  assert.equal(duty('XX', 500000), null);
  assert.equal(duty(null, 500000), null);
});
