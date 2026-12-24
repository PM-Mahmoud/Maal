import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, Info, X } from "lucide-react";
import { monthlyCashFlow, shiftMonth } from "../../../../../../shared/spending-overview.mjs";
import { averageMonthlyIncome, firstDataKey, savingsTarget, TARGET_SAVINGS_RATE } from "../../../../../../shared/spending-breakdown.mjs";
import { aud } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { MANDATORY_DISCLAIMER as DISCLAIMER } from "@/components/maal/Disclaimer";
import { saveBudget } from "../settings/api";
import type { SpendTxn } from "../overview/useSpendingData";

/** The most the server accepts (lib/spending-settings.js MAX_BUDGET_AUD). */
const MAX_BUDGET = 10_000_000;

/**
 * Budget set-up (Figma 170:10816 step 1, 170:10886 step 2): full screen.
 * Step 1 shows the last three complete months of spending and takes a
 * monthly budget; step 2 shows income − budget = savings target and saves.
 * Income = average of the last three complete months of income
 * (shared/spending-breakdown.mjs averageMonthlyIncome, tested).
 */
export function BudgetSetup({ transactions, excluded, today, current, step, onStep, onClose, onSaved }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  today: Date;
  current: number;
  step: 1 | 2;
  onStep: (s: 1 | 2) => void;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const privacy = usePrivacy();
  const [value, setValue] = useState(current > 0 ? String(current) : "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The budget can arrive after the flow opens (direct link / reload).
  useEffect(() => { if (current > 0) setValue((v) => v || String(current)); }, [current]);
  const income = useMemo(() => averageMonthlyIncome(transactions, today, 3), [transactions, today]);
  const last = shiftMonth(today.getFullYear(), today.getMonth(), 1);
  const from = firstDataKey(transactions);
  const months = useMemo(
    () => monthlyCashFlow(transactions, last.year, last.month, 3, excluded).filter((r) => !from || r.key >= from),
    [transactions, last.year, last.month, excluded, from],
  );
  const avg = months.length ? Math.round(months.reduce((a, r) => a + r.expenses, 0) / months.length) : 0;
  const n = Number(value.replace(/[$,\sA]/g, ""));
  const valid = Number.isFinite(n) && n > 0 && n <= MAX_BUDGET;
  const budget = valid ? Math.round(n * 100) / 100 : 0;
  const target = savingsTarget(income, budget);
  const pct = target.pctOfIncome === null ? null : Math.round(target.pctOfIncome);
  const rule = Math.round(income * TARGET_SAVINGS_RATE);

  useEffect(() => { titleRef.current?.focus(); }, [step]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  // Step 2 needs a budget: a reload on ?step=2 without one goes back to step 1.
  useEffect(() => { if (step === 2 && !valid) onStep(1); }, [step, valid, onStep]);

  function next(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) { setErr(n > MAX_BUDGET ? `Enter a monthly budget of ${aud(MAX_BUDGET)} or less.` : "Enter a monthly budget above $0."); return; }
    setErr(null);
    onStep(2);
  }
  async function save() {
    setBusy(true); setErr(null);
    try {
      await saveBudget({ category_group: null, monthly_amount: budget });
      await onSaved(current > 0 ? "Monthly budget updated" : "Monthly budget set");
    } catch (e) {
      setErr((e as Error).message || "Couldn’t save your budget. Try again.");
    } finally { setBusy(false); }
  }

  const max = Math.max(1, ...months.map((r) => r.expenses), avg);
  const monthName = (r: { year: number; month: number }) => new Date(r.year, r.month, 1).toLocaleDateString("en-AU", { month: "short" });

  return createPortal(
    <div className="mh sp bgs" role="dialog" aria-modal="true" aria-labelledby="bgs-title">
      <header className="bgs-bar">
        <button type="button" className="sp-iconbtn sp-iconbtn--lg" onClick={() => (step === 2 ? onStep(1) : onClose())} aria-label={step === 2 ? "Back to step 1" : "Back to Budget"}><ChevronLeft aria-hidden /></button>
        <MaalLogo height={24} />
        <button type="button" className="sp-iconbtn sp-iconbtn--lg" onClick={onClose} aria-label="Close budget set-up"><X aria-hidden /></button>
      </header>
      <main className="bgs-main">
        <section className="mh-card bgs-card" aria-label={`Monthly budget, step ${step} of 2`}>
          <div className="mh-card-head"><p className="mh-card-label">Monthly budget</p></div>
          <div className="mh-card-body bgs-body">
            <div className="sp-inset bgs-sum" aria-label="Monthly income minus monthly budget equals savings target">
              <div className="bgs-sum-cell">
                <span>Monthly income</span>
                <strong className="mh-amount">{aud(income)}</strong>
              </div>
              <span className="bgs-op" aria-hidden>−</span>
              <div className="bgs-sum-cell" data-on={step === 1 || undefined}>
                <span>Monthly budget</span>
                <strong className="mh-amount">{aud(budget)}</strong>
              </div>
              <span className="bgs-op" aria-hidden>=</span>
              <div className="bgs-sum-cell" data-on={step === 2 || undefined}>
                <span>Savings target</span>
                <strong className="mh-amount" data-tone={target.savings < 0 ? "bad" : undefined}>{aud(target.savings)}</strong>
                {pct !== null && <small>{pct}% of monthly income</small>}
              </div>
            </div>

            {step === 1 ? (
              <div className="bgs-side">
                <h1 id="bgs-title" ref={titleRef} tabIndex={-1} className="bgs-title">Let’s set your monthly budget.</h1>
                <p className="sp-muted bgs-lead">Look at what you usually spend, then choose a monthly budget. We’ll work out how much you can save.</p>
                <div className="sp-inset bgs-hist">
                  <p className="sp-small sp-muted">Spending, last 3 months</p>
                  {months.length === 0 ? <p className="sp-muted">No complete months of spending yet.</p> : (
                    <>
                      <div className={privacy ? "bgs-bars is-private" : "bgs-bars"} role="img"
                        aria-label={privacy ? "Spending for the last 3 months, amounts hidden" : `Spending for the last 3 months: ${months.map((r) => `${monthName(r)} ${aud(r.expenses)}`).join(", ")}. Average ${aud(avg)} a month.`}>
                        <i className="bgs-avg" style={{ bottom: `${(avg / max) * 100}%` }} aria-hidden />
                        {months.map((r) => (
                          <div key={r.key} className="bgs-col" aria-hidden>
                            <b style={{ height: `${(r.expenses / max) * 100}%` }}><span className="bgs-val mh-amount">{aud(r.expenses)}</span></b>
                            <span className="bgs-mon">{monthName(r)}</span>
                          </div>
                        ))}
                      </div>
                      <p className="bgs-avgtext">Average <span className="mh-amount">{aud(avg)}</span> a month</p>
                    </>
                  )}
                </div>
                <form className="sp-inset bgs-form" onSubmit={next} noValidate>
                  <label htmlFor="bgs-amount" className="bgs-label">Monthly budget</label>
                  <div className="bgs-form-row">
                    <span className="bgs-input">
                      <span aria-hidden>A$</span>
                      <input id="bgs-amount" inputMode="decimal" autoComplete="off" value={value} placeholder={avg > 0 ? String(Math.round(avg / 100) * 100) : "3,500"}
                        onChange={(e) => setValue(e.target.value)} aria-invalid={!!err} aria-describedby={err ? "bgs-err" : undefined} />
                    </span>
                    <Link to="/app/transactions" className="sp-btn">View transactions</Link>
                    <button type="submit" className="sp-btn sp-btn--primary">Save</button>
                  </div>
                  {err && <p id="bgs-err" className="sp-error" role="alert">{err}</p>}
                </form>
              </div>
            ) : (
              <div className="bgs-side">
                <h1 id="bgs-title" ref={titleRef} tabIndex={-1} className="bgs-title">
                  {target.savings > 0 ? "With this budget, you’re on track to save." : "This budget uses all of your income."}
                </h1>
                <p className="sp-muted bgs-lead">We subtract your monthly budget from your income to work out your savings target.</p>
                <div className="bgs-split">
                  <SplitDonut income={income} budget={budget} savings={Math.max(0, target.savings)} privacy={privacy} />
                  <ul className="bgs-split-legend">
                    <li><i className="bgs-k bgs-k--budget" />Monthly budget<span className="mh-amount">{aud(budget)}</span></li>
                    <li><i className="bgs-k bgs-k--save" />Savings target<span className="mh-amount" data-tone={target.savings < 0 ? "bad" : undefined}>{aud(target.savings)}</span></li>
                  </ul>
                </div>
                <div className="sp-inset bgs-form">
                  <div className="bgs-form-row">
                    <p className="bgs-save"><span className="sp-muted">Monthly savings</span> <strong className="mh-amount">{aud(target.savings)}</strong></p>
                    <button type="button" className="sp-btn sp-btn--primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Set budget"}</button>
                  </div>
                  {income > 0 && (
                    <p className="bgs-note"><Info aria-hidden />
                      <span>For reference, a common rule of thumb is to save 20% of income (<span className="mh-amount">{aud(rule)}</span> a month).{pct !== null ? ` Your target is ${pct}%.` : ""}</span>
                    </p>
                  )}
                  {err && <p className="sp-error" role="alert">{err}</p>}
                </div>
              </div>
            )}
          </div>
        </section>
        <p className="bgs-disclaimer">{DISCLAIMER}</p>
      </main>
    </div>,
    document.body,
  );
}

function SplitDonut({ income, budget, savings, privacy }: { income: number; budget: number; savings: number; privacy: boolean }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const total = Math.max(1, budget + savings);
  const b = (budget / total) * c;
  const gap = savings > 0 && budget > 0 ? 3 : 0;
  return (
    <div className="bgs-donut">
      <svg viewBox="0 0 128 128" aria-hidden>
        <circle cx="64" cy="64" r={r} className="bgs-donut-track" />
        {budget > 0 && <circle cx="64" cy="64" r={r} className="bgs-donut-budget" strokeDasharray={`${Math.max(0, b - gap)} ${c}`} transform="rotate(-90 64 64)" />}
        {savings > 0 && <circle cx="64" cy="64" r={r} className="bgs-donut-save" strokeDasharray={`${Math.max(0, c - b - gap)} ${c}`} strokeDashoffset={-b} transform="rotate(-90 64 64)" />}
      </svg>
      <div className="bgs-donut-text">
        <strong className="mh-amount">{privacy ? "" : aud(income)}</strong>
        <span>Monthly income</span>
      </div>
    </div>
  );
}
