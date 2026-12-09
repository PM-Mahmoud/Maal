// Data layer for ConnectAccountsFlow: manual accounts only.
//   POST /api/v1/<table>  → manual accounts (user-scoped server-side)

export interface LinkedAccountSummary {
  id: string | number;
  institution_name: string;
  institution_type?: string | null;
  account_reference?: string | null;
}

// ---------- Manual accounts ----------

export type ManualKind = "bank" | "cash" | "super" | "property" | "vehicle" | "valuables" | "debt" | "other";
export type BankAccountType = "transaction" | "savings" | "credit_card";

export interface ManualInput {
  kind: ManualKind;
  accountType: BankAccountType;
  name: string;
  amount: string;
  startDate: string;
  includeInNetWorth: boolean;
}

/** Whole dollars (the asset tables store BIGINT dollars). Strips $ and commas. */
export function parseDollars(raw: string): number {
  const n = Number(String(raw).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.abs(n));
}

export function manualPayload(input: ManualInput): { table: string; body: Record<string, unknown> } {
  const label = input.name.trim().slice(0, 120);
  const amount = parseDollars(input.amount);
  const preferences = { start_date: input.startDate || null, include_in_net_worth: input.includeInNetWorth };
  switch (input.kind) {
    case "bank":
      return input.accountType === "credit_card"
        ? { table: "debts", body: { ...preferences, label: label || "Credit card", kind: "credit_card", balance: amount } }
        : { table: "cash_accounts", body: { ...preferences, label: label || "Bank account", account_type: input.accountType, balance: amount, source: "manual" } };
    case "cash":
      return { table: "cash_accounts", body: { ...preferences, label: label || "Cash", account_type: "cash", balance: amount, source: "manual" } };
    case "super":
      return { table: "super_accounts", body: { ...preferences, label: label || "Super fund", fund_name: label || null, balance: amount } };
    case "property":
      return { table: "properties", body: { ...preferences, label: label || "Property", property_type: "ppor", value: amount } };
    case "debt":
      return { table: "debts", body: { ...preferences, label: label || "Debt", kind: "other", balance: amount } };
    case "vehicle":
    case "valuables":
    case "other":
      return { table: "other_assets", body: { ...preferences, label: label || "Asset", kind: input.kind === "valuables" ? "collectible" : input.kind, value: amount } };
  }
}

export async function saveManual(input: ManualInput) {
  const { table, body } = manualPayload(input);
  const r = await fetch(`/api/v1/${table}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error("We couldn’t save that. Please try again.");
  return r.json().catch(() => ({}));
}
