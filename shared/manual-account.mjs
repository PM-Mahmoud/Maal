/**
 * What an account typed in by hand is saved as: the table and row behind each
 * choice in the Add account form, used by the app and by onboarding. Covered by
 * test/manual-account.test.js.
 */
import { debtKind } from "./debt-kind.mjs";
import { checkMoney } from "./typed-money.mjs";

/** Only a bank account can sit below zero (overdrawn). */
export function canBeOverdrawn(kind, accountType) {
  return kind === "bank" && accountType !== "credit_card";
}

/** The row to save, or { error } with the sentence to show. `amountLabel` names the money field in it. */
export function manualEntry(input, amountLabel = "Amount") {
  const { value: amount, error } = checkMoney(input.amount, {
    label: amountLabel, allowNegative: canBeOverdrawn(input.kind, input.accountType),
  });
  if (error) return { error };
  const label = String(input.name || "").trim().slice(0, 120);
  const base = { start_date: input.startDate || null, include_in_net_worth: input.includeInNetWorth };
  const bank = { owner: input.owner || null, institution: String(input.institution || "").trim() || null };
  const row = (table, body) => ({ table, body: { ...base, ...body } });
  const asset = (name, kind) => row("other_assets", { label: label || name, kind, value: amount });
  // What was paid isn't asked, so it isn't recorded: saving today's value as the
  // cost would show a 0% return that nobody earned.
  const holding = (name, kind) => row("investments", { name: label || name, kind, value: amount, source: "manual" });

  switch (input.kind) {
    case "bank":
      return input.accountType === "credit_card"
        ? row("debts", { label: label || "Credit card", kind: "credit_card", balance: amount, ...bank, source: "manual" })
        : row("cash_accounts", {
          label: label || "Bank account", account_type: input.accountType || "transaction", balance: amount,
          account_detail: input.detail || null, ...bank, source: "manual",
        });
    case "cash": return row("cash_accounts", { label: label || "Cash", account_type: "cash", balance: amount, source: "manual" });
    case "super": return row("super_accounts", { label: label || "Super fund", fund_name: label || null, balance: amount, source: "manual" });
    case "property": {
      const loan = checkMoney(input.homeLoan, { label: "Home loan owing", required: false });
      if (loan.error) return { error: loan.error };
      return row("properties", {
        label: label || "Property", address: String(input.address || "").trim().slice(0, 120) || null,
        property_type: input.propertyType || "ppor", value: amount, mortgage_balance: loan.value ?? 0, source: "manual",
      });
    }
    case "debt": {
      const chosen = input.debtType || "other";
      const kind = debtKind({ kind: chosen, label }) === "hecs" ? "hecs" : chosen;
      return row("debts", { label: label || "Debt", kind, balance: amount, source: "manual" });
    }
    case "shares": return holding("Shares and ETFs", "etf");
    case "crypto": return holding("Crypto", "crypto");
    case "vehicle": return asset("Vehicle", "vehicle");
    case "insurance": return asset("Insurance", "insurance");
    case "valuables": return asset("Valuables", "collectible");
    default: return asset("Asset", "other");
  }
}
