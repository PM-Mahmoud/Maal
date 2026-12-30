import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowLeft, ChartSpline, ChevronRight, CalendarHeart, Gauge, Info, Minus, Plus, ShieldCheck, X } from "lucide-react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { usePrivacy, useView } from "@/components/maal/home/prefs";
import { getSpendingSettings } from "@/components/maal/spending/settings/api";
import { getReportTransactions } from "@/components/maal/spending/reports/api";
import { birthDateFor, quickErrors, quickExpenses } from "../../../../../shared/quick-forecast.mjs";
import { averageFullMonths } from "../../../../../shared/goals.mjs";
import { txnDay } from "../../../../../shared/spending-overview.mjs";
import { cashFlowByPeriod } from "../../../../../shared/spending-reports.mjs";
import { effectiveTransactions } from "../../../../../shared/transaction-splits.mjs";
import { createScenario, getForecast, type ForecastSettings, type Lifestyle, type Setup } from "./api";
import { DateField, NumberField, PostcodeField, SelectField } from "./ui";
import { aud, ageOn } from "./format";
import "@/components/maal/home/home.css";
import "./forecast.css";
import "./wizard.css";

const STEPS = ["intro", "about", "accounts", "income", "expenses", "liabilities", "retirement", "planning", "ready", "creating"] as const;
type Step = (typeof STEPS)[number] | "quick";
const STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

const NUMBERED: Step[] = ["about", "accounts", "income", "expenses", "liabilities", "retirement", "planning"];

