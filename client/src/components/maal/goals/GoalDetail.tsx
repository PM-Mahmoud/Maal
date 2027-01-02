import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import { Link } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeftRight, ArrowUpRight, ChartLine, ChevronLeft, ChevronRight, CircleCheck, Flag, ListChecks, Pencil, Sparkles, Tag, X,
} from "lucide-react";
import { aud, signedCents } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { firstDayOfMonths } from "@/lib/transactions.functions";
import { useCountedRows } from "@/lib/spending-data";
import { isoDay } from "../../../../../shared/spending-overview.mjs";
import { MONTHS } from "../spending/breakdown/useBreakdownData";
import { getAccountHistory, getAccountTransactions, type AccountTxn } from "../accounts/api";
import { canPlan, goalMilestones, leftToGo, monthsBetween, planBounds, planForMonth, progressSeries, projectedDate, toDate, type Point } from "../../../../../shared/goals.mjs";
import { updateGoal, type Goal, type GoalsData } from "./api";
import { GoalChart } from "./GoalChart";
import { dayMonthYear, goalIcon, monthYear, ownerName, OwnerTag, sourceText, StatusChip, statusInfo, tracksInfo, tracksText } from "./meta";
import { GoalMenu, InfoTip, Segmented, type MenuAction } from "./ui";

type Activity = { id: string; title: string; date: string; sub: string; amount: number };

/** Recent activity and chart history for a goal linked to one account or one category. */
function useGoalHistory(goal: Goal | null, data: GoalsData) {
  const [accountTxns, setAccountTxns] = useState<AccountTxn[] | null>(null);
  const [accountHistory, setAccountHistory] = useState<Point[] | null>(null);
  const key = goal?.source_type === "account" && goal.source_ref?.startsWith("cash:") ? goal.source_ref : null;
  useEffect(() => {
    setAccountTxns(null); setAccountHistory(null);
    if (!key) return;
    let live = true;
    getAccountTransactions(key).then((t) => { if (live) setAccountTxns(t); }).catch(() => { if (live) setAccountTxns([]); });
    getAccountHistory(key).then((h) => { if (live) setAccountHistory(h.map((p) => ({ date: p.date, value: Number(p.value) }))); }).catch(() => {});
    return () => { live = false; };
  }, [key]);

  const ref = goal?.source_type === "category" ? goal.source_ref : null;
  const tagged = useCountedRows(ref ? { from: firstDayOfMonths(MONTHS), to: isoDay(data.today), category: ref } : null);

  return useMemo(() => {
    if (!goal) return { activity: [] as Activity[], history: null as Point[] | null, supported: false, loading: false };
    if (goal.source_type === "category") {
      const rows = tagged.rows.filter((t) => t.category_group === goal.source_ref)
        .map((t) => ({ id: String(t.id), date: String(t.post_date || "").slice(0, 10), amount: -Number(t.amount) || 0, title: String(t.description || "Transaction") }))
        .filter((t) => t.date)
        .sort((a, b) => a.date.localeCompare(b.date));
      let run = 0;
      const history = rows.map((r) => { run += r.amount; return { date: r.date, value: Math.max(0, run) }; });
      const activity = [...rows].reverse().map((r) => ({ id: r.id, title: r.title, date: r.date, sub: `${goal.source_ref} category`, amount: r.amount }));
      return { activity, history: history.length ? history : null, supported: true, loading: tagged.loading };
    }
    if (key) {
      const activity = (accountTxns ?? []).map((t) => ({
        id: String(t.id), title: String(t.merchant_name || t.description || "Transaction"),
        date: String(t.post_date || "").slice(0, 10), sub: "", amount: Number(t.amount) || 0,
      })).filter((t) => t.date).sort((a, b) => b.date.localeCompare(a.date));
      return { activity, history: accountHistory && accountHistory.length ? accountHistory : null, supported: true, loading: accountTxns === null };
    }
    return { activity: [] as Activity[], history: null, supported: false, loading: false };
  }, [goal, tagged.rows, tagged.loading, key, accountTxns, accountHistory]);
}

