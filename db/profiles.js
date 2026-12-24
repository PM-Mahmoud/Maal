// db/profiles.js
// Query functions for user_profiles table.

const { pool } = require('./auth');

async function upsertProfile(userId, data) {
  const {
    profession, specialty, years_in_practice, annual_income,
    hecs_balance, super_balance, investment_portfolio, property_value,
    total_debt, cash_savings, monthly_expenses, goals, prefers_halal,
    prefers_esg, has_smsf,
    has_private_health, practice_owner, insurance_cover, retirement_age,
    linked_institutions, onboarding_data, completed_onboarding
  } = data;

  const result = await pool.query(
    `INSERT INTO user_profiles
     (user_id, profession, specialty, years_in_practice, annual_income,
      hecs_balance, super_balance, investment_portfolio, property_value,
      total_debt, cash_savings, monthly_expenses, goals, prefers_halal,
      prefers_esg, has_smsf,
      has_private_health, practice_owner, insurance_cover, retirement_age,
      linked_institutions, onboarding_data, completed_onboarding, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET
       profession = EXCLUDED.profession,
       specialty = EXCLUDED.specialty,
       years_in_practice = EXCLUDED.years_in_practice,
       annual_income = EXCLUDED.annual_income,
       hecs_balance = EXCLUDED.hecs_balance,
       super_balance = EXCLUDED.super_balance,
       investment_portfolio = EXCLUDED.investment_portfolio,
       property_value = EXCLUDED.property_value,
       total_debt = EXCLUDED.total_debt,
       cash_savings = EXCLUDED.cash_savings,
       monthly_expenses = EXCLUDED.monthly_expenses,
       goals = EXCLUDED.goals,
       prefers_halal = EXCLUDED.prefers_halal,
       prefers_esg = EXCLUDED.prefers_esg,
       has_smsf = EXCLUDED.has_smsf,
       has_private_health = EXCLUDED.has_private_health,
       practice_owner = EXCLUDED.practice_owner,
       insurance_cover = EXCLUDED.insurance_cover,
       retirement_age = EXCLUDED.retirement_age,
       linked_institutions = EXCLUDED.linked_institutions,
       onboarding_data = EXCLUDED.onboarding_data,
       completed_onboarding = EXCLUDED.completed_onboarding,
       updated_at = NOW()
     RETURNING *`,
    [userId, profession||null, specialty||null, years_in_practice||null,
     annual_income||0, hecs_balance||0, super_balance||0,
     investment_portfolio||0, property_value||0, total_debt||0,
     cash_savings||0, monthly_expenses||0,
     goals||[], prefers_halal||false, prefers_esg||false,
     has_smsf||false, has_private_health||false, practice_owner||false,
     insurance_cover||'none', retirement_age||65,
     JSON.stringify(linked_institutions||[]),
     JSON.stringify(onboarding_data||{}),
     completed_onboarding||false]
  );
  return result.rows[0];
}

async function getProfileByUserId(userId) {
  const result = await pool.query(
    `SELECT * FROM user_profiles WHERE user_id = $1`,
    [userId]
  );
  return result.rows[0] || null;
}

async function updateProfile(userId, data) {
  return upsertProfile(userId, data);
}

async function deleteProfile(userId) {
  await pool.query(`DELETE FROM user_profiles WHERE user_id = $1`, [userId]);
}

// ─── React /api/v1/profile support (pure mappers + partial update) ──────────
// The React app models a profile with display_name / age_band / risk — fields
// that have no dedicated user_profiles columns. They live in the onboarding_data
// JSONB; real financial fields stay real columns. These pure helpers are the
// mapping seam between the two, and are deterministically tested.

// Map an age_band bucket (or the legacy years_in_practice proxy) to a numeric age.
const profileDetails = require('../lib/profile-details');
const { parseRetirementAge } = require('../lib/retirement-age');

function deriveAge(ageBand, row) {
  const map = { 'under-30': 27, '30-39': 35, '40-49': 45, '50-59': 55, '60+': 65 };
  if (ageBand && map[ageBand]) return map[ageBand];
  const years = Number(row && row.years_in_practice);
  if (Number.isFinite(years) && years > 0) return 25 + years; // legacy proxy (matches maal-score)
  return 35;
}

