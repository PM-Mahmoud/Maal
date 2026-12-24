import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Archive, Check, ChartLine, ChevronDown, ChevronRight, CircleDollarSign, Landmark, PieChart, PiggyBank, Plus, RefreshCw,
  Tags, Target,
} from "lucide-react";
import { aud } from "@/components/maal/home/format";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { openAddAccount } from "../accounts/api";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "./goals.css";
import { goalsSummary, goalSuggestions, monthlyPlan, toDate, type Suggestion } from "../../../../../shared/goals.mjs";
import { useGoalsData, type Goal, type GoalsData, type Owner } from "./api";
import { GoalsToaster, useGoalActions } from "./actions";
import { GoalCard } from "./GoalCard";
import { GoalDrawer } from "./GoalDetail";
import { goalIcon, kindOf, type GoalKind } from "./meta";
import { InfoTip } from "./ui";
import { useCelebrations } from "./useCelebrations";
import { MoreText } from "../MoreText";

type Sort = "date" | "progress" | "newest" | "name";
const SORTS: Record<Sort, string> = { date: "Target date", progress: "Progress", newest: "Newest", name: "Name" };

export function GoalsFootnote() {
  return (
    <MoreText className="gl-footnote"
      lead="Projected dates are estimates. This is general information for educational purposes only and does not consider your objectives, financial situation or needs.">
      <p>Progress uses your accounts and the figures you enter. Dates assume you keep putting aside the same amount each month. Retirement and net worth goals use your account totals.</p>
    </MoreText>
  );
}

/** Root of every Goals view: `.hp` brings the signed-off Home card look, `.gl` is Goals only. */
export function GoalsRoot({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mh hp gl">
      <div className="mh-page">
        <h1 className="sr-only">{title}</h1>
        {children}
        <GoalsFootnote />
      </div>
      <GoalsToaster />
    </div>
  );
}

/**
 * Goals (/app/goals, Figma page 25 265:592): every goal set anywhere in
 * HelloMaal, in one place. Overview 265:593, card ⋯ 279:1549, drawer 276:718,
 * New goal 280:1851…, reached 282:4039, empty 282:4685, locked 282:5287,
 * mobile 583:253810…. ?goal=<id> opens the drawer, ?new=1 the New goal flow.
 */
