// lib/snapshots.ts
// Daily net-worth history, as GET /api/v1/home sends it.

export type Snapshot = {
  date: string;
  netWorth: number;
  assets: number;
  super: number;
  investments: number;
  debts: number;
  cash: number;
  change?: { material: boolean; net_change: number; summary: string | null; contributors: Array<{ category: string; impact: number }> } | null;
  investmentPerformance?: { return_pct: number | null; investment_gain: number | null; net_contributions: number };
  cashForecast?: { accounts: Array<{ opening_balance: number; closing_balance: number }> };
  cashRisks?: { status: string; shortfalls: Array<{ date: string; amount_needed: number; label: string }>; upcoming_obligations: Array<{ merchant: string; date: string; amount: number }> };
};

// Map a snapshot to the value for a given KPI tile kind. Mirrors the tile's
// current-value formula so the sparkline ends at the displayed number.
export function snapshotValue(s: Snapshot, kind: string): number {
  switch (kind) {
    case "kpi_net_worth": return s.netWorth;
    case "kpi_investments": return s.investments + s.super;
    case "kpi_cash": return s.cash;
    case "kpi_debts": return s.debts;
    default: return 0;
  }
}

export function snapshotLabel(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
}
