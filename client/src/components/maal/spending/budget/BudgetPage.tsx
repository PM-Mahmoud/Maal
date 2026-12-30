import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign, Info, LayoutGrid, MoreHorizontal,
  PiggyBank, Plus, RotateCcw, Search, SquarePen, CalendarCheck, X, ClipboardList } from "lucide-react";
import { budgetUsage, categoryBreakdown, monthlyCashFlow, shiftMonth, budgetRows, upcomingThisMonth } from "../../../../../../shared/spending-overview.mjs";
import { averageMonthlyIncome, firstDataKey, monthKey, savingsTarget } from "../../../../../../shared/spending-breakdown.mjs";
import { budgetPace, cashOutlook, goalSplit } from "../../../../../../shared/spending-budget.mjs";
import { aud, audTick } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { supabase } from "@/integrations/api";
import { listActiveGoals as listGoals } from "@/components/maal/goals/api";
import { resetBudgets, updateSpendingSettings } from "../settings/api";
import { listRecurring, type Recurring, type SpendTxn } from "../overview/useSpendingData";
import { AiBudgetBuilder } from "../breakdown/AiBudgetBuilder";
import { CategoryDetailDrawer } from "../breakdown/CategoryDetailDrawer";
import { CatIcon, Gauge, Toast, expenseCategories, monthLabel } from "../breakdown/parts";
import { useBreakdownData } from "../breakdown/useBreakdownData";
import { TransactionDetailMount } from "../transaction-detail/TransactionDetailMount";
import { catVars } from "../categoryColour";
import { BenefitItem, LockedState, SpendingPage, Stats, SummaryTile, useAskHelloMaal } from "../ui";
import { BudgetSetup } from "./BudgetSetup";
import "@/components/maal/home/month-bars.css";
import "../breakdown/breakdown.css";
import "../settings/spending-settings.css";
import "./budget.css";

export type BudgetSearch = { setup?: 1; step?: 2; ai?: 1; month?: string; cat?: string };

type Goal = { id: string | number; name: string; target_amount?: number | string; current_amount?: number | string; target_date?: string | null };

/** Goals, cash balances and recurring bills: the extra figures Budget reads. */
function useBudgetExtras() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [cash, setCash] = useState<number | null>(null);
  const [recurring, setRecurring] = useState<Recurring[]>([]);
  useEffect(() => {
    let live = true;
    listGoals().then((g) => { if (live) setGoals(g as Goal[]); }).catch(() => {});
    listRecurring().then((r) => { if (live) setRecurring(r); }).catch(() => {});
    Promise.resolve(supabase.from("cash_accounts").select("balance, include_in_net_worth"))
      .then((res) => {
        if (!live) return;
        const rows = (res as { data?: unknown; error?: unknown });
        if (rows.error || !Array.isArray(rows.data)) { setCash(null); return; }
        setCash((rows.data as Array<{ balance: unknown; include_in_net_worth?: boolean | null }>).filter((r) => r.include_in_net_worth !== false).reduce((a, r) => a + (Number(r.balance) || 0), 0));
      })
      .catch(() => { if (live) setCash(null); });
    return () => { live = false; };
  }, []);
  return { goals, cash, recurring };
}

/**
 * Spending › Budget (/app/spending/budget, Figma 168:10135 set, 170:10502 no
 * budget yet, 170:10816 / 170:10886 set-up). Maths: shared/spending-overview.mjs
 * (budget rows, usage), shared/spending-breakdown.mjs (income, savings target)
 * and shared/spending-budget.mjs (goal split, cash outlook, pace), all tested.
 */
