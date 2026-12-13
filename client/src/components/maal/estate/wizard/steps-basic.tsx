import { useEffect, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { toast } from "sonner";
import { EstateApiError, estateApi, SECTION_START, type Plan, type Tier } from "../api";
import { useSetEstate } from "../shared";
import type { StepProps } from "./EstateWizard";

export function Next({ onClick, busy, label = "Next", disabled, type = "button" }: { onClick?: () => void; busy?: boolean; label?: string; disabled?: boolean; type?: "button" | "submit" }) {
  return (
    <button type={type} className="es-btn" onClick={onClick} disabled={busy || disabled}>
      {busy ? "Saving…" : label} {!busy && <ArrowRight aria-hidden />}
    </button>
  );
}

export function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="es-label">{children}</p>;
}

export function errorText(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong. Please try again.";
}

// Basic-info payload from the saved plan (the API validates the whole section each time).
function basicFrom(p: Plan, patch: Record<string, string | null> = {}) {
  return {
    legal_name: p.legal_name,
    preferred_name: p.preferred_name,
    phone: p.phone,
    date_of_birth: p.dobDisplay || null,
    relationship_status: p.relationship_status,
    state: p.state,
    ...patch,
  };
}

// ─── Plan chooser ──────────────────────────────────────────────────────────