function Insight({ goal, today, onMonthly, onEdit, onReachedArchive, onNewTarget }: { goal: Goal; today: Date; onMonthly: () => void; onEdit: () => void; onReachedArchive: () => void; onNewTarget: () => void }) {
  const s = statusInfo(goal, today);
  const monthly = goal.monthly_amount && goal.monthly_amount > 0 ? goal.monthly_amount : null;
  let text: ReactNode;
  let action: ReactNode = <button type="button" className="hp-link hp-link--u" onClick={onMonthly}>Change monthly amount</button>;
  if (s.key === "reached") {
    // An archived goal keeps its result: take it out of the archive first to go again.
    text = goal.archived ? "You reached this goal." : "You reached this goal. Archive it, or set a new target to keep going.";
    action = goal.archived ? null : (
      <span className="gl-insight-actions">
        <button type="button" className="hp-link hp-link--u" onClick={onNewTarget}>Set a new target</button>
        <button type="button" className="hp-link hp-link--u" onClick={onReachedArchive}>Archive goal</button>
      </span>
    );
  } else if (s.key === "missing") {
    text = "The account this goal follows was removed, so its progress has stopped. If you paid it off or got there, mark the goal as reached. If not, choose something else to track.";
    action = <button type="button" className="hp-link hp-link--u" onClick={onEdit}>Choose what to track</button>;
  } else if (s.overdue) {
    text = <>Your target date has passed with <span className="mh-amount">{aud(leftToGo(goal))}</span> to go. Set a new date to see what it would take each month.</>;
    action = <button type="button" className="hp-link hp-link--u" onClick={onEdit}>Change target date</button>;
  } else if (s.key === "tracking") {
    text = "Super, investments and net worth grow with markets and contributions, so we don’t draw a straight line to your target. Your Forecast projects them year by year.";
    action = <Link to="/app/forecast" className="hp-link hp-link--u">Open your Forecast</Link>;
  } else if (s.projected && monthly) {
    const due = toDate(goal.target_date);
    const late = due ? monthsBetween(new Date(due.getFullYear(), due.getMonth(), 1), s.projected) : 0;
    text = <>At <span className="mh-amount">{aud(monthly)}</span> a month you would reach <span className="mh-amount">{aud(goal.target_amount)}</span> around {monthYear(s.projected)}{late > 0 ? `, ${late} month${late === 1 ? "" : "s"} after your target` : ""}.{late > 0 && s.need ? <> Putting aside <span className="mh-amount">{aud(s.need)}</span> a month gets you there by {monthYear(goal.target_date)}.</> : null}</>;
  } else if (s.projected) {
    text = <>At the pace since you set it, you would reach <span className="mh-amount">{aud(goal.target_amount)}</span> around {monthYear(s.projected)}.</>;
  } else if (s.need) {
    text = <>Putting aside <span className="mh-amount">{aud(s.need)}</span> a month gets you there by {monthYear(goal.target_date)}.</>;
    action = <button type="button" className="hp-link hp-link--u" onClick={onMonthly}>Set a monthly amount</button>;
  } else {
    text = "Set a monthly amount from your savings target to see when you’ll reach this goal.";
    action = <button type="button" className="hp-link hp-link--u" onClick={onMonthly}>Set a monthly amount</button>;
  }
  return (
    <div className="gl-insight">
      <Sparkles aria-hidden />
      <div><p>{text}</p>{action}</div>
    </div>
  );
}

