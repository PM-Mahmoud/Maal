// Financial health (/app/financial-health, Figma page 26 "Financial health"):
// overview 333:4557 (HelloMaal Score, its parts, About you, steps). A part, or
// About you (?part=about), shows its figures and answers and is where they
// change (?edit=<section|all>); there is no separate profile. All steps 325:31 with tabs
// (?view=steps&tab=), step panel 328:711 (?step=), How the score works
// 337:5662, locked 339:6591; mobile frames
// 554:72633 and 583:224660… (same components, one column).
import { useEffect, useMemo, useRef, useState } from "react";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeft, CalendarCheck2, ChevronDown, ChevronRight, CircleCheck, CircleDashed, Gauge, Hourglass,
  Info, Landmark, RefreshCw, TrendingDown, TrendingUp, X, ListOrdered,
} from "lucide-react";
import { easeOut } from "../../../../../shared/motion.mjs";
import { usePlayOnce } from "@/components/maal/motion/usePlayOnce";
import { useView } from "@/components/maal/home/prefs";
import { openAddAccount } from "@/components/maal/accounts/api";
import { FooterNote } from "@/components/maal/app/FooterNote";
import { refreshRecommendationActions, type RecommendationAction } from "@/lib/recommendation-actions.functions";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "./health.css";
import {
  doneSteps, historyPoints, openSteps, shortDate, useHealth, type HealthData, type Part, type PartCheck, type PartInput,
} from "./api";
import type { SectionKey } from "@/components/maal/settings/api";
import { DetailsDrawer } from "./details/DetailsDrawer";
import { DetailsFlow, questions } from "./details/DetailsFlow";
import { askAboutStep, StepPanel, useStepActions, type StepActions } from "./StepPanel";
import { FH_TOASTER, FhDialog, HealthToaster, PART_ICONS, SegBar, StepCard, maskMoney, money } from "./ui";

export type HealthView = "overview" | "steps";
/** One section's edit panel, or "all" for the guided flow. */
export type EditTarget = SectionKey | "all";
export type StepTab = "todo" | "progress" | "done" | "dismissed";
const TABS: { key: StepTab; label: string }[] = [
  { key: "todo", label: "To do" }, { key: "progress", label: "In progress" }, { key: "done", label: "Done" }, { key: "dismissed", label: "Dismissed" },
];
/** Set once this browser has shown the score reveal; later visits show the score straight away. */
const REVEAL_KEY = "maal.score.revealed";

type PartKey = "savings" | "debt" | "super" | "wealth" | "protection" | "about";
type Search = { view?: "steps"; part?: PartKey; step?: string; tab?: StepTab; edit?: EditTarget };

/** What this page adds to the disclaimer. It joins the app footer, so there is one note at the bottom. */
function HealthFootnote({ steps }: { steps?: boolean }) {
  return (
    <FooterNote>
      {steps
        ? "These steps don’t consider your objectives, financial situation or needs."
        : "Your HelloMaal Score isn’t a credit score, and doesn’t consider your objectives, financial situation or needs."}
    </FooterNote>
  );
}

