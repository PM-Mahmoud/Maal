// Client for the Equity endpoints (routes/equity.js, redesign session 3):
//   GET    /api/v1/equity                       companies + computed views
//   POST   /api/v1/equity/companies             add a company
//   PATCH  /api/v1/equity/companies/:id         edit market value, share price, employment
//   DELETE /api/v1/equity/companies/:id
//   POST   /api/v1/equity/companies/:id/grants  add a grant
//   PATCH  /api/v1/equity/grants/:id            edit a grant / show in net worth
//   DELETE /api/v1/equity/grants/:id
// All maths happen on the server (lib/equity.js, tested). This file only fetches.
import { handleUnauthenticated } from "@/integrations/api";

export type GrantType = "option" | "right" | "share";
export type CompanyType = "listed" | "private";
export type TaxTreatment = "deferred" | "upfront" | "startup";
export type Frequency = "monthly" | "quarterly" | "yearly";
export type Employment = "employed" | "left";

export type GrantView = {
  quantity: number; vested: number; unvested: number; exercised: number;
  vestedValue: number; unvestedValue: number; value: number;
  nextVestDate: string | null; finalVestDate: string | null;
  schedule: { title: string; detail: string };
  deferralDeadline: string | null;
};

export type Grant = {
  id: string;
  company_id: string;
  grant_type: GrantType;
  grant_ref: string;
  quantity: number | string;
  grant_date: string;
  exercise_price: number | string;
  exercised: number | string;
  tax_treatment: TaxTreatment;
  has_schedule: boolean;
  vesting_start: string | null;
  vesting_months: number | null;
  cliff_months: number | null;
  vesting_frequency: Frequency | null;
  show_in_net_worth: boolean;
  view: GrantView;
};

export type SchedulePoint = {
  month: string; vested: number; total: number; vestedValue: number;
  monthUnits: number; monthValue: number;
  events: { grantId: string; grantRef: string; units: number; value: number }[];
};

export type Company = {
  id: string;
  name: string;
  company_type: CompanyType;
  market_value: number | string;
  latest_share_price: number | string;
  employment_status: Employment;
  grants: Grant[];
  summary: { netGrantValue: number; vestedValue: number; unvestedValue: number; vestedUnits: number; unvestedUnits: number; totalUnits: number };
  schedule: SchedulePoint[];
  exercise: { units: number; cost: number; tax: number; total: number; discount: number; incomeUsed: number };
};

export type EquityData = {
  asOf: string;
  companies: Company[];
  netWorth: { total: number; accounts: { id: string; label: string; value: number }[] };
};

export type CompanyInput = { name: string; company_type: CompanyType; market_value: number; latest_share_price: number; employment_status?: Employment };
export type GrantInput = {
  grant_type: GrantType; grant_ref: string; quantity: number; grant_date: string; exercise_price: number;
  tax_treatment: TaxTreatment; has_schedule: boolean;
  vesting_start?: string; vesting_months?: number; cliff_months?: number; vesting_frequency?: Frequency;
  exercised?: number; show_in_net_worth?: boolean;
};

async function json<T>(r: Response, fallback: string): Promise<T> {
  if (r.status === 401) handleUnauthenticated();
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error((body && body.error) || fallback);
  return body as T;
}

const opts = (method: string, body?: unknown): RequestInit => ({
  method,
  credentials: "include",
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function getEquity(): Promise<EquityData> {
  const j = await json<EquityData>(await fetch("/api/v1/equity", { credentials: "include" }), "Couldn't load your equity.");
  return { asOf: j?.asOf ?? "", companies: Array.isArray(j?.companies) ? j.companies : [], netWorth: j?.netWorth ?? { total: 0, accounts: [] } };
}

export async function createCompany(input: CompanyInput) {
  return (await json<{ company: { id: string } }>(await fetch("/api/v1/equity/companies", opts("POST", input)), "Couldn't add this company.")).company;
}

export async function updateCompany(id: string, patch: Partial<CompanyInput>) {
  await json(await fetch(`/api/v1/equity/companies/${encodeURIComponent(id)}`, opts("PATCH", patch)), "Couldn't update this company.");
}

export async function deleteCompany(id: string) {
  await json(await fetch(`/api/v1/equity/companies/${encodeURIComponent(id)}`, opts("DELETE")), "Couldn't remove this company.");
}

export async function createGrant(companyId: string, input: GrantInput) {
  await json(await fetch(`/api/v1/equity/companies/${encodeURIComponent(companyId)}/grants`, opts("POST", input)), "Couldn't add this grant.");
}

export async function updateGrant(id: string, patch: Partial<GrantInput>) {
  await json(await fetch(`/api/v1/equity/grants/${encodeURIComponent(id)}`, opts("PATCH", patch)), "Couldn't update this grant.");
}

export async function deleteGrant(id: string) {
  await json(await fetch(`/api/v1/equity/grants/${encodeURIComponent(id)}`, opts("DELETE")), "Couldn't remove this grant.");
}
