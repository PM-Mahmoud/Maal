import { useEffect, useState } from "react";
import { CircleCheck, Gift, House, Info, Landmark, Pencil, Plus, Sparkles, Trash2, Umbrella, UserPlus, Users, Wallet, type LucideIcon } from "lucide-react";
import {
  ageOn, ASSET_KINDS, AU_STATES, backupTo, childrenOf, equalSplit, fullName, FUNERAL_OPTIONS, hasMinorChildren, MAX_ASSETS, MAX_GIFTS, minorNames,
  needsPowers, ORGAN_OPTIONS, partnerOf, relLabel, RELATIONSHIP_STATUSES, RELATIONSHIPS, TEXT_MAX, TRUST_AGES,
  type Asset, type Person, type Will,
} from "../../../../../../shared/estate-will.mjs";
import { pdfText, unprintable } from "../../../../../../shared/pdf-text.mjs";
import { getAssets, newId, tidyWishes } from "../api";
import { AreaField, Avatar, Chips, EpDialog, Note, PersonDialog, SelectField, TextField, Tip } from "../parts";
import { Sec, StepCard, useTry } from "./common";
import { addPerson, EditPeople, PersonRow, removePerson, ShareList } from "./people";
import type { StepProps } from "./WillBuilder";

const errOf = (tried: boolean, e: Record<string, string>, k: string) => (tried ? e[k] : undefined);

// ── 1 Basics ──────────────────────────────────────────────────────────────
export function Basics({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "basics", today, next);
  const [dialog, setDialog] = useState<null | { rel: string[]; person: Person | null; title: string }>(null);
  const b = will.basics;
  const setB = (k: keyof Will["basics"], v: string) => update((w) => ({ ...w, basics: { ...w.basics, [k]: v } }));
  const partner = partnerOf(will);
  const kids = childrenOf(will);
  const withPartner = b.relationship === "married" || b.relationship === "de_facto";
  return (
    <StepCard screen="basics" title="About you" lead="Use your full legal name, as it appears on your ID. Your state or territory decides which wills laws apply." onBack={back} onNext={go}>
      <div className="ep-grid2">
        <TextField label="Full legal name" value={b.legalName} onChange={(v) => setB("legalName", v)} autoComplete="name" error={errOf(tried, errors, "legalName")} />
        <TextField label="Date of birth" type="date" value={b.dob} onChange={(v) => setB("dob", v)} autoComplete="bday" error={errOf(tried, errors, "dob")} />
      </div>
      <SelectField label="State or territory" value={b.state} onChange={(v) => setB("state", v)} error={errOf(tried, errors, "state")}
        options={Object.entries(AU_STATES).map(([value, label]) => ({ value, label }))} />
      <Chips label="Relationship status" value={b.relationship} onChange={(v) => setB("relationship", v)} error={errOf(tried, errors, "relationship")}
        options={Object.entries(RELATIONSHIP_STATUSES).map(([value, label]) => ({ value, label }))} />
      {(b.relationship === "married" || b.relationship === "divorced" || b.relationship === "separated") && (
        <Note icon={Info}>
          {b.relationship === "married"
            ? "In most states, getting married cancels a will you made before. If you marry after signing this one, make a new will."
            : "Divorce usually cancels gifts to a former spouse and their role as executor. Separation alone often doesn’t, so make sure this will says what you want."}
        </Note>
      )}

      <Sec title="Your family" count={`${(partner ? 1 : 0) + kids.length} added`} none={!partner && !kids.length}>
        <ul className="ep-list">
          {partner && <PersonRow p={partner} sub={relLabel(partner.relationship)} onEdit={() => setDialog({ rel: ["wife", "husband", "partner"], person: partner, title: "Edit partner" })}
            onRemove={() => update((w) => removePerson(w, partner.id))} />}
          {kids.map((k) => {
            const age = ageOn(k.dob, today);
            return <PersonRow key={k.id} p={k} sub={`${relLabel(k.relationship)}${age !== null ? ` · ${age}` : ""}${age !== null && age < 18 ? " · under 18" : ""}`}
              onEdit={() => setDialog({ rel: ["son", "daughter"], person: k, title: "Edit child" })}
              onRemove={() => update((w) => removePerson(w, k.id))} />;
          })}
        </ul>
        {partner && !withPartner && b.relationship && b.relationship !== "separated" && (
          <Note tone="warn">{partner.firstName} is still listed as your {relLabel(partner.relationship).toLowerCase()}. Remove them if they shouldn’t be in your will.</Note>
        )}
        {tried && errors.family && <p className="ep-err">{errors.family}</p>}
        <div className="ep-row ep-row--wrap">
          {withPartner && !partner && <button type="button" className="ep-btn ep-btn--secondary" onClick={() => setDialog({ rel: ["wife", "husband", "partner"], person: null, title: "Add your partner" })}><UserPlus aria-hidden />Add your partner</button>}
          <button type="button" className="ep-btn ep-btn--secondary" onClick={() => setDialog({ rel: ["son", "daughter"], person: null, title: "Add a child" })}><Plus aria-hidden />Add a child</button>
        </div>
        <p className="ep-small">Add your own children, including adult children. You can add other people in the next steps.</p>
      </Sec>
      <PersonDialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)} person={dialog?.person} relationships={dialog?.rel} title={dialog?.title}
        islamic={will.willType === "islamic"} onSave={(p) => update((w) => addPerson(w, p))} />
    </StepCard>
  );
}

