import { useEffect, useState } from "react";
import { NumberField } from "@/components/maal/form/Field";
import { Drawer, SelectField, TextField } from "@/components/maal/settings/ui";
import { checkMoney } from "../../../../../shared/typed-money.mjs";
import { debtKind } from "../../../../../shared/debt-kind.mjs";
import { useHomeLoanNote } from "./homeLoanNote";
import { ACCOUNT_DETAILS, DEBT_TYPES, updateAccountRow, type AccountRow } from "./api";

// "Edit details" for a manual account (Accounts › account detail). One form
// per table; replaces the old per-type wealth pages (Cash, Super, Property,
// Debts, Other assets). Amounts are whole dollars (BIGINT columns).

type Field =
  | { key: string; label: string; type: "text" | "date"; required?: boolean; placeholder?: string }
  | { key: string; label: string; type: "money"; required?: boolean }
  | { key: string; label: string; type: "rate" }
  | { key: string; label: string; type: "select"; options: { value: string; label: string }[] };

const OWNER = [{ value: "me", label: "Me" }, { value: "partner", label: "My partner" }, { value: "shared", label: "Shared" }];

export const FIELDS: Record<string, Field[]> = {
  cash_accounts: [
    { key: "label", label: "Account name", type: "text", required: true },
    { key: "institution", label: "Institution", type: "text", placeholder: "e.g. CommBank" },
    { key: "account_type", label: "Account type", type: "select", options: [
      { value: "transaction", label: "Transaction" }, { value: "savings", label: "Savings" }, { value: "offset", label: "Offset" },
      { value: "term_deposit", label: "Term deposit" }, { value: "cash", label: "Cash" },
    ] },
    { key: "account_detail", label: "Account detail", type: "select", options: ACCOUNT_DETAILS.filter((d) => d.value) },
    { key: "owner", label: "Account owner", type: "select", options: OWNER },
    { key: "balance", label: "Current balance", type: "money", required: true },
  ],
  debts: [
    { key: "label", label: "Name", type: "text", required: true },
    { key: "institution", label: "Lender", type: "text", placeholder: "e.g. ANZ" },
    { key: "kind", label: "Type", type: "select", options: DEBT_TYPES },
    { key: "owner", label: "Owner", type: "select", options: OWNER },
    { key: "balance", label: "Amount owing", type: "money", required: true },
    { key: "interest_rate", label: "Interest rate (% a year)", type: "rate" },
    { key: "min_payment", label: "Minimum repayment (monthly)", type: "money" },
  ],
  super_accounts: [
    { key: "label", label: "Name", type: "text", required: true },
    { key: "fund_name", label: "Fund", type: "text", placeholder: "e.g. AustralianSuper" },
    { key: "balance", label: "Current balance", type: "money", required: true },
    { key: "employer_contrib", label: "Employer contributions (a year)", type: "money" },
  ],
  investments: [
    { key: "name", label: "Name", type: "text", required: true },
    { key: "ticker", label: "Ticker", type: "text", placeholder: "e.g. VAS" },
    { key: "kind", label: "Type", type: "select", options: [
      { value: "etf", label: "ETF" }, { value: "stock", label: "Shares" }, { value: "managed_fund", label: "Managed fund" },
      { value: "crypto", label: "Crypto" }, { value: "other", label: "Other" },
    ] },
    { key: "value", label: "Current value", type: "money", required: true },
    { key: "cost_basis", label: "What you paid (cost base)", type: "money" },
  ],
  properties: [
    { key: "label", label: "Property name", type: "text", required: true },
    { key: "address", label: "Address", type: "text" },
    { key: "property_type", label: "Type", type: "select", options: [
      { value: "ppor", label: "Home" }, { value: "investment", label: "Investment property" }, { value: "commercial", label: "Commercial" },
    ] },
    { key: "value", label: "Estimated value", type: "money", required: true },
    { key: "mortgage_balance", label: "Home loan owing", type: "money" },
    { key: "mortgage_rate", label: "Home loan rate (% a year)", type: "rate" },
    { key: "rental_income", label: "Rent received (a year)", type: "money" },
  ],
  other_assets: [
    { key: "label", label: "Name", type: "text", required: true },
    { key: "kind", label: "Type", type: "select", options: [
      { value: "vehicle", label: "Vehicle" }, { value: "collectible", label: "Valuables" }, { value: "metal", label: "Precious metals" },
      { value: "insurance", label: "Insurance" }, { value: "private_investment", label: "Private investment" }, { value: "other", label: "Other" },
    ] },
    { key: "value", label: "Estimated value", type: "money", required: true },
    { key: "purchase_price", label: "Purchase price", type: "money" },
    { key: "purchase_date", label: "Purchase date", type: "date" },
    { key: "description", label: "Notes", type: "text" },
  ],
};

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Form values from a row: dates trimmed to YYYY-MM-DD, numbers as text. An optional amount at 0 was never given, so it shows blank. */
function initial(fields: Field[], row: AccountRow) {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const text = asText(row[f.key]);
    if (f.type === "date") out[f.key] = text.slice(0, 10);
    else out[f.key] = f.type === "money" && !f.required && Number(text) === 0 ? "" : text;
  }
  return out;
}

