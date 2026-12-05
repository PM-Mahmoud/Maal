import { useEffect, useMemo, useRef, useState } from "react";
import { getConstants, privateHealthEngine } from "@/lib/au-constants";
import { fetchProfile } from "@/lib/profile";
import { sydneyCalendarDate } from "./deadline.mjs";

// Medicare levy surcharge check (HEL-211). Education only: it shows this FY's
// surcharge beside a premium the user types in, with any Lifetime Health
// Cover loading. It names no fund or policy and declares no winner. All maths
// lives in shared/private-health.mjs (also used by the server score engine).

const atoMlsUrl =
  "https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance/medicare-levy-surcharge/medicare-levy-surcharge-income-thresholds-and-rates";
const lhcUrl =
  "https://www.privatehealth.gov.au/health_insurance/surcharges_incentives/lifetime_health_cover.htm";

const aud = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const pct = (rate: number) => `${+(rate * 100).toFixed(2)}%`;
const num = (v: string) => Math.max(0, Number(v) || 0);

// Profile fields not (yet) in the Profile type: dependants (Settings → Profile),
// has_private_health (user_profiles column) and partner_income (HEL-189).
type ProfileExtras = { dependants?: number | null; has_private_health?: boolean; partner_income?: number | null };

type Form = {
  family: boolean;
  income: string;
  partnerIncome: string;
  children: string;
  age: string;
  hasCover: boolean;
  premium: string;
};

function Toggle({ label, options, value, onChange }: {
  label: string;
  options: [string, string];
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="tax-mls-toggle" role="radiogroup" aria-label={label}>
      {options.map((text, i) => {
        const checked = value === (i === 1);
        return (
          <button key={text} type="button" role="radio" aria-checked={checked} onClick={() => onChange(i === 1)}>
            {text}
          </button>
        );
      })}
    </div>
  );
}

function Field({ id, label, help, children }: { id?: string; label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="tax-mls-field">
      {id ? <label htmlFor={id}>{label}</label> : <span className="tax-mls-field-label">{label}</span>}
      {children}
      {help && <p className="tax-mls-help">{help}</p>}
    </div>
  );
}

