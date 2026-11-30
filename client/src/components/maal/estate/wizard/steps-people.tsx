import { useEffect, useRef, useState } from "react";
import { Plus, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { categoryPair, lightDark, CATEGORY_GROUPS } from "../../../../../../shared/category-colours.mjs";
import { bpsToPercent, equalShares, estateApi, percentToBps, type ActiveEstate } from "../api";
import { Kicker, Next, ReviewCard, errorText } from "./steps-basic";
import type { StepProps } from "./EstateWizard";

const namesOf = (s: ActiveEstate, pick: (p: ActiveEstate["people"][number]) => boolean) => s.people.filter(pick).map((p) => p.name);

/** Chip input: Enter, comma or Tab adds a name; Backspace on empty removes the last. */
function ChipInput({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const add = () => {
    const n = draft.replace(/\s+/g, " ").trim();
    if (!n) return;
    if (values.some((v) => v.toLowerCase() === n.toLowerCase())) { toast.error(`${n} is already listed.`); return; }
    onChange([...values, n]);
    setDraft("");
  };
  return (
    <label className="es-field">
      <span>{label}</span>
      <div className="es-chips" onClick={() => input.current?.focus()}>
        {values.map((v) => (
          <span key={v} className="es-chip">{v}
            <button type="button" aria-label={`Remove ${v}`} onClick={(e) => { e.stopPropagation(); onChange(values.filter((x) => x !== v)); }}><X aria-hidden /></button>
          </span>
        ))}
        <input ref={input} value={draft} placeholder={values.length ? "" : placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); }
            else if (e.key === "Backspace" && !draft && values.length) onChange(values.slice(0, -1));
          }} />
      </div>
      <p className="es-hint">Use full legal names. Press Enter after each name.</p>
    </label>
  );
}

function useRoleStep(state: ActiveEstate) {
  return {
    executors: namesOf(state, (p) => p.is_executor),
    backups: namesOf(state, (p) => p.is_backup_executor),
    guardians: namesOf(state, (p) => p.is_guardian),
  };
}