function Rows({ goal, data, onMonthly, onEdit }: { goal: Goal; data: GoalsData; onMonthly: () => void; onEdit: () => void }) {
  const owner = goal.owner === "shared" ? `Shared · ${data.names.me} and ${data.names.partner || "your partner"}` : ownerName(goal.owner, data.names);
  const rows: [string, ReactNode, ReactNode?][] = [
    ["Monthly from savings", goal.monthly_amount ? <span className="mh-amount">{aud(goal.monthly_amount)}</span> : "Not set",
      !goal.reached && !goal.archived ? <button type="button" className="gl-edit" aria-label="Change monthly amount" onClick={onMonthly}><Pencil aria-hidden /></button> : null],
    ["Target date", goal.target_date ? monthYear(goal.target_date) : "Not set",
      <button type="button" className="gl-edit" aria-label="Edit target date" onClick={onEdit}><Pencil aria-hidden /></button>],
    [goal.source_type === "debts" || goal.source_ref?.startsWith("debt:") ? "Left to pay" : "Left to save", <span className="mh-amount">{aud(leftToGo(goal))}</span>],
    ["Owner", owner],
    ["Tracks", tracksText(goal, data.ctx), <InfoTip label="About what this goal tracks">{tracksInfo(goal)}</InfoTip>],
    ["Started", monthYear(goal.created_at)],
  ];
  return (
    <dl className="gl-rows">
      {rows.map(([k, v, extra]) => (
        <div key={k}><dt>{k}</dt><dd>{v}{extra}</dd></div>
      ))}
    </dl>
  );
}

function ForecastLink({ goal }: { goal: Goal }) {
  if (!goal.show_in_forecast || !goal.target_date) return null;
  return (
    <Link to="/app/forecast" className="gl-linked">
      <span className="gl-tile gl-tile--sm" aria-hidden><ChartLine aria-hidden /></span>
      <span><strong>In your Forecast</strong><small>Goal marker · {monthYear(goal.target_date)}</small></span>
      <span className="gl-view">View<ChevronRight aria-hidden /></span>
    </Link>
  );
}

function ActivityList({ items, limit, loading }: { items: Activity[]; limit: number; loading: boolean }) {
  if (loading) return <div className="mh-skel" style={{ height: 120 }} />;
  if (!items.length) return <p className="gl-muted">No transactions yet.</p>;
  return (
    <ul className="gl-activity">
      {items.slice(0, limit).map((a) => (
        <li key={a.id}>
          <span className="gl-tile gl-tile--sm" aria-hidden><ArrowLeftRight aria-hidden /></span>
          <span className="gl-act-main"><strong>{a.title}</strong><small>{dayMonthYear(a.date)}{a.sub ? ` · ${a.sub}` : ""}</small></span>
          <span className="gl-act-amt mh-amount" data-tone={a.amount > 0 ? "good" : undefined}>{signedCents(a.amount).replace(/\.00$/, "")}</span>
        </li>
      ))}
    </ul>
  );
}

function Legend({ goal }: { goal: Goal }) {
  return (
    <ul className="gl-legend" aria-label="Legend">
      <li><i data-k="saved" />{goal.source_type === "debts" || goal.source_ref?.startsWith("debt:") ? "Repaid" : "Saved"}</li>
      {goal.monthly_amount ? <li><i data-k="proj" /><span>Projected at <span className="mh-amount">{aud(goal.monthly_amount)}</span>/mo</span></li> : null}
    </ul>
  );
}

function Headline({ goal, today }: { goal: Goal; today: Date }) {
  const s = statusInfo(goal, today);
  const pct = Math.max(0, Math.min(100, goal.progress_pct || 0));
  const left = leftToGo(goal);
  return (
    <>
      <p className="gl-big"><span className="gl-num-xl mh-amount">{aud(goal.current_amount)}</span> <span className="gl-of">of <span className="mh-amount">{aud(goal.target_amount)}</span></span></p>
      <div className="gl-bar gl-bar--lg" data-reached={s.key === "reached" ? "" : undefined} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
      <p className="gl-statusline">
        <StatusChip status={s} />
        <span>{pct}%{left > 0 ? <> · <span className="mh-amount">{aud(left)}</span> to go</> : ""}{goal.target_date ? ` · Target ${monthYear(goal.target_date)}` : s.projected ? ` · Est. ${monthYear(s.projected)}` : ""}</span>
      </p>
    </>
  );
}

function SourceLine({ goal, data }: { goal: Goal; data: GoalsData }) {
  const src = sourceText(goal, data.ctx);
  const Icon = goal.source_type === "category" ? Tag : src.icon;
  return (
    <p className="gl-meta"><OwnerTag owner={goal.owner} names={data.names} /><span aria-hidden>·</span><span className="gl-src"><Icon aria-hidden />{src.text}</span></p>
  );
}

