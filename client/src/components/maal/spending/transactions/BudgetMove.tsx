import { useEffect, useState } from "react";
import { getTransactionRows, monthDays } from "@/lib/spending-data";
import { aud } from "@/components/maal/home/format";
import { usePlayOnce } from "@/components/maal/motion/usePlayOnce";
import { easeOut } from "../../../../../../shared/motion.mjs";
import { budgetMove, isoDay, upcomingThisMonth } from "../../../../../../shared/spending-overview.mjs";
import { effectiveTransactions } from "../../../../../../shared/transaction-splits.mjs";
import { listRecurring, type SpendTxn } from "../overview/useSpendingData";
import { getBudgets, getSpendingSettings } from "../settings/api";

type Move = { group: string | null; budget: number; before: number; after: number };

/**
 * After adding a transaction: the budget it counts towards, with the bar moving
 * from before to after. Reads the same rows as the Budget page, so the figures
 * match it. Shows nothing when no budget covers the transaction or a read fails.
 */
export function BudgetMove({ id }: { id: string }) {
  const [move, setMove] = useState<Move | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([getTransactionRows(monthDays(isoDay(new Date()).slice(0, 7))), getSpendingSettings(), getBudgets(), listRecurring()]).then(([{ rows }, settings, b, recurring]) => {
      const today = new Date();
      const upcoming = settings.include_upcoming ? upcomingThisMonth(recurring, today) : 0;
      if (live) setMove(budgetMove(effectiveTransactions(rows), b.budgets, id, today, settings.excluded_groups, upcoming));
    }).catch(() => { /* the transaction is saved either way */ });
    return () => { live = false; };
  }, [id]);
  return move && <MoveBar move={move} />;
}

const DURATION = 0.6;

function MoveBar({ move }: { move: Move }) {
  const [ref, t] = usePlayOnce<HTMLSpanElement>(DURATION);
  const spent = t >= DURATION ? move.after : move.before + (move.after - move.before) * easeOut(t, 0.1, DURATION);
  const over = spent > move.budget;
  const words = (n: number) => (
    <><span className="mh-amount">{aud(Math.abs(move.budget - n))}</span> {n > move.budget ? "over" : "left of"} <span className="mh-amount">{aud(move.budget)}</span></>
  );
  return (
    <span ref={ref} className="tx-move">
      <span>{move.group ?? "Monthly budget"}</span>
      {/* The toast is a live region, so only the final figure is read out. */}
      <span><span className="sr-only">{words(move.after)}</span><span aria-hidden>{words(spent)}</span></span>
      <span className="sp-bar" aria-hidden><i data-over={over} style={{ width: `${Math.min(100, (spent / move.budget) * 100)}%`, transition: "none" }} /></span>
    </span>
  );
}
