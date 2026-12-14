// Settings → Security (Figma 124:699 desktop, 554:159051 mobile): change
// password, two-step verification, delete account. The AI-training consent
// and recent activity cards stay here (real controls) until Privacy &
// Security (page 33) gets its own batch.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CircleCheck, Circle, Download, KeyRound, Landmark, LogIn, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTrainingConsent } from "@/components/maal/app/TrainingConsentProvider";
import {
  confirmTwoFactor, disableTwoFactorWithPassword, fetchSecurityEvents, fetchTwoFactor, startTwoFactor,
  type SecurityEvent, type TwoFactorStatus,
} from "./security/api";
import { ApiError, DELETE_CONFIRMATION, changePassword, deleteAccount } from "./api";
import { Card, ConfirmDialog, LoadError, TextField } from "./ui";

// Same rules as sign-up (lib/password-rules.js), in the Figma order.
const RULES = [
  { label: "8 to 64 characters", test: (v: string) => v.length >= 8 && v.length <= 64 },
  { label: "One uppercase and one lowercase letter", test: (v: string) => /[A-Z]/.test(v) && /[a-z]/.test(v) },
  { label: "One number", test: (v: string) => /\d/.test(v) },
  { label: "One special character", test: (v: string) => /[^A-Za-z0-9]/.test(v) },
];

export function SecurityTab() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setStatusError(null);
    try { setStatus(await fetchTwoFactor()); }
    catch (e) { setStatusError(e instanceof Error ? e.message : "Could not load your security settings."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      <PasswordCard status={status} />
      {statusError ? <LoadError message={statusError} onRetry={load} /> : <TwoStepCard status={status} onChanged={(on) => setStatus((s) => (s ? { ...s, enabled: on } : s))} />}
      <PrivacyCard />
      <ActivityCard />
      <DeleteCard />
    </div>
  );
}

