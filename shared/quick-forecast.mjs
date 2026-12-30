// A first forecast from three answers (Simple view): age, yearly income before
// tax and retirement age. Everything else keeps the forecast's own defaults.

/** Whole years on `asOf` for a birthday, both YYYY-MM-DD. Null when either isn't a date. */
export function ageAt(dob, asOf) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dob ?? '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(asOf ?? ''))) return null;
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = asOf.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/**
 * The saved birthday while it still gives this age. Otherwise one half a year
 * past the birthday, the middle of the possible dates.
 */
export function birthDateFor(age, saved, asOf) {
  if (saved && ageAt(saved, asOf) === age) return saved;
  const [y, m] = asOf.split('-').map(Number);
  const month = m > 6 ? m - 6 : m + 6;
  return `${m > 6 ? y - age : y - age - 1}-${String(month).padStart(2, '0')}-01`;
}

/** What is wrong with the three answers, by field. Empty when they are fine. */
export function quickErrors({ age, retirementAge }) {
  const errors = {};
  if (age != null && (age < 18 || age > 99)) errors.age = 'Forecasts are available from age 18 to 99.';
  if (retirementAge != null) {
    if (retirementAge < 40 || retirementAge > 85) errors.retirementAge = 'Choose an age between 40 and 85.';
    else if (age != null && !errors.age && retirementAge < age) errors.retirementAge = 'Choose an age from today onwards.';
  }
  return errors;
}

/**
 * Monthly spending when nobody asks for it: what the member saved, else their
 * average full month, else the ASFA comfortable standard the forecast already
 * offers. Never $0, which would make every plan look like it lasts.
 */
export function quickExpenses(saved, average, typical) {
  return [saved, average, typical].map(Number).find((n) => Number.isFinite(n) && n > 0) ?? 0;
}
