'use strict';

// Supported range for a stored retirement age (the Health and Forecast UIs offer a narrower 40-85).
const MIN_RETIREMENT_AGE = 18;
const MAX_RETIREMENT_AGE = 100;
const RETIREMENT_AGE_ERROR = `Enter a whole retirement age between ${MIN_RETIREMENT_AGE} and ${MAX_RETIREMENT_AGE}.`;

// PATCH treats null and empty values as omitted; null here signals invalid input.
function parseRetirementAge(value) {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const age = Number(value);
  return Number.isInteger(age) && age >= MIN_RETIREMENT_AGE && age <= MAX_RETIREMENT_AGE ? age : null;
}

module.exports = { MAX_RETIREMENT_AGE, RETIREMENT_AGE_ERROR, parseRetirementAge };