/** /app/forecast/new — "Create a forecast" (HEL-151), full screen above the app shell. */
export function ForecastWizard() {
  const navigate = useNavigate();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Simple view asks three questions; the full steps are one tap away.
  const start: Step = useView() === "simple" ? "quick" : "intro";
  const [step, setStep] = useState<Step>(start);
  const [age, setAge] = useState<number | null>(null);
  const [made, setMade] = useState<Step>("ready");
  const [s, setS] = useState<ForecastSettings | null>(null);
  const [then, setThen] = useState<"view" | "events">("view");

  useEffect(() => {
    getForecast().then((d) => { setSetup(d.setup); setS(d.setup.defaults); setAge(ageOn(d.setup.defaults.dateOfBirth, d.setup.asOf)); setCount(d.scenarios.length); })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load your details."));
  }, []);

  // Esc closes the wizard (except while saving).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && step !== "creating") navigate({ to: "/app/forecast" }); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [navigate, step]);

  const i = step === "quick" ? 0 : STEPS.indexOf(step);
  const go = (to: Step) => { setStep(to); document.querySelector(".fw-scroll")?.scrollTo({ top: 0 }); };
  /** Back from the first full step. The short form shows the age of the birthday typed there. */
  const toStart = () => { if (start === "quick" && s?.dateOfBirth && setup) setAge(ageOn(s.dateOfBirth, setup.asOf)); go(start); };
  const next = () => go(STEPS[Math.min(STEPS.length - 1, i + 1)]);
  const back = () => (i === 0 ? navigate({ to: "/app/forecast" }) : i === 1 ? toStart() : go(STEPS[i - 1]));
  const patch = (p: Partial<ForecastSettings>) => setS((x) => (x ? { ...x, ...p } : x));

  return (
    <div className="mh fw-root" role="dialog" aria-modal="true" aria-label="Create a forecast">
      <header className="fw-head">
        {step !== "creating" ? <button type="button" className="mh-btn-outline fw-back" onClick={back}><ArrowLeft aria-hidden /> Back</button> : <span />}
        <span className="fc-label">{NUMBERED.includes(step) ? `Step ${NUMBERED.indexOf(step) + 1} of ${NUMBERED.length}` : "Forecast"}</span>
        {step !== "creating" ? <Link to="/app/forecast" className="mh-btn-outline fw-close">Close <X aria-hidden /></Link> : <span />}
      </header>
      {step !== "quick" && <div className="fw-progress" role="progressbar" aria-valuemin={1} aria-valuemax={STEPS.length - 1} aria-valuenow={Math.min(i + 1, STEPS.length - 1)} aria-valuetext={NUMBERED.includes(step) ? `Step ${NUMBERED.indexOf(step) + 1} of ${NUMBERED.length}` : undefined} aria-label="Progress">
        <span style={{ width: `${((i + 1) / (STEPS.length - 1)) * 100}%` }} />
      </div>}
      <div className="fw-scroll">
        {error ? (
          <div className="fw-center"><p role="alert">{error}</p><Link to="/app/forecast" className="mh-btn-outline">Back to Forecast</Link></div>
        ) : !setup || !s ? (
          <div className="fw-center"><div className="fc-skeleton fw-skel" aria-busy="true" aria-label="Loading" /></div>
        ) : step === "creating" ? (
          <Creating settings={s} name={`Scenario ${count + 1}`} onDone={(id) => navigate({ to: "/app/forecast", search: then === "events" ? { scenario: Number(id), events: 1 } : { scenario: Number(id) } })} onError={() => go(made)} />
        ) : step === "ready" ? (
          <Ready onView={() => { setMade("ready"); setThen("view"); go("creating"); }} onEvents={() => { setMade("ready"); setThen("events"); go("creating"); }} />
        ) : (
          <div className="fw-split">
            <div className="fw-form">
              {step === "quick" && <Quick s={s} setup={setup} age={age} onAge={setAge} patch={patch}
                onCreate={(p) => { patch(p); setMade("quick"); setThen("view"); go("creating"); }} onAll={(p) => { patch(p); go("about"); }} />}
              {step === "intro" && <Intro onNext={next} />}
              {step === "about" && <About s={s} setup={setup} patch={patch} onNext={next} />}
              {step === "accounts" && <Accounts setup={setup} onNext={next} />}
              {step === "income" && <Income s={s} patch={patch} onNext={next} />}
              {step === "expenses" && <Expenses s={s} patch={patch} onNext={next} />}
              {step === "liabilities" && <Liabilities setup={setup} onNext={next} />}
              {step === "retirement" && <Retirement s={s} setup={setup} patch={patch} onNext={next} />}
              {step === "planning" && <Planning s={s} setup={setup} patch={patch} onNext={next} />}
            </div>
            <aside className="fw-panel" aria-hidden>
              <ExamplePreview />
            </aside>
          </div>
        )}
        <div className="fw-foot"><Disclaimer variant="inline" /></div>
      </div>
    </div>
  );
}

function Title({ children, lead }: { children: ReactNode; lead?: ReactNode }) {
  return (
    <>
      <h1 className="fw-title">{children}</h1>
      {lead && <p className="fw-lead">{lead}</p>}
    </>
  );
}

function Continue({ onClick, disabled, label = "Continue" }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return <button type="button" className="mh-btn-ink fw-continue" onClick={onClick} disabled={disabled}>{label}</button>;
}

function Money({ id, label, value, onChange, hint, suffix, error }: { id: string; label: string; value: number | null; onChange: (v: number) => void; hint?: ReactNode; suffix?: string; error?: string }) {
  return <NumberField id={id} label={label} hint={hint} error={error} value={value} onChange={(v) => onChange(Number(v) || 0)} money={!suffix} suffix={suffix} decimals={!!suffix} />;
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="fc-switch" onClick={() => onChange(!checked)}><span /></button>;
}

// ─── Steps ───────────────────────────────────────────────────────────────────

