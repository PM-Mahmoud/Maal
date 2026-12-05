import { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowUpRight, Baby, BriefcaseBusiness, ChartColumn, ChevronRight, Gift, GraduationCap, House, Palmtree, Sparkle, Trash2, X, type LucideIcon } from "lucide-react";
import { previewProjection, type EventType, type ForecastEvent, type ForecastSettings, type Projection, type Setup } from "./api";
import { aud, EVENT_LABELS, eventDetail, newEventId } from "./format";

const ICONS: Record<EventType, LucideIcon> = {
  buy_home: House, sell_home: House, have_kid: Baby, education_savings: GraduationCap, windfall: Gift,
  additional_income: BriefcaseBusiness, equity: ChartColumn, custom: Sparkle,
};

const BLURBS: Record<EventType, string> = {
  buy_home: "Add a future home purchase to see the impact of a deposit, new housing costs and a long-term mortgage.",
  sell_home: "Sell your home and add the proceeds, after selling costs and the mortgage, to your investments.",
  have_kid: "Add the everyday costs of raising a child for the years you choose.",
  education_savings: "Set aside money for school or university fees needed in a future year.",
  windfall: "An inheritance, gift or bonus paid as a lump sum.",
  additional_income: "Extra income each year, such as a side business or rental income. Taxed as income.",
  equity: "Employee shares that vest in a future year. Generally taxed as income when they vest, then held as investments.",
  custom: "Any other one-off or repeating amount coming in or going out.",
};

type Field = {
  key: string; label: string;
  kind: "text" | "money" | "pct" | "year" | "int" | "select" | "toggle";
  options?: { value: string; label: string }[];
  hint?: string;
  optional?: boolean;
  showIf?: (e: ForecastEvent) => boolean;
};

const STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"].map((s) => ({ value: s, label: s }));

const FIELDS: Record<EventType, Field[]> = {
  buy_home: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "price", label: "Home price", kind: "money" },
    { key: "paymentType", label: "Payment type", kind: "select", options: [{ value: "loan", label: "Loan" }, { value: "cash", label: "Cash" }] },
    { key: "depositPct", label: "Deposit", kind: "pct", showIf: (e) => e.paymentType !== "cash" },
    { key: "year", label: "Purchase year", kind: "year" },
    { key: "loanTermYears", label: "Loan term", kind: "select", options: [10, 15, 20, 25, 30].map((y) => ({ value: String(y), label: `${y} years` })), showIf: (e) => e.paymentType !== "cash" },
    { key: "interestRate", label: "Interest rate", kind: "pct", showIf: (e) => e.paymentType !== "cash" },
    { key: "region", label: "State or territory", kind: "select", options: [{ value: "", label: "Choose" }, ...STATES] },
    { key: "purchaseCosts", label: "Stamp duty and purchase costs", kind: "money", optional: true, hint: "Use your state revenue office calculator. First home buyer concessions may apply." },
    { key: "payingRent", label: "Are you currently paying rent?", kind: "toggle", hint: "Your rent stops counting towards your expenses once you buy." },
    { key: "currentRent", label: "Rent per month", kind: "money", showIf: (e) => !!e.payingRent },
  ],
  sell_home: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Sale year", kind: "year" },
    { key: "price", label: "Sale price", kind: "money", optional: true, hint: "Leave blank to use your home’s projected value. A main residence is generally exempt from CGT." },
  ],
  have_kid: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Year", kind: "year" },
    { key: "monthlyCost", label: "Cost per month", kind: "money", hint: "Childcare, food, clothing, activities and schooling. Use your own estimate." },
    { key: "years", label: "For how many years", kind: "int" },
  ],
  education_savings: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Year the money is needed", kind: "year" },
    { key: "amount", label: "Amount needed", kind: "money" },
  ],
  windfall: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Year", kind: "year" },
    { key: "amount", label: "Amount", kind: "money" },
    { key: "destination", label: "Put it into", kind: "select", options: [{ value: "investments", label: "Investments" }, { value: "cash", label: "Cash" }, { value: "super", label: "Super (non-concessional)" }] },
  ],
  additional_income: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Start year", kind: "year" },
    { key: "endYear", label: "End year", kind: "year", optional: true, hint: "Leave blank to keep it going." },
    { key: "amount", label: "Amount per year (before tax)", kind: "money" },
  ],
  equity: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "year", label: "Vesting year", kind: "year" },
    { key: "amount", label: "Value when it vests", kind: "money" },
  ],
  custom: [
    { key: "title", label: "Event title", kind: "text" },
    { key: "direction", label: "Money", kind: "select", options: [{ value: "expense", label: "Going out" }, { value: "income", label: "Coming in" }] },
    { key: "year", label: "Year", kind: "year" },
    { key: "amount", label: "Amount", kind: "money" },
    { key: "repeatYears", label: "Repeat for how many years", kind: "int" },
  ],
};

