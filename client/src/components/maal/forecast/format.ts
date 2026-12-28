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
  sell_home: "Sell a property",
  have_kid: "Have a child",
  education_savings: "Education costs",
  windfall: "Windfall",
  additional_income: "Additional income",
  pay_down_debt: "Pay down debt",
  equity: "Employee shares",
  custom: "Custom event",
};

export const LIFESTYLE_NAMES = { frugal: "Frugal lifestyle", same: "Same as today", reasonable: "Comfortable lifestyle", lavish: "Lavish lifestyle", custom: "Custom lifestyle" } as const;

const SETTING_LABELS: Partial<Record<keyof ForecastSettings, string>> = {
  annualIncome: "Annual income", incomeGrowthPct: "Income growth", additionalIncome: "Additional income",
  monthlyExpenses: "Expenses", retirementAge: "Retirement age", lifestyle: "Retirement lifestyle",
  retirementSpendMonthly: "Retirement spending", voluntaryConcessional: "Salary sacrifice", nonConcessional: "Personal contributions",
  lifeExpectancy: "Planning age", legacy: "Leave a legacy", legacyAmount: "Net worth target", retire: "Retirement",
  partner: "Relationship status", dependants: "Dependants", dateOfBirth: "Birth date", state: "Location", postcode: "Postcode",
  portfolioGrowthPct: "Portfolio growth", inflationPct: "Inflation", realDollars: "Show in today's dollars", privateHospitalCover: "Private hospital cover",
};

export type Change = { key: string; label: string; before?: string; after: string; kind: "new" | "changed" | "removed" };

/** Differences between the saved scenario and the draft, for "Review changes". */
export function diffScenario(saved: Scenario, settings: ForecastSettings, events: ForecastEvent[]): Change[] {
  const out: Change[] = [];
  for (const [k, label] of Object.entries(SETTING_LABELS) as [keyof ForecastSettings, string][]) {
    const a = saved.settings[k], b = settings[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push({ key: `s:${k}`, label, before: formatSetting(k, a), after: formatSetting(k, b), kind: "changed" });
  }
  const datesBefore = (saved.settings.dependantsDob ?? []).filter(Boolean), datesNow = (settings.dependantsDob ?? []).filter(Boolean);
  if (JSON.stringify(datesBefore) !== JSON.stringify(datesNow) && !out.some((c) => c.key === "s:dependants")) {
    out.push({ key: "s:dependantsDob", label: "Dependants’ dates of birth", before: `${datesBefore.length} added`, after: `${datesNow.length} added`, kind: "changed" });
  }
  const before = new Map(saved.events.map((e) => [e.id, e]));
  for (const e of events) {
    const old = before.get(e.id);
    const label = e.title || EVENT_LABELS[e.type];
    if (!old) out.push({ key: `e:${e.id}`, label, after: eventDetail(e), kind: "new" });
    else if (JSON.stringify(old) !== JSON.stringify(e)) {
      out.push({ key: `e:${e.id}`, label, before: old.enabled ? eventDetail(old) : "Off", after: e.enabled ? eventDetail(e) : "Off", kind: "changed" });
    }
    before.delete(e.id);
  }
  for (const e of before.values()) out.push({ key: `e:${e.id}`, label: e.title || EVENT_LABELS[e.type], after: "Removed", kind: "removed" });
  return out;
}

const money = (v: unknown) => `$${Math.round(Number(v) || 0).toLocaleString("en-AU")}`;

export function formatSetting(k: keyof ForecastSettings, v: unknown): string {
  if (k === "partner") return v ? "Partnered" : "Single";
  if (k === "privateHospitalCover") return v ? "Yes" : "No";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (v == null || v === "") return k === "portfolioGrowthPct" || k === "inflationPct" ? "Default" : "Not set";
  if (k === "incomeGrowthPct" || k === "portfolioGrowthPct" || k === "inflationPct") return `${v}% a year`;
  if (k === "monthlyExpenses" || k === "retirementSpendMonthly") return `${money(v)} a month`;
  if (k === "lifestyle") return LIFESTYLE_NAMES[v as keyof typeof LIFESTYLE_NAMES] ?? String(v);
  if (k === "dateOfBirth") return dmy(String(v));
  if (k === "retirementAge" || k === "lifeExpectancy" || k === "dependants") return String(v);
  if (typeof v === "number") return money(v);
  return String(v);
}

export function dmy(iso: string | null | undefined) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "Not set";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

const FREQ: Record<string, string> = { weekly: "a week", fortnightly: "a fortnight", monthly: "a month", yearly: "a year" };

export function eventDetail(e: ForecastEvent): string {
  const m = (k: string) => money(e[k]);
  switch (e.type) {
    case "buy_home": return `${m("price")} in ${e.year}`;
    case "sell_home": return e.price ? `${m("price")} in ${e.year}` : `In ${e.year}`;
    case "have_kid": return `${Number(e.costPerYear) > 0 ? `${m("costPerYear")} a year` : `${m("monthlyCost")} a month`} from ${e.year}`;
    case "education_savings":
      if (e.mode === "school") return `${m("feesPerYear")} a year, ${e.year} to ${e.endYear}`;
      if (e.mode === "university") return e.payUpfront ? `${m("feesPerYear")} a year from ${e.year}` : `HECS-HELP from ${e.year}`;
      return `${m("amount")} in ${e.year}`;
    case "additional_income":
      if (e.frequency === "one_off") return `${m("amount")} in ${e.year}`;
      return `${m("amount")} ${FREQ[String(e.frequency || "yearly")] ?? "a year"} from ${e.year}`;
    case "pay_down_debt": return `${m("extraMonthly")} extra a month from ${e.year}`;
    case "equity": return Array.isArray(e.grants) ? `Sell ${Number(e.sharesToSell || 0).toLocaleString("en-AU")} shares in ${e.year}` : `${m("amount")} in ${e.year}`;
    case "custom": return e.frequency && e.frequency !== "one_off" ? `${m("amount")} ${FREQ[String(e.frequency)] ?? "a year"} from ${e.year}` : `${m("amount")} in ${e.year}`;
    default: return `${m("amount")} in ${e.year}`;
  }
}

export function newEventId() {
  return `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Age in whole years on `asOf` (both YYYY-MM-DD), counting the birthday. */
export function ageOn(dob: string | null, asOf: string) {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [by, bm, bd] = dob.split("-").map(Number);
  const [y, m, d] = asOf.split("-").map(Number);
  let a = y - by;
  if (m < bm || (m === bm && d < bd)) a--;
  return a;
}
