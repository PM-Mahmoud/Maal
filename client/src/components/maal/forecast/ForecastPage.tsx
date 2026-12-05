import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, CircleUser, Info, MoreVertical, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  createScenario, deleteScenario, getForecast, getScenario, previewProjection, updateScenario,
  type ForecastEvent, type ForecastSettings, type Projection, type Scenario, type Setup, type Suggestion,
} from "./api";
import { ProjectionChart, type ChartMode } from "./ProjectionChart";
import { EmptyState } from "./EmptyState";
import { CompareCard, ExplorationCard, FaqRow, ForecastTable, IllustrativeDisclaimer, SummaryCard } from "./Sections";
import { EventsModal } from "./EventsModal";
import { RenameDialog, ReviewChangesDialog, SaveChoiceDialog } from "./SaveDialogs";
import { aud, diffScenario, pct, signedAud } from "./format";
import "@/components/maal/home/home.css";
import "./forecast.css";

type Loaded = { scenarios: Scenario[]; setup: Setup };
type Draft = { settings: ForecastSettings; events: ForecastEvent[]; newIds: string[] };

/** /app/forecast — the Forecast overview (HEL-150) with events (HEL-152). */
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
      <div className="mh fc-root"><div className="fc-body">
        <div className="mh-card mh-card-body" role="alert">
          <p className="m-0">{error}</p>
          <button type="button" className="mh-btn-outline mt-3" onClick={() => setNonce((n) => n + 1)}>Try again</button>
        </div>
      </div></div>
    );
  }
  if (!data) return <div className="mh fc-root"><div className="fc-body"><div className="fc-skeleton" aria-busy="true" aria-label="Loading your forecast" /></div></div>;
  if (!data.scenarios.length) return <div className="mh fc-root"><EmptyState /></div>;

  const active = data.scenarios.find((s) => s.id === scenarioId) ?? data.scenarios.find((s) => s.isPrimary) ?? data.scenarios[0];
  return (
    <div className="mh fc-root">
      <ScenarioView
        key={active.id}
        data={data}
        scenario={active}
        openEvents={!!openEvents}
        onSelect={(id) => navigate({ to: "/app/forecast", search: { scenario: Number(id) } })}
        onReload={(id) => { getForecast().then((d) => { setData(d); if (id) navigate({ to: "/app/forecast", search: { scenario: Number(id) } }); }); }}
      />
    </div>
  );
}

