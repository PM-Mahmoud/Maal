// Settings (Stage 3, Figma page 20): typed calls for every tab.
// Server: GET/PATCH /api/v1/profile (lib/profile-details.js),
// PUT /api/v1/financial-profile/:section (lib/financial-profile.js),
// POST /api/v1/security/password (routes/account-security.js),
// GET /billing/membership (lib/membership-summary.js), POST /api/account/delete.
import { clearLocalSession, handleUnauthenticated } from "@/integrations/api";
import type { KnownFigure, ProfileSection } from "../../../../../shared/profile-fields.mjs";

/** Fired after Profile saves, so the top-bar avatar picks up a new colour. */
export const PROFILE_UPDATED_EVENT = "maal:profile-updated";

export type AuAddress = { line1: string; suburb: string; state: string; postcode: string };
export type ProfileColour = "jade" | "ochre" | "ocean" | "plum" | "clay" | "slate";
export type Partner = { name: string; date_of_birth: string | null; colour: ProfileColour | null; email: string | null; mobile: string | null };

export type SettingsProfile = {
  display_name: string;
  legal_name: string | null;
  date_of_birth: string | null;
  address: AuAddress | null;
  mobile: string | null;
  profile_colour: ProfileColour | null;
  partner: Partner | null;
  goals: string[];
  email: string | null;
};

export type ProfilePatch = Partial<{
  legal_name: string;
  date_of_birth: string;
  address: AuAddress | null;
  mobile: string;
  profile_colour: string;
  partner: Partial<Partner> | null;
  goals: string[];
}>;

export const COLOURS: { value: ProfileColour; label: string }[] = [
  { value: "jade", label: "Jade" },
  { value: "ochre", label: "Ochre" },
  { value: "ocean", label: "Ocean" },
  { value: "plum", label: "Plum" },
  { value: "clay", label: "Clay" },
  { value: "slate", label: "Slate" },
];

export const AU_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

export const EMPLOYMENT_OPTIONS: { value: string; label: string }[] = [
  { value: "full_time", label: "Employed full time" },
  { value: "part_time", label: "Employed part time" },
  { value: "casual", label: "Casual" },
  { value: "self_employed", label: "Self-employed or sole trader" },
  { value: "contractor", label: "Contractor" },
  { value: "unemployed", label: "Not working right now" },
  { value: "retired", label: "Retired" },
  { value: "student", label: "Student" },
  { value: "home_duties", label: "Home duties or carer" },
];

export const TAX_RESIDENCY_OPTIONS: { value: string; label: string }[] = [
  { value: "resident", label: "Australian resident" },
  { value: "foreign_resident", label: "Foreign resident" },
  { value: "working_holiday_maker", label: "Working holiday maker" },
];

export const HOUSING_OPTIONS: { value: string; label: string }[] = [
  { value: "rent", label: "Rent" },
  { value: "mortgage", label: "Own, with a mortgage" },
  { value: "own_outright", label: "Own outright" },
  { value: "family", label: "Live with family" },
  { value: "other", label: "Something else" },
];

export class ApiError extends Error {
  fields?: Record<string, string>;
  code?: string;
  constructor(message: string, fields?: Record<string, string>, code?: string) {
    super(message);
    this.fields = fields;
    this.code = code;
  }
}

export async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, {
      method,
      credentials: "include",
      headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("You seem to be offline. Check your connection and try again.");
  }
  if (r.status === 401) {
    handleUnauthenticated();
    throw new ApiError("Your session has expired. Please log in again.");
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const fallback = r.status === 429 ? "Too many attempts. Please wait a few minutes." : "Something went wrong. Please try again.";
    throw new ApiError(j?.error || fallback, j?.fields, j?.code);
  }
  return j as T;
}

export const getSettingsProfile = () => call<SettingsProfile>("/api/v1/profile");
export const patchSettingsProfile = (patch: ProfilePatch) => call<SettingsProfile>("/api/v1/profile", "PATCH", patch);