export function BudgetPage({ search, setSearch }: { search: BudgetSearch; setSearch: (patch: Partial<BudgetSearch>) => void }) {
  const data = useBreakdownData();
  const extras = useBudgetExtras();
  const today = useMemo(() => new Date(), []);
  const curKey = monthKey(today.getFullYear(), today.getMonth());
  const firstKey = firstDataKey(data.transactions) || curKey;
  const key = search.month && search.month <= curKey && search.month >= firstKey ? search.month : curKey;
  const [year, m1] = key.split("-").map(Number);
  const month = m1 - 1;
  const excluded = data.settings?.excluded_groups;
  const overall = data.budgets.find((b) => !b.category_group) || null;
  const [toast, setToast] = useState<string | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const locked = !data.loading && !data.errors.transactions && data.transactions.length === 0;
  const reloadBudgets = useCallback(async () => { await data.reloadBudgets(); }, [data]);

  const overlays = (
    <>
      {search.setup === 1 && (
        <BudgetSetup transactions={data.transactions} excluded={excluded} today={today} current={overall ? Number(overall.monthly_amount) : 0}
          step={search.step === 2 ? 2 : 1}
          onStep={(s) => setSearch({ step: s === 2 ? 2 : undefined })}
          onClose={() => setSearch({ setup: undefined, step: undefined })}
          onSaved={async (msg) => { await reloadBudgets(); setSearch({ setup: undefined, step: undefined }); setToast(msg); }} />
      )}
      {search.ai === 1 && (
        <AiBudgetBuilder onClose={() => setSearch({ ai: undefined })}
          onManual={() => setSearch({ ai: undefined, setup: 1 })} onSaved={reloadBudgets} />
      )}
      {search.cat && (
        <CategoryDetailDrawer name={search.cat} transactions={data.transactions} excluded={excluded} budgets={data.budgets}
          custom={data.custom} today={today} onClose={() => setSearch({ cat: undefined })} onBudgetChanged={reloadBudgets}
          onCloseAutoFocus={(event) => {
            const el = trigger.current;
            trigger.current = null;
            if (el?.isConnected) { event.preventDefault(); el.focus(); }
          }} />
      )}
      {toast && <Toast title={toast} onClose={() => setToast(null)} />}
      <TransactionDetailMount onChanged={() => void data.reload()} />
    </>
  );

  if (locked) {
    return <SpendingPage title="Budget" className="bg">
      <LockedState tab="budget" />{overlays}
    </SpendingPage>;
  }

  if (!data.loading && !data.errors.budgets && !overall) {
    return (
      <SpendingPage title="Budget" className="bg">
        <NoBudget onAi={() => setSearch({ ai: 1 })} onManual={() => setSearch({ setup: 1 })} />
        {overlays}
      </SpendingPage>
    );
  }

  return (
    <SpendingPage title="Budget" className="bg">
      {data.errors.budgets ? (
        <section className="mh-card"><div className="mh-card-body"><p className="sp-muted" role="alert">We couldn’t load your budget. Refresh the page to try again.</p></div></section>
      ) : (
        <BudgetCard data={data} extras={extras} today={today} year={year} month={month} curKey={curKey} firstKey={firstKey}
          onMonth={(k) => setSearch({ month: k === curKey ? undefined : k })}
          onEdit={() => setSearch({ setup: 1 })}
          onOpenCategory={(name, el) => { trigger.current = el; setSearch({ cat: name }); }}
          onToast={setToast}>
          {overall && (
            <OutlookCard transactions={data.transactions} excluded={excluded} today={today} cash={extras.cash}
              budget={Number(overall.monthly_amount)} onEdit={() => setSearch({ setup: 1 })} />
          )}
        </BudgetCard>
      )}
      {overlays}
    </SpendingPage>
  );
}