export function MlsCheck() {
  const set = useMemo(() => getConstants(sydneyCalendarDate(new Date())), []);
  const { lhc, mlsFamilyChildIncrement } = set.privateHealth;
  const [form, setForm] = useState<Form>({
    family: false, income: "", partnerIncome: "", children: "0", age: "35", hasCover: false, premium: "",
  });
  const touched = useRef(new Set<keyof Form>());

  const update = <K extends keyof Form>(key: K, value: Form[K]) => {
    touched.current.add(key);
    setForm((f) => ({ ...f, [key]: value }));
  };

  useEffect(() => {
    let live = true;
    fetchProfile().then((p) => {
      if (!live || !p) return;
      const x = p as typeof p & ProfileExtras;
      const prefill: Partial<Form> = {};
      if (Number(p.annual_income) > 0) prefill.income = String(Number(p.annual_income));
      if (Number(p.age) > 0) prefill.age = String(Number(p.age));
      if (Number(x.dependants) > 0) prefill.children = String(Number(x.dependants));
      if (Number(x.partner_income) > 0) prefill.partnerIncome = String(Number(x.partner_income));
      if (typeof x.has_private_health === "boolean") prefill.hasCover = x.has_private_health;
      if (Number(x.dependants) > 0 || Number(x.partner_income) > 0) prefill.family = true;
      setForm((f) => {
        const next = { ...f };
        for (const [k, v] of Object.entries(prefill) as [keyof Form, never][]) {
          if (!touched.current.has(k)) next[k] = v;
        }
        return next;
      });
    });
    return () => { live = false; };
  }, []);

  const r = privateHealthEngine.compareMlsWithPremium({
    income: num(form.income),
    partnerIncome: num(form.partnerIncome),
    family: form.family,
    dependentChildren: form.family ? Math.floor(num(form.children)) : 0,
    age: num(form.age),
    annualPremium: num(form.premium),
    hasHospitalCover: form.hasCover,
  }, set);
  const { mls } = r;
  const hasPremium = num(form.premium) > 0;

  return (
    <div className="tax-mls">
      <div className="tax-mls-head">
        <h3>Medicare levy surcharge check</h3>
        <p>See this year’s surcharge beside a hospital premium you enter, with any Lifetime Health Cover loading. Estimates only.</p>
      </div>

      <div className="tax-mls-form">
        <Field label="Household" help={form.family ? "A spouse or any dependent child." : undefined}>
          <Toggle label="Household" options={["Single", "Family"]} value={form.family} onChange={(v) => update("family", v)} />
        </Field>
        <Field label="Do you hold private hospital cover?">
          <Toggle label="Do you hold private hospital cover?" options={["No", "Yes"]} value={form.hasCover} onChange={(v) => update("hasCover", v)} />
        </Field>
        <Field id="mls-income" label="Your income" help="We use your profile income as an estimate of income for MLS purposes. The ATO also adds reportable fringe benefits, net investment losses and reportable super contributions.">
          <input id="mls-income" className="mh-amount" type="number" inputMode="numeric" min={0} step={1000} placeholder="0" value={form.income} onChange={(e) => update("income", e.target.value)} />
        </Field>
        <Field id="mls-age" label="Your age on 1 July">
          <input id="mls-age" type="number" inputMode="numeric" min={18} max={99} value={form.age} onChange={(e) => update("age", e.target.value)} />
        </Field>
        {form.family && (
          <>
            <Field id="mls-partner" label="Partner’s income">
              <input id="mls-partner" className="mh-amount" type="number" inputMode="numeric" min={0} step={1000} placeholder="0" value={form.partnerIncome} onChange={(e) => update("partnerIncome", e.target.value)} />
            </Field>
            <Field id="mls-children" label="Dependent children" help={`Each child after the first raises the family threshold by ${aud.format(mlsFamilyChildIncrement)}.`}>
              <input id="mls-children" type="number" inputMode="numeric" min={0} max={15} value={form.children} onChange={(e) => update("children", e.target.value)} />
            </Field>
          </>
        )}
        <Field id="mls-premium" label="Annual hospital premium you’re considering (optional)" help="Type in a premium quote. Maal doesn’t compare or name policies.">
          <input id="mls-premium" className="mh-amount" type="number" inputMode="decimal" min={0} step={50} placeholder="0" value={form.premium} onChange={(e) => update("premium", e.target.value)} />
        </Field>
      </div>

      <div className="tax-mls-results" aria-live="polite">
        <article className="tax-mls-tile">
          <h4>Medicare levy surcharge, {mls.fy}</h4>
          <p className="tax-mls-figure mh-amount">{aud.format(form.hasCover ? 0 : mls.surcharge)}</p>
          <ul>
            <li>Your tier: {mls.tier === 0 ? "Base tier (no surcharge)" : `Tier ${mls.tier} · ${pct(mls.rate)}`}</li>
            <li>{mls.family ? "Family" : "Single"} threshold: {aud.format(mls.threshold)}</li>
            {mls.family && <li>Tier set by combined income of <span className="mh-amount">{aud.format(mls.incomeForTier)}</span>; the surcharge applies to your own income.</li>}
            {form.hasCover && r.mlsWithoutCover > 0 && <li>Without hospital cover it would be <span className="mh-amount">{aud.format(r.mlsWithoutCover)}</span>.</li>}
          </ul>
        </article>
        <article className="tax-mls-tile">
          <h4>Hospital premium you entered</h4>
          {hasPremium ? (
            <>
              <p className="tax-mls-figure mh-amount">{aud.format(r.premiumWithLoading)}</p>
              <ul>
                <li>Premium <span className="mh-amount">{aud.format(r.basePremium)}</span></li>
                {form.hasCover
                  ? <li>No new loading: you already hold cover.</li>
                  : <li>Lifetime Health Cover loading {pct(r.loadingRate)} (+<span className="mh-amount">{aud.format(r.loadingAmount)}</span>)</li>}
                {r.loadingRate > 0 && <li>The loading is removed after {r.loadingRemovedAfterYears} years of continuous hospital cover.</li>}
              </ul>
            </>
          ) : (
            <p className="tax-mls-empty">Enter a premium to see it here with any loading.</p>
          )}
        </article>
      </div>

      <p className="tax-mls-note">
        These are two different costs shown side by side. Hospital cover and the surcharge differ in what they pay for, so the cheaper number alone doesn’t settle it.
      </p>
      <p className="tax-mls-note">
        About Lifetime Health Cover: if you don’t hold hospital cover by 1 July after your 31st birthday, a loading of {pct(lhc.loadingPerYear)} applies for each year you’re over {lhc.loadingFreeAge} when you join, up to {pct(lhc.maxLoading)}.
      </p>
      <p className="tax-mls-links">
        <a className="underline underline-offset-2" href={atoMlsUrl} target="_blank" rel="noopener noreferrer">ATO: MLS income thresholds and rates</a>
        <a className="underline underline-offset-2" href={lhcUrl} target="_blank" rel="noopener noreferrer">privatehealth.gov.au: Lifetime Health Cover</a>
      </p>
    </div>
  );
}