// user_profiles row (+ users row for email) → the flat, React-facing profile object.
function normalizeProfile(row, user) {
  const r = row || {};
  const od = (r.onboarding_data && typeof r.onboarding_data === 'object') ? r.onboarding_data : {};
  const emailName = user && user.email ? String(user.email).split('@')[0] : '';
  const num = (v) => Number(v) || 0;
  return {
    // The account name given at sign-up beats the email local-part, so the
    // welcome flow greets "Mahmoud", not "mahmoud.test".
    display_name: od.display_name || (user && user.name ? String(user.name).trim() : '') || emailName || '',
    age_band: od.age_band || null,
    risk: od.risk || null,
    // A real date of birth (Settings → Profile) beats the coarse age band.
    age: profileDetails.ageFromDob(od.date_of_birth) ?? deriveAge(od.age_band, r),
    annual_income: num(r.annual_income),
    super_balance: num(r.super_balance),
    investment_portfolio: num(r.investment_portfolio),
    property_value: num(r.property_value),
    total_debt: num(r.total_debt),
    cash_savings: num(r.cash_savings),
    hecs_balance: num(r.hecs_balance),
    monthly_expenses: num(r.monthly_expenses),
    retirement_age: num(r.retirement_age) || 67,
    // Read-only here: the MLS check on the Tax page prefills from it (HEL-211).
    has_private_health: typeof od.financial_profile?.private_hospital === 'boolean' ? od.financial_profile.private_hospital : r.has_private_health === true,
    completed_onboarding: !!r.completed_onboarding,
    onboarded: !!r.completed_onboarding, // React alias
    created_at: (user && user.created_at) || null, // account-creation date (dashboard "All" range floor)
    dashboard_layout: od.dashboard_layout || null,
    goals: Array.isArray(od.goals) ? od.goals : [],
    heard_from: od.heard_from || null,
    welcome_completed_at: od.welcome_completed_at || null,
    dashboard_layout_updated_at: od.dashboard_layout_updated_at || null,
    // Settings → Profile (lib/profile-details.js). Email comes from the users
    // row and is read-only here.
    ...profileDetails.detailsFromOnboardingData(od),
    email: (user && user.email) || null,
  };
}

// A React profile patch → { cols (real columns), onboarding_data (JSON stash) }.
// Only keys actually present in the patch are emitted, so unspecified fields are
// left untouched by patchProfile (real PATCH semantics, not a full overwrite).
function profilePatchToColumns(patch) {
  const p = patch || {};
  const cols = {};
  const onboarding_data = {};
  for (const k of ['display_name', 'age_band', 'risk', 'dashboard_layout', 'dashboard_layout_updated_at']) {
    if (k in p) onboarding_data[k] = p[k];
  }
  // /welcome flow answers — only known values are stored (lib/welcome.js).
  const welcome = require('../lib/welcome');
  if ('goals' in p) onboarding_data.goals = welcome.sanitizeGoals(p.goals);
  if ('heard_from' in p) onboarding_data.heard_from = welcome.sanitizeHeardFrom(p.heard_from);
  if (p.welcome_completed) {
    onboarding_data.welcome_completed_at = new Date().toISOString();
    cols.completed_onboarding = true; // what the admin pages count as finished setup
  }
  // Settings → Profile details. Invalid values are dropped here as a belt; the
  // PATCH route rejects them with field errors before this runs.
  Object.assign(onboarding_data, profileDetails.validateProfileDetails(p).details);
  const numCols = ['annual_income', 'super_balance', 'investment_portfolio', 'property_value',
    'total_debt', 'cash_savings', 'monthly_expenses', 'hecs_balance'];
  for (const k of numCols) {
    if (k in p && p[k] !== undefined && p[k] !== null && p[k] !== '') cols[k] = Number(p[k]) || 0;
  }
  const retirementAge = parseRetirementAge(p.retirement_age);
  if (typeof retirementAge === 'number') cols.retirement_age = retirementAge;
  if ('onboarded' in p || 'completed_onboarding' in p) {
    cols.completed_onboarding = !!(('onboarded' in p) ? p.onboarded : p.completed_onboarding);
  }
  return { cols, onboarding_data };
}

// Partial update: merges the patch over the current row (preserving unspecified
// columns) and merges onboarding_data, then reuses the tested upsertProfile.
async function patchProfile(userId, patch, { financialProfile } = {}) {
  const { cols, onboarding_data } = profilePatchToColumns(patch);
  // Settings → Financial profile: an already-validated, already-merged object
  // (lib/financial-profile.js). Never taken from a request body directly.
  if (financialProfile !== undefined) onboarding_data.financial_profile = financialProfile;
  const current = (await getProfileByUserId(userId)) || {};
  const currentOd = (current.onboarding_data && typeof current.onboarding_data === 'object') ? current.onboarding_data : {};
  const merged = {
    ...current,
    ...cols,
    onboarding_data: { ...currentOd, ...onboarding_data },
  };
  // A figure read from a Vault document is newer than the member's typed estimate.
  if (financialProfile === undefined) {
    const fp = require('../lib/financial-profile').replaceEstimates(currentOd.financial_profile, cols);
    if (fp) merged.onboarding_data.financial_profile = fp;
  }
  return upsertProfile(userId, merged);
}

module.exports = {
  upsertProfile, getProfileByUserId, updateProfile, deleteProfile,
  normalizeProfile, profilePatchToColumns, patchProfile, deriveAge,
};