export function GoalsPage({ goalId, openNewGoal }: { goalId?: string; openNewGoal?: boolean }) {
  const data = useGoalsData();
  const navigate = useNavigate();
  const setGoalParam = (id: string | undefined) => navigate({ to: "/app/goals", search: id ? { goal: id } : {}, replace: true });
  const actions = useGoalActions(data, { onGone: (id) => { if (goalId === id) setGoalParam(undefined); } });
  const [owner, setOwner] = useState<"all" | Owner>("all");
  const [sort, setSort] = useState<Sort>("date");
  const [showArchived, setShowArchived] = useState(false);
  const [newHandled, setNewHandled] = useState(false);

  if (openNewGoal && !newHandled && data.goals) {
    setNewHandled(true);
    actions.openNew();
    navigate({ to: "/app/goals", search: {}, replace: true });
  }

  const all = useMemo(() => (data.goals ?? []).filter((g) => !actions.hidden.has(g.id)), [data.goals, actions.hidden]);
  const live = all.filter((g) => !g.archived);
  const archived = all.filter((g) => g.archived);
  const open = goalId ? all.find((g) => g.id === goalId) ?? null : null;

  const celebrations = useCelebrations(data.goals, !!open);

  const plan = useMemo(() => monthlyPlan(live, data.savings), [live, data.savings]);
  const summary = useMemo(() => goalsSummary(live, data.today), [live, data.today]);
  const suggestions = useMemo(() => goalSuggestions(live, {
    unassigned: data.budgetSet ? plan.unassigned : 0,
    monthlyExpenses: data.monthlyExpenses,
    debts: (data.ctx?.accounts ?? []).filter((a) => a.kind === "debt").map((a) => ({ name: a.name, balance: a.balance })),
  }), [live, plan.unassigned, data.budgetSet, data.monthlyExpenses, data.ctx]);

  const shown = useMemo(() => {
    const list = (showArchived ? archived : live).filter((g) => owner === "all" || g.owner === owner);
    const due = (g: Goal) => toDate(g.target_date)?.getTime() ?? Number.POSITIVE_INFINITY;
    return [...list].sort((a, b) => {
      if (sort === "progress") return b.progress_pct - a.progress_pct;
      if (sort === "newest") return String(b.created_at).localeCompare(String(a.created_at));
      if (sort === "name") return a.name.localeCompare(b.name);
      return due(a) - due(b) || a.name.localeCompare(b.name);
    });
  }, [live, archived, owner, sort, showArchived]);

  const onSuggestion = (s: Suggestion) => {
    if (s.id === "unassigned") actions.openNew();
    else actions.openNew({ kind: s.kind as GoalKind, target: s.amount });
  };

  const header = (
    <div className="gl-head">
      <p className="gl-lede">See how much to set aside each month and when you’ll get there.</p>
      <div className="gl-head-actions">
        <button type="button" className="hp-btn" onClick={() => openAdvisorPopup({ question: "How are my goals tracking, and what could help me reach them sooner?" })}>Ask about my goals</button>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => actions.openNew()}>New goal</button>
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (data.error && !data.goals) {
    body = (
      <div className="mh-card gl-pad">
        <p className="gl-muted">Your goals couldn’t load. <button type="button" className="hp-link hp-link--u" onClick={() => void data.reload()}>Try again</button></p>
      </div>
    );
  } else if (!data.goals) {
    body = <><div className="mh-card gl-skel" aria-busy="true" aria-label="Loading your goals" /><div className="gl-skel-grid"><i /><i /><i /></div></>;
  } else if (all.length === 0 && data.ctx && !data.ctx.hasAccounts) {
    body = <LockedState onConnect={() => openAddAccount()} onManual={() => actions.openNew()} />;
  } else if (all.length === 0) {
    body = (
      <>
        {header}
        <EmptyState suggestions={goalSuggestions([], { monthlyExpenses: data.monthlyExpenses, debts: (data.ctx?.accounts ?? []).filter((a) => a.kind === "debt").map((a) => ({ name: a.name, balance: a.balance })) })}
          onNew={() => actions.openNew()} onSuggestion={onSuggestion} />
        <SourcesCard data={data} goals={[]} empty />
      </>
    );
  } else {
    const counts = { all: live.length, me: live.filter((g) => g.owner === "me").length, partner: live.filter((g) => g.owner === "partner").length, shared: live.filter((g) => g.owner === "shared").length };
    body = (
      <>
        {header}
        <SourcesCard data={data} goals={live} />
        <div className="gl-stats">
          <Stat label="Active goals" info="Goals you’re still working towards. Reached and archived goals aren’t counted.">
            <span className="gl-num-l">{summary.active}</span>
            <small>{summary.onTrack} on track{summary.behind ? ` · ${summary.behind} behind` : ""}</small>
          </Stat>
          <Stat label="Saved so far" info="The total in goals funded from your savings: accounts, categories and goals you update yourself. Debt, super and net worth goals aren’t included.">
            <span className="gl-num-l mh-amount">{aud(summary.saved)}</span>
            <small>Across goals funded from your savings</small>
          </Stat>
          <Stat label="Planned this month" info="The monthly amounts you’ve set for your goals, from your Budget savings target.">
            <span className="gl-num-l mh-amount">{aud(plan.assigned)}</span>
            <small>{data.budgetSet ? <>of your <span className="mh-amount">{aud(data.savings)}</span> savings target · <span className="mh-amount">{aud(Math.abs(plan.unassigned))}</span> {plan.unassigned < 0 ? "over" : "unassigned"}</> : "Set a budget to get a savings target"}</small>
          </Stat>
        </div>
        <div className="gl-grid">
          <section className="gl-list" aria-labelledby="gl-your-goals">
            <div className="gl-list-head">
              <h2 id="gl-your-goals" className="gl-h2">{showArchived ? "Archived goals" : "Your goals"}</h2>
              {data.names.partner && !showArchived && (
                <div className="gl-filters" role="group" aria-label="Show goals for">
                  {(["all", "me", "partner", "shared"] as const).map((k) => (
                    <button key={k} type="button" className="gl-filter" aria-pressed={owner === k} onClick={() => setOwner(k)}>
                      {k === "all" ? "All" : k === "me" ? data.names.me : k === "partner" ? data.names.partner : "Shared"} {counts[k]}
                    </button>
                  ))}
                </div>
              )}
              <SortMenu sort={sort} onSort={setSort} />
            </div>
            {shown.length === 0 ? (
              <div className="mh-card gl-pad"><p className="gl-muted">{showArchived ? "No archived goals." : "No goals here yet."}</p></div>
            ) : (
              <ul className="gl-cards">
                {shown.map((g) => (
                  <GoalCard key={g.id} goal={g} ctx={data.ctx} names={data.names} today={data.today}
                    onOpen={() => setGoalParam(g.id)} onAction={(a) => actions.handle(g, a)}
                    onArchive={() => actions.handle(g, "archive")} onNewTarget={() => actions.openEdit(g, { newTarget: true })}
                    celebrate={celebrations.playing.includes(g.id)} onCelebrated={() => celebrations.done(g.id)} />
                ))}
              </ul>
            )}
            {(archived.length > 0 || showArchived) && (
              <button type="button" className="hp-link gl-archived-toggle" onClick={() => setShowArchived((v) => !v)}>
                <Archive aria-hidden />{showArchived ? "Back to your goals" : `Archived goals (${archived.length})`}
              </button>
            )}
          </section>
          <aside className="gl-side">
            <PlanCard plan={plan} goals={live} data={data} onAssign={() => actions.openPlan(null)} />
            <SuggestionsCard items={suggestions} onPick={onSuggestion} />
          </aside>
        </div>
      </>
    );
  }

  return (
    <GoalsRoot title="Goals">
      {body}
      <GoalDrawer goal={open} data={data} onClose={() => setGoalParam(undefined)} onAction={actions.handle} />
      {actions.dialogs}
    </GoalsRoot>
  );
}