export function ChoosePlan({ state, go }: StepProps) {
  const setEstate = useSetEstate();
  const [busy, setBusy] = useState<Tier | null>(null);
  const chosen = state.tiers.find((t) => t.key === state.plan.plan_tier)!;
  const others = state.tiers.filter((t) => t.key !== chosen.key);
  const afterChoose = () => go(state.progress.steps[0].done ? "hub" : "basic");

  async function pick(tier: Tier) {
    setBusy(tier);
    try {
      setEstate(await estateApi.choosePlan(tier));
      afterChoose();
    } catch (e) {
      toast.error(errorText(e));
      setBusy(null);
    }
  }

  return (
    <div className="es-q">
      <Kicker>Your plan</Kicker>
      <h1>You chose the {chosen.name.toLowerCase()}</h1>
      <p>{chosen.blurb} You can change your plan at any time before you send your draft.</p>
      <div className="es-plans" style={{ marginTop: 10, maxWidth: 1000 }}>
        <article className="es-card" style={{ textAlign: "left" }}>
          <div className="es-card-body">
            <p className="es-label">Included</p>
            <p className="es-h2">{chosen.name}</p>
            <p className="es-small es-muted">{chosen.price ?? "Price confirmed before you send"}</p>
            <ul className="es-steps" style={{ listStyle: "disc" }}>{chosen.points.map((x) => <li key={x}>{x}</li>)}</ul>
            <Next label="Confirm choice" onClick={afterChoose} />
          </div>
        </article>
        {others.map((t) => (
          <article key={t.key} className="es-card" style={{ textAlign: "left" }}>
            <div className="es-card-body">
              <p className="es-label">Or choose</p>
              <p className="es-h3">{t.name}</p>
              <p className="es-small es-muted">{t.price ?? "Price confirmed before you send"}</p>
              <ul className="es-steps" style={{ listStyle: "disc" }}>{t.points.map((x) => <li key={x} className="es-small">{x}</li>)}</ul>
              <button type="button" className="es-btn es-btn-outline es-btn-block" onClick={() => pick(t.key)} disabled={busy !== null}>
                {busy === t.key ? "Saving…" : `Choose ${t.name.toLowerCase()}`}
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

// ─── Basic info ────────────────────────────────────────────────────────────

export function BasicInfo({ state, go, saveRef }: StepProps) {
  const p = state.plan;
  const [f, setF] = useState({
    legal_name: p.legal_name || "",
    preferred_name: p.preferred_name || "",
    phone: p.phoneDisplay ? p.phoneDisplay.replace(/^\+61\s?/, "0") : "",
    date_of_birth: p.dobDisplay || "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = () => estateApi.saveBasic(basicFrom(p, f));
  useEffect(() => { saveRef.current = async () => { await save(); }; });

  async function next(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await save();
      setErrors({});
      go("relationship");
    } catch (err) {
      if (err instanceof EstateApiError && err.errors) setErrors(err.errors);
      else toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof f, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="es-field" data-error={!!errors[key]}>
      <span>{label}</span>
      <input className="es-input" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} aria-invalid={!!errors[key]} {...extra} />
      {errors[key] && <p className="es-error">{errors[key]}</p>}
    </label>
  );

  return (
    <form className="es-q" onSubmit={next} noValidate>
      <Kicker>Basic info</Kicker>
      <h1>Let's start with some basics.</h1>
      <div className="es-q-form">
        {field("legal_name", "Full legal name", { autoComplete: "name", required: true })}
        {field("preferred_name", "Preferred name", { autoComplete: "nickname" })}
        <label className="es-field" data-error={!!errors.phone}>
          <span>Phone number</span>
          <div className="es-phone">
            <span className="es-prefix" aria-hidden>+61</span>
            <input className="es-input" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="0412 345 678" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-invalid={!!errors.phone} />
          </div>
          {errors.phone && <p className="es-error">{errors.phone}</p>}
        </label>
        {field("date_of_birth", "Date of birth (DD/MM/YYYY)", { inputMode: "numeric", autoComplete: "bday", placeholder: "DD/MM/YYYY" })}
      </div>
      <Next type="submit" busy={busy} />
    </form>
  );
}

export function Relationship({ state, go, saveRef }: StepProps) {
  const [v, setV] = useState(state.plan.relationship_status || "single");
  const [busy, setBusy] = useState(false);
  const save = () => estateApi.saveBasic(basicFrom(state.plan, { relationship_status: v }));
  useEffect(() => { saveRef.current = async () => { await save(); }; });
  const opts = [["single", "No, I'm single"], ["married", "Yes, I'm married"], ["de_facto", "I'm in a de facto relationship"]] as const;
  return (
    <div className="es-q">
      <Kicker>Basic info</Kicker>
      <h1>Are you married or in a de facto relationship?</h1>
      <p>Your relationship affects how a will is read under state law, and lets you include your partner in your plan.</p>
      <div className="es-choices" role="radiogroup" aria-label="Relationship status">
        {opts.map(([key, label]) => (
          <label key={key} className="es-choice" data-on={v === key}>
            <input type="radio" name="rel" checked={v === key} onChange={() => setV(key)} /> {label}
          </label>
        ))}
      </div>
      <Next busy={busy} onClick={async () => {
        setBusy(true);
        try { await save(); go("state"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

export function StatePick({ state, go, saveRef }: StepProps) {
  const [v, setV] = useState(state.plan.state || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = () => estateApi.saveBasic(basicFrom(state.plan, { state: v || null }));
  useEffect(() => { saveRef.current = async () => { await save(); }; });
  return (
    <div className="es-q">
      <Kicker>Basic info</Kicker>
      <h1>Which state or territory do you live in?</h1>
      <p>Wills are governed by the law of your state or territory, so we use this to prepare your draft.</p>
      <div className="es-q-form">
        <label className="es-field" data-error={!!error}>
          <span>State or territory</span>
          <select className="es-select" value={v} onChange={(e) => { setV(e.target.value); setError(null); }}>
            <option value="">Select state or territory</option>
            {Object.entries(state.states).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
          {error && <p className="es-error">{error}</p>}
        </label>
      </div>
      <Next busy={busy} onClick={async () => {
        if (!v) return setError("Choose a state or territory.");
        setBusy(true);
        try { await save(); go("basic-review"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

const REL: Record<string, string> = { single: "Single", married: "Married", de_facto: "De facto" };

export function ReviewCard({ label, sections }: { label: string; sections: { title: string; edit: () => void; rows: [string, React.ReactNode][] }[] }) {
  return (
    <div className="es-card es-q-wide">
      <div className="es-card-head"><p className="es-label">{label}</p></div>
      {sections.map((s) => (
        <div key={s.title} className="es-card-body" style={{ borderBottom: "1px solid var(--mh-line)" }}>
          <div className="es-actions" style={{ justifyContent: "space-between" }}>
            <p className="es-label" style={{ fontSize: 10 }}>{s.title}</p>
            <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={s.edit}>Edit</button>
          </div>
          <dl className="es-kv">
            {s.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      ))}
    </div>
  );
}

export function BasicReview({ state, go, refresh }: StepProps) {
  const p = state.plan;
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="es-q">
      <Kicker>Basic info</Kicker>
      <h1>Nice! You've entered all your basic info. Everything looking good?</h1>
      <ReviewCard label="Basic info" sections={[
        { title: "Personal information", edit: () => go("basic"), rows: [
          ["Full legal name", p.legal_name || "Not added"], ["Preferred name", p.preferred_name || "Not added"],
          ["Phone number", p.phoneDisplay || "Not added"], ["Date of birth", p.dobDisplay || "Not added"],
        ] },
        { title: "Relationship and state", edit: () => go("relationship"), rows: [
          ["Relationship", p.relationship_status ? REL[p.relationship_status] : "Not added"],
          ["State or territory", p.state ? state.states[p.state] : "Not added"],
        ] },
      ]} />
      <Next label="Looks good" onClick={() => go("hub")} />
    </div>
  );
}

// ─── Hub: the step list ────────────────────────────────────────────────────

const HUB_TITLE: Record<string, string> = {
  basic: "Let's start with some basics.",
  executors: "Let's assign your executors.",
  assets: "Let's add your assets.",
  distributions: "Let's designate your beneficiaries.",
  instructions: "Let's add any special instructions.",
};

export function Hub({ state, go, refresh }: StepProps) {
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const { steps, next, complete } = state.progress;
  return (
    <div className="es-q">
      <h1>{complete ? "Your answers are complete." : HUB_TITLE[next!]}</h1>
      {complete && <p>HelloMaal will draft your will from your answers so you can check it before anything is sent.</p>}
      <div className="es-card es-hub">
        <div className="es-card-head"><p className="es-label">{state.tiers.find((t) => t.key === state.plan.plan_tier)?.name}</p></div>
        <div className="es-card-body" style={{ display: "grid", gap: 4 }}>
          {steps.map((s) => {
            const st = s.key === next ? "next" : s.done ? "done" : "todo";
            return (
              <div key={s.key} className="es-hub-row" data-state={st}>
                <span className="es-hub-mark" aria-hidden>{s.done && <Check />}</span>
                <span className="es-hub-text">{s.label}{st === "next" && <small>{s.blurb}</small>}</span>
                {st === "next" && <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => go(SECTION_START[s.key])}>Start <ArrowRight aria-hidden /></button>}
                {s.done && <button type="button" className="es-link" onClick={() => go(SECTION_START[s.key])} aria-label={`Edit ${s.label}`}>Edit</button>}
              </div>
            );
          })}
        </div>
      </div>
      {complete
        ? <Next label="Create my draft will" onClick={() => go("reviewing")} />
        : <Next onClick={() => go(SECTION_START[next!])} />}
    </div>
  );
}