// ── 2 Executors ───────────────────────────────────────────────────────────
type Role = "executor" | "backup" | "guardian" | "attorney" | "enduringGuardian";
export function Executors({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "executors", today, next);
  const [adding, setAdding] = useState<Role | null>(null);
  const adults = will.people.filter((p) => p.relationship !== "charity" && !((ageOn(p.dob, today) ?? 99) < 18));
  const set = (role: Role, id: string | null) => update((w) => ({ ...w, executors: { ...w.executors, [role]: id } }));
  const minors = hasMinorChildren(will, today);
  const picker = (role: Role, title: string, help: string, optional?: boolean, exclude?: string | null) => (
    <Sec title={title}>
      <p className="ep-small" style={{ marginTop: -4 }}>{help}</p>
      <div className="ep-list" role="radiogroup" aria-label={title}>
        {optional && (
          <button type="button" role="radio" aria-checked={!will.executors[role]} className="ep-radio" onClick={() => set(role, null)}>
            <span className="ep-dot" aria-hidden /><span className="ep-radio-text">No one for now</span>
          </button>
        )}
        {adults.filter((p) => p.id !== exclude).map((p) => {
          const on = will.executors[role] === p.id;
          return (
            <button key={p.id} type="button" role="radio" aria-checked={on} className="ep-item" onClick={() => set(role, p.id)}>
              <Avatar p={p} />
              <span className="ep-item-text"><span className="ep-item-title">{fullName(p)}</span><span className="ep-item-sub">{relLabel(p.relationship)}</span></span>
              {on ? <CircleCheck className="ep-pick" aria-hidden /> : <span className="ep-dot" aria-hidden />}
            </button>
          );
        })}
      </div>
      <button type="button" className="ep-link" onClick={() => setAdding(role)}><UserPlus aria-hidden />Add someone else</button>
      {tried && errors[role] && <p className="ep-err">{errors[role]}</p>}
    </Sec>
  );
  return (
    <StepCard screen="executors" title="Who carries out your wishes?" lead="Your executor deals with your estate after you die: they pay debts, collect assets and pass things on. Choose someone you trust who is 18 or over." onBack={back} onNext={go}>
      {picker("executor", "Executor", "The main person in charge of your estate.")}
      {picker("backup", "Backup executor", "Takes over if your executor can’t or won’t act. Optional, but a good idea.", true, will.executors.executor)}
      {childrenOf(will).length > 0 && minors && picker("guardian", `Guardian for ${minorNames(will, today)}`, "Looks after your children under 18 if neither parent can.")}
      {needsPowers(will) && picker("attorney", "Enduring attorney", "Makes money and property decisions for you if you lose capacity.")}
      {needsPowers(will) && picker("enduringGuardian", "Enduring guardian", "Makes health and lifestyle decisions for you if you lose capacity.")}
      <EditPeople will={will} update={update} />
      <Tip>Ask each person before you name them. Many people choose a partner as executor and an adult child or close friend as backup.</Tip>
      <PersonDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} islamic={will.willType === "islamic"}
        relationships={Object.keys(RELATIONSHIPS).filter((r) => r !== "charity")} defaultRel="friend"
        onSave={(p) => update((w) => { const n = addPerson(w, p); return adding ? { ...n, executors: { ...n.executors, [adding]: p.id } } : n; })} />
    </StepCard>
  );
}