function Stat({ label, info, children }: { label: string; info: string; children: React.ReactNode }) {
  return (
    <section className="mh-card gl-stat" aria-label={label}>
      <p className="mh-card-label gl-label">{label}<InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip></p>
      {children}
    </section>
  );
}

function SortMenu({ sort, onSort }: { sort: Sort; onSort: (s: Sort) => void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="gl-sort">Sort: {SORTS[sort]}<ChevronDown aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh gl-menu" align="end" sideOffset={6}>
          {(Object.keys(SORTS) as Sort[]).map((k) => (
            <DropdownMenu.Item key={k} className="gl-mitem" onSelect={() => onSort(k)}>
              {sort === k ? <Check aria-hidden /> : <span className="gl-micon-gap" />}{SORTS[k]}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** "Where goals come from" (Figma): links to the other places goals are set. */
function SourcesCard({ data, goals, empty }: { data: GoalsData; goals: Goal[]; empty?: boolean }) {
  const cats = goals.filter((g) => g.source_type === "category").length;
  const accounts = goals.filter((g) => g.source_type === "account").length;
  const forecast = goals.filter((g) => g.show_in_forecast && g.target_date).length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const tiles = [
    { to: "/app/spending/budget", icon: PiggyBank, title: "Budget",
      sub: empty ? "Turn your savings target into goals" : data.budgetSet ? <>Savings target <span className="mh-amount">{aud(data.savings)}</span>/mo</> : "Set a savings target" },
    { to: "/app/spending/categories", icon: Tags, title: "Categories", sub: empty || !cats ? "Make a category a goal" : plural(cats, "goal category", "goal categories") },
    { to: "/app", search: { tab: "accounts" }, icon: Landmark, title: "Accounts", sub: empty || !accounts ? "Track a savings account" : plural(accounts, "account tracked", "accounts tracked") },
    { to: "/app/forecast", icon: ChartLine, title: "Forecast", sub: empty || !forecast ? "See goals in your Forecast" : plural(forecast, "goal in your Forecast", "goals in your Forecast") },
  ] as const;
  return (
    <section className="mh-card gl-pad gl-sources" aria-labelledby="gl-sources-h">
      <p className="mh-card-label gl-label">Where goals come from</p>
      <h2 id="gl-sources-h" className="gl-h3">Set goals anywhere in HelloMaal</h2>
      <p className="gl-muted gl-sources-text">Goals from your Budget, Categories, Accounts and Forecast show up here, tagged with where they came from.</p>
      <div className="gl-source-tiles">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <Link key={t.title} to={t.to} search={"search" in t ? t.search : undefined} className="gl-source">
              <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
              <span><strong>{t.title}</strong><small>{t.sub}</small></span>
              <ChevronRight aria-hidden className="gl-chev" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Monthly plan (Figma): the Budget savings target split across goals. */
function PlanCard({ plan, goals, data, onAssign }: { plan: ReturnType<typeof monthlyPlan>; goals: Goal[]; data: GoalsData; onAssign: () => void }) {
  const total = Math.max(plan.savings, plan.assigned, 1);
  return (
    <section className="mh-card gl-pad gl-plan" aria-labelledby="gl-plan-h">
      <div className="gl-plan-head">
        <h2 id="gl-plan-h" className="gl-h3">Monthly plan</h2>
        <InfoTip label="About the monthly plan">Your Budget savings target is your average income less your budget. Give each goal part of it. This plans your money; it doesn’t move it.</InfoTip>
      </div>
      <p className="gl-muted">How your Budget savings target is split across goals.</p>
      {!data.budgetSet ? (
        <>
          <p className="gl-muted gl-mt">Set a budget in Spending to get a savings target to split.</p>
          <Link to="/app/spending/budget" search={{ setup: 1 }} className="gl-plan-link">Set up your budget<ChevronRight aria-hidden /></Link>
        </>
      ) : (
        <>
          <p className="gl-plan-total"><span className="gl-num-m mh-amount">{aud(plan.assigned)}</span> <span className="gl-of">of <span className="mh-amount">{aud(plan.savings)}</span> assigned</span></p>
          <div className="gl-planbar" aria-hidden>
            {plan.parts.map((p) => <i key={String(p.id)} style={{ flexGrow: p.amount / total }} />)}
            {plan.unassigned > 0 && <i className="gl-planbar-rest" style={{ flexGrow: plan.unassigned / total }} />}
          </div>
          <ul className="gl-plan-rows">
            {plan.parts.map((p) => {
              const g = goals.find((x) => x.id === p.id);
              const Icon = goalIcon(g?.category);
              return (
                <li key={String(p.id)}>
                  <span className="gl-tile gl-tile--xs" aria-hidden><Icon aria-hidden /></span>
                  <span className="gl-plan-name">{p.name}</span>
                  <span className="mh-amount">{aud(p.amount)}</span>
                </li>
              );
            })}
            <li data-rest="">
              <span className="gl-tile gl-tile--xs" aria-hidden><CircleDollarSign aria-hidden /></span>
              <span className="gl-plan-name">{plan.unassigned < 0 ? "Over your savings target" : "Unassigned"}</span>
              {plan.unassigned > 0 && <button type="button" className="hp-link gl-assign" onClick={onAssign}>Assign</button>}
              <span className="mh-amount">{aud(Math.abs(plan.unassigned))}</span>
            </li>
          </ul>
          <Link to="/app/spending/budget" className="gl-plan-link">Change savings target in Budget<ChevronRight aria-hidden /></Link>
        </>
      )}
    </section>
  );
}

/** Wraps dollar figures in suggestion copy so privacy mode hides them. */
function maskMoney(text: string) {
  return text.split(/(\$[\d,]+(?:\.\d+)?)/).map((part, i) => (i % 2 ? <span key={i} className="mh-amount">{part}</span> : part));
}

function SuggestionsCard({ items, onPick }: { items: Suggestion[]; onPick: (s: Suggestion) => void }) {
  if (!items.length) return null;
  return (
    <section className="mh-card gl-pad" aria-labelledby="gl-sugg-h">
      <h2 id="gl-sugg-h" className="gl-h3">Suggestions</h2>
      <ul className="gl-suggestions">
        {items.map((s) => {
          const Icon = s.id === "unassigned" ? CircleDollarSign : goalIcon(kindOf(s.kind));
          return (
            <li key={s.id}>
              <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
              <span className="gl-sugg-text"><strong>{maskMoney(s.title)}</strong><small>{maskMoney(s.text)}</small></span>
              <button type="button" className="gl-iconbtn gl-iconbtn--line" aria-label={`Add goal: ${s.title}`} onClick={() => onPick(s)}><Plus aria-hidden /></button>
            </li>
          );
        })}
      </ul>
      <p className="gl-fine">Suggestions are general information, not personal advice.</p>
    </section>
  );
}

function EmptyState({ suggestions, onNew, onSuggestion }: { suggestions: Suggestion[]; onNew: () => void; onSuggestion: (s: Suggestion) => void }) {
  return (
    <section className="mh-card gl-empty" aria-labelledby="gl-empty-h">
      <span className="gl-tile gl-tile--lg" aria-hidden><Target aria-hidden /></span>
      <h2 id="gl-empty-h" className="gl-serif">Give your money a purpose</h2>
      <p>Set a goal here or from your Budget, a spending category or your Forecast. Progress updates from your accounts.</p>
      <button type="button" className="hp-btn hp-btn--ink" onClick={onNew}>New goal</button>
      <ul className="gl-quick">
        {suggestions.map((s) => {
          const Icon = goalIcon(kindOf(s.kind));
          return (
            <li key={s.id}>
              <button type="button" onClick={() => onSuggestion(s)}>
                <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
                <span><strong>{s.title.replace(/^Build an /, "").replace(/^Save for an? /, "").replace(/^./, (c) => c.toUpperCase())}</strong><small>{s.text}</small></span>
                <Plus aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="gl-fine">Suggestions are general information, not personal advice.</p>
    </section>
  );
}

const BENEFITS = [
  { icon: RefreshCw, title: "Progress that updates itself", text: "Link a goal to an account, a category or a total." },
  { icon: PieChart, title: "A plan for your savings", text: "Split your Budget savings target across goals." },
  { icon: ChartLine, title: "Goals in your Forecast", text: "See each dated goal on your Forecast chart." },
];

/** Locked (Figma 282:5287): no accounts and no goals yet. Bank feeds are coming, so this adds accounts by hand. */
function LockedState({ onConnect, onManual }: { onConnect: () => void; onManual: () => void }) {
  return (
    <div className="gl-locked">
      <section className="gl-hero" aria-labelledby="gl-hero-h">
        <h2 id="gl-hero-h" className="gl-hero-title"><em>Reach</em> your goals, one month at a time</h2>
        <p>Add your accounts and your goals update as you save, pay down debt or grow your super.</p>
        <div className="gl-hero-actions">
          <button type="button" className="gl-btn-light" onClick={onConnect}>Add your accounts</button>
          <button type="button" className="gl-btn-glass" onClick={onManual}>Add a goal I’ll track myself</button>
        </div>
      </section>
      <ul className="gl-benefits">
        {BENEFITS.map(({ icon: Icon, title, text }) => (
          <li key={title} className="mh-card gl-pad">
            <span className="gl-tile gl-tile--sm" aria-hidden><Icon aria-hidden /></span>
            <strong>{title}</strong>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