function blankEvent(type: EventType, thisYear: number): ForecastEvent {
  const base: ForecastEvent = { id: newEventId(), type, title: EVENT_LABELS[type], enabled: true, year: thisYear + 1 };
  if (type === "buy_home") Object.assign(base, { price: "", paymentType: "loan", depositPct: 20, loanTermYears: 30, interestRate: 6, region: "", purchaseCosts: "", payingRent: false, currentRent: "" });
  if (type === "have_kid") Object.assign(base, { monthlyCost: "", years: 18 });
  if (type === "windfall") Object.assign(base, { amount: "", destination: "investments" });
  if (type === "custom") Object.assign(base, { amount: "", direction: "expense", repeatYears: 1 });
  if (["education_savings", "additional_income", "equity"].includes(type)) base.amount = "";
  return base;
}

function validate(e: ForecastEvent, thisYear: number): Record<string, string> {
  const err: Record<string, string> = {};
  const y = Number(e.year);
  if (!Number.isInteger(y) || y < thisYear || y > thisYear + 80) err.year = `Choose a year from ${thisYear} to ${thisYear + 80}.`;
  for (const f of FIELDS[e.type]) {
    if (f.showIf && !f.showIf(e)) continue;
    const v = e[f.key];
    if (f.kind === "money" && !f.optional && !(Number(v) > 0)) err[f.key] = "Enter an amount.";
    if ((f.kind === "money" || f.kind === "pct") && v !== "" && v != null && (!Number.isFinite(Number(v)) || Number(v) < 0)) err[f.key] = "Enter a positive number.";
    if (f.kind === "pct" && Number(v) > 100) err[f.key] = "Enter a percentage up to 100.";
  }
  if (!String(e.title || "").trim()) err.title = "Give the event a name.";
  return err;
}

/** Strip form-only blanks so the API gets numbers. */
function clean(e: ForecastEvent): ForecastEvent {
  const out: ForecastEvent = { ...e };
  for (const [k, v] of Object.entries(out)) if (v === "") out[k] = null;
  for (const f of FIELDS[e.type]) {
    if (["money", "pct", "int", "year"].includes(f.kind) && out[f.key] != null) out[f.key] = Number(out[f.key]);
  }
  if (out.type === "buy_home" && out.loanTermYears != null) out.loanTermYears = Number(out.loanTermYears);
  return out;
}

type View = { kind: "list" } | { kind: "form"; event: ForecastEvent; isNew: boolean };