function PasswordCard({ status }: { status: TwoFactorStatus | null }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const google = status ? !status.hasPassword : false;
  const passes = RULES.map((r) => r.test(next));
  const ready = !!current && passes.every(Boolean) && !!confirm && !saving && !google;

  async function submit() {
    if (!ready) return;
    if (next !== confirm) { setErrors({ confirm: "Those passwords don’t match." }); return; }
    setSaving(true);
    setErrors({});
    try {
      await changePassword(current, next, confirm);
      setCurrent(""); setNext(""); setConfirm("");
      toast.success("Password changed. You’ve been logged out on your other devices.");
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else setErrors({ form: e instanceof Error ? e.message : "Could not change your password." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card label="Change password" labelId="st-password">
      {google ? (
        <p className="st-lede" style={{ margin: 0 }}>You log in with Google, so there’s no HelloMaal password to change. Your Google account’s security settings apply.</p>
      ) : (
        <form noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <p className="st-lede">Changing your password signs you out on your other devices.</p>
          <div className="st-grid st-grid--2">
            <TextField className="st-span" label="Current password" type="password" autoComplete="current-password" value={current}
              onChange={(v) => { setCurrent(v); setErrors({}); }} error={errors.current} />
            <TextField label="New password" type="password" autoComplete="new-password" value={next}
              onChange={(v) => { setNext(v); setErrors({}); }} error={errors.password} />
            <TextField label="Confirm new password" type="password" autoComplete="new-password" value={confirm}
              onChange={(v) => { setConfirm(v); setErrors({}); }} error={errors.confirm} />
          </div>
          <ul className="st-rules" aria-label="Password rules">
            {RULES.map((r, i) => (
              <li key={r.label} data-ok={passes[i]}>
                {passes[i] ? <CircleCheck aria-hidden /> : <Circle aria-hidden />}
                <span>{r.label}<span className="sr-only">{passes[i] ? " (met)" : " (not met yet)"}</span></span>
              </li>
            ))}
          </ul>
          {errors.form && <p className="st-err" role="alert" style={{ marginBottom: 12 }}>{errors.form}</p>}
          <button type="submit" className="st-btn st-btn--lg" disabled={!ready}>{saving ? "Saving…" : "Save changes"}</button>
        </form>
      )}
    </Card>
  );
}

function TwoStepCard({ status, onChanged }: { status: TwoFactorStatus | null; onChanged: (on: boolean) => void }) {
  const [dialog, setDialog] = useState<"enable" | "disable" | null>(null);
  const switchRef = useRef<HTMLButtonElement>(null);
  const enabled = !!status?.enabled;
  return (
    <Card label="Two-step verification" labelId="st-2fa">
      <div className="st-switch-row">
        <button ref={switchRef} type="button" role="switch" className="st-switch" aria-checked={enabled} disabled={!status}
          aria-labelledby="st-2fa-label" aria-haspopup="dialog" onClick={() => setDialog(enabled ? "disable" : "enable")} />
        <span id="st-2fa-label">Email me a code when I log in</span>
      </div>
      <p className="st-lede" style={{ margin: 0 }}>
        We’ll email a 6-digit code each time you log in on a new device. Changing this setting signs you out on your other devices.
      </p>
      {status && dialog && (
        <TwoStepDialog mode={dialog} status={status}
          onClose={() => { setDialog(null); requestAnimationFrame(() => switchRef.current?.focus()); }}
          onChanged={(on) => { onChanged(on); toast.success(on ? "Two-step verification is on." : "Two-step verification is off."); }} />
      )}
    </Card>
  );
}

/** Turning on: email a code, enter it. Turning off: password (or an emailed code for Google accounts). */
function TwoStepDialog({ mode, status, onClose, onChanged }: {
  mode: "enable" | "disable"; status: TwoFactorStatus; onClose: () => void; onChanged: (on: boolean) => void;
}) {
  const passwordFlow = mode === "disable" && status.hasPassword;
  const [phase, setPhase] = useState<"intro" | "code" | "password">(passwordFlow ? "password" : "intro");
  const [value, setValue] = useState("");
  const [sentTo, setSentTo] = useState(status.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

  async function send() {
    setBusy(true); setError(null);
    try { const r = await startTwoFactor(mode); setSentTo(r.sentTo); setValue(""); setPhase("code"); }
    catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }
  async function submit() {
    setBusy(true); setError(null);
    try {
      if (phase === "password") { await disableTwoFactorWithPassword(value); onChanged(false); }
      else { const r = await confirmTwoFactor(value); onChanged(r.enabled); }
      onClose();
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }

  const title = mode === "enable" ? "Turn on two-step verification" : "Turn off two-step verification";
  const description = phase === "intro"
    ? `We’ll email a 6-digit code to ${status.email}. Enter it to confirm this inbox is yours.`
    : phase === "code" ? `Enter the 6-digit code we sent to ${sentTo}. It expires in 10 minutes.`
      : "Enter your password to confirm it’s you.";

  return (
    <ConfirmDialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }} title={title} description={description}
      actions={(
        <>
          <button type="button" className="st-btn st-btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          {phase === "intro"
            ? <button type="button" className="st-btn" onClick={() => void send()} disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
            : <button type="submit" form="st-2fa-form" className="st-btn" disabled={busy || !value}>{busy ? "Checking…" : "Confirm"}</button>}
        </>
      )}>
      {phase !== "intro" && (
        <form id="st-2fa-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {phase === "password" ? (
            <TextField label="Password" type="password" autoComplete="current-password" value={value} onChange={setValue} error={error ?? undefined} />
          ) : (
            <TextField label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={value}
              onChange={(v) => setValue(v.replace(/[^\d ]/g, ""))} error={error ?? undefined} />
          )}
          {phase === "code" && (
            <button type="button" className="st-link-danger" style={{ color: "var(--mh-accent)", marginTop: 8 }} onClick={() => void send()} disabled={busy}>
              Send a new code
            </button>
          )}
        </form>
      )}
      {phase === "intro" && error && <p className="st-err" role="alert">{error}</p>}
    </ConfirmDialog>
  );
}

function PrivacyCard() {
  const { consent, loading, saving, save } = useTrainingConsent();
  const [error, setError] = useState<string | null>(null);
  const granted = !!consent?.general.granted;
  async function update(next: boolean) {
    setError(null);
    if (!await save(next, "settings")) setError("Couldn’t save that change. Please try again.");
  }
  return (
    <Card label="Help improve HelloMaal" labelId="st-privacy">
      <div className="st-switch-row">
        <button type="button" role="switch" className="st-switch" aria-checked={granted} disabled={loading || saving || !consent}
          aria-labelledby="st-privacy-label" onClick={() => void update(!granted)} />
        <span id="st-privacy-label">Use my de-identified data to improve HelloMaal AI</span>
      </div>
      <p className="st-lede" style={{ margin: 0 }}>
        Off unless you turn it on. Names, emails, account numbers and addresses are removed first, bank data is never used,
        and your data is never sold. HelloMaal works the same either way. <a href="/ai-transparency" style={{ color: "var(--mh-accent)" }}>How HelloMaal uses AI</a>
      </p>
      {!loading && !consent && <p className="st-err" role="alert">Couldn’t load this setting right now.</p>}
      {error && <p className="st-err" role="alert">{error}</p>}
    </Card>
  );
}