/** No overall budget yet: Forest hero + benefits (Figma 170:10502). */
function NoBudget({ onAi, onManual }: { onAi: () => void; onManual: () => void }) {
  return (
    <div className="sp-locked">
      <section className="sp-hero" aria-labelledby="bg-hero-title">
        <h2 id="bg-hero-title" className="sp-hero-title">Set a <em>budget</em>, grow your savings</h2>
        <p className="sp-hero-text">Setting limits on your spending is the simplest way to take control of your money.</p>
        <div className="sp-hero-actions">
          <button type="button" className="sp-btn sp-btn--light" onClick={onAi}>Generate budget with HelloMaal AI</button>
          <button type="button" className="sp-btn sp-btn--glass" onClick={onManual}>Set budget manually</button>
        </div>
        <div className="sp-hero-preview" aria-hidden>
          {[88, 64, 50, 34].map((w) => (
            <span key={w}><i className="sp-hp-label" /><i><b style={{ width: `${w}%` }} /></i></span>
          ))}
        </div>
      </section>
      <section className="mh-card sp-benefits" aria-labelledby="bg-benefits-h">
        <h2 id="bg-benefits-h" className="sp-eyebrow">Benefits</h2>
        <div className="sp-benefits-grid">
          <BenefitItem icon={Search} title="Know where it goes" text="Track every dollar against your plan, all in one place." />
          <BenefitItem icon={CalendarCheck} title="No surprises" text="Decide what each category gets before the month gets away from you." />
          <BenefitItem icon={PiggyBank} title="Save without trying" text="Reach your savings target without doing the maths." />
        </div>
      </section>
    </div>
  );
}

type SortBy = "used" | "budget" | "name";
type ViewBy = "all" | "close";
const SORT_LABEL: Record<SortBy, string> = { used: "Most used", budget: "Largest budget", name: "A to Z" };
const VIEW_LABEL: Record<ViewBy, string> = { all: "All budgets", close: "Close to or over budget" };