function Intro({ onNext }: { onNext: () => void }) {
  return (
    <>
      <Title lead="See where your money is heading.">Forecast your financial future</Title>
      <ul className="fw-benefits">
        <li><ChartSpline aria-hidden /><strong>Your net worth and cash flow, year by year</strong></li>
        <li><CalendarHeart aria-hidden /><strong>Life’s big moments, like a home or a child</strong></li>
        <li><Gauge aria-hidden /><strong>How likely your savings are to last</strong></li>
      </ul>
      <p className="fc-fine">Illustration only. HelloMaal doesn’t guarantee results. The forecast uses current Australian tax, super and Age Pension rules; the method is under How this works on the Forecast page.</p>
      <div className="fw-note"><ShieldCheck aria-hidden /><span>Education only. HelloMaal doesn’t provide financial advice or recommend products.</span></div>
      <Continue onClick={onNext} label="Get started" />
    </>
  );
}

/** Simple view: a first forecast from three answers, with the usual defaults for the rest. */
function Quick({ s, setup, age, onAge, patch, onCreate, onAll }: {
  s: ForecastSettings; setup: Setup; age: number | null; onAge: (v: number | null) => void; patch: (p: Partial<ForecastSettings>) => void;
  onCreate: (p: Partial<ForecastSettings>) => void; onAll: (p: Partial<ForecastSettings>) => void;
}) {
  const { months, firstDay, lastDay, loading } = useMonthlyExpenses(setup.asOf);
  // Empty is not the same as $0, which is a fair answer.
  const [noIncome, setNoIncome] = useState(!(s.annualIncome > 0));
  const errors: { age?: string; retirementAge?: string } = quickErrors({ age, retirementAge: s.retirementAge || null });
  const average = averageFullMonths(months.map((m) => ({ ...m, key: m.key.slice(0, 7) })), firstDay, lastDay, setup.asOf.slice(0, 7));
  const ready = age != null && s.retirementAge > 0 && !noIncome && !errors.age && !errors.retirementAge;
  const saved = s.dateOfBirth ?? setup.defaults.dateOfBirth;
  return (
    <>
      <Title>Your forecast in three answers</Title>
      <NumberField id="fw-q-age" label="Your age" value={age ?? ""} onChange={(v) => onAge(Number(v) || null)} error={errors.age} />
      <NumberField id="fw-q-income" label="Yearly income before tax" money value={noIncome ? "" : s.annualIncome}
        onChange={(v) => { setNoIncome(String(v ?? "") === ""); patch({ annualIncome: Number(v) || 0 }); }} />
      <NumberField id="fw-q-retire" label="Retirement age" value={s.retirementAge || ""} onChange={(v) => patch({ retirementAge: Number(v) || 0 })} error={errors.retirementAge} />
      <Continue label="See my forecast" disabled={!ready || loading} onClick={() => onCreate({
        dateOfBirth: birthDateFor(age!, saved, setup.asOf),
        monthlyExpenses: quickExpenses(s.monthlyExpenses, average, setup.lifestyle.single.reasonable),
      })} />
      <p className="fc-fine fw-tight">Using typical figures for the rest. <button type="button" className="fw-inline" onClick={() => onAll({
        // A birthday is only carried over if it is the member's own.
        dateOfBirth: age != null && age === ageOn(saved, setup.asOf) ? saved : null,
      })}>Change them</button></p>
      <Legal />
    </>
  );
}

/** The example chart beside every step. */
function ExamplePreview() {
  return (
    <div className="fw-preview">
      <div className="fw-preview-card">
        <p className="fc-label">Scenario 1 · Buy a home</p>
        <div className="fw-preview-stats"><div><small>Current net worth</small><strong className="mh-amount">$156,000</strong></div><div><small>Net worth at 92</small><strong className="mh-amount">$1,180,000</strong></div></div>
        <svg viewBox="0 0 300 100" aria-hidden><path d="M0,80 L30,74 L60,70 L90,58 L120,64 L150,44 L180,36 L210,24 L240,20 L270,28 L300,38" className="fw-preview-line" /></svg>
        <div className="fw-preview-tabs"><span data-on>Net worth</span><span>Cash flow</span><span>Success %</span></div>
        <p className="fw-preview-sum">Your net worth steadily grows until retirement, then gradually draws down. <span className="fc-example fw-ex">Example</span></p>
      </div>
    </div>
  );
}

