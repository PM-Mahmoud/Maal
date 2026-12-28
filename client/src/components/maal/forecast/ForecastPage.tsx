import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Info, MoreVertical, Pencil, Plus, Users } from "lucide-react";
import { usePrivacy } from "@/components/maal/home/prefs";
import { listActiveGoals, type Goal } from "@/components/maal/goals/api";
import {
  createScenario, deleteScenario, getForecast, getScenario, previewProjection, updateScenario,
  type ForecastEvent, type ForecastSettings, type Projection, type Scenario, type Setup, type Suggestion,
} from "./api";
import { ProjectionChart, type ChartMode } from "./ProjectionChart";
import { EmptyState } from "./EmptyState";
import { CompareCard, ExplorationCard, FaqRow, ForecastTable, IllustrativeDisclaimer, SummaryBanner, type CompareResult } from "./Sections";
import { EventsModal } from "./EventsModal";
import { CreateScenarioDialog, EditScenarioDialog, MethodologyDialog, ReviewChangesDialog, TableInfoDialog, UnsavedDialog, ViewAgeDialog } from "./ScenarioDialogs";
import { aud, diffScenario, pct, signedAud } from "./format";
import { InfoTip } from "./ui";
import "@/components/maal/home/home.css";
import "./forecast.css";

type Loaded = { scenarios: Scenario[]; setup: Setup };
type Draft = { settings: ForecastSettings; events: ForecastEvent[]; newIds: string[] };

const VIEW_AGE_KEY = "maal.forecast.viewAge";
const readViewAge = () => { try { const v = Number(localStorage.getItem(VIEW_AGE_KEY)); return Number.isInteger(v) && v > 0 ? v : null; } catch { return null; } };

/** /app/forecast — the Forecast page (Figma page 24). */
export function ForecastPage({ scenarioId, openEvents }: { scenarioId?: string; openEvents?: boolean }) {
  const navigate = useNavigate();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    getForecast().then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Couldn't load your forecast."); });
    return () => { live = false; };
  }, [nonce]);

  if (error) {
    return (
      <div className="mh hp fc"><div className="fc-body">
        <div className="mh-card fc-card fc-card-body" role="alert">
          <p className="m-0">{error}</p>
          <button type="button" className="fc-btn fc-btn--secondary fc-mt" onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </div>
      </div></div>
    );
  }
  if (!data) return <div className="mh hp fc"><div className="fc-body"><div className="fc-skeleton" aria-busy="true" aria-label="Loading your forecast" /></div></div>;
  if (!data.scenarios.length) return <div className="mh hp fc"><EmptyState /></div>;

  const active = data.scenarios.find((s) => s.id === scenarioId) ?? data.scenarios.find((s) => s.isPrimary) ?? data.scenarios[0];
  const go = (id?: string) => navigate({ to: "/app/forecast", search: id ? { scenario: Number(id) } : {} });
  return (
    <div className="mh hp fc">
      <ScenarioView
        key={active.id}
        data={data}
        scenario={active}
        openEvents={!!openEvents}
        onSelect={go}
        onReload={(id) => { getForecast().then((d) => { setData(d); if (id) go(id); }); }}
      />
    </div>
  );
}

