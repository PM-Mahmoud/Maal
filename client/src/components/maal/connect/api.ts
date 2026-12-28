// Data layer for ConnectAccountsFlow: manual accounts only, saved the same way
// as the app's Add account form (accounts/api.ts).
export { saveManual } from "../accounts/api";

export interface LinkedAccountSummary {
  id: string | number;
  institution_name: string;
  institution_type?: string | null;
  account_reference?: string | null;
}

export type ManualKind = "bank" | "cash" | "super" | "property" | "vehicle" | "valuables" | "debt" | "other";
export type BankAccountType = "transaction" | "savings" | "credit_card";