export function HealthPage({ view, part, stepId, tab, edit }: { view: HealthView; part?: string; stepId?: string; tab: StepTab; edit?: EditTarget }) {
  const { data, error, busy, reload, patchStep } = useHealth();
  const navigate = useNavigate();
  const go = (s: Search, replace = false) => navigate({ to: "/app/financial-health", search: s, replace });
  const here: Search = { ...(view === "steps" ? { view, tab } : {}), ...(part ? { part: part as PartKey } : {}) };
  const openStep = (id: string | undefined) => go({ ...here, ...(id ? { step: id } : {}) }, true);
  // Closing a panel puts focus back on what opened it.
  const opener = useRef<HTMLElement | null>(null);
  function onEdit(target: EditTarget | undefined) {
    if (target && !edit) opener.current = document.activeElement as HTMLElement | null;
    void go({ ...here, ...(target ? { edit: target } : {}) }, true);
    if (!target) setTimeout(() => { if (opener.current?.isConnected) opener.current.focus({ preventScroll: true }); }, 50);
  }
  /** The guided flow ends at the score. */
  function flowDone() {
    void go({}, true);
    setTimeout(() => document.querySelector(".fh-score")?.scrollIntoView({ block: "center" }), 80);
  }
  /** After an edit panel saves: read the score again and say what it did. */
  async function detailsSaved() {
    const before = data?.score.score ?? null;
    onEdit(undefined);
    const after = (await reload())?.score.score ?? null;
    const message = after === null || after === before ? "Saved" : before === null ? `Your score is ready: ${after}` : `Saved. Score ${before} to ${after}`;
    toast(message, { toasterId: FH_TOASTER, icon: <CircleCheck aria-hidden /> });
  }
  const actions = useStepActions({ onChange: patchStep, onReload: () => void reload() });
  const [refreshing, setRefreshing] = useState(false);

  const step = stepId && data ? data.steps.find((s) => s.id === stepId) ?? null : null;

  async function refreshPlan() {
    setRefreshing(true);
    try { await refreshRecommendationActions(); await reload(); toast("Plan refreshed", { toasterId: FH_TOASTER, icon: <RefreshCw aria-hidden /> }); }
    catch (e) { toast(e instanceof Error ? e.message : "We couldn’t refresh your plan.", { toasterId: FH_TOASTER }); }
    finally { setRefreshing(false); }
  }
  async function start(s: RecommendationAction) {
    openStep(s.id);
    await actions.start(s);
  }

  const header = view === "steps" && (
    <div className="fh-head">
      <div className="fh-head-actions">
        <button type="button" className="hp-btn" onClick={() => void refreshPlan()} disabled={refreshing || !data} aria-busy={refreshing || undefined}>
          {refreshing ? "Refreshing…" : "Refresh plan"}
        </button>
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (error && !data) {
    body = <div className="mh-card fh-pad"><p className="fh-muted">{error} <button type="button" className="hp-link hp-link--u" onClick={() => void reload()}>Try again</button></p></div>;
  } else if (!data) {
    body = <Calculating />;
  } else if (!data.score.started && !part && !answered(data)) {
    body = <Locked onEdit={onEdit} />;
  } else if (!data.score.hasData && !part && view !== "steps") {
    body = <NotYet data={data} onEdit={onEdit} onPart={(p) => go({ part: p as PartKey })} onSteps={() => go({ view: "steps" })} />;
  } else if (view === "steps") {
    body = <StepsView data={data} tab={tab} onTab={(t) => go({ view: "steps", tab: t }, true)} onOpen={openStep} onStart={start} actions={actions} />;
  } else if (part) {
    body = <FactorsView data={data} part={part} onPart={(p) => go({ part: p as PartKey }, true)} onBack={() => go({})} onOpen={openStep} actions={actions} onEdit={onEdit} />;
  } else {
    body = <Overview data={data} onEdit={onEdit} onPart={(p) => go({ part: p as PartKey })} onOpen={openStep} onStart={start} actions={actions} />;
  }

  return (
    <div className="mh hp fh" aria-busy={busy || undefined}>
      <div className="mh-page">
        <h1 className="sr-only">Financial health</h1>
        {header}
        {body}
        <HealthFootnote steps={view === "steps"} />
      </div>
      {data && <StepPanel step={step} onClose={() => openStep(undefined)} actions={actions} onEdit={onEdit} />}
      {data && edit && (edit === "all"
        ? <DetailsFlow data={data} onReload={reload} onClose={() => onEdit(undefined)} onDone={flowDone} onRisk={() => onEdit("risk")} />
        : <DetailsDrawer fp={data.details} section={edit} onClose={() => onEdit(undefined)} onSaved={() => void detailsSaved()} />)}
      {actions.dialog}
      <HealthToaster />
    </div>
  );
}

/** Something has been answered, even if the score can't use it yet. */
const answered = (data: HealthData) => Object.values(data.details.values).some((s) => Object.values(s).some((v) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)));

/** Parts that count, with their score known to be a number. */
const measuredParts = (parts: Part[]) => parts.flatMap((p) => (p.score === null ? [] : [{ ...p, score: p.score }]));

/* ───────────────────────── States ───────────────────────── */

function Calculating() {
  return (
    <div className="fh-stack">
      <p className="sr-only" role="status">Working out your score…</p>
      <div className="fh-grid"><div className="mh-card fh-skel" style={{ height: 230 }} /><div className="mh-card fh-skel" style={{ height: 230 }} /></div>
      <div className="mh-card fh-skel" style={{ height: 180 }} />
    </div>
  );
}

