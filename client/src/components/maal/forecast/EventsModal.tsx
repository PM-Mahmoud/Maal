// "Add events or customise" (Figma page 24): Events | Customise data tabs, one
// form per event type, the Retirement event and one edit view per data row.
// Every save changes the scenario draft; the page saves or discards it.
import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronRight, Palmtree } from "lucide-react";
import type { EventDetail, EventType, ForecastEvent, ForecastSettings, Setup } from "./api";
import { EVENT_LABELS, LIFESTYLE_NAMES, eventDetail } from "./format";
import { blankEvent, cleanEvent, EmployeeShares, equityStepErrors, EVENT_ICONS, EVENT_ORDER, EventIntro, FORMS, useErrors, useEventPreview } from "./EventForms";
import { customError, CustomiseEdit, CustomiseList, customTitle, RetirementEdit, retirementError, type CustomKey } from "./CustomiseData";
import { DialogHead, Note, Switch } from "./ui";

type View =
  | { kind: "list" }
  | { kind: "event"; event: ForecastEvent; isNew: boolean }
  | { kind: "retirement" }
  | { kind: "custom"; key: CustomKey; back: "list" | "retirement" };

export function EventsModal({ open, onOpenChange, settings, events, details, newIds, setup, onEvents, onSettings }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  settings: ForecastSettings; events: ForecastEvent[]; details: Record<string, EventDetail>; newIds: string[]; setup: Setup;
  onEvents: (events: ForecastEvent[], added?: string) => void;
  onSettings: (settings: ForecastSettings) => void;
}) {
  const [tab, setTab] = useState<"events" | "customise">("events");
  const [view, setView] = useState<View>({ kind: "list" });
  // Retirement and data edits work on a local copy until Save.
  const [local, setLocal] = useState<ForecastSettings>(settings);
  const bodyRef = useRef<HTMLDivElement>(null);
  const thisYear = Number(setup.asOf.slice(0, 4));
  useEffect(() => { if (!open) { setView({ kind: "list" }); setTab("events"); } }, [open]);
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [view.kind, tab]);

  const openEdit = (next: View) => { setLocal(settings); setView(next); };
  const dirty = JSON.stringify(local) !== JSON.stringify(settings);
  const saveLocal = () => { onSettings(local); setView({ kind: "list" }); };

  let label = "Add events or customise";
  if (view.kind === "event") label = `Event · ${EVENT_LABELS[view.event.type]}`;
  if (view.kind === "retirement") label = "Event · Retirement";
  if (view.kind === "custom") label = customTitle(view.key);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-scrim" />
        <Dialog.Content className="mh fc-dialog fc-events" aria-describedby={undefined}>
          <DialogHead label={label} onBack={view.kind === "list" ? undefined : () => {
            if (view.kind === "custom" && view.back === "retirement") setView({ kind: "retirement" }); else setView({ kind: "list" });
          }} />
          {view.kind === "list" && (
            <div className="fc-utabs" role="tablist" aria-label="Events or customise">
              <button role="tab" type="button" aria-selected={tab === "events"} onClick={() => setTab("events")}>Events</button>
              <button role="tab" type="button" aria-selected={tab === "customise"} onClick={() => setTab("customise")}>Customise data</button>
            </div>
          )}

          {view.kind === "list" && (
            <div className="fc-dbody" ref={bodyRef}>
              {tab === "events" ? (
                <>
                  <p className="fc-sub">Your events</p>
                  <ul className="fc-evlist">
                    <li>
                      <span className="fc-tile"><Palmtree aria-hidden /></span>
                      <span className="fc-evtext"><strong>Retirement</strong><small>Age {settings.retirementAge} · {LIFESTYLE_NAMES[settings.lifestyle] ?? "Lifestyle"}</small></span>
                      <Switch label="Include retirement" checked={settings.retire} onChange={(v) => onSettings({ ...settings, retire: v })} />
                      <button type="button" className="fc-iconbtn" aria-label="Edit retirement" onClick={() => openEdit({ kind: "retirement" })}><ChevronRight aria-hidden /></button>
                    </li>
                    {events.map((e) => {
                      const Icon = EVENT_ICONS[e.type];
                      return (
                        <li key={e.id}>
                          <span className="fc-tile"><Icon aria-hidden /></span>
                          <span className="fc-evtext"><strong>{e.title}</strong><small className="mh-amount">{eventDetail(e)}{details[e.id]?.past ? " · Past, no longer counted" : ""}</small></span>
                          {newIds.includes(e.id) && <span className="fc-badge">New</span>}
                          <Switch label={`Include ${e.title}`} checked={e.enabled} onChange={(v) => onEvents(events.map((x) => (x.id === e.id ? { ...x, enabled: v } : x)))} />
                          <button type="button" className="fc-iconbtn" aria-label={`Edit ${e.title}`} onClick={() => setView({ kind: "event", event: { ...e }, isNew: false })}><ChevronRight aria-hidden /></button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="fc-sub">Add event</p>
                  <ul className="fc-evlist fc-evadd">
                    {EVENT_ORDER.map((t: EventType) => {
                      const Icon = EVENT_ICONS[t];
                      return (
                        <li key={t}>
                          <button type="button" onClick={() => setView({ kind: "event", event: blankEvent(t, thisYear, setup), isNew: true })} disabled={events.length >= 20}>
                            <span className="fc-tile"><Icon aria-hidden /></span>
                            <span className="fc-evtext"><strong>{EVENT_LABELS[t]}</strong></span>
                            <ChevronRight aria-hidden className="fc-chev" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : (
                <CustomiseList settings={settings} setup={setup} onSettings={onSettings} onEdit={(k) => openEdit({ kind: "custom", key: k, back: "list" })} />
              )}
            </div>
          )}

          {view.kind === "event" && (
            <EventForm key={view.event.id} initial={view.event} isNew={view.isNew} thisYear={thisYear} settings={settings} events={events} setup={setup} bodyRef={bodyRef}
              onDelete={() => { onEvents(events.filter((x) => x.id !== view.event.id)); setView({ kind: "list" }); }}
              onSave={(e) => {
                const exists = events.some((x) => x.id === e.id);
                onEvents(exists ? events.map((x) => (x.id === e.id ? e : x)) : [...events, e], exists ? undefined : e.id);
                setView({ kind: "list" });
              }} />
          )}

          {view.kind === "retirement" && (
            <>
              <div className="fc-dbody" ref={bodyRef}>
                <RetirementEdit draft={local} saved={settings} setDraft={setLocal} setup={setup} onSuper={() => setView({ kind: "custom", key: "super", back: "retirement" })} />
              </div>
              <div className="fc-dfoot">
                <button type="button" className="fc-btn fc-btn--secondary" disabled={!dirty} onClick={() => setLocal(settings)}>Discard changes</button>
                <button type="button" className="fc-btn" disabled={!dirty || !!retirementError(local, settings, setup.asOf)} onClick={saveLocal}>Save</button>
              </div>
            </>
          )}

          {view.kind === "custom" && (
            <>
              <div className="fc-dbody" ref={bodyRef}>
                <CustomiseEdit k={view.key} draft={local} setDraft={setLocal} setup={setup} />
              </div>
              {view.key !== "liabilities" && (
                <div className="fc-dfoot">
                  <button type="button" className="fc-btn fc-btn--secondary" disabled={!dirty} onClick={() => setLocal(settings)}>Discard changes</button>
                  <button type="button" className="fc-btn" disabled={(view.back !== "retirement" && !dirty) || !!customError(view.key, local)} onClick={() => (view.back === "retirement" ? setView({ kind: "retirement" }) : saveLocal())}>
                    {view.back === "retirement" ? "Done" : "Save"}
                  </button>
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function EventForm({ initial, isNew, thisYear, settings, events, setup, bodyRef, onSave, onDelete }: {
  initial: ForecastEvent; isNew: boolean; thisYear: number; settings: ForecastSettings; events: ForecastEvent[]; setup: Setup;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  onSave: (e: ForecastEvent) => void; onDelete: () => void;
}) {
  const [e, setE] = useState<ForecastEvent>(initial);
  const [touched, setTouched] = useState(false);
  const [step, setStep] = useState(1);
  const errors = useErrors(e, thisYear, isNew ? undefined : initial);
  const ready = useMemo(() => Object.keys(errors).length === 0 || (e.type === "buy_home" && Number(e.price) > 0), [errors, e]);
  const detail = useEventPreview(e, settings, events, ready && (e.type !== "equity" || step === 3));
  const set = (k: string, v: unknown) => setE((x) => ({ ...x, [k]: v as ForecastEvent[string] }));
  const ctx = { e, set, err: (k: string) => (touched ? errors[k] : undefined), thisYear, setup, settings, events, detail: detail?.past ? null : detail };
  const noDebts = e.type === "pay_down_debt" && !setup.liabilities.some((l) => l.balance > 0);
  const equity = e.type === "equity";
  const nothingToSell = e.type === "sell_home" && !!detail?.notSold;
  const Form = equity ? null : FORMS[e.type as Exclude<EventType, "equity">];

  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [step, bodyRef]);

  function submit() {
    setTouched(true);
    if (equity && step < 3) {
      if (equityStepErrors(errors, step).length === 0) { setStep(step + 1); setTouched(false); }
      return;
    }
    if (!Object.keys(errors).length) onSave(cleanEvent(e));
  }

  return (
    <form className="fc-form" noValidate onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <div className="fc-dbody" ref={bodyRef}>
        <EventIntro type={e.type} title={EVENT_LABELS[e.type]} />
        {detail?.past && <Note>This event is in the past, so your forecast no longer counts it. Choose a later date to count it again, or delete it.</Note>}
        {equity ? <EmployeeShares {...ctx} step={step} /> : Form ? <Form {...ctx} /> : null}
      </div>
      <div className="fc-dfoot">
        {equity && step > 1 ? (
          <button type="button" className="fc-btn fc-btn--secondary" onClick={() => setStep(step - 1)}>Back</button>
        ) : !isNew ? (
          <button type="button" className="fc-btn fc-btn--danger" onClick={onDelete}>Delete event</button>
        ) : <span />}
        <button type="submit" className="fc-btn" disabled={noDebts || nothingToSell}>{equity && step < 3 ? "Continue" : isNew ? "Save event" : "Save"}</button>
      </div>
    </form>
  );
}
