// Invest API client (redesign session 3). Endpoints live in routes/invest.js;
// every figure is computed server-side (lib/invest-returns.js, tested).

export type Range = "1W" | "1M" | "3M" | "6M" | "YTD" | "1Y" | "ALL";
export const RANGES: Range[] = ["1W", "1M", "3M", "6M", "YTD", "1Y", "ALL"];

export type HoldingMetrics = {
  avg_volume: number | null;
  market_cap: number | null;
  pe: number | null;
  week52_change_pct: number | null;
  currency?: string;
};

export type Holding = {
  id: string;
  symbol: string | null;
  name: string;
  kind: "stock" | "etf" | "managed_fund" | "crypto" | "other";
  manual: boolean;
  /** Added through Add holding: can be edited or removed on Holdings. */
  editable: boolean;
  account_key: string;
  account_name: string;
  institution: string | null;
  currency: string;
  units: number;
  price: number | null;
  value: number;
  live: boolean;
  cost_basis: number | null;
  avg_cost: number | null;
  return_amount: number | null;
  return_pct: number | null;
  day_change_pct: number | null;
  day_change: number | null;
  /** Per-unit move today in AUD (public data). */
  day_price_change: number | null;
  allocation_pct: number;
  purchase_date: string | null;
  updated_at: string | null;
  metrics: HoldingMetrics | null;
};

export type SlimHolding = Pick<Holding, "id" | "symbol" | "name" | "kind" | "value" | "units" | "price" | "day_change_pct" | "day_change" | "day_price_change" | "return_pct" | "account_name" | "institution">;

export type Account = {
  key: string;
  name: string;
  institution: string | null;
  manual: boolean;
  value: number;
  holdings: number;
  updated_at: string | null;
  return_pct: number | null;
};

export type Overview = {
  as_of: string;
  range: Range;
  market: { exchange: string; open: boolean; label: string };
  us_market?: { exchange: string; open: boolean; label: string };
  connected: boolean;
  accounts: Account[];
  total: number;
  stored_total: number;
  live: boolean;
  series: { date: string; value: number }[];
  /** Growth over the range, without holdings added or removed in it. */
  change: { amount: number; pct: number | null; holdings_changed: boolean };
  /** Value against money put in, over the range (paidIn() in lib/invest-returns.js). */
  paid_in: {
    base: { date: string; value: number }[];
    value: { date: string; value: number }[];
    amount: number;
    growth: number;
    pct: number | null;
    /** All time only: holdings left out, with no cost price or kept out of net worth. */
    missing: number;
  } | null;
  holdings: SlimHolding[];
  top_movers: SlimHolding[];
  largest: SlimHolding[];
  allocation: { key: string; label: string; value: number; pct: number; return_pct: number | null }[];
  risk: { profile: string; label: string | null; summary: string | null; taken_at: string | null } | null;
};

export type HoldingsList = {
  as_of: string;
  accounts: Pick<Account, "key" | "name" | "institution" | "manual">[];
  manual_accounts: string[];
  holdings: Holding[];
};

export type BenchmarkSeries = { key: string; label: string; tracks: string | null; change_pct: number | null; points: { date: string; pct: number }[] };
export type Benchmarks = { range: Range; start: string; series: BenchmarkSeries[] };

export type SymbolResult = { symbol: string; name: string; kind: Holding["kind"]; exchange: string };

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { credentials: "include", signal });
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.json() as Promise<T>;
}

export const fetchOverview = (range: Range, live: boolean, signal?: AbortSignal) =>
  getJson<Overview>(`/api/v1/invest/overview?range=${range}${live ? "&live=1" : ""}`, signal);
export const fetchHoldings = (live: boolean, signal?: AbortSignal) =>
  getJson<HoldingsList>(`/api/v1/invest/holdings${live ? "?live=1" : ""}`, signal);
export const fetchBenchmarks = (range: Range, signal?: AbortSignal) =>
  getJson<Benchmarks>(`/api/v1/invest/benchmarks?range=${range}`, signal);
export const searchSymbols = (q: string, signal?: AbortSignal) =>
  getJson<SymbolResult[]>(`/api/v1/invest/symbols?q=${encodeURIComponent(q)}`, signal);

export type NewHolding = {
  symbol: string; name: string; kind: Holding["kind"]; exchange?: string;
  units: number; unit_cost: number | null; purchase_date: string | null; account_name: string;
};

export async function addHolding(body: NewHolding): Promise<{ id: string; symbol: string; value: number }> {
  const r = await fetch("/api/v1/invest/holdings", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.error || "Could not add this holding.") as Error & { fields?: Record<string, string> };
    err.fields = data.fields;
    throw err;
  }
  return data;
}

export type HoldingEdit = { units: number; unit_cost: number | null; purchase_date: string | null; account_name: string };

export async function updateHolding(id: string, body: HoldingEdit): Promise<{ id: string; symbol: string; value: number }> {
  const r = await fetch(`/api/v1/invest/holdings/${encodeURIComponent(id)}`, {
    method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.error || "Could not save this holding.") as Error & { fields?: Record<string, string> };
    err.fields = data.fields;
    throw err;
  }
  return data;
}

export async function removeHolding(id: string): Promise<void> {
  const r = await fetch(`/api/v1/invest/holdings/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
  if (!r.ok) throw new Error("Could not remove this holding.");
}

// ---- Per-viewer preferences (localStorage, wrapped: storage can throw) ----
export function readPref(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
export function writePref(key: string, value: boolean) {
  try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* ignore */ }
}
export const PREF_LIVE = "maal.invest.liveEstimate";
export const PREF_PRO = "maal.invest.proView";