function Locked({ onEdit }: { onEdit: (t: EditTarget) => void }) {
  return (
    <section className="mh-card fh-locked" aria-labelledby="fh-locked-h">
      <span className="fh-tile fh-tile--lg"><Landmark aria-hidden /></span>
      <h2 id="fh-locked-h" className="fh-serif">Get your HelloMaal Score</h2>
      <p className="fh-muted">Rough figures are fine.</p>
      <div className="fh-row-btns">
        <button type="button" className="hp-btn" onClick={() => openAddAccount()}>Add an account</button>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => onEdit("all")}>Add my details</button>
      </div>
    </section>
  );
}

/** Some details are in, but not enough for a score: say exactly what's missing. */
function NotYet({ data, onEdit, onPart, onSteps }: { data: HealthData; onEdit: (t: EditTarget) => void; onPart: (p: string) => void; onSteps: () => void }) {
  return (
    <div className="fh-stack fh-gap-lg">
    <PreviousNote data={data} />
    <section className="mh-card fh-pad fh-notyet" aria-labelledby="fh-notyet-h">
      <h2 id="fh-notyet-h" className="fh-serif">A few details to go</h2>
      <p className="fh-muted">You need Cash buffer, Debts vs income and one more.</p>
      <PartRows data={data} onPart={onPart} />
      <div className="fh-row-btns fh-mt">
        <button type="button" className="hp-btn" onClick={onSteps}>See steps</button>
        {data.details.missingCount > 0
          ? <button type="button" className="hp-btn hp-btn--ink" onClick={() => onEdit("all")}>Answer {questions(data.details.missingCount)}</button>
          : <button type="button" className="hp-btn hp-btn--ink" onClick={() => openAddAccount()}>Add an account</button>}
      </div>
    </section>
    </div>
  );
}

const METHOD_NOTE_KEY = "maal_fh_method_v3";
/** Explains a score that moved because the way it's worked out changed. */
function PreviousNote({ data }: { data: HealthData }) {
  const { previous, score } = data.score;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(METHOD_NOTE_KEY) !== "off"; } catch { return true; } });
  if (!open || !previous) return null;
  const now = score === null ? ` Your last score was ${previous.score}.` : score === previous.score ? ` It’s still ${score}.` : ` It was ${previous.score} and is now ${score}.`;
  return (
    <div className="fh-banner" role="status">
      <Info aria-hidden />
      <div><b>Your score works a new way.{now}</b></div>
      <button type="button" className="fh-iconbtn" aria-label="Hide this message" onClick={() => { setOpen(false); try { localStorage.setItem(METHOD_NOTE_KEY, "off"); } catch { /* ignore */ } }}><X aria-hidden /></button>
    </div>
  );
}

/* ───────────────────────── Overview ───────────────────────── */

function SectionHead({ title, sub, action, id }: { title: string; sub?: string; id?: string; action?: React.ReactNode }) {
  return (
    <div className="fh-sec-head">
      <div><h2 className="mh-title" id={id}>{title}</h2>{sub && <p className="fh-sec-sub">{sub}</p>}</div>
      {action}
    </div>
  );
}

function Overview({ data, onEdit, onPart, onOpen, onStart, actions }: {
  data: HealthData; onEdit: (t: EditTarget) => void; onPart: (p: string) => void; onOpen: (id: string) => void; onStart: (s: RecommendationAction) => void; actions: StepActions;
}) {
  const open = openSteps(data.steps);
  // Simple view leaves out how the score and the steps are worked out.
  const simple = useView() === "simple";
  return (
    <PanelLayout label="Behind your score" panel={(
      <>
        <ScoreHistory history={data.score.history} />
        {!simple && <HowRanked />}
      </>
    )}>
      <PreviousNote data={data} />
      <ScoreCard data={data} onPart={onPart} onEdit={onEdit} />
      <section aria-labelledby="fh-plan-h">
        <SectionHead id="fh-plan-h" title="Steps to consider"
          action={<Link to="/app/financial-health" search={{ view: "steps" }} className="hp-link">{open.length > 3 ? `See all ${open.length} steps` : "See all steps"} <ChevronRight aria-hidden /></Link>} />
        {open.length ? (
          <ol className="fh-steps fh-steps--row">
            {open.slice(0, 3).map((s, i) => (
              <StepCard key={s.id} step={s} top={i === 0} quiet={data.details.missingCount > 0} onOpen={() => onOpen(s.id)} onStart={() => onStart(s)} onMenu={(a) => actions.menu(s, a)} />
            ))}
          </ol>
        ) : <AllDone />}
      </section>
    </PanelLayout>
  );
}

