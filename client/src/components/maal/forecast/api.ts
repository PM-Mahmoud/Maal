// Forecast API client (routes/forecast.js). Every figure shown on the Forecast
// pages comes from these responses; the client never projects on its own.
import { usageLimitError } from "@/lib/usage-limit.mjs";

export type Lifestyle = "frugal" | "reasonable" | "same" | "lavish" | "custom";

export type ForecastSettings = {
  dateOfBirth: string | null;
  state: string | null;
  postcode: string | null;
  dependants: number;
  partner: boolean;
  partnerIncome: number;
  annualIncome: number;
  incomeGrowthPct: number;
  additionalIncome: number;
  monthlyExpenses: number;
  lifestyle: Lifestyle;
  retirementSpendMonthly: number | null;
  retire: boolean;
  retirementAge: number;
  voluntaryConcessional: number;
  lifeExpectancy: number;
  legacy: boolean;
  legacyAmount: number;
};

export type EventType = "buy_home" | "sell_home" | "have_kid" | "education_savings" | "windfall" | "additional_income" | "equity" | "custom";

export type ForecastEvent = {
  id: string;
  type: EventType;
  title: string;
  enabled: boolean;
  year: number;
  [field: string]: string | number | boolean | null | undefined;
};

export type Scenario = {
  id: string;
  name: string;
  settings: ForecastSettings;
  events: ForecastEvent[];
  isPrimary: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type LifestyleOptions = { frugal: number; reasonable: number; same: number; lavish: number };

export type AccountGroup = { institution: string; accounts: { label: string; kind: string; balance: number }[] };
export type Liability = { label: string; kind: string; balance: number; interestRate: number | null };

export type Setup = {
  asOf: string;
  defaults: ForecastSettings;
  accounts: AccountGroup[];
  liabilities: Liability[];
  lifestyle: { single: LifestyleOptions; couple: LifestyleOptions };
  lifeExpectancy: { male: number; female: number; source: string; default: number };
  rules: { sgRate: number; concessionalCap: number; nonConcessionalCap: number; preservationAge: number; agePensionAge: number; fy: string };
  stateRevenueOffices: Record<string, string>;
};

export type Buckets = { cash: number; investments: number; super: number; property: number; other: number };
export type DebtBuckets = { mortgage: number; loans: number; creditCards: number; hecs: number; other: number };

export type Row = {
  t: number;
  age: number;
  year: number;
  phase: "today" | "working" | "retired";
  assets: Buckets;
  liabilities: DebtBuckets;
  assetsTotal: number;
  liabilitiesTotal: number;
  netWorth: number;
  liquid: number;
  cashflow: { income: number; agePension: number; expenses: number; net: number; superContributions: number; drawdown: number; tax: number };
};

export type Milestone = { key: string; age: number; year: number; label: string; detail: string; netWorth: number };

export type Suggestion = { id: string; text: string; patch: Record<string, number>; impact: number };

export type Projection = {
  summaryText: string;
  asOf: string;
  fy: string;
  realDollars: boolean;
  rows: Row[];
  current: { netWorth: number };
  future: { age: number; netWorth: number; change: number; changePct: number | null };
  milestones: Milestone[];
  success: { probability: number; runs: number; seed: number; band: { age: number; p10: number; p50: number; p90: number }[] } | null;
  summary: {
    age: number; retirementAge: number | null; lifeExpectancy: number; netWorthAtRetirement: number | null;
    peakNetWorth: number; peakAge: number; depletionAge: number | null; agePensionStartAge: number | null;
    agePensionFortnightly: number | null; retirementSpendMonthly: number; legacy: number; successProbability: number | null;
  };
  suggestions: Suggestion[];
  lifestyle: LifestyleOptions;
  assumptions: { inflation: number; nominalReturns: Record<string, number>; sgRate: number; concessionalCap: number; preservationAge: number; agePensionAge: number };
  warnings: string[];
};

export class ForecastFieldError extends Error {
  fields: unknown;
  constructor(message: string, fields: unknown) { super(message); this.fields = fields; }
}

async function json<T>(r: Response, fallback: string): Promise<T> {
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const limited = usageLimitError(r.status, body);
    if (limited) throw limited;
    if (r.status === 400 && body?.fields) throw new ForecastFieldError(body.error || fallback, body.fields);
    throw new Error(body?.error || fallback);
  }
  return body as T;
}

const opts = (method: string, body?: unknown): RequestInit => ({
  method, credentials: "include",
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function getForecast(): Promise<{ scenarios: Scenario[]; setup: Setup }> {
  return json(await fetch("/api/v1/forecast", opts("GET")), "Couldn't load your forecast.");
}

export async function previewProjection(settings: ForecastSettings, events: ForecastEvent[], signal?: AbortSignal): Promise<Projection> {
  return json(await fetch("/api/v1/forecast/project", { ...opts("POST", { settings, events }), signal }), "Couldn't calculate your forecast.");
}

export async function getScenario(id: string): Promise<{ scenario: Scenario; projection: Projection }> {
  return json(await fetch(`/api/v1/forecast/scenarios/${encodeURIComponent(id)}`, opts("GET")), "Couldn't load this scenario.");
}

export async function createScenario(body: { name?: string; settings: ForecastSettings; events: ForecastEvent[] }): Promise<{ scenario: Scenario; projection: Projection }> {
  return json(await fetch("/api/v1/forecast/scenarios", opts("POST", body)), "Couldn't save this scenario.");
}

export async function updateScenario(id: string, body: { name?: string; settings?: ForecastSettings; events?: ForecastEvent[] }): Promise<{ scenario: Scenario; projection: Projection }> {
  return json(await fetch(`/api/v1/forecast/scenarios/${encodeURIComponent(id)}`, opts("PUT", body)), "Couldn't save this scenario.");
}

export async function deleteScenario(id: string): Promise<void> {
  await json(await fetch(`/api/v1/forecast/scenarios/${encodeURIComponent(id)}`, opts("DELETE")), "Couldn't delete this scenario.");
}

export async function aiSummary(settings: ForecastSettings, events: ForecastEvent[]): Promise<{ text: string; source: "engine" | "ai" }> {
  return json(await fetch("/api/v1/forecast/summary", opts("POST", { settings, events })), "Couldn't summarise your forecast.");
}