// ── 3 Assets ──────────────────────────────────────────────────────────────
const ASSET_ICONS: Record<string, LucideIcon> = { property: House, bank: Landmark, savings: Landmark, investments: Wallet, super: Umbrella };
export function Assets({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "assets", today, next);
  const [edit, setEdit] = useState<Asset | "new" | null>(null);
  useEffect(() => {
    if (will.assetsSeeded) return;
    let live = true;
    getAssets().then(({ assets }) => {
      if (!live) return;
      update((w) => (w.assetsSeeded ? w : { ...w, assetsSeeded: true, assets: [...w.assets, ...assets].slice(0, MAX_ASSETS) }));
    }).catch(() => update((w) => ({ ...w, assetsSeeded: true })));
    return () => { live = false; };
  }, [will.assetsSeeded, update]);
  return (
    <StepCard screen="assets" title="What you own" lead="We’ve added what’s in your HelloMaal accounts. Add anything else, like a car or a business, and mark what you own jointly." onBack={back} onNext={go}>
      {!will.assetsSeeded ? <div className="ep-skel" style={{ height: 120 }} aria-busy="true" aria-label="Loading your accounts" /> : (
        <ul className="ep-list">
          {will.assets.map((a) => {
            const Icon = ASSET_ICONS[a.kind] || Wallet;
            return (
              <li key={a.id} className="ep-item">
                <span className="ep-tile ep-tile--sm"><Icon aria-hidden /></span>
                <span className="ep-item-text"><span className="ep-item-title">{a.label}</span><span className="ep-item-sub">{[ASSET_KINDS[a.kind], a.note].filter(Boolean).join(" · ")}</span></span>
                <span className="ep-item-end">
                  {a.joint ? <span className="ep-badge ep-badge--quiet">Joint</span> : a.inWill ? <span className="ep-badge">In your will</span> : <span className="ep-badge ep-badge--quiet">Not in your will</span>}
                  <button type="button" className="ep-iconbtn" aria-label={`Edit ${a.label}`} onClick={() => setEdit(a)}><Pencil aria-hidden /></button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="ep-btn ep-btn--secondary" style={{ alignSelf: "flex-start" }} onClick={() => setEdit("new")} disabled={will.assets.length >= MAX_ASSETS}><Plus aria-hidden />Add an asset</button>
      {tried && errors.assets && <p className="ep-err">{errors.assets}</p>}
      <Note title="Owned jointly">Things you own as joint tenants, like a home with your partner, usually pass straight to the other owner. Your will doesn’t decide who gets them.</Note>
      <Note icon={Umbrella} title="Super is separate">Your super fund decides who receives your super unless you make a binding nomination with your fund.</Note>
      <AssetDialog asset={edit === "new" ? null : edit} open={!!edit} onOpenChange={(o) => !o && setEdit(null)}
        onSave={(a) => update((w) => ({ ...w, assets: w.assets.some((x) => x.id === a.id) ? w.assets.map((x) => (x.id === a.id ? a : x)) : [...w.assets, a] }))}
        onDelete={(id) => update((w) => ({ ...w, assets: w.assets.filter((x) => x.id !== id) }))} />
    </StepCard>
  );
}

function AssetDialog({ asset, open, onOpenChange, onSave, onDelete }: { asset: Asset | null; open: boolean; onOpenChange: (o: boolean) => void; onSave: (a: Asset) => void; onDelete: (id: string) => void }) {
  const blank = (): Asset => ({ id: newId(), kind: "property", label: "", note: "", joint: false, inWill: true, linked: false });
  const [a, setA] = useState<Asset>(asset || blank());
  const [tried, setTried] = useState(false);
  useEffect(() => { if (open) { setA(asset || blank()); setTried(false); } }, [open, asset]);
  const letters = "Use English letters, so it prints on your asset list.";
  const err = !a.label.trim() ? "Give it a name, like “Home in Parramatta”." : unprintable(a.label) || !pdfText(a.label).trim() ? letters : "";
  const noteErr = unprintable(a.note) ? letters : "";
  const joint = a.kind !== "super" && a.joint;
  const save = () => { setTried(true); if (!err && !noteErr) { onSave({ ...a, label: a.label.trim(), joint, inWill: a.kind !== "super" && !joint }); onOpenChange(false); } };
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={Wallet} title={asset ? "Edit asset" : "Add an asset"}
      footer={<>{asset ? <button type="button" className="ep-btn ep-btn--danger" onClick={() => { onDelete(a.id); onOpenChange(false); }}>Remove</button> : <button type="button" className="ep-btn ep-btn--ghost" onClick={() => onOpenChange(false)}>Cancel</button>}
        <button type="button" className="ep-btn ep-btn--primary" onClick={save}>Save</button></>}>
      <SelectField label="Type" value={a.kind} onChange={(v) => setA({ ...a, kind: v })} options={Object.entries(ASSET_KINDS).map(([value, label]) => ({ value, label }))} />
      <TextField label="Name" value={a.label} onChange={(v) => setA({ ...a, label: v })} error={tried ? err : ""} />
      <TextField label="Details (optional)" value={a.note} onChange={(v) => setA({ ...a, note: v })} error={tried ? noteErr : ""} hint="Where it is or how to find it. Don’t add account numbers." />
      {a.kind !== "super" && <Chips label="Do you own it with someone else?" value={a.joint ? "yes" : "no"} onChange={(v) => setA({ ...a, joint: v === "yes" })}
        options={[{ value: "no", label: "Just me" }, { value: "yes", label: "Jointly" }]} hint={a.joint ? "Joint assets usually pass to the other owner, so they stay out of your will." : undefined} />}
      {a.kind === "super" && <Note icon={Umbrella}>Super stays out of your will. Your fund decides who receives it unless you make a binding nomination.</Note>}
    </EpDialog>
  );
}

// ── 4 Who inherits (Basic and Full) ───────────────────────────────────────
export function Inherits({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "inherits", today, next);
  const [adding, setAdding] = useState<"shares" | "backup" | "gift" | null>(null);
  const partner = partnerOf(will);
  const inh = will.inherits;
  const setI = (patch: Partial<Will["inherits"]>) => update((w) => ({ ...w, inherits: { ...w.inherits, ...patch } }));
  const kids = childrenOf(will);
  const toPartner = inh.mode === "partner" && partner;
  const backup = backupTo(will);
  return (
    <StepCard screen="inherits" title="Who inherits your estate?" lead="Your estate is what’s left after debts and costs, not counting joint assets or super. Choose who receives it." onBack={back} onNext={go}>
      <Chips value={inh.mode} onChange={(v) => setI({ mode: v })} error={tried ? errors.mode : undefined}
        options={[...(partner ? [{ value: "partner" as const, label: `Leave everything to ${partner.firstName}` }] : []), { value: "shares" as const, label: "Split it in shares" }]} />
      {inh.mode === "shares" && (
        <ShareList will={will} title="Beneficiaries" shares={inh.shares} onChange={(shares) => setI({ shares })} people={will.people}
          onAdd={() => setAdding("shares")} error={errOf(tried, errors, "shares")} />
      )}
      {toPartner && (
        <Sec title={`If ${partner.firstName} dies before you`}>
          <p className="ep-small" style={{ marginTop: -4 }}>Choose who inherits instead. Without this, the law decides who gets your estate.</p>
          {kids.length > 0 && (
            <Chips value={backup} onChange={(v) => setI({ backupTo: v })}
              options={[{ value: "children", label: kids.length > 1 ? "My children, equally" : `My child, ${kids[0].firstName}` }, { value: "people", label: "Choose people" }]} />
          )}
        </Sec>
      )}
      {toPartner && backup === "people" && (
        <ShareList will={will} title="Backup beneficiaries" shares={inh.backup} onChange={(list) => setI({ backup: list })} people={will.people.filter((p) => p.id !== partner.id)}
          onAdd={() => setAdding("backup")} error={errOf(tried, errors, "backup")} />
      )}
      <Sec title={toPartner ? "If a backup dies before you" : "If someone dies before you"}>
        <div className="ep-list" role="radiogroup" aria-label={toPartner ? "If a backup dies before you" : "If someone dies before you"}>
          {([
            ["children", "Their children take their share", "If they have no children, it’s shared among the others."],
            ["others", "Share it among the others", "Their share goes to the others who inherit."],
          ] as const).map(([v, t, s]) => (
            <button key={v} type="button" role="radio" aria-checked={inh.ifPredeceased === v} className="ep-radio ep-radio--tall" onClick={() => setI({ ifPredeceased: v })}>
              <span className="ep-dot" aria-hidden /><span className="ep-radio-text">{t}<small>{s}</small></span>
            </button>
          ))}
        </div>
      </Sec>
      <Sec title="Young beneficiaries">
        <p className="ep-small" style={{ marginTop: -4 }}>If someone receives a share or a gift while they’re young, your executor holds it for them until they reach this age, and can use it for their care and education until then.</p>
        <Chips label="They receive it at" value={String(inh.trustAge)} onChange={(v) => setI({ trustAge: Number(v) })}
          options={TRUST_AGES.map((a) => ({ value: String(a), label: `${a}` }))} />
      </Sec>
      <Sec title="Gifts" count={inh.gifts.length ? `${inh.gifts.length} added` : "Optional"} none={!inh.gifts.length}>
        <p className="ep-small" style={{ marginTop: -4 }}>Leave a particular item or amount to someone, like a car, jewellery or $5,000 to a charity.</p>
        <ul className="ep-list">
          {inh.gifts.map((g) => (
            <li key={g.id} className="ep-item">
              <span className="ep-tile ep-tile--sm"><Gift aria-hidden /></span>
              <span className="ep-item-text" style={{ gap: 8 }}>
                <TextField label="Gift" value={g.item} onChange={(v) => setI({ gifts: inh.gifts.map((x) => (x.id === g.id ? { ...x, item: v } : x)) })} />
                <SelectField label="To" value={g.personId} onChange={(v) => setI({ gifts: inh.gifts.map((x) => (x.id === g.id ? { ...x, personId: v } : x)) })}
                  options={will.people.map((p) => ({ value: p.id, label: fullName(p) }))} />
              </span>
              <button type="button" className="ep-iconbtn" aria-label="Remove gift" onClick={() => setI({ gifts: inh.gifts.filter((x) => x.id !== g.id) })}><Trash2 aria-hidden /></button>
            </li>
          ))}
        </ul>
        <button type="button" className="ep-link" disabled={inh.gifts.length >= MAX_GIFTS}
          onClick={() => (will.people.length ? setI({ gifts: [...inh.gifts, { id: newId(), item: "", personId: "" }] }) : setAdding("gift"))}>
          <Plus aria-hidden />Add a gift
        </button>
        {tried && errors.gifts && <p className="ep-err">{errors.gifts}</p>}
      </Sec>
      <EditPeople will={will} update={update} charities />
      <PersonDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} islamic={false} defaultRel="friend"
        onSave={(p) => update((w) => {
          const n = addPerson(w, p);
          if (adding === "gift") return { ...n, inherits: { ...n.inherits, gifts: [...n.inherits.gifts, { id: newId(), item: "", personId: p.id }] } };
          const list = adding === "backup" ? "backup" : "shares";
          return { ...n, inherits: { ...n.inherits, [list]: equalSplit([...n.inherits[list].map((s) => s.personId), p.id]) } };
        })} />
    </StepCard>
  );
}

// ── 5 Special instructions ────────────────────────────────────────────────
export function Instructions({ will, update, next, back, today }: StepProps) {
  const { tried, errors, go } = useTry(will, "instructions", today, next);
  const ws = will.wishes;
  const set = (patch: Partial<Will["wishes"]>) => update((w) => ({ ...w, wishes: { ...w.wishes, ...patch } }));
  const funeral = will.willType === "islamic" ? FUNERAL_OPTIONS : Object.fromEntries(Object.entries(FUNERAL_OPTIONS).filter(([k]) => k !== "islamic_burial"));
  return (
    <StepCard screen="instructions" title="Anything else?" lead="Your executor reads these wishes. They guide your executor, but aren’t always binding." onBack={back} onNext={go} nextLabel="Review my will">
      <Chips label="Funeral" value={ws.funeral} onChange={(v) => set({ funeral: v })} options={Object.entries(funeral).map(([value, label]) => ({ value, label }))} />
      <TidyArea label="Funeral wishes (optional)" value={ws.funeralText} onChange={(v) => set({ funeralText: v })} error={errOf(tried, errors, "funeralText")}
        hint={will.willType === "islamic" ? "For example: wash and shroud me according to Islamic practice and bury me as soon as possible." : "For example: where you’d like to be buried, or music you’d like played."} />
      <Chips label="Organ donation" value={ws.organ} onChange={(v) => set({ organ: v })} options={Object.entries(ORGAN_OPTIONS).map(([value, label]) => ({ value: value as Will["wishes"]["organ"], label }))}
        hint="To be a donor, also register with the Australian Organ Donor Register and tell your family." />
      <TidyArea label="Other wishes (optional)" value={ws.other} onChange={(v) => set({ other: v })} error={errOf(tried, errors, "other")} hint="For example: care of a pet, or where you keep important papers." />
      <Note icon={Users}>Don’t use this to change who inherits. Do that in the Who inherits step, so your will stays clear.</Note>
    </StepCard>
  );
}

/** Wishes text box with an optional "Tidy my wording" suggestion (one HelloMaal AI message). */
function TidyArea({ label, value, onChange, hint, error: problem }: { label: string; value: string; onChange: (v: string) => void; hint?: string; error?: string }) {
  const [busy, setBusy] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [error, setError] = useState("");
  const tidy = async () => {
    setBusy(true); setError(""); setSuggestion(null);
    try { const r = await tidyWishes(value); setSuggestion(r.text === value.trim() ? null : r.text); if (r.text === value.trim()) setError("Your wording already reads well."); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="ep-stack" style={{ gap: 8 }}>
      <AreaField label={label} value={value} onChange={(v) => { onChange(v); setSuggestion(null); }} max={TEXT_MAX} hint={hint} error={problem} />
      {value.trim().length >= 10 && !suggestion && (
        <button type="button" className="ep-link" style={{ alignSelf: "flex-start" }} onClick={tidy} disabled={busy}><Sparkles aria-hidden />{busy ? "Tidying…" : "Tidy my wording"}</button>
      )}
      {error && <p className="ep-small" role="status">{error}</p>}
      {suggestion && (
        <Note icon={Sparkles} title="Suggested wording">
          <span style={{ display: "block", marginTop: 4 }}>{suggestion}</span>
          <span className="ep-row" style={{ marginTop: 8, gap: 16 }}>
            <button type="button" className="ep-link" onClick={() => { onChange(suggestion); setSuggestion(null); }}>Use this</button>
            <button type="button" className="ep-link" onClick={() => setSuggestion(null)}>Keep mine</button>
          </span>
          <span className="ep-small" style={{ display: "block", marginTop: 4 }}>Check it says exactly what you mean. It uses one HelloMaal AI message.</span>
        </Note>
      )}
    </div>
  );
}