function ScenarioView({ data, scenario, openEvents, onSelect, onReload }: {
  data: Loaded; scenario: Scenario; openEvents: boolean; onSelect: (id: string) => void; onReload: (selectId?: string) => void;
}) {
  const [saved, setSaved] = useState<{ scenario: Scenario; projection: Projection } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftProjection, setDraftProjection] = useState<Projection | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [mode, setMode] = useState<ChartMode>("networth");
  const [eventsOpen, setEventsOpen] = useState(openEvents);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [compare, setCompare] = useState<Record<string, number | undefined>>({});
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getScenario(scenario.id).then((r) => { if (live) { setSaved(r); setCompare((c) => ({ ...c, [scenario.id]: r.projection.future.netWorth })); } })
      .catch((e) => { if (live) setLoadError(e instanceof Error ? e.message : "Couldn't load this scenario."); });
    return () => { live = false; };
  }, [scenario.id]);

  // Net worth at the planning age for the other scenarios (Compare card).
  useEffect(() => {
    let live = true;
    for (const s of data.scenarios) {
      if (s.id === scenario.id) continue;
      getScenario(s.id).then((r) => { if (live) setCompare((c) => ({ ...c, [s.id]: r.projection.future.netWorth })); }).catch(() => {});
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
  const projection = (draft && draftProjection) || saved?.projection || null;
  const changes = useMemo(() => (saved && draft ? diffScenario(saved.scenario, draft.settings, draft.events) : []), [saved, draft]);

  const edit = useCallback((patch: Partial<Draft>) => {
    if (!saved) return;
    setDraft((d) => {
      const base: Draft = d ?? { settings: saved.scenario.settings, events: saved.scenario.events, newIds: [] };
      return { ...base, ...patch };
    });
  }, [saved]);

  // A draft identical to the saved scenario is no draft.
  useEffect(() => { if (draft && saved && changes.length === 0) setDraft(null); }, [changes.length, draft, saved]);

  if (loadError) return <div className="fc-body"><div className="mh-card mh-card-body" role="alert">{loadError}</div></div>;
  if (!saved || !projection || !settings) return <div className="fc-body"><div className="fc-skeleton" aria-busy="true" aria-label="Loading your forecast" /></div>;

  const nextName = `Scenario ${data.scenarios.length + 1}`;

  async function save(target: "existing" | "new", name: string) {
    if (!draft || !saved) return;
    setSaving(true);
    try {
      if (target === "existing") {
        const r = await updateScenario(saved.scenario.id, { settings: draft.settings, events: draft.events });
        setSaved(r); setDraft(null);
        toast.success("Scenario saved successfully.");
      } else {
        const r = await createScenario({ name, settings: draft.settings, events: draft.events });
        setDraft(null);
        toast.success("Scenario saved successfully.");
        onReload(r.scenario.id);
      }
      setSaveOpen(false); setReviewOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save this scenario.");
    } finally { setSaving(false); }
  }

  async function createCopy() {
    setCreating(true);
    try {
      const r = await createScenario({ name: nextName, settings: settings!, events });
      toast.success(`${r.scenario.name} created. Change it and compare.`);
      onReload(r.scenario.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create a scenario.");
    } finally { setCreating(false); }
  }

  async function rename(name: string) {
    try {
      const r = await updateScenario(saved!.scenario.id, { name });
      setSaved((s) => (s ? { ...s, scenario: r.scenario } : s));
      setRenameOpen(false);
      onReload();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't rename this scenario."); }
  }

  async function remove() {
    if (!window.confirm(`Delete ${saved!.scenario.name}? This can't be undone.`)) return;
    try {
      await deleteScenario(saved!.scenario.id);
      toast.success("Scenario deleted.");
      const other = data.scenarios.find((s) => s.id !== saved!.scenario.id);
      onReload(other?.id);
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
    toast.message("Scenario updated. Save or discard the change when you’re ready.");
  }

  const future = projection.future;
  const tone = future.change > 0 ? "up" : future.change < 0 ? "down" : "flat";
  const tabs: { key: ChartMode; label: string }[] = [
    { key: "networth", label: "Net worth" }, { key: "cashflow", label: "Cash flow" }, { key: "success", label: "Success %" },
  ];

  return (
    <div className="fc-body">
      <section className="mh-card fc-main" aria-label="Forecast">
        <div className="fc-main-head">
          <Menu.Root>
            <Menu.Trigger className="fc-scenario-btn"><CircleUser aria-hidden /><span>{saved.scenario.name}</span><ChevronDown aria-hidden /></Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="mh fc-menu" align="start" sideOffset={6}>
                {data.scenarios.map((s) => (
                  <Menu.Item key={s.id} className="fc-menu-item" onSelect={() => onSelect(s.id)}>
                    <span>{s.name}</span>{s.id === saved.scenario.id && <Check aria-hidden />}
                  </Menu.Item>
                ))}
                <Menu.Separator className="fc-menu-sep" />
                <Menu.Item className="fc-menu-item" onSelect={createCopy} disabled={data.scenarios.length >= 10}><Plus aria-hidden />Create new scenario</Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          <div className="fc-main-actions">
            <span className="fc-info" tabIndex={0} aria-label={`Figures are in today's dollars, using ${Math.round(projection.assumptions.inflation * 1000) / 10}% inflation and FY${projection.fy} tax and super rules.`}
              title={`Today's dollars · ${Math.round(projection.assumptions.inflation * 1000) / 10}% inflation · FY${projection.fy} rules`}>
              <Info aria-hidden />
            </span>
            <Menu.Root>
              <Menu.Trigger className="mh-dots" aria-label="Scenario options"><MoreVertical className="size-4" aria-hidden /></Menu.Trigger>
              <Menu.Portal>
                <Menu.Content className="mh fc-menu" align="end" sideOffset={6}>
                  <Menu.Item className="fc-menu-item" onSelect={() => setRenameOpen(true)}><Pencil aria-hidden />Rename</Menu.Item>
                  <Menu.Item className="fc-menu-item" asChild><a href="/app/forecast/new"><RotateCcw aria-hidden />Start a new forecast</a></Menu.Item>
                  {data.scenarios.length > 1 && <Menu.Item className="fc-menu-item" data-danger onSelect={remove}><Trash2 aria-hidden />Delete scenario</Menu.Item>}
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
                <button type="button" className="mh-btn-outline" onClick={() => setReviewOpen(true)}>
                  Save or discard {changes.length} {changes.length === 1 ? "change" : "changes"}<span className="fc-hide-sm"> in {saved.scenario.name}</span>
                </button>
              )}
              <button type="button" className="mh-btn-ink" onClick={() => setEventsOpen(true)}>Add events or customise</button>
            </div>
          </div>

          <div className="fc-stats" aria-live="polite">
            {mode === "success" ? (
              <>
                <div><p className="fc-stat-label">Chance of success</p><p className="mh-big">{projection.success ? `${projection.success.probability}%` : "–"}</p>
                  <p className="fc-fine">Savings last to {future.age}{projection.summary.legacy ? " with your legacy" : ""} in {projection.success?.runs ?? 0} simulated markets</p></div>
                <div><p className="fc-stat-label">Median net worth at {future.age}</p><p className="mh-big mh-amount">{aud(projection.success?.band.at(-1)?.p50 ?? future.netWorth)}</p>
                  <p className="fc-fine">Range <span className="mh-amount">{aud(projection.success?.band.at(-1)?.p10 ?? 0)} to {aud(projection.success?.band.at(-1)?.p90 ?? 0)}</span> (10th–90th percentile)</p></div>
              </>
            ) : mode === "cashflow" ? (
              <>
                <div><p className="fc-stat-label">Cash flow this year</p><p className="mh-big mh-amount">{signedAud(projection.rows[1]?.cashflow.net ?? 0)}</p>
                  <p className="fc-fine">Take-home pay and income less spending</p></div>
                <div><p className="fc-stat-label">Cash flow in retirement</p><p className="mh-big mh-amount">{signedAud(projection.rows.find((r) => r.phase === "retired")?.cashflow.net ?? 0)}</p>
                  <p className="fc-fine">First retirement year, before drawing on savings{projection.summary.agePensionStartAge ? `; Age Pension from ${projection.summary.agePensionStartAge}` : ""}</p></div>
              </>
            ) : (
              <>
                <div><p className="fc-stat-label">Current net worth</p><p className="mh-big mh-amount">{aud(projection.current.netWorth)}</p></div>
                <div><p className="fc-stat-label">Future net worth at {future.age}</p><p className="mh-big mh-amount">{aud(future.netWorth)}</p>
                  <p className="mh-delta" data-tone={tone}><span className="mh-amount">{signedAud(future.change)}</span>{future.changePct != null && ` (${pct(future.changePct)})`}</p></div>
              </>
            )}
          </div>

          <div className="fc-chart-wrap" data-busy={calculating || undefined}>
            <ProjectionChart projection={projection} mode={mode} events={events} highlight={highlight} />
          </div>
          {projection.warnings.length > 0 && (
            <ul className="fc-warnings">{projection.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          <ul className="fc-legend" aria-label="Milestones">
            {projection.milestones.filter((m) => m.key !== "today").map((m) => (
              <li key={m.key}><button type="button" onClick={() => setHighlight(m.key)}>{m.label} · {m.age}</button></li>
            ))}
          </ul>

          <SummaryCard text={projection.summaryText} settings={settings} events={events} />
        </div>
      </section>

      <div className="fc-pair">
        <ExplorationCard suggestions={projection.suggestions} futureAge={future.age} onApply={applySuggestions} />
        <CompareCard scenarios={data.scenarios} activeId={saved.scenario.id} results={{ ...compare, [saved.scenario.id]: future.netWorth }}
          futureAge={future.age} onSelect={onSelect} onCreate={createCopy} creating={creating} />
      </div>

      <ForecastTable projection={projection} />
      <FaqRow />
      <IllustrativeDisclaimer />

      <EventsModal
        open={eventsOpen}
        onOpenChange={setEventsOpen}
        settings={settings}
        events={events}
        newIds={draft?.newIds ?? []}
        setup={data.setup}
        baseProjection={projection}
        hasChanges={changes.length > 0}
        onEvents={(evs, added) => edit({ events: evs, newIds: added ? [...(draft?.newIds ?? []), added] : draft?.newIds ?? [] })}
        onSettings={(s) => edit({ settings: s })}
      />
      <ReviewChangesDialog open={reviewOpen} onOpenChange={setReviewOpen} changes={changes}
        onDiscard={() => { setDraft(null); setReviewOpen(false); toast.message("Changes discarded."); }}
        onSave={() => { setReviewOpen(false); setSaveOpen(true); }} />
      {saveOpen && (
        <SaveChoiceDialog open={saveOpen} onOpenChange={setSaveOpen} scenarioName={saved.scenario.name} nextName={nextName} saving={saving} onSave={save} />
      )}
      {renameOpen && <RenameDialog open={renameOpen} onOpenChange={setRenameOpen} initial={saved.scenario.name} onSave={rename} />}
    </div>
  );
}