function About({ s, setup, patch, onNext }: { s: ForecastSettings; setup: Setup; patch: (p: Partial<ForecastSettings>) => void; onNext: () => void }) {
  const age = ageOn(s.dateOfBirth, setup.asOf);
  const dobError = s.dateOfBirth && (age == null || age < 18 || age > 99) ? "Forecasts are available from age 18 to 99." : null;
  return (
    <>
      <Title lead="Check these. We filled in what we know.">Let’s get started! <br />Tell us about yourself</Title>
      <DateField id="fw-dob" label="Date of birth" value={s.dateOfBirth} max={setup.asOf} onChange={(v) => patch({ dateOfBirth: v || null })}
        error={dobError ?? undefined} hint={age != null ? `You’re ${age}.` : undefined} />
      <div className="fw-row">
        <SelectField id="fw-state" label="State or territory" value={s.state ?? ""} onChange={(v) => patch({ state: v || null })}
          options={[{ value: "", label: "Choose" }, ...STATES.map((st) => ({ value: st, label: st }))]} />
        <PostcodeField id="fw-postcode" label="Postcode" value={s.postcode ?? ""} onChange={(v) => patch({ postcode: v || null })} />
      </div>
      <p className="fc-label fw-section">Dependants</p>
      <div className="fw-stepper">
        <button type="button" className="mh-btn-outline" aria-label="Fewer dependants" disabled={s.dependants <= 0} onClick={() => patch({ dependants: Math.max(0, s.dependants - 1) })}><Minus aria-hidden /></button>
        <span aria-live="polite">{s.dependants} {s.dependants === 1 ? "dependant" : "dependants"}</span>
        <button type="button" className="mh-btn-outline" aria-label="More dependants" disabled={s.dependants >= 12} onClick={() => patch({ dependants: Math.min(12, s.dependants + 1) })}><Plus aria-hidden /></button>
      </div>
      <div className="fw-box">
        <div className="fc-toggle-row">
          <div><span className="fc-label">Forecast with partner</span><small>Uses couple Age Pension rates and ASFA couple standards.</small></div>
          <Switch label="Forecast with partner" checked={s.partner} onChange={(v) => patch({ partner: v })} />
        </div>
        {s.partner && <Money id="fw-pinc" label="Partner’s annual income (before tax)" value={s.partnerIncome} onChange={(v) => patch({ partnerIncome: v })} />}
      </div>
      <Continue onClick={onNext} disabled={!s.dateOfBirth || !!dobError} />
    </>
  );
}

const KIND_LABEL: Record<string, string> = { cash: "Cash", investment: "Investment", super: "Super", property: "Property", other: "Other" };

