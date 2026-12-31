import { DateField, NumberField, SelectField, TextField } from "../../form/Field";
import { useEffect, useState } from "react";
import { addTransaction } from "@/lib/transactions.functions";
import { setTransactionCategory, type CategoryGroup } from "@/lib/transactions-depth.functions";
import { buildManualTransaction, isoDate, type ManualForm } from "../../../../../../shared/transactions-list.mjs";
import { TxDrawer } from "./TxDrawer";
import type { AccountInfo } from "./useTransactionsData";

const blank = (today: Date): ManualForm => ({ type: "expense", description: "", amount: "", date: isoDate(today), group: "", category: "" });

/**
 * Add transaction (HEL-95). Reuses POST /api/v1/transactions (the same
 * endpoint CSV import uses) and, when a category is chosen, the existing
 * PATCH /api/v1/transactions/:id/category. The account is optional and
 * saved alongside the transaction when selected.
 */
export function AddTransactionDrawer({ open, onOpenChange, groups, accounts, onAdded, today }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: CategoryGroup[];
  accounts: Map<string, AccountInfo>;
  onAdded: (message: string, id?: string) => void;
  today: Date;
}) {
  const [form, setForm] = useState<ManualForm>(() => blank(today));
  const [errors, setErrors] = useState<Partial<Record<"description" | "amount" | "date", string>>>({});
  const [accountId, setAccountId] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only when it opens: midnight passing must not clear what the member has typed.
  useEffect(() => { if (open) { setForm(blank(today)); setAccountId(""); setErrors({}); setSaveError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<ManualForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    // Clear a field's error as soon as the user edits it.
    setErrors((e) => {
      const next = { ...e };
      if ("description" in patch) delete next.description;
      if ("amount" in patch) delete next.amount;
      if ("date" in patch) delete next.date;
      return next;
    });
  };
  const accountOptions = [...accounts.values()].filter((account) => account.cashAccountId);
  const groupOptions = groups.filter((g) => (form.type === "income" ? true : g.group !== "Income"));
  const subcats = groups.find((g) => g.group === form.group)?.categories ?? [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const built = buildManualTransaction(form, today);
    if (!built.ok) { setErrors(built.errors); return; }
    setErrors({});
    setBusy(true);
    setSaveError(null);
    try {
      const body = accountId ? { ...built.body, cash_account_id: accountId } : built.body;
      const row = (await addTransaction({ data: body })) as { id?: number | string } | null;
      let note = "";
      if (built.category && row?.id != null) {
        const ok = await setTransactionCategory(Number(row.id), built.category.group, built.category.category);
        if (!ok) note = " The category couldn’t be saved; you can set it from the list.";
      }
      onAdded(`Added “${built.body.description}”.${note}`, row?.id != null ? String(row.id) : undefined);
      onOpenChange(false);
    } catch (err: any) {
      // Keep the drawer open so nothing typed is lost.
      setSaveError(err?.message ?? "Couldn’t save the transaction. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <div className="tx-foot-row">
      <button type="button" className="tx-btn-line" onClick={() => onOpenChange(false)}>Cancel</button>
      <button type="submit" form="tx-add-form" className="tx-btn-ink" disabled={busy}>{busy ? "Saving…" : "Add transaction"}</button>
    </div>
  );

  return (
    <TxDrawer open={open} onOpenChange={onOpenChange} title="Add transaction" footer={footer}>
      <form id="tx-add-form" className="tx-form" onSubmit={submit} noValidate>
        <div className="tx-seg" role="radiogroup" aria-label="Type">
          {(["expense", "income"] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={form.type === t} className="tx-seg-btn"
              onClick={() => set({ type: t, group: t === "expense" && form.group === "Income" ? "" : form.group })}>
              {t === "expense" ? "Money out" : "Money in"}
            </button>
          ))}
        </div>

        <TextField label="Description" error={errors.description} value={form.description} maxLength={160} autoComplete="off"
          placeholder="e.g. Harris Farm Markets" onChange={(description) => set({ description })} />
        <NumberField label="Amount" dollars error={errors.amount} value={String(form.amount)} onChange={(amount) => set({ amount })} />
        <SelectField label="Category (optional)" value={form.group ?? ""} onChange={(group) => set({ group, category: "" })}
          placeholder="Let HelloMaal categorise it" options={groupOptions.map((g) => ({ value: g.group, label: g.group }))} />
        {subcats.length > 0 && (
          <SelectField label="Subcategory (optional)" value={form.category ?? ""} onChange={(category) => set({ category })}
            placeholder="Any" options={subcats.map((c) => ({ value: c, label: c }))} />
        )}
        <DateField label="Date" error={errors.date} value={form.date} max={isoDate(today)} onChange={(date) => set({ date })} />

        <div className="tx-divider" />

        <SelectField label="Account (optional)" value={accountId} onChange={setAccountId} placeholder="Manual entry"
          options={accountOptions.map((a) => ({ value: String(a.cashAccountId), label: a.fullName || a.label }))} />

        {saveError && <p className="tx-error" role="alert">{saveError}</p>}
      </form>
    </TxDrawer>
  );
}
