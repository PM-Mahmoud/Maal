'use strict';
// lib/profile-details.js
// Pure validation + mapping for the Settings → Profile form (redesign S5).
//
// These are the personal details the old onboarding never captured: legal name,
// date of birth, an Australian postal address, employment status, tax residency
// and dependants. They live in user_profiles.onboarding_data (existing JSONB) —
// no schema change.
//
// Everything here is deterministic (the clock is injected) and covered by
// test/profile-details.test.js.

const AU_STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

const EMPLOYMENT_STATUSES = [
  'full_time', 'part_time', 'casual', 'self_employed', 'contractor',
  'unemployed', 'retired', 'student', 'home_duties',
];

const TAX_RESIDENCIES = ['resident', 'foreign_resident', 'working_holiday_maker'];

const MAX_DEPENDANTS = 20;
const MIN_AGE = 16;
const MAX_AGE = 120;

const DETAIL_KEYS = ['legal_name', 'date_of_birth', 'address', 'employment_status', 'tax_residency', 'dependants',
  'mobile', 'profile_colour', 'partner'];

// Settings → Profile "Your colour" / "Partner's colour" (Figma page 20). Keys,
// not hex values: the app maps each to a token-safe colour in light and dark.
const PROFILE_COLOURS = ['jade', 'ochre', 'ocean', 'plum', 'clay', 'slate'];

/**
 * Australian mobile → "+61 4XX XXX XXX", or null when it isn't one.
 * Accepts 04XX XXX XXX, +61 4XX…, 61 4XX… with spaces, dashes or brackets.
 */
