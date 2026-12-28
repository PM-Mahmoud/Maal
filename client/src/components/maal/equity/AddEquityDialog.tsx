import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronDown, Info, Lock, X } from "lucide-react";
import {
  createCompany, createGrant, updateGrant,
  type Company, type CompanyType, type Frequency, type Grant, type GrantInput, type GrantType, type TaxTreatment,
} from "./api";
import { FREQUENCIES, GRANT_TYPES, TAX_TREATMENTS, grantType, n, tagStyle } from "./format";
import { HowToFind } from "./EditCompanyDialog";
import { priceText, readPrice } from "./price-input.mjs";

export type AddMode =
  | { mode: "new" }
  | { mode: "grant"; company: Company }
  | { mode: "edit"; company: Company; grant: Grant };

type Step = "type" | "company" | "grantType" | "details";

type Draft = {
  company_type: CompanyType;
  name: string; market_value: string; latest_share_price: string;
  grant_type: GrantType;
  grant_ref: string; quantity: string; grant_date: string; exercise_price: string; exercised: string;
  tax_treatment: TaxTreatment;
  has_schedule: boolean | null;
  vesting_start: string; vesting_months: string; cliff_months: string; vesting_frequency: Frequency;
};

const blank: Draft = {
  company_type: "private", name: "", market_value: "", latest_share_price: "",
  grant_type: "option", grant_ref: "", quantity: "", grant_date: "", exercise_price: "", exercised: "0",
  tax_treatment: "deferred", has_schedule: null,
  vesting_start: "", vesting_months: "48", cliff_months: "12", vesting_frequency: "monthly",
};

function fromGrant(g: Grant): Draft {
  return {
    ...blank,
    grant_type: g.grant_type, grant_ref: g.grant_ref, quantity: String(n(g.quantity)), grant_date: g.grant_date,
    exercise_price: priceText(g.exercise_price), exercised: String(n(g.exercised)), tax_treatment: g.tax_treatment,
    has_schedule: g.has_schedule, vesting_start: g.vesting_start ?? "", vesting_months: String(g.vesting_months ?? 48),
    cliff_months: String(g.cliff_months ?? 0), vesting_frequency: g.vesting_frequency ?? "monthly",
  };
}

const TITLES: Record<Step, string> = { type: "Company type", company: "Company info", grantType: "Select grant type", details: "Add grant details" };

/**
 * Adding an equity (HEL-154): company type → company info → grant type →
 * grant details. "Add grant" starts at the grant type; editing a grant opens
 * the details step. Saving reloads the page data (all maths server-side).
 */
