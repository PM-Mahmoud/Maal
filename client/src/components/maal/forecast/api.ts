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
  nonConcessional: number;
  portfolioGrowthPct: number | null;
  inflationPct: number | null;
  realDollars: boolean;
  privateHospitalCover: boolean;
  dependantsDob: string[];
};

export type EventType = "buy_home" | "sell_home" | "have_kid" | "education_savings" | "windfall" | "additional_income" | "pay_down_debt" | "equity" | "custom";

export type Grant = { type: "rsu" | "options"; number: number | string; grantDate: string | null; vesting: "yearly3" | "yearly4" | "quarterly4" | "all" };

export type ForecastEvent = {
  id: string;
  type: EventType;
  title: string;
  enabled: boolean;
  year: number;
  include?: string[];
  grants?: Grant[];
  [field: string]: string | number | boolean | null | undefined | string[] | Grant[];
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
export type Liability = { key: string; label: string; kind: string; balance: number; interestRate: number | null; minMonthly: number | null };

export type Setup = {
  asOf: string;
  defaults: ForecastSettings;
  accounts: AccountGroup[];
  liabilities: Liability[];
  lifestyle: { single: LifestyleOptions; couple: LifestyleOptions };
  lifeExpectancy: { male: number; female: number; source: string; default: number };
  rules: { sgRate: number; concessionalCap: number; nonConcessionalCap: number; preservationAge: number; agePensionAge: number; fy: string; hecsIndexation: number | null };
  assumptions: { inflation: number; nominalReturns: Record<string, number>; monteCarloRuns: number };
  childCostPerYear: number;
  stampDutyOffices: Record<string, string>;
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
  /** Super in the tax-free retirement phase (pension); the rest is accumulation. */
  superRetirementPhase: number;
  cashflow: { income: number; agePension: number; expenses: number; net: number; superContributions: number; drawdown: number; tax: number };
};

export type Milestone = { key: string; age: number; year: number; label: string; detail: string; netWorth: number };

export type PaydownDebt = { key: string; label: string; kind: string; rank: number; paidOffYear: number | null };

/** Engine notes per event id, for the event forms (stamp duty, sale, debt plan, shares). */
export type EventDetail = {
  type: EventType;
  /** Finished before today, so the forecast no longer counts it. */
  past?: boolean;
  // buy_home
  deposit?: number; stampDuty?: number; stampDutyEstimated?: boolean; stampDutyRelief?: number | null; firstHomeText?: string | null;
  office?: string | null; state?: string | null; upfront?: number; loanAmount?: number; monthlyRepayment?: number; lmiLikely?: boolean;
  // sell_home
  year?: number; salePrice?: number; sellingCosts?: number; loanRepaid?: number; capitalGain?: number; proceeds?: number;
  // pay_down_debt
  strategy?: "avalanche" | "snowball"; debts?: PaydownDebt[]; debtFreeYear?: number | null; minimumsDebtFreeYear?: number | null;
  interestSaved?: number; sameOrderBothStrategies?: boolean;
  // buy_home the money can't cover; sell_home with nothing to sell
  shortfall?: number; notSold?: boolean;
  // equity
  sold?: number; vested?: number; exerciseCost?: number; gain?: number;
};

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
  eventDetails: Record<string, EventDetail>;
  assumptions: { inflation: number; nominalReturns: Record<string, number>; sgRate: number; concessionalCap: number; nonConcessionalCap: number; preservationAge: number; agePensionAge: number; monteCarloRuns: number };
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

export async function updateScenario(id: string, body: { name?: string; settings?: ForecastSettings; events?: ForecastEvent[]; isPrimary?: true }): Promise<{ scenario: Scenario; projection: Projection }> {
  return json(await fetch(`/api/v1/forecast/scenarios/${encodeURIComponent(id)}`, opts("PUT", body)), "Couldn't save this scenario.");
}

export async function deleteScenario(id: string): Promise<void> {
  await json(await fetch(`/api/v1/forecast/scenarios/${encodeURIComponent(id)}`, opts("DELETE")), "Couldn't delete this scenario.");
}

export async function aiSummary(settings: ForecastSettings, events: ForecastEvent[]): Promise<{ text: string; source: "engine" | "ai" }> {
  return json(await fetch("/api/v1/forecast/summary", opts("POST", { settings, events })), "Couldn't summarise your forecast.");
}