function BudgetCard({ data, extras, today, year, month, curKey, firstKey, onMonth, onEdit, onOpenCategory, onToast, children }: {
  data: ReturnType<typeof useBreakdownData>;
  extras: ReturnType<typeof useBudgetExtras>;
  today: Date; year: number; month: number; curKey: string; firstKey: string;
  onMonth: (key: string) => void;
  onEdit: () => void;
  onOpenCategory: (name: string, el: HTMLElement) => void;
  onToast: (msg: string) => void;
  children?: ReactNode;
}) {
  const privacy = usePrivacy();
  const ask = useAskHelloMaal();
  const excluded = data.settings?.excluded_groups;
  const includeUpcoming = data.settings?.include_upcoming ?? true;
  const key = monthKey(year, month);
  const current = key === curKey;
  const overall = data.budgets.find((b) => !b.category_group);
  const budget = overall ? Number(overall.monthly_amount) : 0;
  const breakdown = useMemo(() => categoryBreakdown(data.transactions, year, month, excluded), [data.transactions, year, month, excluded]);
  const spent = breakdown.reduce((a, r) => a + r.amount, 0);
  const upcoming = current ? upcomingThisMonth(extras.recurring, today) : 0;
  const usage = budgetUsage({ spent, budget, upcoming, includeUpcoming: current && includeUpcoming });
  // The total only includes bills still to come when the member's setting says so.
  const withUpcoming = current && includeUpcoming && upcoming > 0;
  const income = useMemo(() => averageMonthlyIncome(data.transactions, today, 3), [data.transactions, today]);
  const target = savingsTarget(income, budget);
  const split = useMemo(() => goalSplit(extras.goals, target.savings, today), [extras.goals, target.savings, today]);
  const budgetPct = income > 0 ? Math.round((budget / income) * 100) : null;
  const [sort, setSort] = useState<SortBy>("used");
  const [view, setView] = useState<ViewBy>("all");
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const all = budgetRows(breakdown, data.budgets);
    const cats = all.filter((r) => !r.rest);
    const shown = view === "close" ? cats.filter((r) => r.pct >= 90) : cats;
    shown.sort((a, b) => sort === "name" ? a.group.localeCompare(b.group) : sort === "budget" ? b.budget - a.budget || a.group.localeCompare(b.group) : b.pct - a.pct || a.group.localeCompare(b.group));
    return { cats: shown, rest: all.find((r) => r.rest) || null };
  }, [breakdown, data.budgets, sort, view]);
  // Category budgets that together promise more than the monthly budget.
  const allocatedOver = budget > 0 ? Math.round(data.budgets.reduce((a, b) => a + (b.category_group ? Number(b.monthly_amount) : 0), 0) * 100 - budget * 100) / 100 : 0;
  const addable = expenseCategories(data.custom, excluded).filter((c) => !data.budgets.some((b) => b.category_group === c));

  const prev = shiftMonth(year, month, 1);
  const next = shiftMonth(year, month, -1);
  const prevKey = monthKey(prev.year, prev.month);
  const nextKey = monthKey(next.year, next.month);

  // Summary: the member's own figures only.
  const pace = current ? budgetPace({ spent: usage?.used ?? spent, budget, today }) : null;
  const biggest = useMemo(() => {
    let best: SpendTxn | null = null;
    for (const t of data.transactions) {
      const d = String(t.post_date || "").slice(0, 7);
      if (d !== key || Number(t.amount) >= 0 || (excluded ?? ["Income", "Credit Card Payments", "Transfers"]).includes(String(t.category_group))) continue;
      if (!best || Number(t.amount) < Number(best.amount)) best = t;
    }
    return best;
  }, [data.transactions, key, excluded]);
  const summary = (() => {
    if (!usage) return null;
    const used = Math.round(usage.pct);
    if (!current) {
      return usage.over
        ? `You went ${aud(usage.used - usage.budget)} over your ${aud(usage.budget)} budget in ${monthLabel(year, month)}.`
        : `You used ${used}% of your ${aud(usage.budget)} budget in ${monthLabel(year, month)}, leaving ${aud(usage.remaining)}.`;
    }
    const start = `${withUpcoming ? "Counting upcoming bills, you" : "You"} have used ${used}% of your budget with ${pace?.elapsedPct ?? 0}% of the month gone.`;
    const big = biggest && spent > 0 && -Number(biggest.amount) / spent >= 0.4
      ? ` ${String(biggest.merchant || biggest.description || "One payment")} on ${new Date(String(biggest.post_date).slice(0, 10) + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "long" })} makes up most of it,`
      : null;
    const tgt = target.savings > 0 ? `your ${aud(target.savings)} savings target` : "your budget";
    if (usage.over) return `${start} You are ${aud(usage.used - usage.budget)} over budget, which comes out of ${tgt}.`;
    if (pace?.status === "ahead") {
      return big ? `${start}${big} so you are still on track for ${tgt}.` : `${start} Spending is running ahead of the month, so ease off to stay on track for ${tgt}.`;
    }
    return `${start} You are on track for ${tgt}.`;
  })();

  async function toggleUpcoming() {
    try { await updateSpendingSettings({ include_upcoming: !includeUpcoming }); await data.reload(); }
    catch { onToast("Couldn’t change that setting. Try again."); }
  }
  async function reset() {
    setBusy(true);
    try { await resetBudgets(); await data.reloadBudgets(); setConfirmReset(false); onToast("Budget reset"); }
    catch { onToast("Couldn’t reset your budget. Try again."); }
    finally { setBusy(false); }
  }

  const goalColours = ["var(--mh-accent)", "color-mix(in srgb, var(--mh-accent) 70%, var(--mh-card))", "color-mix(in srgb, var(--mh-accent) 45%, var(--mh-card))", "color-mix(in srgb, var(--mh-accent) 28%, var(--mh-card))"];

  return (
    <PanelLayout label="Monthly plan" panel={(
      <PanelSection id="budget.plan" title="Monthly plan" short="Savings" icon={ClipboardList} figure={aud(target.savings)} figureInBody open>
        <dl className="bg-facts">
          <div className="bg-fact"><dt>Net monthly income</dt><dd className="mh-amount">{income > 0 ? aud(income) : "—"}</dd></div>
          <div className="bg-fact"><dt>Savings target</dt><dd>{target.pctOfIncome !== null && <span className="bg-pct">{Math.round(target.pctOfIncome)}%</span>}<span className="mh-amount" data-tone={target.savings < 0 ? "bad" : undefined}>{aud(target.savings)}</span></dd></div>
          {target.savings > 0 && (
            <div className="bg-goals">
              <dt className="bg-goals-head">
                <span>Suggested split</span>
                <Link to="/app/goals" className="sp-link">Plan in Goals<ChevronRight aria-hidden /></Link>
              </dt>
              <dd className="bg-goals-body">
              <div className="bg-goalbar" aria-hidden>
                {split.parts.filter((p) => p.amount > 0).map((p, i) => (
                  <i key={String(p.id)} style={{ flexGrow: p.amount, background: goalColours[i % goalColours.length] }} />
                ))}
                {split.unassigned > 0 && <i className="bg-goalbar-rest" style={{ flexGrow: split.unassigned }} />}
              </div>
              <p className="bg-goals-text">
                {split.parts.length === 0
                  ? <>No goals with a target date yet, so all <span className="mh-amount">{aud(split.unassigned)}</span> is unassigned.</>
                  : <>
                      {split.parts.map((p) => <span key={String(p.id)}>{p.name} <span className="mh-amount">{aud(p.amount)}</span> · </span>)}
                      {split.over > 0
                        ? <span className="bg-over"><span className="mh-amount">{aud(split.over)}</span> over your savings target</span>
                        : <><span className="mh-amount">{aud(split.unassigned)}</span> unassigned</>}
                    </>}
              </p>
              </dd>
            </div>
          )}
          <div className="bg-fact"><dt>Set monthly budget</dt><dd>{budgetPct !== null && <span className="bg-pct">{budgetPct}%</span>}<span className="mh-amount">{aud(budget)}</span></dd></div>
        </dl>
        <div className="bg-rollover" aria-disabled="true">
          <span>Enable rollover</span>
          <span className="bg-tip" title="Carry what you don’t spend into next month’s budget"><Info aria-hidden /><span className="sr-only">Carry what you don’t spend into next month’s budget.</span></span>
          <span className="bg-soon">Soon</span>
        </div>
      </PanelSection>
    )}>
    <section className="mh-card bg-card" aria-labelledby="bg-card-label">
      <div className="mh-card-head">
        <h2 id="bg-card-label" className="mh-card-label">Budget</h2>
        <div className="mh-card-actions">
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger className="sp-iconbtn" aria-label="Budget options"><MoreHorizontal aria-hidden /></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="mh mh-shell mh-menu hp-menu" align="end" sideOffset={6}>
                <DropdownMenu.Item className="mh-menu-item" onSelect={onEdit}><SquarePen aria-hidden /> Edit budget</DropdownMenu.Item>
                <DropdownMenu.CheckboxItem className="mh-menu-item" checked={includeUpcoming} onCheckedChange={() => void toggleUpcoming()}>
                  <CircleDollarSign aria-hidden /> Include upcoming bills
                  <DropdownMenu.ItemIndicator className="bg-menu-check"><Check aria-hidden /></DropdownMenu.ItemIndicator>
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.Item className="mh-menu-item bg-menu-danger" onSelect={() => setConfirmReset(true)}><RotateCcw aria-hidden /> Reset budget</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      <div className="mh-card-body bg-body">
        <div className="bg-left">
          <div className="bg-gauge-card">
            <div className="bg-monthnav">
              <button type="button" className="sp-iconbtn" aria-label={`Previous month, ${monthLabel(prev.year, prev.month)}`} disabled={prevKey < firstKey} onClick={() => onMonth(prevKey)}><ChevronLeft aria-hidden /></button>
              <p className="bg-month" aria-live="polite">{monthLabel(year, month)}</p>
              <button type="button" className="sp-iconbtn" aria-label={`Next month, ${monthLabel(next.year, next.month)}`} disabled={nextKey > curKey} onClick={() => onMonth(nextKey)}><ChevronRight aria-hidden /></button>
            </div>
            <div className="bd-gauge-wrap bg-gauge">
              <Gauge pct={usage?.pct ?? 0} />
              <div className="bd-gauge-text">
                <span className="bd-gauge-pct" data-wrap={withUpcoming || undefined}>{withUpcoming ? "Spent and upcoming" : "Spent"}</span>
                <span className="bd-gauge-amt mh-amount">{aud(usage?.used ?? spent)}</span>
                <span className="bd-gauge-sub">of <span className="mh-amount">{aud(budget)}</span> budget</span>
              </div>
            </div>
            <button type="button" className="sp-btn bg-edit" onClick={onEdit}>Edit budget</button>
            {summary && (
              <SummaryTile onClick={() => void ask(`Talk me through my budget for ${monthLabel(year, month)}.`)}>
                {privacy ? "Your summary is hidden while amounts are hidden." : summary}
              </SummaryTile>
            )}
          </div>
        </div>

        <div className="bg-right">
          <div className="bg-filters">
            <FilterMenu label="View by" value={view} options={VIEW_LABEL} onChange={setView} />
            <FilterMenu label="Sort by" value={sort} options={SORT_LABEL} onChange={setSort} />
          </div>
          {rows.cats.length === 0 && view === "close" && <p className="sp-muted bg-empty">No category is close to its budget.</p>}
          <ul className="bg-rows">
            {rows.cats.map((r) => {
              const left = Math.round(r.budget - r.spent) || 0;
              const near = r.pct >= 90;
              return (
                <li key={r.group}>
                  <button type="button" className="bg-row" style={catVars(r.group, data.custom)}
                    onClick={(e) => onOpenCategory(r.group, e.currentTarget)} aria-label={`${r.group}: ${privacy ? "amounts hidden" : `${aud(r.spent)} of ${aud(r.budget)}`}. Open category`}>
                    <CatIcon name={r.group} custom={data.custom} size={36} />
                    <span className="bg-row-main">
                      <span className="bg-row-top"><span className="bg-row-name">{r.group}</span><span className="bg-row-amt"><span className="mh-amount">{aud(r.spent)}</span> of <span className="mh-amount">{aud(r.budget)}</span></span></span>
                      <span className="sp-bar bg-bar"><i style={{ width: `${Math.min(100, r.pct)}%` }} /></span>
                      <span className="bg-row-sub" data-tone={near ? "bad" : undefined}>
                        {left < 0 ? <><span className="mh-amount">{aud(-left)}</span> over budget</> : <><span className="mh-amount">{aud(left)}</span> left{near ? " · close to budget" : ""}</>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.rest && view === "all" && (
            <div className="sp-inset bg-rest">
              <span className="sp-tile" aria-hidden><LayoutGrid aria-hidden /></span>
              <span className="bg-rest-name">Everything else</span>
              <span className="bg-rest-amt"><span className="mh-amount">{aud(rows.rest.spent)}</span> of <span className="mh-amount">{aud(rows.rest.budget)}</span></span>
              {rows.rest.spent > rows.rest.budget && (
                <span className="bg-row-sub" data-tone="bad"><span className="mh-amount">{aud(rows.rest.spent - rows.rest.budget)}</span> over budget</span>
              )}
            </div>
          )}
          {allocatedOver > 0 && (
            <p className="bg-row-sub bg-overset" data-tone="bad">Your category budgets add up to <span className="mh-amount">{aud(allocatedOver)}</span> more than your monthly budget.</p>
          )}
          {addable.length > 0 && (
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger className="sp-btn sp-btn--sm bg-add"><Plus aria-hidden />Add a category budget</DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="mh mh-shell mh-menu hp-menu bg-add-menu" align="start" sideOffset={6}>
                  {addable.map((c) => (
                    <DropdownMenu.Item key={c} className="mh-menu-item" onSelect={(e) => onOpenCategory(c, (e.target as HTMLElement))}>
                      <CatIcon name={c} custom={data.custom} size={24} /> {c}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </div>
      </div>

      <DialogPrimitive.Root open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="sp-scrim" />
          <DialogPrimitive.Content className="mh sp-dialog">
            <div className="sp-dialog-head">
              <DialogPrimitive.Title className="sp-h-s">Reset your budget?</DialogPrimitive.Title>
              <DialogPrimitive.Close className="sp-iconbtn sp-dialog-x" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description className="sp-dialog-lead">This removes your monthly budget and every category budget. Your transactions stay as they are.</DialogPrimitive.Description>
            <div className="sp-dialog-actions">
              <DialogPrimitive.Close className="sp-btn">Cancel</DialogPrimitive.Close>
              <button type="button" className="sp-btn sp-btn--primary" disabled={busy} onClick={() => void reset()}>Reset budget</button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </section>
    {children}
    </PanelLayout>
  );
}

function FilterMenu<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="sp-btn sp-btn--sm" aria-label={`${label}: ${options[value]}`}>{label}<ChevronDown aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh mh-shell mh-menu hp-menu" align="start" sideOffset={6}>
          <DropdownMenu.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
            {(Object.keys(options) as T[]).map((k) => (
              <DropdownMenu.RadioItem key={k} value={k} className="mh-menu-item">
                {options[k]}
                <DropdownMenu.ItemIndicator className="bg-menu-check"><Check aria-hidden /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const OUT_PAST = 6;
const OUT_AHEAD = 5;

/** Cash flow outlook: six months back, five projected (Figma 168:10135 lower card). */
function OutlookCard({ transactions, excluded, today, cash, budget, onEdit }: {
  transactions: SpendTxn[]; excluded: string[] | undefined; today: Date; cash: number | null; budget: number; onEdit: () => void;
}) {
  const privacy = usePrivacy();
  const income = useMemo(() => averageMonthlyIncome(transactions, today, 3), [transactions, today]);
  const from = firstDataKey(transactions);
  const history = useMemo(
    () => monthlyCashFlow(transactions, today.getFullYear(), today.getMonth(), OUT_PAST, excluded).filter((r) => !from || r.key >= from),
    [transactions, today, excluded, from],
  );
  const o = useMemo(() => cashOutlook({ history, cashToday: cash ?? 0, monthlyIncome: income, monthlyBudget: budget, ahead: OUT_AHEAD }), [history, cash, income, budget]);
  const end = o.months[o.months.length - 1];
  const endLabel = end ? new Date(end.year, end.month, 1).toLocaleDateString("en-AU", { month: "short" }) + ` ’${String(end.year).slice(2)}` : "";
  const showLine = cash !== null;

  // Chart geometry in real pixels (measured), so text never stretches.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [W, setW] = useState(960);
  useEffect(() => {
    if (!box) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(box);
    return () => ro.disconnect();
  }, [box]);
  const H = W < 560 ? 180 : 220, L = 44, R = 8, T = 10;
  // With the balance drawn, the bars get a band of their own under it: on the
  // balance's scale a month of income is a few pixels high.
  const band = showLine ? 96 : 0, B = showLine ? 12 : 26, full = H + (band ? band + 40 : 0);
  const vals = o.months.flatMap((x) => (showLine ? [x.balance] : [x.income, x.expenses]));
  const maxBar = Math.max(1, ...o.months.flatMap((x) => [x.income, x.expenses]));
  const maxV = Math.max(1, ...vals);
  const minV = Math.min(0, ...vals);
  const step = niceStep((maxV - minV) / 3);
  const top = Math.ceil(maxV / step) * step;
  const bottom = Math.floor(minV / step) * step;
  const y = (v: number) => T + (H - T - B) * (1 - (v - bottom) / (top - bottom || 1));
  const floor = band ? full - 26 : y(0);
  const barH = (v: number) => (band ? (band * Math.max(0, v)) / maxBar : Math.max(0, y(0) - y(Math.max(0, v))));
  const slot = (W - L - R) / Math.max(1, o.months.length);
  const cx = (i: number) => L + slot * i + slot / 2;
  const ticks: number[] = [];
  for (let v = bottom; v <= top + 0.001; v += step) ticks.push(v);
  const bw = Math.min(26, slot * 0.34);
  const lastPast = o.months.findIndex((x) => x.projected) - 1;
  const pts = o.months.map((x, i) => `${cx(i)},${y(x.balance)}`);
  const label = (x: { year: number; month: number }, i: number) => {
    const s = new Date(x.year, x.month, 1).toLocaleDateString("en-AU", { month: "short" });
    if (W < 560 && i % 2 === 1) return "";
    return x.month === 0 && i > 0 ? `${s} ’${String(x.year).slice(2)}` : s;
  };

  return (
    <section className="mh-card bg-outlook" aria-labelledby="bg-out-label">
      <div className="mh-card-head">
        <h2 id="bg-out-label" className="mh-card-label">Cash flow outlook</h2>
        <div className="mh-card-actions">
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger className="sp-iconbtn" aria-label="Cash flow outlook options"><MoreHorizontal aria-hidden /></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="mh mh-shell mh-menu hp-menu" align="end" sideOffset={6}>
                <DropdownMenu.Item className="mh-menu-item" onSelect={onEdit}><SquarePen aria-hidden /> Edit budget</DropdownMenu.Item>
                <DropdownMenu.Item className="mh-menu-item" asChild><Link to="/app/forecast"><ChevronRight aria-hidden /> Open Forecast</Link></DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      <div className="mh-card-body">
        <div className="bg-chart" ref={setBox}>
          <svg viewBox={`0 0 ${W} ${full}`} width={W} height={full} role="img" className={privacy ? "bg-chart-svg is-private" : "bg-chart-svg"}
            aria-label={privacy ? "Cash flow outlook chart, amounts hidden" : `Cash flow outlook: income, expenses and cash balance by month. Cash by ${endLabel} ${aud(o.cashEnd)}.`}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="bg-grid" />
                <text x={0} y={y(v) + 4} className="bg-tick">{privacy ? "" : audTick(v, top - bottom)}</text>
              </g>
            ))}
            {band > 0 && !privacy && <text x={0} y={floor - band + 10} className="bg-tick">{audTick(maxBar, maxBar)}</text>}
            {o.months.map((x, i) => (
              <g key={x.key} className={x.projected ? "bg-proj" : undefined}>
                <rect x={cx(i) - bw - 1} y={floor - barH(x.income)} width={bw} height={barH(x.income)} rx={Math.min(8, bw / 3, barH(x.income) / 3)} className="bg-in" />
                <rect x={cx(i) + 1} y={floor - barH(x.expenses)} width={bw} height={barH(x.expenses)} rx={Math.min(8, bw / 3, barH(x.expenses) / 3)} className="bg-out" />
                <text x={cx(i)} y={full - 6} textAnchor="middle" className="bg-tick">{label(x, i)}</text>
              </g>
            ))}
            {showLine && o.months.length > 0 && (
              <>
                <polyline points={pts.slice(0, lastPast + 1).join(" ")} className="bg-line" />
                <polyline points={pts.slice(Math.max(0, lastPast)).join(" ")} className="bg-line bg-line--proj" />
                {o.months.map((x, i) => <circle key={x.key} cx={cx(i)} cy={y(x.balance)} r={3.5} className="bg-dot" />)}
              </>
            )}
          </svg>
        </div>
        <ul className="bg-legend">
          <li><i className="bg-key bg-key--in" />Income</li>
          <li><i className="bg-key bg-key--out" />Expenses</li>
          {showLine && <li><i className="bg-key bg-key--line" />Cash balance</li>}
          <li className="sp-muted">Faded bars are projected</li>
        </ul>
        <Stats label="Cash flow outlook figures" items={[
          { label: "Cash today", value: cash === null ? "—" : aud(o.cashToday) },
          { label: <>Cash by {endLabel} <span className="bg-tip" title="Today’s cash plus your average income minus your set budget each month"><Info aria-hidden /><span className="sr-only">Today’s cash plus your average income minus your set budget each month.</span></span></>, value: cash === null ? "—" : aud(o.cashEnd) },
          { label: "Projected change", value: `${o.change >= 0 ? "+" : "−"}${aud(Math.abs(o.change))}`, tone: o.change < 0 ? "bad" : undefined },
        ]} />
        <p className="sp-small sp-muted bg-note">Projection uses your set budget and average income. It is an estimate, not a guarantee.</p>
      </div>
    </section>
  );
}

function niceStep(raw: number) {
  if (!(raw > 0)) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