export function AddEquityDialog({ state, onClose, onSaved }: {
  state: AddMode;
  onClose: () => void;
  onSaved: (msg: string, companyId: string) => void;
}) {
  const company = state.mode === "new" ? null : state.company;
  const editing = state.mode === "edit" ? state.grant : null;
  const [step, setStep] = useState<Step>(state.mode === "new" ? "type" : state.mode === "grant" ? "grantType" : "details");
  const [draft, setDraft] = useState<Draft>(() => (editing ? fromGrant(editing) : blank));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A company created on an earlier, failed Add is reused instead of duplicated.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setError(null); };
  const companyType = company ? company.company_type : draft.company_type;

  const order: Step[] = state.mode === "new" ? ["type", "company", "grantType", "details"] : state.mode === "grant" ? ["grantType", "details"] : ["details"];
  const back = order.indexOf(step) > 0 ? () => { setError(null); setStep(order[order.indexOf(step) - 1]); } : null;

  function next(e: FormEvent) {
    e.preventDefault();
    if (step === "company") {
      if (!draft.name.trim()) return setError("Add the company name.");
      if (!((readPrice(draft.market_value) ?? 0) > 0) || !((readPrice(draft.latest_share_price) ?? 0) > 0)) return setError("Add the market value and latest share price (more than $0).");
    }
    if (step === "grantType" && draft.grant_type === "right" && draft.exercise_price === "") set({ exercise_price: "0" });
    setError(null);
    setStep(order[order.indexOf(step) + 1]);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (draft.has_schedule === null) return setError("Say whether the grant has a vesting schedule.");
    // A blank price is $0 (common for rights); text that isn't a price must not become $0.
    const exercisePrice = draft.exercise_price.trim() === "" ? 0 : readPrice(draft.exercise_price);
    if (exercisePrice === null) return setError(`Enter the ${draft.grant_type === "share" ? "purchase" : "exercise"} price as a dollar amount, for example 2.05.`);
    const input: GrantInput = {
      grant_type: draft.grant_type, grant_ref: draft.grant_ref.trim(), quantity: Number(draft.quantity),
      grant_date: draft.grant_date, exercise_price: exercisePrice, tax_treatment: draft.tax_treatment,
      has_schedule: draft.has_schedule,
      ...(draft.has_schedule ? {
        vesting_start: draft.vesting_start || draft.grant_date, vesting_months: Number(draft.vesting_months),
        cliff_months: Number(draft.cliff_months || 0), vesting_frequency: draft.vesting_frequency,
      } : {}),
      ...(editing && draft.grant_type !== "share" ? { exercised: Number(draft.exercised || 0) } : {}),
    };
    setBusy(true);
    try {
      if (editing && company) {
        await updateGrant(editing.id, input);
        onSaved("Grant updated", company.id);
        return;
      }
      let companyId = company?.id ?? createdId;
      if (!companyId) {
        const c = await createCompany({
          name: draft.name.trim(), company_type: draft.company_type,
          market_value: readPrice(draft.market_value) ?? 0, latest_share_price: readPrice(draft.latest_share_price) ?? 0,
        });
        companyId = String(c.id);
        setCreatedId(companyId);
      }
      await createGrant(companyId, input);
      onSaved(company ? "Grant added" : "Equity added", companyId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const title = editing ? "Edit grant" : TITLES[step];
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="eq-scrim" />
        <DialogPrimitive.Content className="mh-shell eq-dialog" data-step={step} aria-describedby={undefined}>
          <header className="eq-dialog-head">
            <DialogPrimitive.Title className="eq-eyebrow">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="eq-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <form className="eq-form" onSubmit={step === "details" ? save : next} noValidate>
            <div className="eq-form-body">
              {step === "type" && <TypeStep value={draft.company_type} onChange={(company_type) => set({ company_type, tax_treatment: company_type === "listed" && draft.tax_treatment === "startup" ? "deferred" : draft.tax_treatment })} />}
              {step === "company" && <CompanyStep draft={draft} set={set} />}
              {step === "grantType" && <GrantTypeStep value={draft.grant_type} onChange={(grant_type) => set({ grant_type })} />}
              {step === "details" && <DetailsStep draft={draft} set={set} companyType={companyType} editing={!!editing} />}
              {error && <p className="eq-error" role="alert">{error}</p>}
            </div>
            <footer className="eq-dialog-foot">
              <SecurityNote />
              <div className="eq-foot-btns">
                {back && <button type="button" className="mh-btn-outline" onClick={back}>Back</button>}
                <button type="submit" className="mh-btn-ink" disabled={busy}>
                  {step === "details" ? (busy ? "Saving…" : editing ? "Save" : "Add") : "Next"}
                </button>
              </div>
            </footer>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function SecurityNote() {
  return (
    <p className="eq-security">
      <Lock aria-hidden />
      <span>Your equity details are encrypted and only visible to you. HelloMaal never sells your data. <Link to="/app/settings/security">Privacy settings</Link></span>
    </p>
  );
}

function Radio({ name, checked, onChange, children, card }: { name: string; checked: boolean; onChange: () => void; children: ReactNode; card?: boolean }) {
  return (
    <label className={card ? "eq-radio-card" : "eq-radio"} data-checked={checked || undefined}>
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span className="eq-radio-dot" aria-hidden />
      <span className="eq-radio-text">{children}</span>
    </label>
  );
}

function TypeStep({ value, onChange }: { value: CompanyType; onChange: (v: CompanyType) => void }) {
  return (
    <fieldset className="eq-fieldset">
      <legend className="eq-lead">Is this company listed or private?</legend>
      <Radio name="ctype" checked={value === "listed"} onChange={() => onChange("listed")}>Listed on a stock exchange (for example the ASX)</Radio>
      <Radio name="ctype" checked={value === "private"} onChange={() => onChange("private")}>Private company</Radio>
    </fieldset>
  );
}

function Field({ label, children, prefix, suffix, help }: { label: string; children: ReactNode; prefix?: string; suffix?: string; help?: string }) {
  return (
    <label className="eq-field">
      <span className="eq-field-label">{label}{help && <Tip text={help} />}</span>
      <span className="eq-field-row">{prefix && <span className="eq-affix">{prefix}</span>}{children}{suffix && <span className="eq-affix">{suffix}</span>}</span>
    </label>
  );
}

export function Tip({ text }: { text: string }) {
  return (
    <span className="eq-tip" tabIndex={0} role="img" aria-label={text}>
      <Info aria-hidden />
      <span className="eq-tip-bubble" role="tooltip">{text}</span>
    </span>
  );
}

function CompanyStep({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  return (
    <>
      <p className="eq-lead">Add the company details so HelloMaal can chart your vesting, value your grants and estimate tax.</p>
      <Field label="Company name">
        <input value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Kestrel Robotics" maxLength={80} autoFocus />
      </Field>
      <Field label="Market value per share" prefix="$" help="The value used for tax. For listed companies it's usually the share price; private companies often get a valuation each year.">
        <input inputMode="decimal" value={draft.market_value} onChange={(e) => set({ market_value: e.target.value })} placeholder="0.00" />
      </Field>
      <Field label="Latest share price" prefix="$" help="The most recent price per share: the ASX price, or the price in the company's latest funding round or share sale.">
        <input inputMode="decimal" value={draft.latest_share_price} onChange={(e) => set({ latest_share_price: e.target.value })} placeholder="0.00" />
      </Field>
      <HowToFind />
    </>
  );
}

function GrantTypeStep({ value, onChange }: { value: GrantType; onChange: (v: GrantType) => void }) {
  return (
    <fieldset className="eq-fieldset">
      <legend className="eq-lead">What kind of grant is it? Adding it lets HelloMaal chart your vesting and estimate what it's worth.</legend>
      {GRANT_TYPES.map((g) => (
        <Radio key={g.key} name="gtype" card checked={value === g.key} onChange={() => onChange(g.key)}>
          <span className="eq-gt-title">{g.label} <span className="eq-tag" style={tagStyle(g.key)}>{g.tag}</span></span>
          <span className="eq-gt-text">{g.text}</span>
        </Radio>
      ))}
    </fieldset>
  );
}

function Select<T extends string>({ label, value, options, onChange, help }: { label: string; value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; help?: string }) {
  return (
    <label className="eq-field eq-field--select">
      <span className="eq-field-label">{label}{help && <Tip text={help} />}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
      <ChevronDown aria-hidden />
    </label>
  );
}

function DetailsStep({ draft, set, companyType, editing }: { draft: Draft; set: (p: Partial<Draft>) => void; companyType: CompanyType; editing: boolean }) {
  const g = grantType(draft.grant_type);
  const priceLabel = draft.grant_type === "share" ? "Purchase price per share" : draft.grant_type === "right" ? "Exercise price (often $0)" : "Exercise price";
  const treatments = TAX_TREATMENTS.filter((t) => t.key !== "startup" || companyType === "private");
  return (
    <>
      <p className="eq-lead">{g.label} <span className="eq-tag" style={tagStyle(g.key)}>{g.tag}</span></p>
      <h3 className="eq-subhead">Grant details</h3>
      <div className="eq-pair">
        <Field label="Grant ID"><input value={draft.grant_ref} onChange={(e) => set({ grant_ref: e.target.value })} placeholder="e.g. KR-001" maxLength={40} /></Field>
        <Field label={draft.grant_type === "share" ? "Number of shares" : "Quantity"}>
          <input className="mh-amount" inputMode="numeric" value={draft.quantity} onChange={(e) => set({ quantity: e.target.value.replace(/[^\d]/g, "") })} placeholder="0" />
        </Field>
      </div>
      <h3 className="eq-label">{draft.grant_type === "share" ? "Purchase" : "Grant"}</h3>
      <div className="eq-pair">
        <Field label={draft.grant_type === "share" ? "Purchase date" : "Grant date"}>
          <input type="date" value={draft.grant_date} onChange={(e) => set({ grant_date: e.target.value })} />
        </Field>
        <Field label={priceLabel} prefix="$"><input inputMode="decimal" value={draft.exercise_price} onChange={(e) => set({ exercise_price: e.target.value })} placeholder="0.00" /></Field>
      </div>
      {editing && draft.grant_type !== "share" && (
        <Field label="Units exercised or converted"><input className="mh-amount" inputMode="numeric" value={draft.exercised} onChange={(e) => set({ exercised: e.target.value.replace(/[^\d]/g, "") })} /></Field>
      )}
      <Select label="Tax treatment" value={draft.tax_treatment} options={treatments} onChange={(tax_treatment) => set({ tax_treatment })}
        help="Your offer documents say whether the scheme is tax-deferred, taxed upfront or uses the startup concession. Most are tax-deferred." />
      <p className="eq-hint">{TAX_TREATMENTS.find((t) => t.key === draft.tax_treatment)?.text}</p>
      <h3 className="eq-label">Vesting schedule</h3>
      <fieldset className="eq-fieldset eq-inline">
        <legend className="eq-q">Does it have a vesting schedule? <Tip text="Units with a vesting schedule become yours bit by bit over a set period, often after a cliff." /></legend>
        <Radio name="sched" checked={draft.has_schedule === true} onChange={() => set({ has_schedule: true, vesting_start: draft.vesting_start || draft.grant_date })}>Yes</Radio>
        <Radio name="sched" checked={draft.has_schedule === false} onChange={() => set({ has_schedule: false })}>No</Radio>
      </fieldset>
      {draft.has_schedule && (
        <div className="eq-sched">
          <div className="eq-pair">
            <Field label="Vesting start date"><input type="date" value={draft.vesting_start} onChange={(e) => set({ vesting_start: e.target.value })} /></Field>
            <Select label="Vests" value={draft.vesting_frequency} options={FREQUENCIES} onChange={(vesting_frequency) => set({ vesting_frequency })} />
          </div>
          <div className="eq-pair">
            <Field label="Vesting period" suffix="months"><input inputMode="numeric" value={draft.vesting_months} onChange={(e) => set({ vesting_months: e.target.value.replace(/[^\d]/g, "") })} /></Field>
            <Field label="Cliff" suffix="months" help="Nothing vests until the cliff. At the cliff, everything accrued so far vests at once.">
              <input inputMode="numeric" value={draft.cliff_months} onChange={(e) => set({ cliff_months: e.target.value.replace(/[^\d]/g, "") })} />
            </Field>
          </div>
        </div>
      )}
    </>
  );
}
