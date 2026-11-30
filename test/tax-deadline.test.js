'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { getConstants } = require('../lib/au-constants');

const deadlineModule = import('../client/src/components/maal/services/tax/deadline.mjs');

test('counts from Sydney calendar dates to the standard self-lodgement cutoff', async () => {
  const { daysUntilTaxDeadline, sydneyCalendarDate } = await deadlineModule;
  const scenarios = [
    ['2026-06-30T14:00:00Z', '2026-07-01', 122],
    ['2026-10-30T12:59:59Z', '2026-10-30', 1],
    ['2026-10-30T13:00:00Z', '2026-10-31', 0],
    ['2026-10-31T12:59:59Z', '2026-10-31', 0],
    ['2026-10-31T13:00:00Z', '2026-11-01', 364],
    ['2027-11-01T00:00:00Z', '2027-11-01', 365],
  ];

  for (const [instant, expectedSydneyDate, expectedDays] of scenarios) {
    const date = sydneyCalendarDate(new Date(instant));
    assert.equal(date, expectedSydneyDate, instant);
    assert.equal(
      daysUntilTaxDeadline(date, getConstants(date).keyDates.taxReturnDeadline),
      expectedDays,
      date,
    );
  }
});
