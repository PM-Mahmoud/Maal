import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Archive, Award, ChartLine, CircleCheck } from "lucide-react";
import { aud } from "@/components/maal/home/format";
import { deleteGoal, updateGoal, type Goal, type GoalsData } from "./api";
import { GoalWizard, type WizardMode } from "./GoalWizard";
import { MonthlyPlanDialog } from "./MonthlyPlanDialog";
import { GlDialog } from "./ui";
import type { MenuAction } from "./ui";
import type { GoalKind } from "./meta";
import { Notices } from "@/components/maal/app/Notice";

const TOASTER = "goals";
const opts = (icon: ReactNode) => ({ toasterId: TOASTER, icon, duration: 5000 });

/** Notices for this page, top right (app/Notice.tsx). */
export function GoalsToaster() {
  return <Notices id={TOASTER} />;
}

/**
 * Every goal action in one place (Goals page and full-page detail): New goal
 * and Edit flows, monthly amounts, mark as reached, archive with Undo, and
 * delete with a confirm and Undo (the delete waits 5 seconds so Undo is
 * real; leaving the page sends it straight away).
 */
export function useGoalActions(data: GoalsData, { onGone }: { onGone?: (id: string) => void } = {}) {
  const navigate = useNavigate();
  const { reload } = data;
  const [wizard, setWizard] = useState<WizardMode | null>(null);
  const [plan, setPlan] = useState<{ focusId: string | null } | null>(null);
  const [confirm, setConfirm] = useState<Goal | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Leaving the page, or closing the tab: finish any delete still waiting for its Undo window.
  useEffect(() => {
    const flush = () => {
      for (const [id, timer] of pending.current) { clearTimeout(timer); void deleteGoal(id, { keepalive: true }).catch(() => {}); }
      pending.current.clear();
    };
    // Coming back to a page the browser kept: those deletes were sent, so Undo is over.
    const restored = (e: PageTransitionEvent) => { if (e.persisted) { toast.dismiss(); void reload(); } };
    window.addEventListener("pagehide", flush);
    window.addEventListener("pageshow", restored);
    return () => { window.removeEventListener("pagehide", flush); window.removeEventListener("pageshow", restored); flush(); };
  }, [reload]);

  const openNew = useCallback((preset?: { kind?: GoalKind; target?: number; tracking?: "manual" }) => setWizard({ kind: "new", preset }), []);
  const openEdit = useCallback((goal: Goal, extra: { startStep?: 2 | 3; newTarget?: boolean } = {}) => setWizard({ kind: "edit", goal, ...extra }), []);
  const openPlan = useCallback((focusId: string | null = null) => setPlan({ focusId }), []);

  function scheduleDelete(goal: Goal) {
    setConfirm(null); setWizard(null);
    setHidden((h) => new Set(h).add(goal.id));
    onGone?.(goal.id);
    const timer = setTimeout(async () => {
      pending.current.delete(goal.id);
      try { await deleteGoal(goal.id); } catch (e) {
        setHidden((h) => { const n = new Set(h); n.delete(goal.id); return n; });
        toast(e instanceof Error ? e.message : "We couldn’t delete that goal.", { toasterId: TOASTER });
      }
    }, 5000);
    pending.current.set(goal.id, timer);
    toast("Goal deleted", {
      ...opts(<Archive aria-hidden />),
      action: { label: "Undo", onClick: () => {
        clearTimeout(pending.current.get(goal.id)); pending.current.delete(goal.id);
        setHidden((h) => { const n = new Set(h); n.delete(goal.id); return n; });
      } },
    });
  }

  async function run(goal: Goal, fn: () => Promise<unknown>) {
    try { await fn(); } catch (e) { toast(e instanceof Error ? e.message : "We couldn’t save that.", { toasterId: TOASTER }); return false; }
    return true;
  }

  async function handle(goal: Goal, action: MenuAction) {
    switch (action) {
      case "open": navigate({ to: "/app/goals/$goalId", params: { goalId: goal.id } }); break;
      case "edit": openEdit(goal); break;
      case "new_target": openEdit(goal, { newTarget: true }); break;
      case "monthly": openPlan(goal.id); break;
      case "forecast": navigate({ to: "/app/forecast" }); break;
      case "reached": {
        const freed = goal.monthly_amount || 0;
        if (await run(goal, () => updateGoal(goal.id, { reached: true, monthly_amount: null }))) {
          toast(freed > 0 ? `${goal.name} reached. Your ${aud(freed)} a month is now unassigned.` : `${goal.name} reached.`, {
            ...opts(<Award aria-hidden />),
            ...(freed > 0 ? { action: { label: "Assign it", onClick: () => openPlan(null) } } : {}),
          });
        }
        break;
      }
      case "archive":
        if (await run(goal, () => updateGoal(goal.id, { archived: true }))) {
          onGone?.(goal.id);
          toast("Goal archived", { ...opts(<Archive aria-hidden />), action: { label: "Undo", onClick: () => { void updateGoal(goal.id, { archived: false }); } } });
        }
        break;
      case "unarchive":
        if (await run(goal, () => updateGoal(goal.id, { archived: false }))) toast("Goal restored", opts(<CircleCheck aria-hidden />));
        break;
      case "delete": setConfirm(goal); break;
    }
  }

  const dialogs = (
    <>
      <GoalWizard mode={wizard} data={data} onClose={() => setWizard(null)} onDelete={(g) => setConfirm(g)}
        onSaved={(g, created) => {
          setWizard(null);
          if (created) {
            toast(`Goal created · ${g.name}`, {
              ...opts(<CircleCheck aria-hidden />),
              ...(g.show_in_forecast ? { action: { label: "View in Forecast", onClick: () => navigate({ to: "/app/forecast" }) } } : {}),
            });
          } else toast("Changes saved", opts(<CircleCheck aria-hidden />));
        }} />
      <MonthlyPlanDialog open={!!plan} focusId={plan?.focusId} goals={data.goals ?? []} savings={data.savings} budgetSet={data.budgetSet}
        onClose={() => setPlan(null)} onSaved={() => { setPlan(null); toast("Monthly plan updated", opts(<ChartLine aria-hidden />)); }} />
      <GlDialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)} size="sm" title={`Delete ${confirm?.name ?? "goal"}?`}
        sub="This removes the goal and its monthly amount. Your accounts, categories and transactions stay as they are."
        footer={<>
          <button type="button" className="hp-link gl-cancel" onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="hp-btn gl-btn-danger" onClick={() => confirm && scheduleDelete(confirm)}>Delete goal</button>
        </>} />
    </>
  );

  return { handle, openNew, openEdit, openPlan, dialogs, hidden };
}