function ScenarioView({ data, scenario, openEvents, onSelect, onReload }: {
  data: Loaded; scenario: Scenario; openEvents: boolean; onSelect: (id: string) => void; onReload: (selectId?: string) => void;
}) {
  const privacy = usePrivacy();
  const [saved, setSaved] = useState<{ scenario: Scenario; projection: Projection } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftProjection, setDraftProjection] = useState<Projection | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [mode, setMode] = useState<ChartMode>("networth");
  const [eventsOpen, setEventsOpen] = useState(openEvents);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editing, setEditing] = useState<Scenario | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);
  const [viewAgeOpen, setViewAgeOpen] = useState(false);
  const [tableInfoOpen, setTableInfoOpen] = useState(false);
  const [viewAge, setViewAge] = useState<number | null>(readViewAge);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [compare, setCompare] = useState<Record<string, CompareResult | undefined>>({});

  const result = (p: Projection): CompareResult => ({ netWorth: p.future.netWorth, success: p.success?.probability ?? null, age: p.future.age });

  useEffect(() => {
    let live = true;
    getScenario(scenario.id).then((r) => { if (live) setSaved(r); })
      .catch((e) => { if (live) setLoadError(e instanceof Error ? e.message : "Couldn't load this scenario."); });
    return () => { live = false; };
  }, [scenario.id]);

  // Net worth and success at the planning age for the other scenarios (Compare card).
  useEffect(() => {
    let live = true;
    for (const s of data.scenarios) {
      if (s.id === scenario.id) continue;
      getScenario(s.id).then((r) => { if (live) setCompare((c) => ({ ...c, [s.id]: result(r.projection) })); }).catch(() => {});
    }
    return () => { live = false; };
  }, [data.scenarios, scenario.id]);

  // Recalculate the draft (debounced) whenever it changes.
  const draftKey = draft ? JSON.stringify([draft.settings, draft.events]) : null;
  const seq = useRef(0);
  useEffect(() => {
    if (!draft) { setDraftProjection(null); return; }
    const ctrl = new AbortController();
    const id = ++seq.current;
    setCalculating(true);
    const timer = setTimeout(() => {
      previewProjection(draft.settings, draft.events, ctrl.signal)
        .then((p) => { if (id === seq.current) setDraftProjection(p); })
        .catch((e) => { if (!ctrl.signal.aborted) toast.error(e instanceof Error ? e.message : "Couldn't update the forecast."); })
        .finally(() => { if (id === seq.current) setCalculating(false); });
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const settings = draft?.settings ?? saved?.scenario.settings;
  const events = draft?.events ?? saved?.scenario.events ?? [];
  const baseProjection = (draft && draftProjection) || saved?.projection || null;
  // Goals with "Show in Forecast" on (Goals page, Figma 281:2951) appear as
  // markers in their target year. They mark the chart only; the projection
  // maths is unchanged.
  const [goals, setGoals] = useState<Goal[]>([]);
  useEffect(() => { listActiveGoals().then(setGoals).catch(() => {}); }, []);
  const projection = useMemo(() => {
    if (!baseProjection) return null;
    const marks = goals.filter((g) => g.show_in_forecast && g.target_date && !g.reached).flatMap((g) => {
      const year = Number(String(g.target_date).slice(0, 4));
      const row = baseProjection.rows.find((r) => r.year === year);
      if (!row) return [];
      const when = new Date(String(g.target_date).slice(0, 10) + "T00:00:00").toLocaleDateString("en-AU", { month: "short", year: "numeric" });
      return [{ key: `goal:${g.id}`, age: row.age, year, label: g.name, detail: `Your goal of $${Math.round(Number(g.target_amount)).toLocaleString("en-AU")} by ${when}, from Goals.`, netWorth: row.netWorth }];
    });
    return marks.length ? { ...baseProjection, milestones: [...baseProjection.milestones, ...marks].sort((a, b) => a.age - b.age) } : baseProjection;
  }, [baseProjection, goals]);
  const changes = useMemo(() => (saved && draft ? diffScenario(saved.scenario, draft.settings, draft.events) : []), [saved, draft]);

  const edit = useCallback((patch: Partial<Draft>) => {
    if (!saved) return;
    setDraft((d) => ({ ...(d ?? { settings: saved.scenario.settings, events: saved.scenario.events, newIds: [] }), ...patch }));
  }, [saved]);

  // A draft identical to the saved scenario is no draft.
  useEffect(() => { if (draft && saved && changes.length === 0) setDraft(null); }, [changes.length, draft, saved]);

  // Leaving the page, or this scenario, with unsaved changes asks first.
  // `leaving` lets through moves that already dealt with the draft. Moving to
  // the scenario already on screen isn't leaving.
  const leaving = useRef(false);
  const unsaved = useRef(false);
  unsaved.current = changes.length > 0;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      const from = (current.search as { scenario?: number }).scenario, to = (next.search as { scenario?: number }).scenario;
      const same = next.pathname === current.pathname && (to == null ? from == null : String(to) === scenario.id);
      return unsaved.current && !leaving.current && !same;
    },
    enableBeforeUnload: () => unsaved.current && !leaving.current,
    withResolver: true,
  });

  if (loadError) return <div className="fc-body"><div className="mh-card fc-card fc-card-body" role="alert">{loadError}</div></div>;
  if (!saved || !projection || !settings) return <div className="fc-body"><div className="fc-skeleton" aria-busy="true" aria-label="Loading your forecast" /></div>;

  const nextName = () => {
    const names = new Set(data.scenarios.map((s) => s.name));
    let i = data.scenarios.length + 1;
    while (names.has(`Scenario ${i}`)) i++;
    return `Scenario ${i}`;
  };

  /** Resolves true once the draft is saved. */
  async function saveDraft() {
    if (!draft || !saved) return false;
    setSaving(true);
    try {
      const r = await updateScenario(saved.scenario.id, { settings: draft.settings, events: draft.events });
      setSaved(r); setDraft(null); setReviewOpen(false);
      toast.success("Changes saved");
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save this scenario.");
      return false;
    } finally { setSaving(false); }
  }

  async function create(from: "duplicate" | "scratch") {
    setCreating(true);
    try {
      const body = from === "duplicate"
        ? { name: nextName(), settings: settings!, events }
        : { name: nextName(), settings: data.setup.defaults, events: [] };
      const r = await createScenario(body);
      setCreateOpen(false);
      toast.success("Scenario created");
      // The copy holds the unsaved changes, so there is nothing to ask about.
      if (from === "duplicate") leaving.current = true;
      onReload(r.scenario.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create a scenario.");
    } finally { setCreating(false); }
  }

  async function saveScenario(target: Scenario, patch: { name: string; isPrimary: boolean }) {
    try {
      const r = await updateScenario(target.id, { name: patch.name, ...(patch.isPrimary && !target.isPrimary ? { isPrimary: true as const } : {}) });
      if (target.id === saved!.scenario.id) setSaved((s) => (s ? { ...s, scenario: { ...s.scenario, name: r.scenario.name, isPrimary: r.scenario.isPrimary } } : s));
      setEditing(null);
      toast.success("Changes saved");
      onReload();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't save this scenario."); }
  }

  async function removeScenario(target: Scenario) {
    try {
      await deleteScenario(target.id);
      setEditing(null);
      toast.success("Scenario deleted");
      if (target.id === saved!.scenario.id) leaving.current = true;
      const stay = target.id !== saved!.scenario.id ? saved!.scenario.id : data.scenarios.find((s) => s.id !== target.id)?.id;
      onReload(stay);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't delete this scenario."); }
  }

  function applySuggestions(picked: Suggestion[]) {
    const s = { ...settings! };
    for (const p of picked) {
      for (const [k, v] of Object.entries(p.patch)) {
        if (k === "incomeGrowth") s.incomeGrowthPct = Math.round(v * 1000) / 10;
        else if (k in s) (s as Record<string, unknown>)[k] = v;
      }
    }
    edit({ settings: s });
    toast.success("Suggestion applied to your scenario");
  }

  const rows = projection.rows;
  const planning = projection.future.age;
  const firstAge = rows[0].age;
  const vAge = viewAge && viewAge > firstAge && viewAge <= planning ? viewAge : planning;
  const vRow = rows.find((r) => r.age === vAge) ?? rows[rows.length - 1];
  const change = vRow.netWorth - projection.current.netWorth;
  const changePct = projection.current.netWorth !== 0 ? Math.round((change / Math.abs(projection.current.netWorth)) * 1000) / 10 : null;
  const tone = change > 0 ? "up" : change < 0 ? "down" : "flat";
  const runs = projection.success?.runs ?? projection.assumptions.monteCarloRuns ?? 500;
  const prob = projection.success?.probability ?? null;
  const working = rows.filter((r) => r.t > 0 && r.phase === "working");
  const retired = rows.filter((r) => r.phase === "retired");
  const avg = (list: typeof rows) => (list.length ? Math.round(list.reduce((s, r) => s + r.cashflow.net, 0) / list.length) : 0);
  const retireAge = projection.summary.retirementAge;
  const retireRow = rows.find((r) => r.age === retireAge);
  const last = projection.success?.band.at(-1);
  const target = settings.legacy ? settings.legacyAmount : 0;
  const dollars = projection.realDollars ? "today's dollars" : "future dollars";
  const tabs: { key: ChartMode; label: string }[] = [
    { key: "networth", label: "Net worth" }, { key: "cashflow", label: "Cash flow" }, { key: "success", label: "Success %" },
  ];
  const compact = (n: number) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : aud(n));

  return (
    <div className="fc-body">
    <PanelLayout label="What if and scenarios" panel={(
      <>
        <ExplorationCard suggestions={projection.suggestions} futureAge={planning} onApply={applySuggestions} />
        <CompareCard scenarios={data.scenarios} activeId={saved.scenario.id} results={{ ...compare, [saved.scenario.id]: result(projection) }}
          futureAge={planning} onSelect={onSelect} onCreate={() => setCreateOpen(true)} />
      </>
    )}>
      <section className="mh-card fc-main" aria-label="Forecast">
        <div className="fc-main-head">
          <Menu.Root modal={false}>
            <Menu.Trigger className="fc-scenario-btn"><Users aria-hidden /><span>{saved.scenario.name}</span><ChevronDown aria-hidden /></Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="mh fc-menu" align="start" sideOffset={6}>
                {data.scenarios.map((s) => (
                  <div key={s.id} className="fc-menu-row" data-active={s.id === saved.scenario.id || undefined}>
                    <Menu.Item className="fc-menu-item" onSelect={() => onSelect(s.id)}>
                      <span>{s.name}</span>{s.isPrimary && <span className="fc-badge">Default</span>}
                    </Menu.Item>
                    <Menu.Item className="fc-menu-icon" aria-label={`Edit ${s.name}`} onSelect={() => setEditing(s)}><Pencil aria-hidden /></Menu.Item>
                  </div>
                ))}
                <Menu.Separator className="fc-menu-sep" />
                <Menu.Item className="fc-menu-item" onSelect={() => setCreateOpen(true)} disabled={data.scenarios.length >= 10}><Plus aria-hidden />Create scenario</Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          <div className="fc-main-actions">
            <button type="button" className="fc-iconbtn" aria-label="How the forecast is calculated" onClick={() => setMethodOpen(true)}><Info aria-hidden /></button>
            <Menu.Root modal={false}>
              <Menu.Trigger className="fc-iconbtn" aria-label="More options"><MoreVertical aria-hidden /></Menu.Trigger>
              <Menu.Portal>
                <Menu.Content className="mh fc-menu" align="end" sideOffset={6}>
                  <Menu.Item className="fc-menu-item" onSelect={() => setViewAgeOpen(true)}>Change view age</Menu.Item>
                  <Menu.Item className="fc-menu-item" onSelect={() => setMethodOpen(true)}>How the forecast works</Menu.Item>
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          </div>
        </div>

        <div className="fc-main-body">
          <div className="fc-toolbar">
            <div className="fc-tabs" role="tablist" aria-label="Chart">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={mode === t.key} className="fc-tab" onClick={() => setMode(t.key)}>{t.label}</button>
              ))}
            </div>
            <div className="fc-toolbar-actions">
              {changes.length > 0 && (
                <button type="button" className="fc-btn fc-btn--secondary" onClick={() => setReviewOpen(true)}>
                  Save or discard {changes.length} {changes.length === 1 ? "change" : "changes"}
                </button>
              )}
              <button type="button" className="fc-btn" onClick={() => setEventsOpen(true)}>Add events or customise</button>
            </div>
          </div>

          <div className="fc-stats" aria-live="polite">
            {mode === "networth" && (
              <>
                <Stat label="Current net worth" value={<span className="mh-amount">{aud(projection.current.netWorth)}</span>} />
                <Stat label={`Net worth at ${vAge}`} value={<span className="mh-amount">{aud(vRow.netWorth)}</span>}
                  sub={<span className="fc-delta mh-amount" data-tone={tone}>{signedAud(change)}{changePct != null && ` (${pct(changePct)})`}</span>} />
                <Stat label="Chance of success" value={prob != null ? `${prob}%` : "–"} sub={`Across ${runs} market scenarios`} />
              </>
            )}
            {mode === "cashflow" && (
              <>
                <Stat label="Before retirement" info="The average left over each year while you work, after tax and your spending. It adds to cash and investments."
                  value={<><span className="mh-amount">{signedAud(avg(working))}</span><small> a year</small></>} sub="Average left over after tax and expenses" />
                <Stat label="In retirement" info="The average gap each year between your retirement spending and any Age Pension, met from cash, investments and super."
                  value={retired.length ? <><span className="mh-amount">{signedAud(avg(retired))}</span><small> a year</small></> : "–"} sub={retired.length ? "Average drawn from your savings" : "Retirement is off in this scenario"} />
                <Stat label={retireAge ? `Retirement at ${retireAge}` : "Retirement"} value={retireRow ? String(retireRow.year) : "Off"}
                  sub={retireAge ? <>Spending <span className="mh-amount">{aud(projection.summary.retirementSpendMonthly)}</span> a month</> : "Turn it on in Add events or customise"} />
              </>
            )}
            {mode === "success" && (
              <>
                <Stat label="Chance of success" info={`The share of ${runs} market scenarios where your savings last to ${planning}${target > 0 ? " and meet your net worth target" : ""}.`}
                  value={prob != null ? `${prob}%` : "–"} sub={prob != null ? `Savings last to ${planning} in ${Math.round((prob / 100) * runs)} of ${runs} market scenarios` : undefined} />
                <Stat label={`Median net worth at ${planning}`} info="Half of the market scenarios end above this figure and half below."
                  value={<span className="mh-amount">{aud(last?.p50 ?? projection.future.netWorth)}</span>} sub="Half of scenarios end above this" />
                <Stat label={`Range at ${planning}`} value={last ? <span className="mh-amount">{compact(last.p10)} to {compact(last.p90)}</span> : "–"} sub="Middle 80% of scenarios" />
              </>
            )}
          </div>

          <div className="fc-chart-wrap" data-busy={calculating || undefined}>
            <ProjectionChart projection={projection} mode={mode} events={events} privacy={privacy} target={target} />
          </div>
          {projection.warnings.length > 0 && <ul className="fc-warnings">{projection.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <p className="fc-fine fc-dollars">Figures in {dollars}.{mode === "networth" && " The line assumes steady growth every year. Success % tests your plan in markets that go up and down, so its median can be different."}</p>

          <SummaryBanner text={projection.summaryText} scenarioName={saved.scenario.name} futureAge={planning} futureNetWorth={projection.future.netWorth} />
        </div>
      </section>

      <ForecastTable projection={projection} onInfo={() => setTableInfoOpen(true)} />
      <FaqRow />
      <IllustrativeDisclaimer />
    </PanelLayout>

      <EventsModal
        open={eventsOpen}
        onOpenChange={setEventsOpen}
        settings={settings}
        events={events}
        details={projection?.eventDetails ?? {}}
        newIds={draft?.newIds ?? []}
        setup={data.setup}
        onEvents={(evs, added) => edit({ events: evs, newIds: added ? [...(draft?.newIds ?? []), added] : draft?.newIds ?? [] })}
        onSettings={(s) => edit({ settings: s })}
      />
      <ReviewChangesDialog open={reviewOpen} onOpenChange={setReviewOpen} changes={changes} scenarioName={saved.scenario.name} saving={saving}
        onDiscard={() => { setDraft(null); setReviewOpen(false); toast.message("Changes discarded"); }} onSave={saveDraft} />
      <UnsavedDialog open={blocker.status === "blocked"} scenarioName={saved.scenario.name} saving={saving} onKeep={() => blocker.reset?.()}
        onDiscard={() => { setDraft(null); blocker.proceed?.(); }}
        onSave={async () => { if (await saveDraft()) blocker.proceed?.(); else blocker.reset?.(); }} />
      {editing && (
        <EditScenarioDialog open onOpenChange={(o) => { if (!o) setEditing(null); }} scenario={editing} canDelete={data.scenarios.length > 1}
          onSave={(p) => saveScenario(editing, p)} onDelete={() => removeScenario(editing)} />
      )}
      <CreateScenarioDialog open={createOpen} onOpenChange={setCreateOpen} busy={creating} onDuplicate={() => create("duplicate")} onScratch={() => create("scratch")} />
      <MethodologyDialog open={methodOpen} onOpenChange={setMethodOpen} projection={projection} />
      {viewAgeOpen && (
        <ViewAgeDialog open onOpenChange={setViewAgeOpen} current={vAge} retirementAge={retireAge} planningAge={planning} minAge={firstAge}
          onSave={(a) => { setViewAge(a); try { localStorage.setItem(VIEW_AGE_KEY, String(a)); } catch { /* private mode */ } setViewAgeOpen(false); }} />
      )}
      <TableInfoDialog open={tableInfoOpen} onOpenChange={setTableInfoOpen} realDollars={projection.realDollars} />
    </div>
  );
}

function Stat({ label, value, sub, info }: { label: string; value: React.ReactNode; sub?: React.ReactNode; info?: string }) {
  return (
    <div className="fc-stat">
      <p className="fc-stat-label">{label}{info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}</p>
      <p className="fc-stat-value">{value}</p>
      {sub && <p className="fc-stat-sub">{sub}</p>}
    </div>
  );
}