export function EditAccountDrawer({ open, onOpenChange, table, row, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; table: string; row: AccountRow; onSaved: (row: AccountRow) => void;
}) {
  const fields = FIELDS[table] ?? [];
  const [values, setValues] = useState<Record<string, string>>(() => initial(fields, row));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setValues(initial(fields, row)); setErr(null); } }, [open, row]); // eslint-disable-line react-hooks/exhaustive-deps

  // A bank account can be overdrawn; cash on hand can't.
  const allowNegative = table === "cash_accounts" && values.account_type !== "cash";
  const set = (k: string) => (v: string) => setValues((s) => ({ ...s, [k]: v }));

  // Says so when the same home loan may already count somewhere else.
  const loanKind = table === "properties" ? "property" : table === "debts" && debtKind({ kind: values.kind, label: values.label }) === "mortgage" ? "debt" : null;
  const loanNote = useHomeLoanNote(open && row.include_in_net_worth !== false ? loanKind : null);
  const loanField = loanKind === "property" ? "mortgage_balance" : "balance";

  const save = async () => {
    const patch: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = (values[f.key] ?? "").trim();
      if (f.type === "text" && "required" in f && f.required && !raw) { setErr(`${f.label} is blank. Enter a name.`); return; }
      if (f.type === "money") {
        const { value, error } = checkMoney(raw, {
          label: f.label, required: !!f.required, allowNegative,
        });
        if (error) { setErr(error); return; }
        patch[f.key] = value ?? 0;
      } else if (f.type === "rate") {
        const n = raw === "" ? 0 : Number(raw.replace(/%/g, ""));
        if (!Number.isFinite(n) || n < 0 || n > 100) { setErr(`${f.label} must be between 0 and 100.`); return; }
        patch[f.key] = Math.round(n * 100) / 100;
      } else patch[f.key] = raw === "" ? null : raw;
    }
    setBusy(true);
    setErr(null);
    try {
      const saved = await updateAccountRow(table, String(row.id), patch);
      if (!saved) throw new Error("We couldn’t save that.");
      onSaved(saved);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "We couldn’t save that.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Edit details" description="These figures are yours to keep up to date."
      footer={<button type="button" className="st-btn st-btn--block" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>}>
      {fields.map((f) => {
        if (f.type === "select") {
          return <SelectField key={f.key} label={f.label} value={values[f.key] ?? ""} onChange={set(f.key)} options={f.options} placeholder="None" />;
        }
        if (f.type === "money") {
          return <NumberField key={f.key} label={f.label} dollars="A$" negative={allowNegative} value={values[f.key] ?? ""} onChange={set(f.key)}
            hint={f.key === loanField ? loanNote : undefined} />;
        }
        if (f.type === "rate") {
          return <NumberField key={f.key} label={f.label} decimals={2} digits={3} value={values[f.key] ?? ""} onChange={set(f.key)} />;
        }
        return <TextField key={f.key} label={f.label} type={f.type === "date" ? "date" : "text"} value={values[f.key] ?? ""} onChange={set(f.key)}
          placeholder={"placeholder" in f ? f.placeholder : undefined} maxLength={f.key === "description" ? 500 : 120} />;
      })}
      {err && <p className="st-err" role="alert">{err}</p>}
    </Drawer>
  );
}