/** How many questions are open on a part's rows, or on About you's. An answer two parts share counts on both. */
const leftIn = (data: HealthData, key: string) =>
  (key === "about" ? data.about : data.parts.find((p) => p.key === key)?.inputs ?? []).reduce((n, i) => n + i.open, 0);

/** The five parts and About you, one line each: its score, or what it still needs. */
function PartRows({ data, onPart, drawn = () => 1 }: { data: HealthData; onPart: (p: string) => void; drawn?: (i: number) => number }) {
  const simple = useView() === "simple";
  const about = leftIn(data, "about");
  const AboutIcon = PART_ICONS.about;
  return (
    <ul className="fh-parts">
      {data.parts.map((p, i) => {
        const Icon = PART_ICONS[p.key] ?? Gauge;
        const left = p.score === null ? 0 : leftIn(data, p.key);
        return (
          <li key={p.key}>
            <button type="button" onClick={() => onPart(p.key)} aria-label={`${p.label}: ${p.score === null ? "not included yet" : `${p.score} out of 100`}${simple ? "" : `, ${Math.round(p.weight * 100)}% weight`}${left ? `, ${questions(left)} left` : ""}. See factors`}>
              <span className="fh-tile fh-tile--xs"><Icon aria-hidden /></span>
              <span className="fh-part-name">{p.label}{left > 0 && <small>{left} left</small>}</span>
              {p.score === null ? <span className="fh-part-num fh-part-out">Add details</span> : <b className="fh-part-num">{Math.round(p.score * drawn(i))}</b>}
              <ChevronRight aria-hidden className="fh-chev" />
              <span className="hp-bar hp-bar--6 fh-part-bar" aria-hidden><i style={{ width: `${(p.score ?? 0) * drawn(i)}%` }} /></span>
            </button>
          </li>
        );
      })}
      <li>
        <button type="button" onClick={() => onPart("about")}>
          <span className="fh-tile fh-tile--xs"><AboutIcon aria-hidden /></span>
          <span className="fh-part-name">About you</span>
          {about ? <span className="fh-part-num fh-part-out">{about} left</span> : <span className="fh-part-num"><CircleCheck className="fh-part-done" role="img" aria-label="Complete" /></span>}
          <ChevronRight aria-hidden className="fh-chev" />
        </button>
      </li>
    </ul>
  );
}

function ScoreCard({ data, onPart, onEdit }: { data: HealthData; onPart: (p: string) => void; onEdit: (t: EditTarget) => void }) {
  const [how, setHow] = useState(false);
  const simple = useView() === "simple";
  const s = data.score;
  const value = Math.round(s.score ?? 0);
  const [first] = useState(() => { try { return !localStorage.getItem(REVEAL_KEY); } catch { return false; } });
  const [ref, t] = usePlayOnce<HTMLElement>(2.1, first);
  useEffect(() => { try { localStorage.setItem(REVEAL_KEY, "1"); } catch { /* private mode */ } }, []);
  const partIn = (i: number) => easeOut(t, 0.7 + i * 0.12, 1.5 + i * 0.12);
  const change = s.change;
  const why = change?.why;
  return (
    <section ref={ref} className="mh-card fh-pad fh-score" aria-labelledby="fh-score-label">
      <div className="fh-score-left">
        <p className="fh-label" id="fh-score-label">HelloMaal Score
          {!simple && <button type="button" className="fh-info" aria-label="How your HelloMaal Score works" onClick={() => setHow(true)}><Info aria-hidden /></button>}
        </p>
        <p className="fh-big"><span className="sr-only">{value}</span><span className="fh-num-xl" aria-hidden>{Math.round(value * easeOut(t, 0.1, 1.4))}</span><span className="fh-of">out of 100</span></p>
        <div className="fh-chips">
          {change && change.delta !== 0 && (
            <span className="fh-chip fh-chip--lift">{change.delta > 0 ? <TrendingUp aria-hidden /> : <TrendingDown aria-hidden />}{change.delta > 0 ? "Up" : "Down"} {Math.abs(change.delta)} since {shortDate(change.since)}</span>
          )}
        </div>
        {change && change.delta !== 0 && why && <p className="fh-fine">{why.label} {why.added ? "now counts" : why.removed ? "no longer counts" : `${(why.delta ?? 0) > 0 ? "up" : "down"} ${Math.abs(why.delta ?? 0)}`}</p>}
        {s.capped && <p className="fh-fine">Held at {value} until you have two weeks of expenses within reach.</p>}
        {data.details.missingCount > 0 && <button type="button" className="hp-btn hp-btn--ink fh-answer" onClick={() => onEdit("all")}>Answer {questions(data.details.missingCount)}</button>}
      </div>
      <PartRows data={data} onPart={onPart} drawn={partIn} />
      <HowScoreWorks open={how} onOpenChange={setHow} />
    </section>
  );
}