// The member's answers (shown in Financial health, components/maal/health/details)
export type SectionKey = ProfileSection;
export type YesNo = boolean | null;
export type FinancialProfile = {
  sections: SectionKey[];
  values: {
    dependants: { date_of_birth: string | null; has_partner: YesNo; has_dependants: YesNo; count: number | null; ages: number[] };
    income_tax: {
      employment_status: string | null; partner_employment_status: string | null; annual_income: number | null;
      partner_annual_income: number | null; tax_residency: string | null; has_hecs: YesNo; hecs_balance: number | null;
    };
    cash_spending: { cash_estimate: number | null; monthly_expenses: number | null };
    super_savings: { super_balance: number | null; sg_rate: number | null; salary_sacrifice: number | null; personal_contributions: number | null; fhss: YesNo; smsf: YesNo };
    risk: { label: string | null };
    debt_credit: { housing: string | null; home_value: number | null; home_loan: number | null; credit_card: YesNo; bnpl: YesNo; car_loan: YesNo; debt_estimate: number | null };
    insurance: Record<"life_cover" | "income_protection" | "tpd" | "private_hospital" | "home_contents", YesNo>;
    estate: Record<"will" | "bdbn" | "epoa" | "enduring_guardian", YesNo>;
  };
  /** Figures HelloMaal already has from accounts, transactions, the budget or the will. */
  known: Record<string, KnownFigure | undefined>;
  /** Questions still open in each section. */
  missing: Record<SectionKey, string[]>;
  missingCount: number;
  /** How many of them show under each part of the score, and under About you. */
  openByPart: Record<"savings" | "debt" | "super" | "wealth" | "protection" | "about", number>;
  done: Record<SectionKey, boolean>;
  completedCount: number;
  total: number;
  partner: { name: string } | null;
};
export const getFinancialProfile = () => call<FinancialProfile>("/api/v1/financial-profile", "GET");
export const saveFinancialSection = (section: SectionKey, body: Record<string, unknown>) =>
  call<FinancialProfile>(`/api/v1/financial-profile/${section}`, "PUT", body);

// Security
export const changePassword = (current: string, password: string, confirm: string) =>
  call<{ ok: true }>("/api/v1/security/password", "POST", { current, password, confirm });
/** Emails a link that sets a first password (accounts that only used emailed codes). */
export const emailPasswordLink = () => call<{ ok: true; sentTo: string }>("/api/v1/security/password/setup", "POST", {});
export const DELETE_CONFIRMATION = "DELETE MY ACCOUNT";
/** `appStoreAcknowledged`: they were shown that Apple keeps charging until they cancel with Apple. */
export async function deleteAccount(confirmation: string, appStoreAcknowledged = false) {
  const result = await call<{ ok: true }>("/api/account/delete", "POST", { confirmation, appStoreAcknowledged });
  clearLocalSession();
  return result;
}

// Same phrase as Delete account (lib/data-reset.js); case does not matter.
export const RESET_CONFIRMATION = DELETE_CONFIRMATION;
/** Settings › Reset all my data (POST /api/account/reset): login and membership stay. */
/** Set just before the reload that follows a reset, so the first set-up step can confirm it. */
export const DATA_RESET_KEY = "hm-data-reset";
export const resetAllData = (confirmation: string) => call<{ ok: true }>("/api/account/reset", "POST", { confirmation });

// Membership (Figma pages 20 + 33). Server: routes/billing.js.
export type MembershipSummary = {
  paid: boolean; plan: string | null; legacy: boolean; memberSince: string | null; renewsOn: string | null;
  endsOn: string | null; paymentMethod: string | null; pastDue: boolean; hasBilling: boolean;
  /** What the subscription costs, e.g. "$14.99", and how often ("month" | "year"). */
  price?: string | null; interval?: string | null;
  /** The day a past membership ended; null for someone who has never paid. */
  endedOn?: string | null;
  /** The billing they can move to at the next renewal, and one already waiting for it. */
  switchTo?: BillingInterval | null; switchingTo?: BillingInterval | null;
  /** Who takes the payments: "apple" for a membership bought in the iPhone app. */
  managedBy?: "stripe" | "apple" | null;
};
/** Apple's own page for changing or cancelling a subscription. */
export const APPLE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
export type BillingInterval = "month" | "year";
export const getMembership = () => call<MembershipSummary>("/billing/membership");
export const CANCEL_REASONS: { value: string; label: string }[] = [
  { value: "too_expensive", label: "Too expensive" },
  { value: "not_using", label: "Not using it enough" },
  { value: "missing_features", label: "Missing features" },
  { value: "switching", label: "Switching apps" },
  { value: "hardship", label: "Financial hardship" },
  { value: "other", label: "Other" },
];
export const cancelMembership = (reason: string | null, details: string) =>
  call<{ ok: true; outcome: "cancel_scheduled" | "downgraded" }>("/billing/cancel", "POST", { reason, details });
export const reactivateMembership = () => call<{ ok: true }>("/billing/reactivate", "POST", {});
export const switchMembership = (interval: BillingInterval) => call<{ ok: true }>("/billing/switch", "POST", { interval });
export const openBillingPortal = () => call<{ url: string }>("/billing/portal", "POST", {});

/** "1994-03-14" → "14/03/1994" and back (DD/MM/YYYY as typed in Australia). */
export function isoToAu(iso: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
export function auToIso(au: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(au.trim());
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}
/** Typing helper: digits only, slashes added after DD and MM. */
export function maskAuDate(raw: string) {
  const d = raw.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}
export function formatAddress(a: AuAddress | null) {
  if (!a || !a.line1) return "";
  return `${a.line1}, ${a.suburb} ${a.state} ${a.postcode}`.replace(/\s+/g, " ").trim();
}
export const money = (n: number | null | undefined) =>
  n === null || n === undefined ? "" : "$" + Math.round(n).toLocaleString("en-AU");
export const digits = (s: string) => s.replace(/[^\d]/g, "").slice(0, 10);
