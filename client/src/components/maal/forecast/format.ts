// Display helpers for the Forecast pages (no arithmetic beyond formatting).
import type { ForecastEvent, ForecastSettings, Scenario } from "./api";

export { aud, audCompact } from "@/components/maal/home/format";

export function signedAud(n: number) {
  const v = Math.round(Number.isFinite(n) ? n : 0);
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-AU")}`;
}

export function pct(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "";
  return `${n > 0 ? "+" : ""}${n.toLocaleString("en-AU", { maximumFractionDigits: 1 })}%`;
}

export const EVENT_LABELS: Record<ForecastEvent["type"], string> = {
  buy_home: "Buy a home",
  sell_home: "Sell home",
  have_kid: "Have a child",
  education_savings: "Education savings",
  windfall: "Windfall",
  additional_income: "Additional income",
  equity: "Equity",
  custom: "Custom event",
};

const SETTING_LABELS: Partial<Record<keyof ForecastSettings, string>> = {
  annualIncome: "Annual income", incomeGrowthPct: "Income growth", additionalIncome: "Additional income",
  monthlyExpenses: "Monthly expenses", retirementAge: "Retirement age", lifestyle: "Retirement lifestyle",
  retirementSpendMonthly: "Retirement spending", voluntaryConcessional: "Concessional contributions",
  lifeExpectancy: "Planning age", legacy: "Leave a legacy", legacyAmount: "Legacy amount", retire: "Retirement",
  partner: "Forecast with partner", partnerIncome: "Partner income", dependants: "Dependants", dateOfBirth: "Date of birth", state: "State",
};

export type Change = { key: string; label: string; detail: string; kind: "new" | "changed" | "removed" };

/** Differences between the saved scenario and the draft, for "Review changes". */
export function diffScenario(saved: Scenario, settings: ForecastSettings, events: ForecastEvent[]): Change[] {
  const out: Change[] = [];
  for (const [k, label] of Object.entries(SETTING_LABELS) as [keyof ForecastSettings, string][]) {
    const a = saved.settings[k], b = settings[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push({ key: `s:${k}`, label, detail: formatSetting(k, b), kind: "changed" });
  }
  const before = new Map(saved.events.map((e) => [e.id, e]));
  for (const e of events) {
    const old = before.get(e.id);
    if (!old) out.push({ key: `e:${e.id}`, label: e.title || EVENT_LABELS[e.type], detail: eventDetail(e), kind: "new" });
    else if (JSON.stringify(old) !== JSON.stringify(e)) out.push({ key: `e:${e.id}`, label: e.title || EVENT_LABELS[e.type], detail: e.enabled ? eventDetail(e) : "Turned off", kind: "changed" });
    before.delete(e.id);
  }
  for (const e of before.values()) out.push({ key: `e:${e.id}`, label: e.title || EVENT_LABELS[e.type], detail: "Removed", kind: "removed" });
  return out;
}

function formatSetting(k: keyof ForecastSettings, v: unknown): string {
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (v == null) return "Not set";
  if (k === "incomeGrowthPct") return `${v}% a year`;
  if (k === "retirementAge" || k === "lifeExpectancy" || k === "dependants") return String(v);
  if (typeof v === "number") return `$${Math.round(v).toLocaleString("en-AU")}`;
  return String(v);
}

export function eventDetail(e: ForecastEvent): string {
  const money = (k: string) => `$${Math.round(Number(e[k]) || 0).toLocaleString("en-AU")}`;
  switch (e.type) {
    case "buy_home": return `${money("price")} in ${e.year}`;
    case "sell_home": return e.price ? `${money("price")} in ${e.year}` : `In ${e.year}`;
    case "have_kid": return `${money("monthlyCost")} a month from ${e.year}`;
    case "additional_income": return `${money("amount")} a year from ${e.year}`;
    default: return `${money("amount")} in ${e.year}`;
  }
}

export function newEventId() {
  return `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
