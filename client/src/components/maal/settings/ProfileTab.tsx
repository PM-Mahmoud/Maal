// Settings → Profile (Figma 124:388 desktop, 554:158226 mobile): personal
// details, goals (first asked on /welcome), partner details and the partner invite band. Saved through
// PATCH /api/v1/profile; validated server-side in lib/profile-details.js.
import { useEffect, useMemo, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { toast } from "sonner";
import { hasLoggedOut } from "@/components/maal/app/Logout";
import {
  ApiError, AU_STATES, COLOURS, auToIso, formatAddress, getSettingsProfile, isoToAu, maskAuDate, patchSettingsProfile,
  PROFILE_UPDATED_EVENT, type AuAddress, type Partner, type ProfilePatch, type SettingsProfile,
} from "./api";
import { GOALS, toggleGoal } from "@/components/maal/welcome/goals";
import { Card, ConfirmDialog, Drawer, LoadError, SelectField, TextField } from "./ui";


type PartnerForm = { name: string; dob: string; colour: string; email: string; mobile: string };
type Form = { legal_name: string; dob: string; colour: string; mobile: string; address: AuAddress | null; goals: string[]; partner: PartnerForm | null };

function toForm(p: SettingsProfile): Form {
  return {
    legal_name: p.legal_name ?? "",
    dob: isoToAu(p.date_of_birth),
    colour: p.profile_colour ?? "",
    mobile: p.mobile ?? "",
    address: p.address,
    goals: p.goals ?? [],
    partner: p.partner ? {
      name: p.partner.name, dob: isoToAu(p.partner.date_of_birth), colour: p.partner.colour ?? "",
      email: p.partner.email ?? "", mobile: p.partner.mobile ?? "",
    } : null,
  };
}

function partnerPatch(f: PartnerForm) {
  return { name: f.name, date_of_birth: auToIso(f.dob) ?? f.dob, colour: (f.colour || null) as Partner["colour"], email: f.email, mobile: f.mobile };
}

function buildPatch(form: Form, base: Form): ProfilePatch {
  const patch: ProfilePatch = {};
  if (form.legal_name !== base.legal_name) patch.legal_name = form.legal_name;
  if (form.dob !== base.dob) patch.date_of_birth = form.dob ? (auToIso(form.dob) ?? form.dob) : "";
  if (form.colour !== base.colour) patch.profile_colour = form.colour;
  if (form.mobile !== base.mobile) patch.mobile = form.mobile;
  if (JSON.stringify(form.address) !== JSON.stringify(base.address)) patch.address = form.address;
  if (form.goals.join() !== base.goals.join()) patch.goals = form.goals;
  if (JSON.stringify(form.partner) !== JSON.stringify(base.partner)) patch.partner = form.partner ? partnerPatch(form.partner) : null;
  return patch;
}

const Swatch = ({ colour }: { colour: string }) =>
  colour ? <span className={`st-swatch st-c-${colour}`} aria-hidden /> : null;

export function ProfileTab() {
  const [profile, setProfile] = useState<SettingsProfile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [base, setBase] = useState<Form | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [addressOpen, setAddressOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function load() {
    setLoadError(null);
    try {
      const p = await getSettingsProfile();
      setProfile(p);
      const f = toForm(p);
      setBase(f);
      setForm(f);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load your profile.");
    }
  }
  useEffect(() => { void load(); }, []);

  const patch = useMemo(() => (form && base ? buildPatch(form, base) : {}), [form, base]);
  const dirty = Object.keys(patch).length > 0;
  // Leaving with unsaved changes asks first, in the app and when closing the tab.
  const leaving = useBlocker({ shouldBlockFn: () => dirty, enableBeforeUnload: () => dirty && !hasLoggedOut(), withResolver: true });

  const clearErr = (...keys: string[]) => setErrors((e) => {
    const next = { ...e };
    keys.forEach((k) => delete next[k]);
    return next;
  });
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    clearErr(key === "dob" ? "date_of_birth" : key === "colour" ? "profile_colour" : key);
  };
  const setPartner = (key: keyof PartnerForm, value: string) => {
    setForm((f) => (f && f.partner ? { ...f, partner: { ...f.partner, [key]: value } } : f));
    clearErr(`partner_${key === "dob" ? "date_of_birth" : key}`);
  };

  function applySaved(p: SettingsProfile) {
    setProfile(p);
    const fresh = toForm(p);
    setBase(fresh);
    setForm(fresh);
    window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
  }

  async function save() {
    if (!dirty || saving) return;
    const local: Record<string, string> = {};
    if (form?.dob && !auToIso(form.dob)) local.date_of_birth = "Enter your date of birth as DD/MM/YYYY.";
    if (form?.partner?.dob && !auToIso(form.partner.dob)) local.partner_date_of_birth = "Enter their date of birth as DD/MM/YYYY.";
    if (form?.partner && !form.partner.name.trim()) local.partner_name = "Enter your partner’s name.";
    if (Object.keys(local).length) { setErrors(local); return; }
    setSaving(true);
    setErrors({});
    try {
      applySaved(await patchSettingsProfile(patch));
      toast.success("Profile updated.");
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else setErrors({ form: e instanceof Error ? e.message : "Could not save your profile." });
    } finally {
      setSaving(false);
    }
  }

  async function removePartner() {
    setRemoving(true);
    try {
      applySaved(await patchSettingsProfile({ partner: null }));
      setRemoveOpen(false);
      toast.success("Partner removed.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not remove your partner.");
    } finally {
      setRemoving(false);
    }
  }

  if (loadError) return <LoadError message={loadError} onRetry={load} />;
  if (!form || !profile) {
    return (
      <div className="st-card" aria-busy="true" aria-label="Loading your profile">
        <div className="st-grid st-grid--3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="st-skel" />)}</div>
      </div>
    );
  }

  const partner = form.partner;
  const partnerFirst = (partner?.name || base?.partner?.name || "").trim().split(/\s+/)[0] || "your partner";

  return (
    <form className="st-body" style={{ marginTop: 0 }} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Card label="Personal details" labelId="st-personal">
        <div className="st-grid st-grid--3">
          <TextField label="Full legal name" value={form.legal_name} onChange={(v) => set("legal_name", v)}
            autoComplete="name" maxLength={120} error={errors.legal_name} />
          <TextField label="Date of birth" value={form.dob} onChange={(v) => set("dob", maskAuDate(v))}
            only={/[\d/]/} inputMode="numeric" autoComplete="bday" placeholder="DD/MM/YYYY" error={errors.date_of_birth} />
          <SelectField label="Your colour" value={form.colour} onChange={(v) => set("colour", v)} options={COLOURS}
            leading={form.colour && <Swatch colour={form.colour} />} error={errors.profile_colour} />
        </div>
        <div className="st-grid st-grid--2" style={{ marginTop: 16 }}>
          <TextField label="Mobile" value={form.mobile} onChange={(v) => set("mobile", v)} type="tel" inputMode="tel" only={/[\d+()-]/}
            autoComplete="tel" placeholder="04XX XXX XXX" error={errors.mobile} />
          <div className="mf">
            <div className="mf-box" data-bad={!!errors.address || undefined} data-empty={formatAddress(form.address) ? undefined : ""}>
              <span className="mf-label" id="st-address-label">Address</span>
              <button type="button" className="mf-btn" aria-labelledby="st-address-label st-address-value" onClick={() => setAddressOpen(true)}>
                <span id="st-address-value">{formatAddress(form.address)}</span>
              </button>
            </div>
            {errors.address && <p className="mf-err" role="alert">{errors.address}</p>}
          </div>
          <TextField className="st-span" label="Email" value={profile.email ?? ""} onChange={() => {}} readOnly
            hint="To change the email you log in with, contact support." />
        </div>
      </Card>

      <Card label="What matters most to you" labelId="st-goals">
        <p className="st-lede">HelloMaal AI starts from these when you ask where to begin. You can pick more than one.</p>
        <div className="st-chips st-chips--lg" role="group" aria-labelledby="st-goals">
          {GOALS.map((g) => (
            <button key={g.id} type="button" className="st-chip" aria-pressed={form.goals.includes(g.id)}
              onClick={() => set("goals", toggleGoal(form.goals, g.id))}>{g.label}</button>
          ))}
        </div>
      </Card>

      <Card
        label="Partner"
        labelId="st-partner"
        aside={base?.partner ? (
          <button type="button" className="st-link-danger" onClick={() => setRemoveOpen(true)}>Remove partner</button>
        ) : null}
      >
        {!partner ? (
          <div className="st-partner-empty">
            <p className="st-note" style={{ fontSize: 15, lineHeight: "22px" }}>
              Add your partner so HelloMaal AI can take your household into account.
            </p>
            <button type="button" className="st-btn st-btn--secondary"
              onClick={() => set("partner", { name: "", dob: "", colour: "", email: "", mobile: "" })}>
              Add partner
            </button>
          </div>
        ) : (
          <>
            <div className="st-grid st-grid--3">
              <TextField label="Name" value={partner.name} onChange={(v) => setPartner("name", v)} maxLength={120} error={errors.partner_name} />
              <TextField label="Date of birth" value={partner.dob} onChange={(v) => setPartner("dob", maskAuDate(v))}
                only={/[\d/]/} inputMode="numeric" placeholder="DD/MM/YYYY" error={errors.partner_date_of_birth} />
              <SelectField label="Partner’s colour" value={partner.colour} onChange={(v) => setPartner("colour", v)} options={COLOURS}
                leading={partner.colour && <Swatch colour={partner.colour} />} error={errors.partner_colour} />
            </div>
            <div className="st-grid st-grid--2" style={{ marginTop: 16 }}>
              <TextField label="Email (optional)" value={partner.email} onChange={(v) => setPartner("email", v)} type="email"
                inputMode="email" error={errors.partner_email} />
              <TextField label="Mobile (optional)" value={partner.mobile} onChange={(v) => setPartner("mobile", v)} type="tel"
                only={/[\d+()-]/} inputMode="tel" error={errors.partner_mobile} />
            </div>
            <div className="st-forest st-invite">
              <div>
                <h3>Track your money together</h3>
                <p>Invite {partnerFirst} to log in with their own details and see the accounts you share.</p>
              </div>
              <span className="st-soon" title="Partner invites are coming soon">Coming soon</span>
            </div>
          </>
        )}
      </Card>

      {errors.form && <div className="st-alert" data-tone="bad" role="alert">{errors.form}</div>}

      <div className="st-save">
        <button type="submit" className="st-btn st-btn--lg" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</button>
      </div>

      <AddressDrawer open={addressOpen} onOpenChange={setAddressOpen} value={form.address}
        onDone={(a) => { set("address", a); setAddressOpen(false); }} />

      <ConfirmDialog
        open={leaving.status === "blocked"}
        onOpenChange={(o) => { if (!o) leaving.reset?.(); }}
        title="Leave without saving?"
        description="The changes you made to your profile haven’t been saved."
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => leaving.reset?.()}>Keep editing</button>
            <button type="button" className="st-btn st-btn--danger-solid" onClick={() => leaving.proceed?.()}>Leave without saving</button>
          </>
        )}
      />

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={`Remove ${base?.partner?.name ?? "your partner"}?`}
        description="Their details are removed from your profile. You can add them again at any time."
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setRemoveOpen(false)}>Keep partner</button>
            <button type="button" className="st-btn st-btn--danger-solid" disabled={removing} onClick={() => void removePartner()}>
              {removing ? "Removing…" : "Remove partner"}
            </button>
          </>
        )}
      />
    </form>
  );
}