function normaliseAuMobile(raw) {
  let d = String(raw == null ? '' : raw).replace(/[\s()\-.]/g, '');
  if (d.startsWith('+61')) d = d.slice(3);
  else if (d.startsWith('61') && d.length === 11) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (!/^4\d{8}$/.test(d)) return null;
  return `+61 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

function validEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254;
}

function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Whole years between an ISO date (YYYY-MM-DD) and `now`, or null if invalid. */
function ageFromDob(dob, now = new Date()) {
  if (typeof dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  // Reject rollovers such as 2001-02-30.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  let age = now.getUTCFullYear() - y;
  const beforeBirthday = now.getUTCMonth() < m - 1 || (now.getUTCMonth() === m - 1 && now.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age;
}

/**
 * Validate the profile-detail keys present in a PATCH body.
 * Returns { details, errors }: `details` holds only the keys that were present
 * (sanitised, ready for onboarding_data); `errors` maps field → message.
 * An explicit empty value clears the field (stored as null).
 */
function validateProfileDetails(input, now = new Date()) {
  const p = input || {};
  const details = {};
  const errors = {};

  if ('legal_name' in p) {
    const v = cleanText(p.legal_name, 120);
    details.legal_name = v || null;
  }

  if ('date_of_birth' in p) {
    const raw = cleanText(p.date_of_birth, 10);
    if (!raw) details.date_of_birth = null;
    else {
      const age = ageFromDob(raw, now);
      if (age === null) errors.date_of_birth = 'Enter a valid date of birth.';
      else if (age < MIN_AGE) errors.date_of_birth = `You need to be at least ${MIN_AGE} to use HelloMaal.`;
      else if (age > MAX_AGE) errors.date_of_birth = 'Check the year of your date of birth.';
      else details.date_of_birth = raw;
    }
  }

  if ('address' in p) {
    const a = p.address;
    if (a == null || (typeof a === 'object' && !Object.values(a).some((v) => cleanText(v, 200)))) {
      details.address = null;
    } else if (typeof a !== 'object' || Array.isArray(a)) {
      errors.address = 'Enter a valid address.';
    } else {
      const line1 = cleanText(a.line1, 120);
      const suburb = cleanText(a.suburb, 60);
      const state = cleanText(a.state, 3).toUpperCase();
      const postcode = cleanText(a.postcode, 10);
      if (!line1) errors.address = 'Enter your street address.';
      else if (!suburb) errors.address = 'Enter your suburb.';
      else if (!AU_STATES.includes(state)) errors.address = 'Choose a state or territory.';
      else if (!/^\d{4}$/.test(postcode)) errors.address = 'Postcodes have 4 digits.';
      else details.address = { line1, suburb, state, postcode };
    }
  }

  if ('employment_status' in p) {
    const v = cleanText(p.employment_status, 40);
    if (!v) details.employment_status = null;
    else if (!EMPLOYMENT_STATUSES.includes(v)) errors.employment_status = 'Choose an employment status.';
    else details.employment_status = v;
  }

  if ('tax_residency' in p) {
    const v = cleanText(p.tax_residency, 40);
    if (!v) details.tax_residency = null;
    else if (!TAX_RESIDENCIES.includes(v)) errors.tax_residency = 'Choose a tax residency status.';
    else details.tax_residency = v;
  }

  if ('dependants' in p) {
    const raw = p.dependants;
    if (raw === '' || raw == null) details.dependants = null;
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > MAX_DEPENDANTS) errors.dependants = `Enter a whole number from 0 to ${MAX_DEPENDANTS}.`;
      else details.dependants = n;
    }
  }

  if ('mobile' in p) {
    const raw = cleanText(p.mobile, 24);
    if (!raw) details.mobile = null;
    else {
      const m = normaliseAuMobile(raw);
      if (!m) errors.mobile = 'Enter an Australian mobile number, like 0412 345 678.';
      else details.mobile = m;
    }
  }

  if ('profile_colour' in p) {
    const v = cleanText(p.profile_colour, 12);
    if (!v) details.profile_colour = null;
    else if (!PROFILE_COLOURS.includes(v)) errors.profile_colour = 'Choose a colour.';
    else details.profile_colour = v;
  }

  // Partner details (name, date of birth, colour, optional email and mobile).
  // null removes the partner. Errors use "partner_<field>" keys.
  if ('partner' in p) {
    const a = p.partner;
    if (a == null) details.partner = null;
    else if (typeof a !== 'object' || Array.isArray(a)) errors.partner_name = 'Enter your partner’s details.';
    else {
      const out = {};
      out.name = cleanText(a.name, 120);
      if (!out.name) errors.partner_name = 'Enter your partner’s name.';
      const dob = cleanText(a.date_of_birth, 10);
      if (dob) {
        const age = ageFromDob(dob, now);
        if (age === null || age < 0) errors.partner_date_of_birth = 'Enter a valid date of birth.';
        else if (age < MIN_AGE) errors.partner_date_of_birth = `Your partner needs to be at least ${MIN_AGE}.`;
        else if (age > MAX_AGE) errors.partner_date_of_birth = 'Check the year of their date of birth.';
        else out.date_of_birth = dob;
      }
      const colour = cleanText(a.colour, 12);
      if (colour) {
        if (!PROFILE_COLOURS.includes(colour)) errors.partner_colour = 'Choose a colour.';
        else out.colour = colour;
      }
      const email = cleanText(a.email, 254).toLowerCase();
      if (email) {
        if (!validEmail(email)) errors.partner_email = 'Enter a valid email address.';
        else out.email = email;
      }
      const mobileRaw = cleanText(a.mobile, 24);
      if (mobileRaw) {
        const m = normaliseAuMobile(mobileRaw);
        if (!m) errors.partner_mobile = 'Enter an Australian mobile number, like 0412 345 678.';
        else out.mobile = m;
      }
      if (!Object.keys(errors).some((k) => k.startsWith('partner_'))) details.partner = out;
    }
  }

  return { details, errors };
}

/** The detail fields as the React profile exposes them (nulls when unset). */
function detailsFromOnboardingData(od) {
  const o = od && typeof od === 'object' ? od : {};
  const a = o.address && typeof o.address === 'object' ? o.address : null;
  return {
    legal_name: o.legal_name || null,
    date_of_birth: o.date_of_birth || null,
    address: a ? { line1: a.line1 || '', suburb: a.suburb || '', state: a.state || '', postcode: a.postcode || '' } : null,
    employment_status: o.employment_status || null,
    tax_residency: o.tax_residency || null,
    dependants: Number.isInteger(o.dependants) ? o.dependants : null,
    mobile: o.mobile || null,
    profile_colour: PROFILE_COLOURS.includes(o.profile_colour) ? o.profile_colour : null,
    partner: o.partner && typeof o.partner === 'object' && o.partner.name ? {
      name: o.partner.name,
      date_of_birth: o.partner.date_of_birth || null,
      colour: PROFILE_COLOURS.includes(o.partner.colour) ? o.partner.colour : null,
      email: o.partner.email || null,
      mobile: o.partner.mobile || null,
    } : null,
  };
}

module.exports = {
  AU_STATES, EMPLOYMENT_STATUSES, TAX_RESIDENCIES, DETAIL_KEYS, MAX_DEPENDANTS, PROFILE_COLOURS,
  ageFromDob, normaliseAuMobile, validateProfileDetails, detailsFromOnboardingData,
};