/** Closed until asked for. Nothing to show until there are two points. */
function ScoreHistory({ history }: { history: HealthData["score"]["history"] }) {
  const [by, setBy] = useState<"week" | "month">("week");
  const points = useMemo(() => historyPoints(history, by), [history, by]);
  const enough = useMemo(() => historyPoints(history, "week").length > 1, [history]);
  const max = points.length ? points[points.length - 1].at : null;
  if (!enough) return null;
  return (
    <PanelSection id="health.history" title="Score history" short="Score" icon={TrendingUp} open>
      <div className="fh-card-top">
        <div className="hp-seg" role="group" aria-label="Group score history by">
          <button type="button" aria-pressed={by === "week"} onClick={() => setBy("week")}>Weekly</button>
          <button type="button" aria-pressed={by === "month"} onClick={() => setBy("month")}>Monthly</button>
        </div>
      </div>
      {points.length < 2 ? (
        <p className="fh-muted">Your score history builds up {by === "week" ? "week by week" : "month by month"} as HelloMaal records your score.</p>
      ) : (
        <ul className="hp-history fh-bars" aria-label={`HelloMaal Score by ${by}`}>
          {points.map((p) => {
            const v = Math.max(0, Math.min(100, Math.round(Number(p.value) || 0)));
            const label = by === "week" ? shortDate(p.at) : new Date(p.at).toLocaleDateString("en-AU", { month: "short" });
            return (
              <li key={p.at} className="hp-history-col" data-last={p.at === max ? "" : undefined}>
                <span className="hp-history-bar" aria-hidden><i style={{ height: `${v}%` }} /></span>
                <b aria-label={`${label}: ${v}`}>{v}</b>
                <span>{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </PanelSection>
  );
}

function AllDone() {
  return (
    <div className="mh-card fh-pad fh-alldone">
      <span className="fh-tile fh-tile--lg"><CalendarCheck2 aria-hidden /></span>
      <h3 className="fh-h3">You’re all caught up</h3>
    </div>
  );
}

function HowRanked() {
  const rows = [
    { icon: TrendingUp, t: "Impact", b: "How far it could lift your score" },
    { icon: CalendarCheck2, t: "Urgency", b: "Deadlines such as the 30 June caps" },
    { icon: CircleCheck, t: "Confidence", b: "How complete your data is" },
    { icon: Hourglass, t: "Effort", b: "How long it takes" },
  ];
  return (
    <PanelSection id="health.ranked" title="How steps are ranked" short="Ranking" icon={ListOrdered}>
      <ul className="fh-ranked">
        {rows.map((r) => <li key={r.t}><span className="fh-tile fh-tile--sm"><r.icon aria-hidden /></span><div><b>{r.t}</b><small>{r.b}</small></div></li>)}
      </ul>
      <p className="fh-fine">Your figures move your score, not ticking a step.</p>
    </PanelSection>
  );
}

/** How your HelloMaal Score works (Figma 337:5662), worded to match lib/score-formula.js. */
function HowScoreWorks({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const rows = [
    { k: "savings", t: "Cash buffer: months you could cover, and how much you spend", w: "30%" },
    { k: "debt", t: "Debts vs income: what you owe and repay", w: "20%" },
    { k: "super", t: "Super on track: at 67, against the ASFA comfortable standard", w: "20%" },
    { k: "wealth", t: "Net worth for your age: against the middle, and its growth", w: "15%" },
    { k: "protection", t: "Safety net: income protection, life cover, will, power of attorney", w: "15%" },
  ];
  return (
    <FhDialog open={open} onOpenChange={onOpenChange} title="How your HelloMaal Score works"
      footer={<button type="button" className="hp-btn hp-btn--ink hp-btn--block" onClick={() => onOpenChange(false)}>Got it</button>}>
      <ul className="fh-how">
        {rows.map((r) => { const Icon = PART_ICONS[r.k]; return <li key={r.k}><Icon aria-hidden /><span>{r.t}</span><b>{r.w}</b></li>; })}
      </ul>
      <p className="fh-dsub">A part with a figure missing is left out, and the others count for more. With under two weeks of expenses within reach, your score stops at 64.</p>
      <p className="fh-dsub">A home loan counts through its repayments, not its size. HECS-HELP comes off your net worth, and its repayments count too. For education only.</p>
    </FhDialog>
  );
}

/* ───────────────────────── Steps view ───────────────────────── */

function StepsView({ data, tab, onTab, onOpen, onStart, actions }: {
  data: HealthData; tab: StepTab; onTab: (t: StepTab) => void; onOpen: (id: string) => void; onStart: (s: RecommendationAction) => void; actions: StepActions;
}) {
  const by: Record<StepTab, RecommendationAction[]> = {
    todo: data.steps.filter((s) => s.status === "pending").sort((a, b) => b.rank_score - a.rank_score),
    progress: data.steps.filter((s) => s.status === "in_progress").sort((a, b) => b.rank_score - a.rank_score),
    done: doneSteps(data.steps),
    dismissed: data.steps.filter((s) => s.status === "dismissed"),
  };
  const list = by[tab];
  const simple = useView() === "simple";
  // Simple view leaves Dismissed out, unless a link opened it.
  const tabs = simple ? TABS.filter((t) => t.key !== "dismissed" || tab === "dismissed") : TABS;
  return (
    <PanelLayout label="About your steps" panel={<><WhereFrom data={data} />{!simple && <HowRanked />}</>}>
      <div className="fh-main">
        <div className="fh-tabsrow">
          <h2 className="fh-h3 fh-tabs-title">Steps to consider</h2>
          <div className="fh-tabs" role="tablist" aria-label="Steps by status">
            {tabs.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => onTab(t.key)}>
                {t.label}<span>{by[t.key].length}</span>
              </button>
            ))}
          </div>
        </div>
        {list.length ? (
          <div role="tabpanel">
            <ol className="fh-steps">
              {list.map((s, i) => (
                <StepCard key={s.id} step={s} index={tab === "todo" || tab === "progress" ? i : undefined} top={tab === "todo" && i === 0}
                  onOpen={() => onOpen(s.id)} onStart={() => onStart(s)} onMenu={(a) => actions.menu(s, a)} />
              ))}
            </ol>
          </div>
        ) : tab === "todo" && !by.progress.length ? <AllDone /> : (
          <div className="mh-card fh-pad fh-empty" role="tabpanel"><CircleDashed aria-hidden /><p className="fh-muted">Nothing here yet</p></div>
        )}
        {!tabs.some((t) => t.key === "dismissed") && by.dismissed.length > 0 && (
          <button type="button" className="hp-link fh-mt" onClick={() => onTab("dismissed")}>Dismissed ({by.dismissed.length}) <ChevronRight aria-hidden /></button>
        )}
      </div>
    </PanelLayout>
  );
}

function WhereFrom({ data }: { data: HealthData }) {
  const low = measuredParts(data.parts).filter((p) => p.lift).sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0)).slice(0, 2);
  const counted = data.steps.filter((s) => s.status !== "dismissed");
  const done = counted.filter((s) => s.status === "completed").length;
  return (
    <PanelSection id="health.where" title="HelloMaal Score" short="Score" icon={Gauge} figure={data.score.score} privateFigure={false} open>
      {data.score.score === null && <p className="fh-muted">No HelloMaal Score yet</p>}
      <div className="fh-row fh-mt"><span>Steps done</span><b>{done} of {counted.length}</b></div>
      <span className="hp-bar hp-bar--6" aria-hidden><i style={{ width: `${counted.length ? (done / counted.length) * 100 : 0}%` }} /></span>
      <Link to="/app/financial-health" search={{ part: (low[0]?.key ?? "savings") as PartKey }} className="hp-link fh-mt">See the parts <ChevronRight aria-hidden /></Link>
    </PanelSection>
  );
}

/* ───────────────────────── Score factors ───────────────────────── */

function FactorsView({ data, part, onPart, onBack, onOpen, actions, onEdit }: {
  data: HealthData; part: string; onPart: (p: string) => void; onBack: () => void; onOpen: (id: string) => void; actions: StepActions; onEdit: (t: EditTarget) => void;
}) {
  const [how, setHow] = useState(false);
  const tiles = useRef<HTMLUListElement>(null);
  // On phones the parts are one scrolling row, so bring the open one into sight.
  useEffect(() => {
    const on = tiles.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on && tiles.current) tiles.current.scrollLeft = on.offsetLeft - tiles.current.offsetLeft - 16;
  }, [part]);
  const about = part === "about";
  const current = data.parts.find((p) => p.key === part) ?? data.parts[0];
  const stepsFor = (key: string) => openSteps(data.steps).filter((s) => s.part === key);
  return (
    <div className="fh-stack">
      <div className="fh-grid fh-grid--even">
        <section className="mh-card fh-pad fh-partnav" aria-labelledby="fh-factors-h">
          <div className="fh-card-top">
            <button type="button" className="fh-back" onClick={onBack} aria-label="Back to Financial health"><ArrowLeft aria-hidden /></button>
            <h2 className="fh-label fh-grow" id="fh-factors-h">HelloMaal Score · {data.score.score ?? "not ready yet"}</h2>
          </div>
          <ul className="fh-ptiles" ref={tiles}>
            {data.parts.map((x) => {
              const Icon = PART_ICONS[x.key] ?? Gauge;
              const n = stepsFor(x.key).length;
              const left = leftIn(data, x.key);
              const status = x.score === null ? "Add details" : left ? `${left} left` : n ? `${n} ${n === 1 ? "step" : "steps"}` : x.lift ? `Up to +${x.lift}` : "On track";
              return (
                <li key={x.key}>
                  <button type="button" aria-pressed={!about && x.key === current.key} onClick={() => onPart(x.key)}>
                    <span className="fh-ptile-top"><Icon aria-hidden />{x.label}<ChevronRight aria-hidden /></span>
                    <SegBar value={x.score ?? 0} label={x.score === null ? `${x.label} not included yet` : `${x.label} ${x.score} out of 100`} />
                    <span className="fh-ptile-foot"><b>{x.score ?? "–"}</b><small>{status}</small></span>
                  </button>
                </li>
              );
            })}
            <li>
              <button type="button" aria-pressed={about} onClick={() => onPart("about")}>
                <span className="fh-ptile-top"><PART_ICONS.about aria-hidden />About you<ChevronRight aria-hidden /></span>
                <span className="fh-ptile-foot"><small>{leftIn(data, "about") ? `${leftIn(data, "about")} left` : "Complete"}</small></span>
              </button>
            </li>
          </ul>
        </section>
        {about ? <AboutDetail data={data} onEdit={onEdit} /> : <PartDetail part={current} steps={stepsFor(current.key)} onHow={() => setHow(true)} onOpen={onOpen} actions={actions} onEdit={onEdit} />}
      </div>
      <HowScoreWorks open={how} onOpenChange={setHow} />
    </div>
  );
}

/** The answers that shape every part, each one opening where it changes. */
function AboutDetail({ data, onEdit }: { data: HealthData; onEdit: (t: EditTarget) => void }) {
  return (
    <section className="mh-card fh-pad fh-detail" aria-labelledby="fh-detail-h">
      <h2 className="fh-h3 fh-iconhead" id="fh-detail-h"><span className="fh-tile fh-tile--sm"><PART_ICONS.about aria-hidden /></span>About you</h2>
      <ul className="fh-inputs">
        {data.about.map((i) => <InputRow key={i.key} input={i} onEdit={onEdit} />)}
      </ul>
    </section>
  );
}

function PartDetail({ part, steps, onHow, onOpen, actions, onEdit }: {
  part: Part; steps: RecommendationAction[]; onHow: () => void; onOpen: (id: string) => void; actions: StepActions; onEdit: (t: EditTarget) => void;
}) {
  const Icon = PART_ICONS[part.key] ?? Gauge;
  const simple = useView() === "simple";
  return (
    <section className="mh-card fh-pad fh-detail" aria-labelledby="fh-detail-h">
      <div className="fh-card-top">
        <h2 className="fh-h3 fh-iconhead fh-grow" id="fh-detail-h"><span className="fh-tile fh-tile--sm"><Icon aria-hidden /></span>{part.label}</h2>
        {!simple && <button type="button" className="fh-info" aria-label="How your HelloMaal Score works" onClick={onHow}><Info aria-hidden /></button>}
      </div>
      <p className="fh-big"><span className="fh-num-xl">{part.score ?? "–"}</span><span className="fh-of">{part.score === null ? "Not in your score yet" : "out of 100"}</span></p>
      {part.checks.length > 0 && <ul className="fh-checks">{part.checks.map((c) => <CheckRow key={c.key} check={c} part={part.key} />)}</ul>}
      <h3 className="fh-label fh-mt">{part.key === "protection" ? "Your answers" : "Your figures"}</h3>
      <ul className="fh-inputs">
        {part.inputs.map((i) => <InputRow key={i.key} input={i} onEdit={onEdit} />)}
      </ul>
      {steps.length > 0 && (
        <>
          <h3 className="fh-label fh-mt">Steps to consider</h3>
          <ul className="fh-inputs">
            {steps.map((s) => (
              <li key={s.id}><button type="button" onClick={() => onOpen(s.id)}>
                <span className="fh-input-text">{s.title}</span>
                {s.lift ? <span className="fh-chip fh-chip--lift">Up to +{s.lift}</span> : null}
                <ChevronRight aria-hidden className="fh-chev" />
              </button></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** One figure behind the part. The whole row opens the place it changes. */
function InputRow({ input, onEdit }: { input: PartInput; onEdit: (t: EditTarget) => void }) {
  const { edit, value } = input;
  const open = input.open > 0;
  const shown = input.text ?? (value === null ? null : `${input.minus && value > 0 ? "−" : ""}${money(value)}`);
  const inside = (
    <>
      <span className="fh-input-text">{input.label}{open && shown !== null ? <small>{input.open} left</small> : input.note && <small>{input.note}</small>}</span>
      {shown === null ? open || input.needed || edit === "accounts" ? <span className="fh-input-add">Add</span> : <span className="fh-input-optional">Optional</span> : <b>{maskMoney(shown)}</b>}
      <ChevronRight aria-hidden className="fh-chev" />
    </>
  );
  return (
    <li data-needed={open || input.needed ? "" : undefined}>
      {edit !== "accounts" ? <button type="button" aria-haspopup="dialog" onClick={() => onEdit(edit)}>{inside}</button>
        : shown === null ? <button type="button" aria-haspopup="dialog" onClick={() => openAddAccount()}>{inside}</button>
        : <Link to="/app/accounts">{inside}</Link>}
    </li>
  );
}

function CheckRow({ check, part }: { check: PartCheck; part: string }) {
  const [open, setOpen] = useState(false);
  const Icon = check.state === "on_track" ? CircleCheck : Info;
  return (
    <li className="fh-check" data-state={check.state}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon aria-hidden /><span>{check.title}<span className="sr-only">{check.state === "on_track" ? ", on track" : ", needs attention"}</span></span><ChevronDown aria-hidden className="fh-caret" />
      </button>
      {open && (
        <div className="fh-check-body">
          {check.body && <p>{maskMoney(check.body)}</p>}
          {check.state === "attention" && `${part}:${check.key}` === "savings:spending" && <Link to="/app/spending/budget" className="hp-link">Open Budget <ChevronRight aria-hidden /></Link>}
        </div>
      )}
    </li>
  );
}

export { askAboutStep };