export function EventsModal({ open, onOpenChange, settings, events, newIds, setup, baseProjection, hasChanges, onEvents, onSettings }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  settings: ForecastSettings; events: ForecastEvent[]; newIds: string[]; setup: Setup; baseProjection: Projection;
  hasChanges: boolean;
  onEvents: (events: ForecastEvent[], added?: string) => void;
  onSettings: (settings: ForecastSettings) => void;
}) {
  const [tab, setTab] = useState<"events" | "customise">("events");
  const [view, setView] = useState<View>({ kind: "list" });
  const thisYear = Number(setup.asOf.slice(0, 4));
  useEffect(() => { if (!open) { setView({ kind: "list" }); setTab("events"); } }, [open]);
  // Each view starts at the top (the header is sticky and would cover the tabs).
  useEffect(() => { document.querySelector(".fc-modal")?.scrollTo({ top: 0 }); }, [view, tab]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-overlay" />
        <Dialog.Content className="mh fc-modal" aria-describedby={undefined}>
          {view.kind === "list" ? (
            <>
              <div className="fc-modal-head">
                <Dialog.Title className="fc-label m-0">Add events or customise</Dialog.Title>
                <Dialog.Close className="mh-close" aria-label="Close"><X className="size-4" aria-hidden /></Dialog.Close>
              </div>
              <div className="fc-modal-tabs" role="tablist">
                <button role="tab" type="button" aria-selected={tab === "events"} onClick={() => setTab("events")}>Events</button>
                <button role="tab" type="button" aria-selected={tab === "customise"} onClick={() => setTab("customise")}>Customise data</button>
              </div>
              {tab === "events" ? (
                <div className="fc-modal-body">
                  <p className="fc-modal-sub">Your events</p>
                  <ul className="fc-ev-list">
                    <li>
                      <span className="fc-ev-icon"><Palmtree aria-hidden /></span>
                      <span className="fc-ev-text"><strong>Retirement</strong><small>Age {settings.retirementAge}</small></span>
                      <Toggle label="Include retirement" checked={settings.retire} onChange={(v) => onSettings({ ...settings, retire: v })} />
                      <button type="button" className="fc-ev-go" aria-label="Edit retirement" onClick={() => setTab("customise")}><ChevronRight aria-hidden /></button>
                    </li>
                    {events.map((e) => {
                      const Icon = ICONS[e.type];
                      return (
                        <li key={e.id}>
                          <span className="fc-ev-icon"><Icon aria-hidden /></span>
                          <span className="fc-ev-text"><strong>{e.title}</strong><small>{eventDetail(e)}</small></span>
                          {newIds.includes(e.id) && <span className="fc-new">New</span>}
                          <Toggle label={`Include ${e.title}`} checked={e.enabled} onChange={(v) => onEvents(events.map((x) => (x.id === e.id ? { ...x, enabled: v } : x)))} />
                          <button type="button" className="fc-ev-go" aria-label={`Edit ${e.title}`} onClick={() => setView({ kind: "form", event: { ...e }, isNew: false })}><ChevronRight aria-hidden /></button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="fc-modal-sub">Add event</p>
                  <ul className="fc-ev-list fc-ev-add">
                    {(Object.keys(EVENT_LABELS) as EventType[]).map((t) => {
                      const Icon = ICONS[t];
                      return (
                        <li key={t}>
                          <button type="button" onClick={() => setView({ kind: "form", event: blankEvent(t, thisYear), isNew: true })}>
                            <span className="fc-ev-icon"><Icon aria-hidden /></span>
                            <span className="fc-ev-text"><strong>{EVENT_LABELS[t]}</strong></span>
                            <ChevronRight aria-hidden className="fc-chev" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {hasChanges && (
                    <div className="fc-modal-foot"><button type="button" className="mh-btn-ink" onClick={() => onOpenChange(false)}>Close and view changes</button></div>
                  )}
                </div>
              ) : (
                <CustomiseForm settings={settings} setup={setup} onApply={(s) => { onSettings(s); onOpenChange(false); }} />
              )}
            </>
          ) : (
            <EventForm
              key={view.event.id}
              initial={view.event}
              isNew={view.isNew}
              thisYear={thisYear}
              settings={settings}
              events={events}
              setup={setup}
              baseProjection={baseProjection}
              onBack={() => setView({ kind: "list" })}
              onDelete={() => { onEvents(events.filter((x) => x.id !== view.event.id)); setView({ kind: "list" }); }}
              onSave={(e) => {
                const exists = events.some((x) => x.id === e.id);
                onEvents(exists ? events.map((x) => (x.id === e.id ? e : x)) : [...events, e], exists ? undefined : e.id);
                setView({ kind: "list" });
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="fc-switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

function EventForm({ initial, isNew, thisYear, settings, events, setup, baseProjection, onBack, onSave, onDelete }: {
  initial: ForecastEvent; isNew: boolean; thisYear: number; settings: ForecastSettings; events: ForecastEvent[]; setup: Setup; baseProjection: Projection;
  onBack: () => void; onSave: (e: ForecastEvent) => void; onDelete: () => void;
}) {
  const [e, setE] = useState<ForecastEvent>(initial);
  const [touched, setTouched] = useState(false);
  const errors = useMemo(() => validate(e, thisYear), [e, thisYear]);
  const Icon = ICONS[e.type];
  const set = (k: string, v: string | number | boolean) => setE((x) => ({ ...x, [k]: v }));
  const impact = useHomeImpact(e, errors, settings, events, baseProjection);
  const price = Number(e.price) || 0;
  const deposit = Math.round(price * (Number(e.depositPct) || 0) / 100);
  const revenueUrl = e.region ? setup.stateRevenueOffices[String(e.region)] : null;

  return (
    <form className="fc-form" noValidate onSubmit={(ev) => { ev.preventDefault(); setTouched(true); if (!Object.keys(errors).length) onSave(clean(e)); }}>
      <div className="fc-modal-head">
        <button type="button" className="mh-close" aria-label="Back to events" onClick={onBack}><ArrowLeft className="size-4" aria-hidden /></button>
        <Dialog.Title className="fc-label m-0">Event</Dialog.Title>
        <Dialog.Close className="mh-close ml-auto" aria-label="Close"><X className="size-4" aria-hidden /></Dialog.Close>
      </div>
      <div className="fc-modal-body">
        <div className="fc-ev-intro">
          <span className="fc-ev-icon"><Icon aria-hidden /></span>
          <div><strong>{EVENT_LABELS[e.type]}</strong><p>{BLURBS[e.type]}</p></div>
        </div>
        {FIELDS[e.type].filter((f) => !f.showIf || f.showIf(e)).map((f) => {
          const err = touched ? errors[f.key] : undefined;
          const id = `fc-f-${f.key}`;
          if (f.kind === "toggle") {
            return (
              <div key={f.key} className="fc-toggle-row">
                <div><span className="fc-toggle-label">{f.label}</span>{f.hint && <small>{f.hint}</small>}</div>
                <Toggle label={f.label} checked={!!e[f.key]} onChange={(v) => set(f.key, v)} />
              </div>
            );
          }
          return (
            <div key={f.key} className="fc-field" data-error={err ? "true" : undefined}>
              <label htmlFor={id}>{f.label}{f.optional && <span className="mh-muted"> (optional)</span>}</label>
              {f.kind === "select" ? (
                <select id={id} value={String(e[f.key] ?? "")} onChange={(ev) => set(f.key, ev.target.value)}>
                  {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <div className="fc-input">
                  {f.kind === "money" && <span aria-hidden>$</span>}
                  <input id={id} className={f.kind === "money" ? "mh-amount" : undefined} inputMode={f.kind === "text" ? "text" : "decimal"} value={String(e[f.key] ?? "")}
                    aria-invalid={!!err} aria-describedby={err ? `${id}-err` : undefined}
                    onChange={(ev) => set(f.key, f.kind === "text" ? ev.target.value : ev.target.value.replace(/[^\d.]/g, ""))} />
                  {f.kind === "pct" && <span aria-hidden>%</span>}
                </div>
              )}
              {err && <small id={`${id}-err`} className="fc-err">{err}</small>}
              {f.key === "depositPct" && price > 0 && (
                <small>Your deposit is <span className="mh-amount">{aud(deposit)}</span>.{Number(e.depositPct) < 20 && " With a deposit under 20%, lenders usually charge lenders mortgage insurance (LMI), which isn’t included here."}</small>
              )}
              {f.key === "region" && revenueUrl && (
                <small><a href={revenueUrl} target="_blank" rel="noopener noreferrer">Estimate transfer duty with the {String(e.region)} revenue office <ArrowUpRight className="inline size-3" aria-hidden /></a></small>
              )}
              {f.hint && !err && <small>{f.hint}</small>}
            </div>
          );
        })}
        {e.type === "buy_home" && (
          <div className="fc-impact" aria-live="polite">
            <p className="fc-modal-sub">Impact on expenses</p>
            {impact ? (
              <dl>
                <div><dt>Mortgage, rates and upkeep{e.payingRent ? " less rent" : ""}</dt><dd><span className="mh-amount">{impact.delta >= 0 ? "+" : "-"}{aud(Math.abs(impact.delta))}</span>/mo</dd></div>
                <div><dt>Base monthly expenses<small>From your forecast</small></dt><dd><span className="mh-amount">{aud(settings.monthlyExpenses)}</span>/mo</dd></div>
                <div data-strong><dt>Updated total</dt><dd><span className="mh-amount">{aud(settings.monthlyExpenses + impact.delta)}</span>/mo</dd></div>
              </dl>
            ) : <p className="mh-muted mh-small">Enter a price and year to see the change to your monthly expenses.</p>}
            <p className="fc-fine">First full year after purchase, today’s dollars.</p>
          </div>
        )}
      </div>
      <div className="fc-modal-foot">
        {!isNew && <button type="button" className="mh-btn-outline" onClick={onDelete}><Trash2 aria-hidden /> Delete</button>}
        <button type="submit" className="mh-btn-ink ml-auto">Save</button>
      </div>
    </form>
  );
}

/** Monthly expense change from a home purchase, read off the engine (year after purchase). */
function useHomeImpact(e: ForecastEvent, errors: Record<string, string>, settings: ForecastSettings, events: ForecastEvent[], base: Projection) {
  const [impact, setImpact] = useState<{ delta: number } | null>(null);
  const key = e.type === "buy_home" && !Object.keys(errors).length ? JSON.stringify(clean(e)) : null;
  useEffect(() => {
    if (!key) { setImpact(null); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const ev = clean(e);
      const others = events.filter((x) => x.id !== ev.id);
      previewProjection(settings, [...others, ev], ctrl.signal).then((p) => {
        const year = Number(ev.year) + 1;
        const a = p.rows.find((r) => r.year === year);
        const b = base.rows.find((r) => r.year === year);
        setImpact(a && b ? { delta: Math.round((a.cashflow.expenses - b.cashflow.expenses) / 12) } : null);
      }).catch(() => { /* the form still saves; the chart shows the impact */ });
    }, 350);
    return () => { clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return impact;
}

const LIFESTYLE_LABELS = { frugal: "Frugal (ASFA modest)", reasonable: "Reasonable (ASFA comfortable)", same: "Same as today", lavish: "Lavish", custom: "Custom amount" } as const;

function CustomiseForm({ settings, setup, onApply }: { settings: ForecastSettings; setup: Setup; onApply: (s: ForecastSettings) => void }) {
  const [s, setS] = useState(settings);
  const num = (k: keyof ForecastSettings) => (v: string) => setS((x) => ({ ...x, [k]: v === "" ? 0 : Number(v.replace(/[^\d.-]/g, "")) }));
  const opts = s.partner ? setup.lifestyle.couple : setup.lifestyle.single;
  const amountFor = (k: string) => (k === "same" ? s.monthlyExpenses : k === "custom" ? null : opts[k as keyof typeof opts]);
  const field = (k: keyof ForecastSettings, label: string, unit: "$" | "%" | "" = "$", hint?: string) => (
    <div className="fc-field">
      <label htmlFor={`fc-c-${k}`}>{label}</label>
      <div className="fc-input">
        {unit === "$" && <span aria-hidden>$</span>}
        <input id={`fc-c-${k}`} className={unit === "$" ? "mh-amount" : undefined} inputMode="decimal" value={String(s[k] ?? "")} onChange={(e) => num(k)(e.target.value)} />
        {unit === "%" && <span aria-hidden>%</span>}
      </div>
      {hint && <small>{hint}</small>}
    </div>
  );
  return (
    <form className="fc-modal-body" onSubmit={(e) => { e.preventDefault(); onApply(s); }}>
      <p className="fc-modal-sub">Income and spending</p>
      {field("annualIncome", "Annual income (before tax)")}
      {field("incomeGrowthPct", "Income growth per year", "%")}
      {field("additionalIncome", "Additional income per year")}
      {field("monthlyExpenses", "Expenses per month")}
      <p className="fc-modal-sub">Retirement</p>
      {field("retirementAge", "Target retirement age", "")}
      <div className="fc-field">
        <label htmlFor="fc-c-lifestyle">Retirement lifestyle</label>
        <select id="fc-c-lifestyle" value={s.lifestyle} onChange={(e) => setS((x) => ({ ...x, lifestyle: e.target.value as ForecastSettings["lifestyle"], retirementSpendMonthly: e.target.value === "custom" ? x.retirementSpendMonthly ?? opts.reasonable : null }))}>
          {(Object.keys(LIFESTYLE_LABELS) as (keyof typeof LIFESTYLE_LABELS)[]).map((k) => {
            const amt = amountFor(k);
            return <option key={k} value={k}>{LIFESTYLE_LABELS[k]}{amt != null ? ` · ${aud(amt)}/mo` : ""}</option>;
          })}
        </select>
      </div>
      {s.lifestyle === "custom" && field("retirementSpendMonthly", "Retirement spending per month")}
      {field("voluntaryConcessional", "Extra concessional contributions per year", "$", `Before-tax contributions on top of the ${Math.round(setup.rules.sgRate * 1000) / 10}% Super Guarantee. The ${setup.rules.fy} concessional cap is ${aud(setup.rules.concessionalCap)}, including employer contributions.`)}
      <p className="fc-modal-sub">Planning</p>
      {field("lifeExpectancy", "Plan until age", "")}
      <div className="fc-toggle-row">
        <div><span className="fc-toggle-label">Leave a legacy</span><small>Count a plan as a success only if this amount is left at your planning age.</small></div>
        <Toggle label="Leave a legacy" checked={s.legacy} onChange={(v) => setS((x) => ({ ...x, legacy: v }))} />
      </div>
      {s.legacy && field("legacyAmount", "Legacy amount")}
      <div className="fc-modal-foot"><button type="submit" className="mh-btn-ink ml-auto">Apply changes</button></div>
    </form>
  );
}