const EVENT_ICONS: Record<string, typeof LogIn> = {
  sign_in: LogIn, sign_out: LogOut, password_reset: KeyRound, password_changed: KeyRound, data_export: Download,
  two_factor_enabled: ShieldCheck, two_factor_disabled: ShieldCheck, bank_connection_added: Landmark, bank_connection_removed: Landmark,
};
const WHEN = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

function ActivityCard() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    fetchSecurityEvents()
      .then((r) => { if (live) { setEvents(r.events); setDays(r.retentionDays); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const shown = useMemo(() => (events ? (all ? events : events.slice(0, 5)) : []), [events, all]);
  return (
    <Card label="Recent activity" labelId="st-activity">
      <p className="st-lede">Log-ins and security changes on your account. If something here wasn’t you, change your password.</p>
      {failed && <p className="st-err" role="alert">Couldn’t load your recent activity right now.</p>}
      {!failed && events === null && <div className="st-skel" style={{ minHeight: 48 }} aria-busy="true" aria-label="Loading recent activity" />}
      {events && events.length === 0 && <p className="st-note">Nothing recorded yet.</p>}
      {shown.length > 0 && (
        <ul className="st-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {shown.map((e) => {
            const Icon = e.outcome === "failure" ? AlertTriangle : EVENT_ICONS[e.type] ?? ShieldCheck;
            const d = new Date(e.at);
            const meta = [Number.isNaN(d.getTime()) ? "" : WHEN.format(d), e.device, e.network ? `network ${e.network}` : null].filter(Boolean).join(" · ");
            return (
              <li key={e.id} className="st-row" style={{ cursor: "default", color: "var(--mh-ink)" }}>
                <Icon aria-hidden style={e.outcome === "failure" ? { color: "var(--mh-bad)" } : undefined} />
                <span><span style={{ display: "block" }}>{e.label}{e.detail ? ` (${e.detail})` : ""}</span><span className="st-note">{meta}</span></span>
              </li>
            );
          })}
        </ul>
      )}
      {events && events.length > 5 && (
        <button type="button" className="st-btn st-btn--secondary" style={{ marginTop: 12 }} onClick={() => setAll((v) => !v)}>
          {all ? "Show less" : `Show all ${events.length}`}
        </button>
      )}
      {days !== null && <p className="st-note" style={{ marginTop: 12 }}>Activity is kept for {days} days. HelloMaal keeps a shortened network label, not your full IP address.</p>}
    </Card>
  );
}

function DeleteCard() {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = phrase.trim().toUpperCase() === DELETE_CONFIRMATION;

  async function confirmDelete() {
    if (!confirmed || busy) return;
    setBusy(true); setError(null);
    try {
      await deleteAccount(phrase);
      setOpen(false);
      toast.success("Your account is being deleted. Logging you out…");
      window.setTimeout(() => window.location.assign("/login"), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete your account. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card label="Delete your account" labelId="st-delete">
      <p className="st-lede">Deleting your account permanently removes your financial data from HelloMaal. You can’t undo this.</p>
      <button type="button" className="st-btn st-btn--danger" onClick={() => { setPhrase(""); setError(null); setOpen(true); }}>
        <Trash2 aria-hidden />Delete account
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => { if (!busy) setOpen(o); }}
        title="Delete your HelloMaal account?"
        description="Your accounts, transactions, goals, Vault documents and chats are erased, any membership is cancelled, and you’re logged out everywhere. We’ll email you when it’s done."
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button type="submit" form="st-delete-form" className="st-btn st-btn--danger-solid" disabled={!confirmed || busy}>
              {busy ? "Deleting…" : "Delete account"}
            </button>
          </>
        )}
      >
        <form id="st-delete-form" noValidate onSubmit={(e) => { e.preventDefault(); void confirmDelete(); }}>
          <TextField label={`Type ${DELETE_CONFIRMATION} to confirm`} value={phrase} onChange={setPhrase} autoComplete="off" error={error ?? undefined} />
        </form>
      </ConfirmDialog>
    </Card>
  );
}