function AddressDrawer({ open, onOpenChange, value, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; value: AuAddress | null; onDone: (a: AuAddress | null) => void;
}) {
  const [a, setA] = useState<AuAddress>({ line1: "", suburb: "", state: "", postcode: "" });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) { setA(value ?? { line1: "", suburb: "", state: "", postcode: "" }); setError(null); }
  }, [open, value]);
  const put = (k: keyof AuAddress, v: string) => { setA((x) => ({ ...x, [k]: v })); setError(null); };

  function done() {
    const empty = !Object.values(a).some((v) => v.trim());
    if (empty) return onDone(null);
    if (!a.line1.trim()) return setError("Enter your street address.");
    if (!a.suburb.trim()) return setError("Enter your suburb.");
    if (!AU_STATES.includes(a.state)) return setError("Choose a state or territory.");
    if (!/^\d{4}$/.test(a.postcode)) return setError("Postcodes have 4 digits.");
    onDone({ line1: a.line1.trim(), suburb: a.suburb.trim(), state: a.state, postcode: a.postcode });
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Address"
      description="Your home address in Australia. Press Save changes on the page to keep it."
      footer={<button type="button" className="st-btn st-btn--lg st-btn--block" onClick={done}>Done</button>}>
      <TextField label="Street address" value={a.line1} onChange={(v) => put("line1", v)} autoComplete="address-line1" maxLength={120} />
      <TextField label="Suburb" value={a.suburb} onChange={(v) => put("suburb", v)} autoComplete="address-level2" maxLength={60} />
      <div className="st-grid st-grid--2" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
        <SelectField label="State" value={a.state} onChange={(v) => put("state", v)} options={AU_STATES.map((s) => ({ value: s, label: s }))} />
        <TextField label="Postcode" value={a.postcode} onChange={(v) => put("postcode", v.replace(/\D/g, "").slice(0, 4))}
          only={/\d/} inputMode="numeric" autoComplete="postal-code" />
      </div>
      {error && <p className="st-err" role="alert">{error}</p>}
    </Drawer>
  );
}
