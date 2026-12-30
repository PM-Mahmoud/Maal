import { useEffect, useState } from "react";
import { aud } from "@/components/maal/home/format";
import { updateGoal, type Goal } from "./api";
import { goalIcon } from "./meta";
import { Field as FieldBox, NumberInput } from "../form/Field";
import { GlDialog } from "./ui";

/**
 * Change monthly amounts (Figma ⋯ "Change monthly amount", Monthly plan
 * "Assign"): how much of the Budget savings target each active goal gets.
 * Plans money only; nothing moves between accounts.
 */
export function MonthlyPlanDialog({ open, goals, savings, budgetSet, focusId, onClose, onSaved }: {
  open: boolean; goals: Goal[]; savings: number; budgetSet: boolean; focusId?: string | null;
  onClose: () => void; onSaved: () => void;
}) {
  const active = goals.filter((g) => !g.archived && !g.reached);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null); setBusy(false);
    setDraft(Object.fromEntries(active.map((g) => [g.id, g.monthly_amount != null ? String(g.monthly_amount) : ""])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const assigned = active.reduce((a, g) => a + (Number(draft[g.id]) || 0), 0);
  const left = savings - assigned;
  const shown = focusId ? [...active].sort((a, b) => (a.id === focusId ? -1 : b.id === focusId ? 1 : 0)) : active;

  async function save() {
    setBusy(true); setError(null);
    try {
      for (const g of active) {
        const raw = draft[g.id] ?? "";
        const next = raw === "" ? null : Number(raw);
        if (next !== g.monthly_amount) await updateGoal(g.id, { monthly_amount: next });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn’t save that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlDialog open={open} onOpenChange={(v) => !v && onClose()} eyebrow="MONTHLY PLAN" title="Change monthly amounts"
      sub={budgetSet ? <>Split your <span className="mh-amount">{aud(savings)}</span> Budget savings target across your goals. This plans your money; it doesn’t move it.</> : "Set a budget in Spending to get a savings target. You can still plan amounts here."}
      footer={<>
        <p className="gl-plan-left" data-over={left < 0 ? "" : undefined}>
          {budgetSet ? (left >= 0 ? <><span className="mh-amount">{aud(left)}</span> unassigned</> : <><span className="mh-amount">{aud(-left)}</span> over your savings target</>) : <><span className="mh-amount">{aud(assigned)}</span> a month planned</>}
        </p>
        <button type="button" className="hp-link gl-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="hp-btn hp-btn--ink" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      {active.length === 0 ? <p className="gl-muted">You have no active goals to plan for.</p> : (
        <ul className="gl-plan-edit">
          {shown.map((g) => {
            const Icon = goalIcon(g.category);
            return (
              <li key={g.id}>
                <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
                <label htmlFor={`plan-${g.id}`}>{g.name}</label>
                <FieldBox bare id={`plan-${g.id}`} label={g.name} prefix="$" className="gl-plan-amount">
                  <NumberInput className="mh-amount" group value={draft[g.id] ?? ""} placeholder="0" onChange={(v) => setDraft((d) => ({ ...d, [g.id]: v }))} />
                </FieldBox>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="gl-err" role="alert">{error}</p>}
    </GlDialog>
  );
}
