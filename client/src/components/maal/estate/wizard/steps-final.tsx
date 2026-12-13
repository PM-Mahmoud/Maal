import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Send, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { UsageLimitPrompt } from "@/components/maal/UsageLimitPrompt";
import { UsageLimitError } from "@/lib/usage-limit.mjs";
import { ESTATE_PATH, estateApi } from "../api";
import { DraftBand, DraftPreview, useSetEstate } from "../shared";
import { Kicker, Next, ReviewCard, errorText } from "./steps-basic";
import type { StepProps } from "./EstateWizard";

// ─── Special instructions (HEL-165) ────────────────────────────────────────

export function InstructionsAsk({ state, go, saveRef }: StepProps) {
  const [v, setV] = useState<boolean>(state.plan.instructions_wanted !== false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { saveRef.current = v ? null : async () => { await estateApi.saveInstructions({ wanted: false }); }; });
  return (
    <div className="es-q">
      <Kicker>Special instructions</Kicker>
      <h1>Do you want to leave instructions for your funeral or other wishes?</h1>
      <p>For example, burial or cremation, religious or cultural arrangements, or messages for your executor. You can add or change these later.</p>
      <div className="es-choices" role="radiogroup" aria-label="Leave instructions">
        <label className="es-choice" data-on={v}><input type="radio" checked={v} onChange={() => setV(true)} /> Yes</label>
        <label className="es-choice" data-on={!v}><input type="radio" checked={!v} onChange={() => setV(false)} /> No</label>
      </div>
      <Next busy={busy} onClick={async () => {
        if (v) return go("instructions");
        setBusy(true);
        try { await estateApi.saveInstructions({ wanted: false }); go("instructions-review"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

const MAX = 5000;

/** A wishes textarea with an optional AI tidy-up. The suggestion only replaces the text if the user accepts it. */
function WishField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (v: string) => void }) {
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function tidy() {
    setBusy(true);
    setLimit(null);
    try {
      setSuggestion((await estateApi.polish(value)).text);
    } catch (e) {
      if (e instanceof UsageLimitError) setLimit(e.message);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="es-field">
      <label className="es-field">
        <span>{label}</span>
        <textarea className="es-textarea" value={value} maxLength={MAX} placeholder={hint} onChange={(e) => onChange(e.target.value)} />
      </label>
      <div className="es-actions" style={{ justifyContent: "space-between" }}>
        <p className="es-hint">{(MAX - value.length).toLocaleString("en-AU")} characters remaining</p>
        <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={tidy} disabled={busy || value.trim().length < 10}>
          <Sparkles aria-hidden /> {busy ? "Tidying…" : "Tidy wording"}
        </button>
      </div>
      {limit && <UsageLimitPrompt message={limit} />}
      {suggestion && (
        <div className="es-note" role="status">
          <p className="es-small es-muted" style={{ margin: "0 0 6px" }}>Suggested wording. It keeps your wishes and adds nothing new. Check it before you use it.</p>
          <p className="es-p" style={{ whiteSpace: "pre-wrap" }}>{suggestion}</p>
          <div className="es-actions" style={{ marginTop: 10 }}>
            <button type="button" className="es-btn es-btn-sm" onClick={() => { onChange(suggestion); setSuggestion(null); }}>Use this</button>
            <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => setSuggestion(null)}>Keep mine</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Instructions({ state, go, saveRef }: StepProps) {
  const p = state.plan;
  const [funeral, setFuneral] = useState(p.funeral_wishes || "");
  const [other, setOther] = useState(p.other_wishes || "");
  const [age, setAge] = useState(String(p.trust_age || 25));
  const [busy, setBusy] = useState(false);
  const trust = p.plan_tier === "trust";
  const save = () => estateApi.saveInstructions({ wanted: true, funeral_wishes: funeral, other_wishes: other, ...(trust ? { trust_age: Number(age) || 25 } : {}) });
  useEffect(() => { saveRef.current = async () => { await save(); }; });
  return (
    <div className="es-q">
      <Kicker>Special instructions</Kicker>
      <h1>Please describe your wishes.</h1>
      <p>Write in your own words. Funeral wishes guide your family and executor; they're recorded in your will as wishes.</p>
      <div className="es-q-wide" style={{ display: "grid", gap: 18 }}>
        <WishField label="Funeral and burial" value={funeral} onChange={setFuneral}
          hint="For example: burial or cremation, timing, the place of worship or cemetery, who should lead prayers or the service." />
        <WishField label="Other wishes" value={other} onChange={setOther}
          hint="For example: personal items you'd like someone to have, or messages for your executor." />
        {trust && (
          <label className="es-field">
            <span>Age young beneficiaries receive their share (18 to 30)</span>
            <input className="es-input" type="number" min={18} max={30} value={age} onChange={(e) => setAge(e.target.value)} style={{ maxWidth: 140 }} />
          </label>
        )}
      </div>
      <Next busy={busy} onClick={async () => {
        setBusy(true);
        try { await save(); go("instructions-review"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

export function InstructionsReview({ state, go, refresh }: StepProps) {
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const p = state.plan;
  const rows: [string, React.ReactNode][] = [
    ["Funeral and burial", (p.instructions_wanted && p.funeral_wishes) || "Not provided"],
    ["Other wishes", (p.instructions_wanted && p.other_wishes) || "Not provided"],
  ];
  if (p.plan_tier === "trust") rows.push(["Young beneficiaries receive their share at", String(p.trust_age)]);
  return (
    <div className="es-q">
      <Kicker>Special instructions</Kicker>
      <h1>You've added your special instructions. Everything look good?</h1>
      <ReviewCard label={`Special instructions · ${p.legal_name || ""}`} sections={[{ title: "Instructions", edit: () => go("instructions-ask"), rows }]} />
      <Next label="Looks good" onClick={() => go("hub")} />
    </div>
  );
}

// ─── Draft, consent, hand-off ──────────────────────────────────────────────

export function Reviewing({ go }: StepProps) {
  const setEstate = useSetEstate();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const minDelay = new Promise((r) => setTimeout(r, 1200));
    Promise.all([estateApi.generate(), minDelay])
      .then(([s]) => { setEstate(s); go("ready", { replace: true }); })
      .catch((e) => setError(errorText(e)));
  }, [go, setEstate]);
  return (
    <div className="es-q" role="status">
      {error ? (
        <>
          <h1>We couldn't create your draft</h1>
          <p>{error}</p>
          <Next label="Back to your plan" onClick={() => go("hub", { replace: true })} />
        </>
      ) : (
        <>
          <span className="es-spin" aria-hidden />
          <Kicker>Reviewing your answers</Kicker>
          <p>Drafting your will from your answers…</p>
        </>
      )}
    </div>
  );
}

export function Ready({ state, go }: StepProps) {
  const q = useQuery({ queryKey: ["estate-planning", "draft", state.plan.updated_at], queryFn: estateApi.draft });
  const sent = state.submission && state.submission.status !== "changes_requested";
  const navigate = useNavigate();
  return (
    <div className="es-preview-wrap">
      <div className="es-card">
        <div className="es-card-body">
          <h1 className="es-h2" style={{ fontSize: 28 }}>Your draft will is ready</h1>
          <p className="es-p es-muted">Read it carefully. When you're happy, send it to our licensed will provider. They review it against the law in your state and prepare your final will to sign.</p>
          <DraftBand text={state.draftLabel} />
          <div className="es-actions">
            {sent
              ? <button type="button" className="es-btn" onClick={() => navigate({ to: ESTATE_PATH, search: { tab: "overview" } })}>Back to overview</button>
              : <Next label="Looks good" onClick={() => go("consent")} disabled={!q.data?.ok} />}
            <button type="button" className="es-btn es-btn-outline" onClick={() => go("hub")}>Change answers</button>
          </div>
        </div>
      </div>
      {q.isLoading && <div className="es-generating"><span className="es-spin" aria-hidden /></div>}
      {q.data?.draft && <DraftPreview draft={q.data.draft} />}
      {q.data && !q.data.ok && <div className="es-note">{q.data.errors.join(" ")}</div>}
    </div>
  );
}

export function Consent({ state, go }: StepProps) {
  const setEstate = useSetEstate();
  const navigate = useNavigate();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alreadySent = state.submission && state.submission.status !== "changes_requested";

  if (alreadySent) {
    return (
      <div className="es-q">
        <h1>Your draft is with our will provider</h1>
        <p>{state.submission!.next}</p>
        <Next label="Back to overview" onClick={() => navigate({ to: ESTATE_PATH, search: { tab: "overview" } })} />
      </div>
    );
  }

  async function send() {
    if (!agreed) return setError("Tick the box to agree before we send your draft.");
    setBusy(true);
    setError(null);
    try {
      setEstate(await estateApi.submit(state.consent.version));
      go("done", { replace: true });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="es-q">
      <Kicker>Before we send</Kicker>
      <h1>Send your draft to our will provider</h1>
      <div className="es-card es-consent">
        <div className="es-card-body">
          <p className="es-p">{state.consent.purpose}</p>
          <p className="es-h3">What we'll send</p>
          <ul>{state.consent.items.map((i) => <li key={i}>{i}</li>)}</ul>
          <p className="es-small es-muted">We don't send your account numbers, balances outside your asset list, or anything else in HelloMaal. Your will isn't valid until our provider has reviewed it and you've signed it with two witnesses.</p>
          {!state.canSubmit && <p className="es-error">Finish every step of your plan before you send it.</p>}
          <label className="es-check">
            <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError(null); }} />
            <span>I agree to HelloMaal sending this information to its licensed will provider partner so they can review my draft and prepare my will.</span>
          </label>
          {error && <p className="es-error" role="alert">{error}</p>}
          <div className="es-actions">
            <button type="button" className="es-btn" onClick={send} disabled={busy || !state.canSubmit}><Send aria-hidden /> {busy ? "Sending…" : "Send to our will provider"}</button>
            <button type="button" className="es-btn es-btn-outline" onClick={() => go("ready")}>Review draft</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Done({ state }: StepProps) {
  const navigate = useNavigate();
  return (
    <div className="es-q">
      <span className="es-done-icon" aria-hidden><Check /></span>
      <Kicker>Sent</Kicker>
      <h1>Your draft will is with our will provider</h1>
      <p>{state.submission?.next ?? "Our licensed will provider will review your draft."} We'll show every update on your Overview.</p>
      <p>Your will isn't valid until it's reviewed and you sign the final version with two witnesses.</p>
      <Next label="Go to overview" onClick={() => navigate({ to: ESTATE_PATH, search: { tab: "overview" } })} />
    </div>
  );
}