function Accounts({ setup, onNext }: { setup: Setup; onNext: () => void }) {
  return (
    <>
      <Title lead="Does this look right?">Review your accounts</Title>
      {setup.accounts.length === 0 ? (
        <p className="mh-muted">No accounts yet. Add one so your forecast starts from your real balances.</p>
      ) : (
        <div className="fw-groups">
          {setup.accounts.map((g) => (
            <section key={g.institution} className="fw-group">
              <h2><InstitutionLogo name={g.institution} size={24} />{g.institution}</h2>
              <ul>
                {g.accounts.map((a, k) => (
                  <li key={k}><span>{a.label}<small> · {KIND_LABEL[a.kind] ?? a.kind}</small></span><span className="fc-num mh-amount">{aud(a.balance)}</span></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div className="fw-actions">
        <Link to="/app/accounts/connect" className="mh-btn-outline"><Plus aria-hidden /> Add account</Link>
        <Continue onClick={onNext} />
      </div>
    </>
  );
}

function Income({ s, patch, onNext }: { s: ForecastSettings; patch: (p: Partial<ForecastSettings>) => void; onNext: () => void }) {
  const [growth, setGrowth] = useState(s.incomeGrowthPct !== 0);
  const [extra, setExtra] = useState(s.additionalIncome > 0);
  const [asked, setAsked] = useState(false);
  const growthError = growth && s.incomeGrowthPct > 20 ? "Enter a growth rate of 20% or less." : undefined;
  const noIncome = !(s.annualIncome > 0) && !(s.additionalIncome > 0);
  return (
    <>
      <Title lead="Before tax, including bonuses.">Review your income</Title>
      <p className="fc-label fw-section">Income</p>
      <Money id="fw-income" label="Income per year" value={s.annualIncome} onChange={(v) => patch({ annualIncome: v })} />
      <div className="fw-box">
        <div className="fc-toggle-row">
          <div><span className="fc-toggle-label">Increasing income</span><small>Around 3% a year is common, but it varies.</small></div>
          <Switch label="Increasing income" checked={growth} onChange={(v) => { setGrowth(v); patch({ incomeGrowthPct: v ? 3 : 0 }); }} />
        </div>
        {growth && <Money id="fw-growth" label="Income growth per year" suffix="%" value={s.incomeGrowthPct} onChange={(v) => patch({ incomeGrowthPct: v })} error={growthError} />}
        <div className="fc-toggle-row">
          <div><span className="fc-toggle-label">Additional income</span><small>From a side business or other work, until you retire.</small></div>
          <Switch label="Additional income" checked={extra} onChange={(v) => { setExtra(v); if (!v) patch({ additionalIncome: 0 }); }} />
        </div>
        {extra && <Money id="fw-extra" label="Additional income per year (before tax)" value={s.additionalIncome} onChange={(v) => patch({ additionalIncome: v })} />}
      </div>
      {noIncome && asked && <div className="fw-note" role="alert"><Info aria-hidden /><span><strong>Your income is $0.</strong> The forecast will show no pay and no employer super, so your savings may run out early. Enter your income above, or continue if that’s right.</span></div>}
      <Continue onClick={() => (noIncome && !asked ? setAsked(true) : onNext())} disabled={!!growthError} label={noIncome && asked ? "Continue with no income" : undefined} />
    </>
  );
}

type Month = { key: string; expenses: number };

function useMonthlyExpenses(asOf: string) {
  const [state, setState] = useState<{ months: Month[]; firstDay: string | null; lastDay: string | null; loading: boolean }>({ months: [], firstDay: null, lastDay: null, loading: true });
  useEffect(() => {
    const end = new Date(`${asOf}T00:00:00Z`);
    const startD = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
    const from = startD.toISOString().slice(0, 10);
    let live = true;
    Promise.all([getReportTransactions(from, asOf), getSpendingSettings().catch(() => null)])
      .then(([{ transactions }, settings]) => {
        const rows = cashFlowByPeriod(effectiveTransactions(transactions), from, asOf, "month", settings?.excluded_groups) as Month[];
        const days = transactions.map(txnDay).filter((d): d is string => !!d).sort();
        if (live) setState({ months: rows.map((r) => ({ key: r.key, expenses: r.expenses })), firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null, loading: false });
      })
      .catch(() => { if (live) setState({ months: [], firstDay: null, lastDay: null, loading: false }); });
    return () => { live = false; };
  }, [asOf]);
  return state;
}

function Expenses({ s, patch, onNext }: { s: ForecastSettings; patch: (p: Partial<ForecastSettings>) => void; onNext: () => void }) {
  const asOf = new Date().toISOString().slice(0, 10);
  const privacy = usePrivacy();
  const { months, firstDay, lastDay, loading } = useMonthlyExpenses(asOf);
  const withData = months.filter((m) => m.expenses > 0);
  const total = withData.reduce((a, m) => a + m.expenses, 0);
  const avg = averageFullMonths(months.map((m) => ({ ...m, key: m.key.slice(0, 7) })), firstDay, lastDay, asOf.slice(0, 7));
  const max = Math.max(1, ...months.map((m) => m.expenses));
  useEffect(() => { if (!s.monthlyExpenses && avg) patch({ monthlyExpenses: avg }); }, [avg]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = (k: string) => new Date(`${k}T00:00:00`).toLocaleDateString("en-AU", { month: "short" });
  return (
    <>
      <Title lead="We start from your recent spending.">Review your expenses</Title>
      <section className="fw-box">
        <p className="fc-label">Your expenses</p>
        {loading ? <div className="fc-skeleton fw-bars-skel" aria-busy="true" aria-label="Loading expenses" /> : withData.length === 0 ? (
          <p className="mh-muted mh-small">No spending found in the last 12 months. Enter your monthly expenses below.</p>
        ) : (
          <>
            <div className="fw-bars-head"><strong>Last 12 months</strong><span className="mh-muted">{label(months[0].key)} – {label(months[months.length - 1].key)}</span></div>
            <div className="fw-bars" role="img" aria-label={privacy ? "Monthly expenses over the last 12 months: amounts hidden" : `Monthly expenses over the last 12 months, average ${aud(avg)}`}>
              {months.map((m) => (
                <div key={m.key} className="fw-bar"><span style={{ height: `${Math.max(2, (m.expenses / max) * 100)}%` }} title={privacy ? label(m.key) : `${label(m.key)}: ${aud(m.expenses)}`} /><small>{label(m.key).slice(0, 1)}</small></div>
              ))}
            </div>
            <dl className="fw-totals"><div><dt>Total expenses</dt><dd className="mh-amount">{aud(total)}</dd></div><div><dt>Average per full month</dt><dd className="mh-amount">{aud(avg)}</dd></div></dl>
          </>
        )}
      </section>
      <Money id="fw-exp" label="Expenses per month" value={s.monthlyExpenses} onChange={(v) => patch({ monthlyExpenses: v })}
        hint="Include rent or loan repayments you already make." />
      <Continue onClick={onNext} disabled={!(s.monthlyExpenses > 0)} />
    </>
  );
}

const DEBT_LABEL: Record<string, string> = { mortgage: "Mortgage", loans: "Loan", creditCards: "Credit card", hecs: "HECS-HELP", otherDebts: "Other debt" };

function Liabilities({ setup, onNext }: { setup: Setup; onNext: () => void }) {
  return (
    <>
      <Title lead="Change these any time in Accounts.">Review your liabilities</Title>
      {setup.liabilities.length ? (
        <ul className="fw-debts">
          {setup.liabilities.map((d, k) => (
            <li key={k}><span>{d.label}<small> · {DEBT_LABEL[d.kind] ?? "Debt"}{d.interestRate ? ` · ${d.interestRate}%` : ""}</small></span><span className="fc-num mh-amount">{aud(d.balance)}</span></li>
          ))}
        </ul>
      ) : (
        <div className="fw-note"><Info aria-hidden /><span><strong>No liabilities found.</strong> Continue if you don’t have any, or add them in Accounts.</span></div>
      )}
      <div className="fw-actions">
        <Link to="/app" search={{ tab: "accounts" }} className="mh-btn-outline"><Plus aria-hidden /> Manage debts</Link>
        <Continue onClick={onNext} />
      </div>
    </>
  );
}

const LEVELS: { key: Exclude<Lifestyle, "custom">; label: string }[] = [
  { key: "frugal", label: "Frugal" }, { key: "reasonable", label: "Reasonable" }, { key: "same", label: "Same as today" }, { key: "lavish", label: "Lavish" },
];

function Retirement({ s, setup, patch, onNext }: { s: ForecastSettings; setup: Setup; patch: (p: Partial<ForecastSettings>) => void; onNext: () => void }) {
  const opts = s.partner ? setup.lifestyle.couple : setup.lifestyle.single;
  const amount = (k: Exclude<Lifestyle, "custom">) => (k === "same" ? s.monthlyExpenses : opts[k]);
  const custom = s.lifestyle === "custom";
  const idx = Math.max(0, LEVELS.findIndex((l) => l.key === s.lifestyle));
  const age = ageOn(s.dateOfBirth, setup.asOf);
  const retireYear = age != null ? Number(setup.asOf.slice(0, 4)) + (s.retirementAge - age) : null;
  const sgPct = Math.round(setup.rules.sgRate * 1000) / 10;
  const ageError = age != null && s.retirementAge < age ? "Choose an age from today onwards." : s.retirementAge < 40 || s.retirementAge > 85 ? "Choose an age between 40 and 85." : null;
  return (
    <>
      <Title>Let’s add your retirement goals</Title>
      <p className="fc-label fw-section">Retirement lifestyle</p>
      <p className="fc-fine fw-tight">In today’s dollars. Frugal and Reasonable follow the ASFA modest and comfortable standards{s.partner ? " for couples" : " for singles"}.</p>
      <div className="fw-slider" data-disabled={custom || undefined}>
        <input type="range" min={0} max={3} step={1} value={idx} disabled={custom} aria-label="Retirement lifestyle"
          aria-valuetext={`${LEVELS[idx].label}, ${aud(amount(LEVELS[idx].key))} a month`}
          onChange={(e) => patch({ lifestyle: LEVELS[Number(e.target.value)].key, retirementSpendMonthly: null })} />
        <div className="fw-stops">
          {LEVELS.map((l, k) => (
            <button key={l.key} type="button" disabled={custom} data-on={k === idx || undefined} onClick={() => patch({ lifestyle: l.key, retirementSpendMonthly: null })}>
              <span>{l.label}</span><small>{aud(amount(l.key))}/mo</small>
              {l.key === "reasonable" && <em className="fc-new">Recommended</em>}
            </button>
          ))}
        </div>
      </div>
      <div className="fc-toggle-row">
        <span className="fc-toggle-label">Enter a custom monthly amount</span>
        <Switch label="Enter a custom monthly amount" checked={custom} onChange={(v) => patch(v ? { lifestyle: "custom", retirementSpendMonthly: amount(LEVELS[idx].key) } : { lifestyle: "reasonable", retirementSpendMonthly: null })} />
      </div>
      {custom && <Money id="fw-custom" label="Retirement spending per month" value={s.retirementSpendMonthly} onChange={(v) => patch({ retirementSpendMonthly: v })} />}

      <p className="fc-label fw-section">Retirement age</p>
      <p className="fc-fine fw-tight">The Age Pension starts at {setup.rules.agePensionAge} and super can usually be accessed from {setup.rules.preservationAge} once you retire.</p>
      <NumberField id="fw-rage" label="Target retirement age" value={s.retirementAge || ""} onChange={(v) => patch({ retirementAge: Number(v) || 0 })}
        error={ageError || undefined} hint={retireYear ? `You will be retiring in ${retireYear}.` : undefined} />
      <div className="fw-box">
        <p className="fc-label">Super contributions</p>
        <dl className="fw-totals fw-totals-rows">
          <div><dt>Employer contributions (Super Guarantee)</dt><dd>{sgPct}%</dd></div>
        </dl>
        <Money id="fw-vcc" label="Extra before-tax contributions a year" value={s.voluntaryConcessional} onChange={(v) => patch({ voluntaryConcessional: v })}
          hint={`The ${setup.rules.fy} concessional cap is ${aud(setup.rules.concessionalCap)} with employer contributions. The forecast stays within it.`} />
      </div>
      <Continue onClick={onNext} disabled={!!ageError || (custom && !(Number(s.retirementSpendMonthly) > 0))} />
    </>
  );
}

function Planning({ s, setup, patch, onNext }: { s: ForecastSettings; setup: Setup; patch: (p: Partial<ForecastSettings>) => void; onNext: () => void }) {
  const le = setup.lifeExpectancy;
  const err = s.lifeExpectancy < 60 || s.lifeExpectancy > 110 ? "Choose an age between 60 and 110." : s.retire && s.lifeExpectancy <= s.retirementAge ? "Choose an age after your retirement age." : null;
  return (
    <>
      <Title>Last step: planning through end of life</Title>
      <p className="fc-fine fw-tight">Average life expectancy is about {Math.round(le.male)} for men and {Math.round(le.female)} for women ({le.source}). Many people plan to {le.default} or beyond.</p>
      <NumberField id="fw-le" label="Plan to age" value={s.lifeExpectancy || ""} onChange={(v) => patch({ lifeExpectancy: Number(v) || 0 })} error={err ?? undefined} />
      <div className="fw-box">
        <div className="fc-toggle-row">
          <div><span className="fc-toggle-label">Leave a legacy</span><small>A plan then succeeds only if this amount is left.</small></div>
          <Switch label="Leave a legacy" checked={s.legacy} onChange={(v) => patch({ legacy: v, legacyAmount: v ? s.legacyAmount : 0 })} />
        </div>
        {s.legacy && <Money id="fw-legacy" label="Legacy amount (today’s dollars)" value={s.legacyAmount} onChange={(v) => patch({ legacyAmount: v })} />}
      </div>
      <Continue onClick={onNext} disabled={!!err} />
    </>
  );
}

function Ready({ onView, onEvents }: { onView: () => void; onEvents: () => void }) {
  return (
    <div className="fw-narrow">
      <Title>Your forecast is ready!</Title>
      <button type="button" className="fw-choice" onClick={onView}>
        <div><strong>View your forecast</strong><p>Add life events any time.</p><span className="fc-new">Recommended</span></div>
        <ChevronRight aria-hidden />
      </button>
      <button type="button" className="fw-choice" onClick={onEvents}>
        <div><strong>Add life events</strong><p>Like buying a home. About 2 minutes.</p></div>
        <ChevronRight aria-hidden />
      </button>
      <Legal />
    </div>
  );
}

function Legal() {
  return <p className="fc-fine fw-legal">This forecast is hypothetical and based on your accounts and the details you enter. Results aren’t guaranteed and shouldn’t be read as a prediction. It’s general information for education only and doesn’t consider your objectives, financial situation or needs. All figures are in today’s dollars and assume current tax, super and Age Pension rules.</p>;
}

function Creating({ settings, name, onDone, onError }: { settings: ForecastSettings; name: string; onDone: (id: string) => void; onError: () => void }) {
  useEffect(() => {
    let live = true;
    const started = Date.now();
    createScenario({ name, settings, events: [] })
      .then((r) => { const wait = Math.max(0, 1400 - (Date.now() - started)); setTimeout(() => { if (live) onDone(r.scenario.id); }, wait); })
      .catch((e) => { if (live) { toast.error(e instanceof Error ? e.message : "Couldn't create your forecast."); onError(); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fw-narrow fw-creating" aria-live="polite">
      <div className="fw-creating-card">
        <svg viewBox="0 0 300 120" aria-hidden className="fw-creating-art">
          <path d="M0,80 C40,60 70,95 110,80 S180,50 220,62 S280,40 300,20 L300,120 L0,120 Z" className="fw-wave" />
          <path d="M0,80 C40,60 70,95 110,80 S180,50 220,62 S280,40 300,20" className="fw-wave-line" />
          <circle cx="40" cy="40" r="12" className="fw-dot" /><circle cx="190" cy="40" r="12" className="fw-dot" />
        </svg>
        <h1 className="fw-title">Creating your forecast!</h1>
        <p className="fw-lead">Updating your information…</p>
      </div>
    </div>
  );
}