function RoleStep({ state, go, saveRef, role }: StepProps & { role: "executors" | "backups" | "guardians" }) {
  const current = useRoleStep(state);
  const [values, setValues] = useState<string[]>(current[role]);
  const [busy, setBusy] = useState(false);
  const save = () => estateApi.saveExecutors({ ...current, [role]: values });
  useEffect(() => { saveRef.current = async () => { await save(); }; });
  const guardiansApply = state.plan.plan_tier !== "basic";
  const next = role === "executors" ? "backup" : role === "backups" ? (guardiansApply ? "guardians" : "executors-review") : "executors-review";
  const copy = {
    executors: { h: "Who would you like to be your executors?", p: "Executors carry out your will: they collect your assets, pay your debts and distribute what's left. You can name more than one.", label: "Executors", ph: "Executor's full name" },
    backups: { h: "Who would you like as a backup executor?", p: "A backup steps in if your executors can't act. Choose someone who isn't already an executor. This is optional.", label: "Backup executors", ph: "Backup's full name" },
    guardians: { h: "Who should care for your children under 18?", p: "If you have children under 18, name the people you'd like to look after them if there's no surviving parent. Skip this if it doesn't apply.", label: "Guardians", ph: "Guardian's full name" },
  }[role];
  return (
    <div className="es-q">
      <Kicker>Executors</Kicker>
      <h1>{copy.h}</h1>
      <p>{copy.p}</p>
      <div className="es-q-form"><ChipInput label={copy.label} values={values} onChange={setValues} placeholder={copy.ph} /></div>
      <Next busy={busy} onClick={async () => {
        if (role === "executors" && !values.length) return toast.error("Add at least one executor.");
        setBusy(true);
        try { await save(); go(next); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} label={role !== "executors" && !values.length ? "Skip" : "Next"} />
    </div>
  );
}

export const Executors = (p: StepProps) => <RoleStep {...p} role="executors" />;
export const Backup = (p: StepProps) => <RoleStep {...p} role="backups" />;
export const Guardians = (p: StepProps) => <RoleStep {...p} role="guardians" />;

export function ExecutorsReview({ state, go, refresh }: StepProps) {
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const r = useRoleStep(state);
  const rows: [string, React.ReactNode][] = [["Executors", r.executors.join(", ") || "None"], ["Backup executors", r.backups.join(", ") || "None"]];
  if (state.plan.plan_tier !== "basic") rows.push(["Guardians", r.guardians.join(", ") || "None"]);
  return (
    <div className="es-q">
      <Kicker>Executors</Kicker>
      <h1>You've chosen your executors! Everything look good?</h1>
      <ReviewCard label={`Executors · ${state.plan.legal_name || ""}`} sections={[{ title: "Executors and guardians", edit: () => go("executors"), rows }]} />
      <Next label="Looks good" onClick={() => go("hub")} />
    </div>
  );
}

// ─── Distributions (HEL-164) ───────────────────────────────────────────────

const benColour = (i: number) => lightDark(categoryPair(CATEGORY_GROUPS[[5, 4, 7, 12, 9, 10, 8, 3][i % 8]]));

function AllocationBar({ shares }: { shares: number[] }) {
  const total = shares.reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="es-alloc">
        <span>{bpsToPercent(Math.max(0, 10000 - total))}% remaining</span>
        <span>{bpsToPercent(total)}% allocated</span>
      </div>
      <div className="es-bar" role="img" aria-label={`${bpsToPercent(total)}% allocated`}>
        {shares.map((s, i) => <span key={i} style={{ width: `${Math.min(100, s / 100)}%`, background: benColour(i) }} />)}
      </div>
    </>
  );
}

function AddBeneficiary({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  useEffect(() => { if (open) setName(""); }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="mh es-root max-w-[calc(100vw-32px)] sm:max-w-md rounded-2xl" style={{ background: "var(--mh-card)", color: "var(--mh-ink)", zIndex: 70 }}>
        <form className="es-dialog" onSubmit={(e) => { e.preventDefault(); const n = name.trim(); if (n) { onAdd(n); onClose(); } }}>
          <div>
            <p className="es-label">Add beneficiary</p>
            <DialogTitle className="es-h2" style={{ marginTop: 10 }}>Who should receive a share?</DialogTitle>
            <DialogDescription className="es-small es-muted" style={{ marginTop: 4 }}>A person's full legal name, or a charity's registered name.</DialogDescription>
          </div>
          <label className="es-field"><span>Beneficiary name</span><input className="es-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="es-dialog-actions">
            <button type="button" className="es-btn es-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="es-btn" disabled={!name.trim()}>Save</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Beneficiaries({ state, go, saveRef }: StepProps) {
  const [names, setNames] = useState<string[]>(namesOf(state, (p) => p.is_beneficiary));
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = () => estateApi.saveDistributions({ mode: "equal", beneficiaries: names.map((name) => ({ name })) });
  useEffect(() => { saveRef.current = names.length ? async () => { await save(); } : null; });
  const add = (n: string) => {
    if (names.some((x) => x.toLowerCase() === n.toLowerCase())) return toast.error(`${n} is already listed.`);
    setNames([...names, n]);
  };
  const shares = equalShares(names.length);
  return (
    <div className="es-q">
      <Kicker>Distributions</Kicker>
      <h1>{names.length ? "Would you like to add anyone else as a beneficiary?" : "Who would you like to designate as a beneficiary?"}</h1>
      <p>Beneficiaries receive a share of your estate. They can be family, friends or charities.</p>
      <div className="es-card es-q-wide">
        <div className="es-card-head">
          <p className="es-label">Select beneficiaries</p>
          <span className="es-actions"><button type="button" className="es-link" onClick={() => setAdding(true)}>Add beneficiary</button></span>
        </div>
        <div className="es-card-body">
          {names.length ? (
            <>
              <AllocationBar shares={shares} />
              <div>
                {names.map((n, i) => (
                  <div key={n} className="es-ben">
                    <span className="es-ben-name"><span className="es-dot" style={{ background: benColour(i) }} aria-hidden />{n}</span>
                    <button type="button" className="es-btn es-btn-outline es-btn-sm" onClick={() => setNames(names.filter((x) => x !== n))}>Remove</button>
                    <span className="es-small es-muted">Equally</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="es-generating">
              <span className="es-done-icon" aria-hidden><UserRound /></span>
              <p className="es-h3">No beneficiary added</p>
              <p className="es-small es-muted">Add the people or organisations you'd like to leave your estate to.</p>
              <button type="button" className="es-btn" onClick={() => setAdding(true)}><Plus aria-hidden /> Add beneficiary</button>
            </div>
          )}
        </div>
      </div>
      <Next busy={busy} disabled={!names.length} onClick={async () => {
        setBusy(true);
        try { await save(); go("split"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
      <AddBeneficiary open={adding} onClose={() => setAdding(false)} onAdd={add} />
    </div>
  );
}

export function Split({ state, go, saveRef }: StepProps) {
  const bens = state.people.filter((p) => p.is_beneficiary);
  const custom = state.plan.distribution_mode === "custom" && state.plan.plan_tier !== "basic";
  const [mode, setMode] = useState<"equal" | "custom">(custom ? "custom" : "equal");
  const eq = equalShares(bens.length);
  const [pcts, setPcts] = useState<string[]>(bens.map((b, i) => bpsToPercent(custom ? b.share_bps : eq[i])));
  const [busy, setBusy] = useState(false);
  const shares = mode === "equal" ? eq : pcts.map((p) => percentToBps(p) ?? 0);
  const total = shares.reduce((a, b) => a + b, 0);
  const invalid = mode === "custom" && (pcts.some((p) => percentToBps(p) === null || percentToBps(p) === 0) || total !== 10000);
  const save = () => estateApi.saveDistributions({ mode, beneficiaries: bens.map((b, i) => ({ name: b.name, percent: pcts[i] })) });
  useEffect(() => { saveRef.current = invalid ? null : async () => { await save(); }; });
  const canCustom = state.plan.plan_tier !== "basic";

  return (
    <div className="es-q">
      <Kicker>Distributions</Kicker>
      <h1>How should your estate be shared?</h1>
      <p>{canCustom ? "Split it equally, or set your own percentages. Shares must add up to 100%." : "The simple will shares your estate equally. Change your plan to set your own percentages."}</p>
      {canCustom && (
        <div className="es-choices" role="radiogroup" aria-label="How to share">
          <label className="es-choice" data-on={mode === "equal"}><input type="radio" checked={mode === "equal"} onChange={() => setMode("equal")} /> Equally</label>
          <label className="es-choice" data-on={mode === "custom"}><input type="radio" checked={mode === "custom"} onChange={() => setMode("custom")} /> Set percentages</label>
        </div>
      )}
      <div className="es-card es-q-wide">
        <div className="es-card-body">
          <AllocationBar shares={shares} />
          {bens.map((b, i) => (
            <div key={b.id} className="es-ben">
              <span className="es-ben-name"><span className="es-dot" style={{ background: benColour(i) }} aria-hidden />{b.name}</span>
              {mode === "equal" ? <span className="es-small">{bpsToPercent(eq[i])}%</span> : (
                <label className="es-field es-ben-pct">
                  <span className="sr-only">Percentage for {b.name}</span>
                  <input className="es-input" inputMode="decimal" value={pcts[i]} onChange={(e) => setPcts(pcts.map((x, j) => (j === i ? e.target.value : x)))} aria-invalid={percentToBps(pcts[i]) === null} />
                </label>
              )}
            </div>
          ))}
          {mode === "custom" && total !== 10000 && (
            <p className="es-error" role="status">{total < 10000 ? `${bpsToPercent(10000 - total)}% is still unallocated.` : `Shares add up to ${bpsToPercent(total)}%. Reduce them to 100%.`}</p>
          )}
        </div>
      </div>
      <Next busy={busy} disabled={invalid} onClick={async () => {
        setBusy(true);
        try { await save(); go("distributions-review"); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
      }} />
    </div>
  );
}

export function DistributionsReview({ state, go, refresh }: StepProps) {
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bens = state.people.filter((p) => p.is_beneficiary);
  const equal = state.plan.distribution_mode === "equal";
  return (
    <div className="es-q">
      <Kicker>Distributions</Kicker>
      <h1>You've set your distributions! Everything look good?</h1>
      <ReviewCard label={`Distributions · ${state.plan.legal_name || ""}`} sections={[{
        title: "Distribution overview", edit: () => go("beneficiaries"),
        rows: bens.map((b) => [b.name, equal ? "Equally" : `${bpsToPercent(b.share_bps)}%`] as [string, string]),
      }]} />
      <Next label="Looks good" onClick={() => go("hub")} />
    </div>
  );
}
