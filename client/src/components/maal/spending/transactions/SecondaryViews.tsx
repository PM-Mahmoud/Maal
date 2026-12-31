import { AreaField, DateField, NumberField } from "../../form/Field";
import { useEffect, useState } from "react";
import {
  createReconciliationAdjustment, getReconciliationAdjustments, getReconciliations,
  type Reconciliation, type ReconciliationAdjustment,
} from "@/lib/transactions-depth.functions";
import { audCents } from "@/components/maal/home/format";
import { isoDate } from "../../../../../../shared/transactions-list.mjs";
import { TxDialog } from "./TxDrawer";
import { describeAccount, type AccountInfo } from "./useTransactionsData";

// Account reconciliation, kept from the old page and
// moved behind the "More" menu. Same endpoints and behaviour as before.

export function ReconcileView({ accounts }: { accounts: Map<string, AccountInfo> }) {
  const [items, setItems] = useState<Reconciliation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, ReconciliationAdjustment[]>>({});
  const [adjusting, setAdjusting] = useState<Reconciliation | null>(null);
  const [form, setForm] = useState({ amount: "", reason: "", effective_at: isoDate(new Date()) });
  const [busy, setBusy] = useState(false);

  useEffect(() => { getReconciliations().then(setItems).catch((e) => setError(e?.message || "Couldn’t load reconciliation.")); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjusting) return;
    setBusy(true);
    setError(null);
    try {
      await createReconciliationAdjustment(adjusting.account_reference, {
        amount: Number(form.amount), reason: form.reason, effective_at: form.effective_at,
      });
      const [next, h] = await Promise.all([getReconciliations(), getReconciliationAdjustments(adjusting.account_reference)]);
      setItems(next);
      setHistory((c) => ({ ...c, [adjusting.account_reference]: h }));
      setAdjusting(null);
    } catch (err: any) {
      setError(err?.message ?? "Couldn’t save the adjustment.");
    } finally {
      setBusy(false);
    }
  }

  if (error && !items) return <p className="tx-error tx-pad" role="alert">{error}</p>;
  if (items === null) return <div className="tx-pad"><div className="mh-skel" style={{ height: 120 }} /></div>;
  return (
    <div className="tx-pad tx-stack">
      {error && <p className="tx-error" role="alert">{error}</p>}
      {items.length === 0 && <p className="mh-empty">No connected accounts are ready to reconcile yet.</p>}
      {items.map((item) => {
        const diff = Number(item.difference);
        const h = history[item.account_reference] ?? [];
        return (
          <div key={item.account_reference} className="tx-recon">
            <div className="tx-recon-top">
              <div className="min-w-0">
                <p className="tx-name">{describeAccount(item.account_reference, accounts).label}</p>
                <p className="tx-meta mh-amount">
                  Bank {item.provider_balance == null ? "not reported" : audCents(Number(item.provider_balance))} · Calculated{" "}
                  {item.adjusted_balance == null && item.calculated_balance == null ? "not available" : audCents(Number(item.adjusted_balance ?? item.calculated_balance))}
                </p>
              </div>
              <span className="tx-pill" data-tone={item.status === "matched" ? "good" : "warn"}>{item.status.replace("_", " ")}</span>
            </div>
            {item.status === "mismatch" && Number.isFinite(diff) && (
              <div className="tx-recon-foot">
                <p className="m-0">Difference: <strong className="mh-amount">{audCents(diff)}</strong></p>
                <button type="button" className="tx-btn-sm" onClick={() => {
                  setAdjusting(item);
                  setForm({ amount: String(diff), reason: "", effective_at: isoDate(new Date()) });
                }}>Add adjustment</button>
              </div>
            )}
            {Number(item.adjustment_total) !== 0 && (
              <button type="button" className="tx-link tx-small" onClick={async () => {
                const list = await getReconciliationAdjustments(item.account_reference);
                setHistory((c) => ({ ...c, [item.account_reference]: c[item.account_reference]?.length ? [] : list }));
              }}>{h.length ? "Hide" : "View"} adjustment history</button>
            )}
            {h.map((entry) => (
              <p key={entry.id} className="tx-meta">{entry.effective_at}: <span className="mh-amount">{audCents(Number(entry.amount))}</span> · {entry.reason}</p>
            ))}
          </div>
        );
      })}

      <TxDialog open={Boolean(adjusting)} onOpenChange={(o) => { if (!o) setAdjusting(null); }} title="Reconcile account difference">
        <form onSubmit={submit} className="tx-form">
          <p className="tx-muted tx-small m-0">Adjustments create a permanent audit entry. To correct one later, add an equal reversing adjustment.</p>
          <NumberField label="Adjustment amount" dollars negative required value={form.amount} onChange={(amount) => setForm({ ...form, amount })} />
          <DateField label="Effective date" required max={isoDate(new Date())} value={form.effective_at} onChange={(effective_at) => setForm({ ...form, effective_at })} />
          <AreaField label="Reason" required minLength={3} maxLength={500} value={form.reason} onChange={(reason) => setForm({ ...form, reason })} />
          <div className="tx-foot-row">
            <button type="button" className="tx-btn-line" onClick={() => setAdjusting(null)}>Cancel</button>
            <button type="submit" className="tx-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save adjustment"}</button>
          </div>
        </form>
      </TxDialog>
    </div>
  );
}
