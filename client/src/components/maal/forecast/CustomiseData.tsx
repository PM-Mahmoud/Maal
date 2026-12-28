// "Customise data" tab and the Retirement event (Figma page 24, events modal).
// Each row opens its own edit view with Discard changes / Save. Saving changes
// the scenario draft; the page then offers to save or discard the draft.
import { useState, type ReactNode } from "react";
import { ChevronRight, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { openAddAccount } from "@/components/maal/accounts/api";
import type { ForecastSettings, Lifestyle, Setup } from "./api";
import { ageOn, aud, dmy, LIFESTYLE_NAMES } from "./format";
import { EventIntro } from "./EventForms";
import { DateField, Note, NumberField, PostcodeField, Segmented, SelectField, Switch, ToggleRow } from "./ui";

export type CustomKey = "growth" | "income" | "expenses" | "liabilities" | "birth" | "planning" | "location" | "relationship" | "hospital" | "dependants" | "target" | "inflation" | "super";

const STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
const one = (n: number) => Math.round(n * 1000) / 10;

export function growthDefault(setup: Setup) { return one(setup.assumptions?.nominalReturns?.investments ?? 0.07); }
export function inflationDefault(setup: Setup) { return one(setup.assumptions?.inflation ?? 0.025); }

function Row({ label, value, onEdit, children }: { label: string; value?: ReactNode; onEdit?: () => void; children?: ReactNode }) {
  return (
    <li className="fc-crow">
      <span className="fc-crow-label">{label}</span>
      {children ?? (
        <button type="button" className="fc-crow-btn" onClick={onEdit} aria-label={`Edit ${label.toLowerCase()}`}>
          <span>{value}</span><Pencil aria-hidden />
        </button>
      )}
    </li>
  );
}

export function CustomiseList({ settings, setup, onEdit, onSettings }: {
  settings: ForecastSettings; setup: Setup; onEdit: (k: CustomKey) => void; onSettings: (s: ForecastSettings) => void;
}) {
  const debts = setup.liabilities.reduce((s, l) => s + Math.max(0, l.balance), 0);
  return (
    <div className="fc-custom">
      <p className="fc-sub">Financial data</p>
      <ul className="fc-clist">
        <Row label="Portfolio growth" value={`${settings.portfolioGrowthPct ?? growthDefault(setup)}% a year`} onEdit={() => onEdit("growth")} />
        <Row label="Annual income" value={<span className="mh-amount">{aud(settings.annualIncome)}</span>} onEdit={() => onEdit("income")} />
        <Row label="Expenses" value={<><span className="mh-amount">{aud(settings.monthlyExpenses)}</span> a month</>} onEdit={() => onEdit("expenses")} />
        <Row label="Liabilities" value={<span className="mh-amount">{aud(debts)}</span>} onEdit={() => onEdit("liabilities")} />
      </ul>
      <p className="fc-sub">About you</p>
      <ul className="fc-clist">
        <Row label="Birth date" value={dmy(settings.dateOfBirth)} onEdit={() => onEdit("birth")} />
        <Row label="Planning age" value={settings.lifeExpectancy} onEdit={() => onEdit("planning")} />
        <Row label="Location" value={settings.state ? `${settings.state}${settings.postcode ? ` ${settings.postcode}` : ""}` : "Not set"} onEdit={() => onEdit("location")} />
        <Row label="Relationship status" value={settings.partner ? "Partnered" : "Single"} onEdit={() => onEdit("relationship")} />
        <Row label="Private hospital cover" value={settings.privateHospitalCover ? "Yes" : "No"} onEdit={() => onEdit("hospital")} />
        <Row label="Dependants" value={settings.dependants ?? 0} onEdit={() => onEdit("dependants")} />
        <Row label="Net worth target" value={settings.legacy ? <span className="mh-amount">{aud(settings.legacyAmount)}</span> : "$0"} onEdit={() => onEdit("target")} />
      </ul>
      <p className="fc-sub">Display</p>
      <ul className="fc-clist">
        <Row label="Show in today's dollars">
          <Switch label="Show in today's dollars" checked={settings.realDollars !== false} onChange={(v) => onSettings({ ...settings, realDollars: v })} />
        </Row>
        <Row label="Inflation" value={`${settings.inflationPct ?? inflationDefault(setup)}%`} onEdit={() => onEdit("inflation")} />
      </ul>
    </div>
  );
}

const TITLES: Record<CustomKey, string> = {
  growth: "Portfolio growth", income: "Annual income", expenses: "Expenses", liabilities: "Liabilities", birth: "Birth date",
  planning: "Planning age", location: "Location", relationship: "Relationship status", hospital: "Private hospital cover",
  dependants: "Dependants", target: "Net worth target", inflation: "Inflation", super: "Super contributions",
};
export const customTitle = (k: CustomKey) => TITLES[k];

const s = (v: unknown) => (v == null ? "" : String(v));
const numOrNull = (v: string) => (v === "" ? null : Number(v));

const outside = (v: number | null | undefined, min: number, max: number) => v != null && !(v >= min && v <= max);

/** Why an edit view can't be saved yet; the same limits as the server (lib/forecast-scenario.js). */
export function customError(k: CustomKey, d: ForecastSettings): string | undefined {
  switch (k) {
    case "growth": return outside(d.portfolioGrowthPct, -5, 15) ? "Enter a growth rate between -5% and 15%." : undefined;
    case "income": return outside(d.incomeGrowthPct, -10, 20) ? "Enter a growth rate between -10% and 20%." : undefined;
    case "inflation": return outside(d.inflationPct, 0, 10) ? "Enter an inflation rate between 0% and 10%." : undefined;
    case "planning": return outside(d.lifeExpectancy, 60, 110) ? "Choose an age between 60 and 110."
      : d.retire && d.lifeExpectancy <= d.retirementAge ? `Choose an age after your retirement age of ${d.retirementAge}.` : undefined;
    default: return undefined;
  }
}

/** Why the retirement age can't be saved. One already saved can stay, even once it has passed. */
export function retirementError(d: ForecastSettings, saved: ForecastSettings, asOf: string): string | undefined {
  const age = ageOn(d.dateOfBirth, asOf);
  if (outside(d.retirementAge, 40, 85)) return "Choose an age from 40 to 85.";
  if (d.retirementAge !== saved.retirementAge && age != null && d.retirementAge < age) return `You’re ${age}, so choose an age from ${age}.`;
  if (d.retire && d.retirementAge >= d.lifeExpectancy) return `Choose an age before your planning age of ${d.lifeExpectancy}.`;
  return undefined;
}

/** One edit view. Returns the body; the modal draws the footer from `dirty`. */
export function CustomiseEdit({ k, draft, setDraft, setup }: { k: CustomKey; draft: ForecastSettings; setDraft: (s: ForecastSettings) => void; setup: Setup }) {
  const set = <K extends keyof ForecastSettings>(key: K, v: ForecastSettings[K]) => setDraft({ ...draft, [key]: v });
  const thisYear = Number(setup.asOf.slice(0, 4));
  const error = customError(k, draft);
  switch (k) {
    case "growth":
      return (
        <>
          <p className="fc-lead">The yearly return before inflation for your investments and super. We use {growthDefault(setup)}% by default, a long-run figure for a diversified mix.</p>
          <NumberField label="Portfolio growth" suffix="% a year" decimals negative error={error} value={s(draft.portfolioGrowthPct ?? growthDefault(setup))} onChange={(v) => set("portfolioGrowthPct", numOrNull(v))}
            hint="Between -5% and 15%. Higher growth isn't guaranteed and usually comes with more ups and downs." />
          {draft.portfolioGrowthPct != null && <button type="button" className="fc-link" onClick={() => set("portfolioGrowthPct", null)}>Use the default ({growthDefault(setup)}%)</button>}
        </>
      );
    case "income":
      return (
        <>
          <NumberField label="Annual income (before tax)" money prefix="$" value={s(draft.annualIncome)} onChange={(v) => set("annualIncome", Number(v) || 0)} />
          <NumberField label="Income growth" suffix="% a year" decimals negative error={error} value={s(draft.incomeGrowthPct)} onChange={(v) => set("incomeGrowthPct", Number(v) || 0)} hint="How much your pay rises each year before inflation." />
        </>
      );
    case "expenses":
      return <NumberField label="Expenses" money prefix="$" suffix="a month" value={s(draft.monthlyExpenses)} onChange={(v) => set("monthlyExpenses", Number(v) || 0)}
        hint="Your everyday spending today. Events like a home purchase add their own costs on top." />;
    case "liabilities":
      return (
        <>
          <p className="fc-lead">Your debts come from your linked and manual accounts. Change a balance, rate or minimum repayment in Accounts.</p>
          <ul className="fc-clist">
            {setup.liabilities.length === 0 && <li className="fc-crow"><span className="fc-crow-label">No debts in your accounts</span></li>}
            {setup.liabilities.map((l) => (
              <li key={l.key} className="fc-crow">
                <span className="fc-crow-label">{l.label}<small>{l.kind === "hecs" ? "Indexed each June" : l.interestRate != null ? `${l.interestRate}% interest` : "Rate not set"}</small></span>
                <span className="mh-amount">{aud(l.balance)}</span>
              </li>
            ))}
          </ul>
          <a className="fc-link" href="/app?tab=accounts">Open Accounts<ChevronRight aria-hidden /></a>
        </>
      );
    case "birth":
      return <DateField label="Birth date" value={draft.dateOfBirth} onChange={(v) => set("dateOfBirth", v || null)} hint="Used for your age, super access and the Age Pension." />;
    case "planning":
      return (
        <NumberField label="Planning age" error={error} value={s(draft.lifeExpectancy)} onChange={(v) => set("lifeExpectancy", Number(v) || 0)}
          hint={`The forecast runs to this age. Many plans use ${setup.lifeExpectancy.default} so savings last if you live longer than average.`} />
      );
    case "location":
      return (
        <div className="fc-row2">
          <SelectField label="State or territory" value={s(draft.state)} onChange={(v) => set("state", v || null)} options={[{ value: "", label: "Choose" }, ...STATES.map((x) => ({ value: x, label: x }))]} />
          <PostcodeField label="Postcode" value={s(draft.postcode)} onChange={(v) => set("postcode", v || null)} />
        </div>
      );
    case "relationship":
      return (
        <>
          <Segmented label="Relationship status" value={draft.partner ? "partnered" : "single"} onChange={(v) => set("partner", v === "partnered")}
            options={[{ value: "single", label: "Single" }, { value: "partnered", label: "Partnered" }]} />
          <p className="fc-fine">Partnered uses couple retirement standards, couple Age Pension rates and family thresholds for the Medicare levy surcharge. Your partner's own super and assets aren't added yet.</p>
        </>
      );
    case "hospital":
      return (
        <>
          <Segmented label="Private hospital cover" value={draft.privateHospitalCover ? "yes" : "no"} onChange={(v) => set("privateHospitalCover", v === "yes")}
            options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
          <p className="fc-fine">Without private hospital cover, the Medicare levy surcharge applies once your income is above the threshold.</p>
        </>
      );
    case "dependants": {
      // Setup asks only how many, so some may have no date of birth yet. Blank rows
      // stay in place while someone types; the server drops the blanks.
      const dates = draft.dependantsDob ?? [];
      const list = [...dates, ...Array<string>(Math.max(0, (draft.dependants ?? 0) - dates.length)).fill("")];
      const put = (next: string[]) => setDraft({ ...draft, dependantsDob: next, dependants: next.length });
      return (
        <>
          <p className="fc-lead">Children or others who rely on you. Use a Have a child or Education costs event to add their costs.</p>
          {list.map((d, i) => (
            <div key={i} className="fc-dep">
              <DateField label={`Dependant ${i + 1} · date of birth`} value={d} onChange={(v) => put(list.map((x, xi) => (xi === i ? v : x)))} />
              <button type="button" className="fc-iconbtn" aria-label={`Remove dependant ${i + 1}`} onClick={() => put(list.filter((_, xi) => xi !== i))}><Trash2 aria-hidden /></button>
            </div>
          ))}
          {list.length < 10 && <button type="button" className="fc-link" onClick={() => put([...list, `${thisYear - 5}-01-01`])}><Plus aria-hidden />Add dependant</button>}
        </>
      );
    }
    case "target":
      return (
        <>
          <ToggleRow label="Leave a legacy" checked={draft.legacy} onChange={(v) => set("legacy", v)} hint="Count a market scenario as a success only if this amount is left at your planning age." />
          {draft.legacy && <NumberField label="Net worth target" money prefix="$" value={s(draft.legacyAmount)} onChange={(v) => set("legacyAmount", Number(v) || 0)} />}
        </>
      );
    case "inflation":
      return (
        <>
          <NumberField label="Inflation" suffix="% a year" decimals error={error} value={s(draft.inflationPct ?? inflationDefault(setup))} onChange={(v) => set("inflationPct", numOrNull(v))}
            hint="The Reserve Bank targets 2 to 3%. Used to show figures in today's dollars." />
          {draft.inflationPct != null && <button type="button" className="fc-link" onClick={() => set("inflationPct", null)}>Use the default ({inflationDefault(setup)}%)</button>}
        </>
      );
    case "super": return <SuperFields draft={draft} setDraft={setDraft} setup={setup} />;
    default: return null;
  }
}

function SuperFields({ draft, setDraft, setup }: { draft: ForecastSettings; setDraft: (s: ForecastSettings) => void; setup: Setup }) {
  const sg = Math.round(draft.annualIncome * setup.rules.sgRate);
  const room = Math.max(0, setup.rules.concessionalCap - sg - (Number(draft.voluntaryConcessional) || 0));
  return (
    <>
      <div className="fc-locked">
        <span className="fc-crow-label">Employer contributions<small>{one(setup.rules.sgRate)}% Super Guarantee · <span className="mh-amount">{aud(sg)}</span> a year</small></span>
        <Lock aria-hidden />
      </div>
      <NumberField label="Salary sacrifice" money prefix="$" suffix="a year" value={s(draft.voluntaryConcessional)} onChange={(v) => setDraft({ ...draft, voluntaryConcessional: Number(v) || 0 })}
        info={`Before-tax contributions on top of the Super Guarantee. Taxed at 15% in the fund.`}
        hint={<>About <span className="mh-amount">{aud(room)}</span> of the {aud(setup.rules.concessionalCap)} concessional cap left for {setup.rules.fy}.</>} />
      <NumberField label="Personal (non-concessional)" money prefix="$" suffix="a year" value={s(draft.nonConcessional)} onChange={(v) => setDraft({ ...draft, nonConcessional: Number(v) || 0 })}
        hint={<>From your take-home pay. The {setup.rules.fy} cap is {aud(setup.rules.nonConcessionalCap)} a year.</>} />
    </>
  );
}

// ─── Retirement event ────────────────────────────────────────────────────────

const STOPS: { key: Lifestyle; label: string }[] = [
  { key: "frugal", label: "Frugal" }, { key: "same", label: "Same as today" }, { key: "reasonable", label: "Comfortable" }, { key: "lavish", label: "Lavish" },
];

export function RetirementEdit({ draft, saved, setDraft, setup, onSuper }: { draft: ForecastSettings; saved: ForecastSettings; setDraft: (s: ForecastSettings) => void; setup: Setup; onSuper: () => void }) {
  const opts = draft.partner ? setup.lifestyle.couple : setup.lifestyle.single;
  const amountOf = (k: Lifestyle) => (k === "same" ? draft.monthlyExpenses : k === "custom" ? draft.retirementSpendMonthly ?? opts.reasonable : opts[k as keyof typeof opts]);
  const idx = Math.max(0, STOPS.findIndex((x) => x.key === draft.lifestyle));
  const custom = draft.lifestyle === "custom";
  const thisYear = Number(setup.asOf.slice(0, 4));
  const age = ageOn(draft.dateOfBirth, setup.asOf);
  const retireYear = age != null ? thisYear + (draft.retirementAge - age) : null;
  const sg = Math.round(draft.annualIncome * setup.rules.sgRate);
  return (
    <>
      <EventIntro type="retirement" title="Retirement">
        Choose when you stop working and how much you'd like to spend. Your super and investments fund it, with the Age Pension if you qualify.
      </EventIntro>
      <div className="fc-empty-row fc-empty-row--inline">
        <p>Add more accounts, like super or investments, for a more accurate forecast.</p>
        <button type="button" className="fc-btn fc-btn--secondary" onClick={() => openAddAccount()}>Add accounts</button>
      </div>
      <div className="fc-field">
        <p className="fc-sub">Retirement lifestyle</p>
        {!custom && (
          <>
            <input type="range" className="fc-range" min={0} max={STOPS.length - 1} step={1} value={idx} aria-label="Retirement lifestyle"
              aria-valuetext={`${STOPS[idx].label}, ${aud(amountOf(STOPS[idx].key))} a month`}
              onChange={(e) => setDraft({ ...draft, lifestyle: STOPS[Number(e.target.value)].key, retirementSpendMonthly: null })} />
            <div className="fc-range-stops">
              {STOPS.map((x, i) => (
                <button key={x.key} type="button" data-on={i === idx || undefined} onClick={() => setDraft({ ...draft, lifestyle: x.key, retirementSpendMonthly: null })}>
                  <span>{x.label}</span><small className="mh-amount">{aud(amountOf(x.key))}/mo</small>
                </button>
              ))}
            </div>
          </>
        )}
        {custom && (
          <NumberField label="Monthly spending in retirement" money prefix="$" suffix="a month" value={s(draft.retirementSpendMonthly ?? "")}
            onChange={(v) => setDraft({ ...draft, retirementSpendMonthly: v === "" ? null : Number(v) })} />
        )}
        <small>Frugal and Comfortable follow the ASFA Retirement Standard for {draft.partner ? "couples" : "singles"} who own their home, in today's dollars.</small>
        <button type="button" className="fc-link" onClick={() => setDraft(custom ? { ...draft, lifestyle: "reasonable", retirementSpendMonthly: null } : { ...draft, lifestyle: "custom", retirementSpendMonthly: Math.round(amountOf(draft.lifestyle)) })}>
          {custom ? "Use a lifestyle level" : "Enter a custom monthly amount"}
        </button>
      </div>
      <NumberField label="Retirement age" value={s(draft.retirementAge)} onChange={(v) => setDraft({ ...draft, retirementAge: Number(v) || 0 })}
        hint={retireYear && retireYear >= thisYear ? `You'd retire in ${retireYear}.` : undefined} error={retirementError(draft, saved, setup.asOf)} />
      <div className="fc-supercard">
        <div className="fc-supercard-head"><strong>Super contributions</strong><span className="fc-badge">Auto-calculated</span>
          <button type="button" className="fc-iconbtn" aria-label="Edit super contributions" onClick={onSuper}><Pencil aria-hidden /></button>
        </div>
        <dl>
          <div><dt>Employer ({one(setup.rules.sgRate)}%)</dt><dd className="mh-amount">{aud(sg)} a year</dd></div>
          <div><dt>Salary sacrifice</dt><dd className="mh-amount">{aud(draft.voluntaryConcessional || 0)} a year</dd></div>
          <div><dt>Personal</dt><dd className="mh-amount">{aud(draft.nonConcessional || 0)} a year</dd></div>
        </dl>
      </div>
      <Note tone="muted">Retirement stays on unless you turn it off in Your events. With it off, you keep working to your planning age.</Note>
    </>
  );
}

export { LIFESTYLE_NAMES };