/**
 * Goal detail as a side drawer (Figma 276:718, ⋯ 279:1081) on desktop and a
 * bottom sheet on phones (583:254187). "Open full page" goes to /app/goals/:id.
 */
export function GoalDrawer({ goal, data, onClose, onAction }: {
  goal: Goal | null; data: GoalsData; onClose: () => void; onAction: (g: Goal, a: MenuAction) => void;
}) {
  const privacy = usePrivacy();
  const h = useGoalHistory(goal, data);
  const series = useMemo(() => (goal ? progressSeries(goal, data.today, h.history) : null), [goal, data.today, h.history]);
  const Icon = goalIcon(goal?.category);
  // Closing puts the keyboard back on the card that opened this.
  const last = useRef<string | null>(null);
  useEffect(() => { if (goal) last.current = goal.id; }, [goal]);
  const backToCard = (e: Event) => {
    const card = last.current && document.querySelector<HTMLElement>(`[data-goal="${CSS.escape(last.current)}"]`);
    if (card) { e.preventDefault(); card.focus({ preventScroll: true }); }
  };
  return (
    <Dialog.Root open={!!goal} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="gl-scrim gl-scrim--drawer" />
        <Dialog.Content className="mh hp gl-drawer" aria-describedby={undefined} onCloseAutoFocus={backToCard}>
          {goal && series && (
            <>
              <span className="gl-grabber" aria-hidden />
              <div className="gl-drawer-bar">
                <Link to="/app/goals/$goalId" params={{ goalId: goal.id }} className="hp-btn"><ArrowUpRight aria-hidden />Open full page</Link>
                <span className="gl-spacer" />
                <GoalMenu label={goal.name} showOpen={false} showMonthly={false} reached={goal.reached} archived={goal.archived}
                  canForecast={goal.show_in_forecast && !!goal.target_date} onAction={(a) => onAction(goal, a)} triggerClass="gl-iconbtn gl-iconbtn--line" />
                <Dialog.Close className="gl-iconbtn gl-iconbtn--line" aria-label="Close"><X aria-hidden /></Dialog.Close>
              </div>
              <div className="gl-drawer-body">
                <div className="gl-dhero">
                  <span className="gl-tile gl-tile--lg" aria-hidden><Icon aria-hidden /></span>
                  <div>
                    <Dialog.Title className="gl-dname">{goal.name}</Dialog.Title>
                    <SourceLine goal={goal} data={data} />
                  </div>
                </div>
                <Headline goal={goal} today={data.today} />
                <Insight goal={goal} today={data.today} onMonthly={() => onAction(goal, "monthly")} onEdit={() => onAction(goal, "edit")} onReachedArchive={() => onAction(goal, "archive")} onNewTarget={() => onAction(goal, "new_target")} />
                <div className="gl-section-head"><h3>Progress</h3><Legend goal={goal} /></div>
                <GoalChart past={series.past} projected={series.projected} target={goal.target_amount} targetDate={goal.target_date} privacy={privacy} />
                <Rows goal={goal} data={data} onMonthly={() => onAction(goal, "monthly")} onEdit={() => onAction(goal, "edit")} />
                <ForecastLink goal={goal} />
                {h.supported && (
                  <section className="gl-drawer-activity">
                    <div className="gl-section-head"><h3>Recent activity</h3><Link to="/app/transactions" className="hp-link">See all in Transactions<ChevronRight aria-hidden /></Link></div>
                    <ActivityList items={h.activity} loading={h.loading} limit={3} />
                  </section>
                )}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** "Jul 2027", or "in over 40 years" for a plan too slow to draw. */
const finishText = (d: Date, today: Date) => (d.getFullYear() - today.getFullYear() > 40 ? "in over 40 years" : monthYear(d));

/** Move the finish: a slider for the monthly amount, and Save once it differs. Only the monthly amount is saved. */
function PlanRow({ goal, today, monthly, finish, onMonthly, onDone }: {
  goal: Goal; today: Date; monthly: number | null; finish: Date | null;
  onMonthly: (v: number) => void; onDone: () => void;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const privacy = usePrivacy();
  const { start, min, max, step } = useMemo(() => planBounds(goal, today), [goal, today]);
  const value = monthly ?? start;
  const changed = monthly !== null && monthly !== goal.monthly_amount;
  async function save() {
    setBusy(true); setError(null);
    slider.current?.focus({ preventScroll: true }); // Save goes away once saved
    try { await updateGoal(goal.id, { monthly_amount: monthly }); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="gl-plan">
      <p className="gl-plan-top">
        <span><b className="gl-num-m mh-amount">{aud(value)}</b> a month</span>
        <span>{finish ? <>Done <b className="gl-num-m">{finishText(finish, today)}</b></> : null}</span>
      </p>
      <input ref={slider} type="range" min={Math.min(min, value)} max={Math.max(max, value)} step={step} value={value} aria-label="Monthly amount"
        aria-valuetext={`${privacy ? "Amount hidden" : `${aud(value)} a month`}${finish ? `, done ${finishText(finish, today)}` : ""}`}
        style={{ "--at": `${((value - Math.min(min, value)) / Math.max(1, Math.max(max, value) - Math.min(min, value))) * 100}%` } as CSSProperties}
        onChange={(e) => { setError(null); onMonthly(Number(e.target.value)); }} />
      {changed && (
        <div className="gl-plan-save">
          <span className="gl-muted">{goal.monthly_amount ? <>Now <span className="mh-amount">{aud(goal.monthly_amount)}</span></> : "Not set yet"}</span>
          <button type="button" className="hp-btn" onClick={() => { onDone(); slider.current?.focus({ preventScroll: true }); }} disabled={busy}>Undo</button>
          <button type="button" className="hp-btn hp-btn--ink" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      )}
      {error && <p className="gl-muted" role="alert">{error}</p>}
    </div>
  );
}

/** Full-page goal detail (Figma 276:869): chart with ranges, details, linked, activity, milestones. */
export function GoalFullPage({ goal, data, onAction }: { goal: Goal; data: GoalsData; onAction: (g: Goal, a: MenuAction) => void }) {
  const privacy = usePrivacy();
  const [range, setRange] = useState<"1y" | "5y" | "all">("all");
  const h = useGoalHistory(goal, data);
  // A monthly amount being tried out. Nothing is saved until Save.
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [goal.id, goal.monthly_amount]);
  const planning = canPlan(goal, data.today);
  const shown = useMemo(() => (planning && draft !== null ? { ...goal, monthly_amount: draft } : goal), [goal, draft, planning]);
  const series = useMemo(() => progressSeries(shown, data.today, h.history), [shown, data.today, h.history]);
  const finish = planning ? projectedDate(shown, data.today) : null;
  const tryDate = (d: Date) => {
    const p = planForMonth(goal, d, data.today);
    if (!p) return;
    const b = planBounds(goal, data.today);
    setDraft(Math.min(b.max, Math.max(b.min, p.monthly)));
  };
  // Amounts are round, so one month on can round back to the same finish: go on until it moves.
  const moveFinish = (from: Date, by: number) => {
    for (let k = by; Math.abs(k) <= 480; k += Math.sign(by)) {
      const p = planForMonth(goal, new Date(from.getFullYear(), from.getMonth() + k, 1), data.today);
      if (!p) return;
      if (p.date.getTime() !== from.getTime() && Math.sign(p.date.getTime() - from.getTime()) === Math.sign(by)) { tryDate(p.date); return; }
      if (from.getMonth() + k + from.getFullYear() * 12 <= data.today.getMonth() + data.today.getFullYear() * 12) return;
    }
  };
  const milestones = useMemo(() => goalMilestones(goal, data.today), [goal, data.today]);
  const Icon = goalIcon(goal.category);
  return (
    <div className="gl-full">
      <Link to="/app/goals" className="gl-back"><ChevronLeft aria-hidden />Goals</Link>
      <header className="gl-full-head">
        <span className="gl-tile gl-tile--lg" aria-hidden><Icon aria-hidden /></span>
        <div className="gl-full-title">
          <h2>{goal.name}</h2>
          <SourceLine goal={goal} data={data} />
        </div>
        <div className="gl-full-actions">
          <button type="button" className="hp-btn" onClick={() => openAdvisorPopup({ question: `How is my ${goal.name} goal tracking, and what affects it?` })}>Ask HelloMaal AI</button>
          <button type="button" className="hp-btn" onClick={() => onAction(goal, "edit")}>Edit goal</button>
          <GoalMenu label={goal.name} showOpen={false} showEdit={false} showMonthly={false} reached={goal.reached} archived={goal.archived}
            canForecast={goal.show_in_forecast && !!goal.target_date} onAction={(a) => onAction(goal, a)} triggerClass="gl-iconbtn gl-iconbtn--line" />
        </div>
      </header>
      {goal.archived && <p className="gl-banner">This goal is archived. Restore it from the ⋯ menu to track it again.</p>}
      <PanelLayout label="Goal details" panel={(
        <>
          <PanelSection id="goal.details" title="Details" short="Details" icon={ListChecks} open>
            <Rows goal={goal} data={data} onMonthly={() => onAction(goal, "monthly")} onEdit={() => onAction(goal, "edit")} />
          </PanelSection>
          {goal.show_in_forecast && goal.target_date && (
            <PanelSection id="goal.linked" title="Forecast" short="Forecast" icon={ChartLine} open>
              <ForecastLink goal={goal} />
            </PanelSection>
          )}
        <PanelSection id="goal.milestones" title="Milestones" short="Steps" icon={Flag} open>
          <ul className="gl-milestones">
            {milestones.map((m) => (
              <li key={m.pct} data-reached={m.reached ? "" : undefined}>
                {m.reached ? <CircleCheck aria-hidden /> : <Flag aria-hidden />}
                <span><strong>{m.pct}% · <span className="mh-amount">{aud(m.amount)}</span></strong>
                  <small className={m.reached ? "sr-only" : undefined}>{m.reached ? "Reached" : m.est ? `Est. ${monthYear(m.est)}` : "No estimate yet"}</small></span>
              </li>
            ))}
          </ul>
        </PanelSection>
        </>
      )}>
        <section className="mh-card gl-pad" aria-label="Progress">
          <Headline goal={shown} today={data.today} />
          <div className="gl-section-head gl-mt">
            <Legend goal={shown} />
            <Segmented label="Chart range" value={range} onChange={setRange} options={[{ value: "1y", label: "1Y" }, { value: "5y", label: "5Y" }, { value: "all", label: "All" }]} />
          </div>
          <GoalChart past={series.past} projected={series.projected} target={goal.target_amount} targetDate={goal.target_date} privacy={privacy} height={260} range={range}
            plan={planning && finish ? {
              label: finishText(finish, data.today),
              saved: projectedDate(goal, data.today),
              months: monthsBetween(data.today, finish),
              onDate: tryDate,
              onMove: (by) => moveFinish(finish, by),
            } : undefined} />
          {planning && <PlanRow key={goal.id} goal={goal} today={data.today} monthly={draft} finish={finish} onMonthly={setDraft} onDone={() => setDraft(null)} />}
          {/* The slider says the rest: words only when the plan runs late. */}
          {(!planning || statusInfo(shown, data.today).key === "behind") && <Insight goal={shown} today={data.today} onMonthly={() => onAction(goal, "monthly")} onEdit={() => onAction(goal, "edit")} onReachedArchive={() => onAction(goal, "archive")} onNewTarget={() => onAction(goal, "new_target")} />}
        </section>
        {h.supported && (
          <section className="mh-card gl-pad" aria-labelledby="gl-act-h">
            <div className="gl-section-head"><h2 id="gl-act-h" className="mh-title">Recent activity</h2><Link to="/app/transactions" className="hp-link">See all<ChevronRight aria-hidden /></Link></div>
            <ActivityList items={h.activity} loading={h.loading} limit={5} />
          </section>
        )}
      </PanelLayout>
    </div>
  );
}
