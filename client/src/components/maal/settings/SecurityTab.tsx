// Settings → Security, "Privacy & Security" in the Settings menu (Figma page
// 20 124:699 + page 33 493:3879): change password, two-step verification,
// Your data (Help improve HelloMaal consent, off by default; Request a copy of
// your data opens Support pre-filled, no self-serve download), recent
// activity, reset all data (keeps the login and membership; same dialog
// pattern as delete), delete account (493:4181 dialog, then /account-deleted 493:4373).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChartLine, CircleCheck, Check, CreditCard, Download, KeyRound, Landmark, LogIn, LogOut, RotateCcw, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTrainingConsent } from "@/components/maal/app/TrainingConsentProvider";
import {
  confirmTwoFactor, disableTwoFactorWithPassword, fetchAppSignIns, fetchSecurityEvents, fetchTwoFactor, signOutIphone, startTwoFactor,
  type AppSignIn, type SecurityEvent, type TwoFactorStatus,
} from "./security/api";
import { NOTIFICATIONS_CHANGED_EVENT } from "@/lib/notifications.functions";
import { openSupport } from "@/components/maal/app/ShellPanels";
import { APPLE_SUBSCRIPTIONS_URL, ApiError, DATA_RESET_KEY, DELETE_CONFIRMATION, RESET_CONFIRMATION, changePassword, deleteAccount, emailPasswordLink, getMembership, getSettingsProfile, resetAllData } from "./api";
import { Card, ConfirmDialog, LoadError, TextField } from "./ui";

// The rules sign-up lists (lib/password-rules.js), in the Figma order. The server
// also enforces a byte limit and its message shows under the field.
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
      <IphoneCard />
      <YourDataCard />
      <ActivityCard />
      <section className="st-danger-zone" aria-labelledby="st-danger-zone">
        <h2 id="st-danger-zone" className="mh-title">Danger zone</h2>
        <p className="st-hint st-danger-hint">These actions permanently remove data and can’t be undone.</p>
        <ResetCard />
        <DeleteCard />
      </section>
    </div>
  );
}

function PasswordCard({ status }: { status: TwoFactorStatus | null }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const google = !!status && !status.hasPassword && status.google;
  const noPassword = !!status && !status.hasPassword && !status.google;
  const passes = RULES.map((r) => r.test(next));
  const ready = !!current && passes.every(Boolean) && !!confirm && !saving && !google && !noPassword;

  async function submit() {
    if (!ready) return;
    if (next !== confirm) { setErrors({ confirm: "Those passwords don’t match." }); return; }
    setSaving(true);
    setErrors({});
    try {
      await changePassword(current, next, confirm);
      setCurrent(""); setNext(""); setConfirm("");
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      toast.success("Password changed. You’ve been logged out on your other devices.");
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields);
      else setErrors({ form: e instanceof Error ? e.message : "Could not change your password." });
    } finally {
      setSaving(false);
    }
  }

  if (noPassword) return <SetPasswordCard />;
  return (
    <Card label="Change password" labelId="st-password">
      {google ? (
        <p className="st-lede" style={{ margin: 0 }}>You log in with Google, so there’s no password to change here.</p>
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
                <span>{r.label}<span className="sr-only">{passes[i] ? " (met)" : " (not met yet)"}</span></span>
                {passes[i] && <Check aria-hidden />}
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

/** For members who have only ever logged in with an emailed code. */
function SetPasswordCard() {
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setBusy(true); setError(null);
    try { setSentTo((await emailPasswordLink()).sentTo); }
    catch (e) { setError(e instanceof Error ? e.message : "We couldn’t send the email. Please try again."); }
    finally { setBusy(false); }
  }
  return (
    <Card label="Password" labelId="st-password">
      <p className="st-lede">You log in with an emailed code. We can email you a link to add a password.</p>
      {error && <p className="st-err" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
      {sentTo && <p className="st-inline-note" role="status" style={{ margin: "0 0 16px" }}><CircleCheck aria-hidden />We’ve emailed a link to {sentTo}. It works for one hour.</p>}
      <button type="button" className="st-btn st-btn--lg" onClick={() => void send()} disabled={busy}>
        {busy ? "Sending…" : sentTo ? "Send another link" : "Set a password"}
      </button>
    </Card>
  );
}

function TwoStepCard({ status, onChanged }: { status: TwoFactorStatus | null; onChanged: (on: boolean) => void }) {
  const [dialog, setDialog] = useState<"enable" | "disable" | null>(null);
  const switchRef = useRef<HTMLButtonElement>(null);
  const enabled = !!status?.enabled;
  // The code is a second step, so there has to be a first one.
  const needsPassword = !!status && !enabled && !status.hasPassword && !status.google;
  return (
    <Card label="Two-step verification" labelId="st-2fa">
      <div className="st-switch-row">
        <button ref={switchRef} type="button" role="switch" className="st-switch" aria-checked={enabled} disabled={!status || needsPassword}
          aria-labelledby="st-2fa-label" aria-haspopup="dialog" onClick={() => setDialog(enabled ? "disable" : "enable")} />
        <span id="st-2fa-label">Email me a code when I log in</span>
      </div>
      <p className="st-lede" style={{ margin: 0 }}>
        {needsPassword
          ? "Set a password first. The code we email is a second step after it."
          : "A 6-digit code, on top of your password or Google. Changing this signs you out on your other devices."}
      </p>
      {status && dialog && (
        <TwoStepDialog mode={dialog} status={status}
          onClose={() => { setDialog(null); requestAnimationFrame(() => switchRef.current?.focus()); }}
          onChanged={(on) => { onChanged(on); window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT)); toast.success(on ? "Two-step verification is on." : "Two-step verification is off."); }} />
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
            <TextField label="6-digit code" only={/\d/} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={value}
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

/** iPhones signed in to the app. Hidden while the app's log-in is switched off. */
function IphoneCard() {
  const [devices, setDevices] = useState<AppSignIn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchAppSignIns()
      .then((r) => { if (live && r.enabled) setDevices(r.devices); })
      .catch((e) => { if (live) { setDevices([]); setError(e instanceof Error ? e.message : "Could not load your signed-in iPhones."); } });
    return () => { live = false; };
  }, []);
  if (!devices) return null;

  async function signOut(device: AppSignIn) {
    setBusy(device.id); setError(null);
    try {
      await signOutIphone(device.id);
      setDevices((list) => (list ?? []).filter((d) => d.id !== device.id));
      toast.success(`${device.name} is signed out.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t sign that iPhone out. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card label="iPhone app" labelId="st-iphone">
      <p className="st-lede">Changing your password or two-step verification signs out all your iPhones.</p>
      {error && <p className="st-err" role="alert">{error}</p>}
      {!error && devices.length === 0 && <p className="st-note">No iPhones are signed in.</p>}
      {devices.map((d) => (
        <div key={d.id} className="st-data-row">
          <span className="st-data-text">
            <span className="st-data-title"><Smartphone aria-hidden size={16} style={{ display: "inline", verticalAlign: "-3px", marginRight: 4 }} />{d.name}</span>
            <span className="st-note">Signed in {WHEN.format(new Date(d.signedInAt))} · last used {DAY.format(new Date(d.lastUsedAt))}</span>
          </span>
          <button type="button" className="st-btn st-btn--secondary" disabled={busy !== null} aria-label={`Sign out ${d.name}`} onClick={() => void signOut(d)}>
            {busy === d.id ? "Signing out…" : "Sign out"}
          </button>
        </div>
      ))}
    </Card>
  );
}

function YourDataCard() {
  const { consent, loading, saving, save } = useTrainingConsent();
  const [error, setError] = useState<string | null>(null);
  const granted = !!consent?.general.granted;
  async function update(next: boolean) {
    setError(null);
    if (!await save(next, "settings")) setError("Couldn’t save that change. Please try again.");
  }
  return (
    <Card label="Your data" labelId="st-data">
      <div className="st-data-row">
        <span className="st-data-text">
          <span id="st-improve-label" className="st-data-title">Help improve HelloMaal</span>
          <span id="st-improve-desc" className="st-note">
            Let HelloMaal use de-identified chats and usage, like which pages you visit, to make HelloMaal and HelloMaal AI better.
            Names, emails, account numbers and amounts are removed first, bank data is never used and your data is never sold.
            It’s off unless you turn it on, and you can turn it off at any time. <a href="/ai-transparency">How HelloMaal uses AI</a>
          </span>
        </span>
        <button type="button" role="switch" className="st-switch" aria-checked={granted} disabled={loading || saving || !consent}
          aria-labelledby="st-improve-label" aria-describedby="st-improve-desc" onClick={() => void update(!granted)} />
      </div>
      {!loading && !consent && <p className="st-err" role="alert">Couldn’t load this setting right now.</p>}
      {error && <p className="st-err" role="alert">{error}</p>}
      <div className="st-data-row">
        <span className="st-data-text">
          <span className="st-data-title">Request a copy of your data</span>
          <span className="st-note">Opens a message to our team.</span>
        </span>
        <button type="button" className="st-btn st-btn--secondary" aria-haspopup="dialog" onClick={() => openSupport({ topic: "data-request" })}>
          Request your data
        </button>
      </div>
    </Card>
  );
}

const EVENT_ICONS: Record<string, typeof LogIn> = {
  sign_in: LogIn, sign_out: LogOut, password_reset: KeyRound, password_changed: KeyRound, data_export: Download,
  two_factor_enabled: ShieldCheck, two_factor_disabled: ShieldCheck, bank_connection_added: Landmark, bank_connection_removed: Landmark, share_account_added: ChartLine, share_account_removed: ChartLine,
};
const DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });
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
      <p className="st-lede">If something here wasn’t you, change your password.</p>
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
      {days !== null && <p className="st-note" style={{ marginTop: 12 }}>Kept for {days} days, without your full IP address.</p>}
    </Card>
  );
}

function ResetCard() {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = phrase.trim().toUpperCase() === RESET_CONFIRMATION;

  async function confirmReset() {
    if (!confirmed || busy) return;
    setBusy(true); setError(null);
    try {
      await resetAllData(phrase);
      // Everything the pages had loaded is gone: reload into the set-up steps.
      try { sessionStorage.setItem(DATA_RESET_KEY, "1"); } catch { /* storage off */ }
      window.location.assign("/welcome");
      return;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your data could not be reset. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card label="Reset all your data" labelId="st-reset" className="st-card--danger">
      <p className="st-lede">Start again from scratch. This removes your financial data but keeps your login and membership. You can’t undo this.</p>
      <button type="button" className="st-btn st-btn--danger" onClick={() => { setPhrase(""); setError(null); setOpen(true); }}>
        <RotateCcw aria-hidden />Reset all data
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => { if (!busy) setOpen(o); }}
        title="Reset all your data?"
        description="This permanently removes your accounts, holdings, transactions, goals, budgets, chats, Vault files and Financial health answers. Your login, membership and security history stay, and you’ll set up HelloMaal again from the start. You can’t undo this."
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button type="submit" form="st-reset-form" className="st-btn st-btn--danger-solid" disabled={!confirmed || busy}>
              <RotateCcw aria-hidden />{busy ? "Resetting…" : "Reset all data"}
            </button>
          </>
        )}
      >
        <ul className="st-lose" style={{ marginTop: 0 }}>
          <li><CreditCard aria-hidden />Your membership continues as normal</li>
        </ul>
        <form id="st-reset-form" noValidate onSubmit={(e) => { e.preventDefault(); void confirmReset(); }}>
          <TextField label={`Type ${RESET_CONFIRMATION} to confirm`} value={phrase} onChange={setPhrase} autoComplete="off" error={error ?? undefined} />
        </form>
      </ConfirmDialog>
    </Card>
  );
}

function DeleteCard() {
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = phrase.trim().toUpperCase() === DELETE_CONFIRMATION;

  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    if (open && email === null) getSettingsProfile().then((p) => setEmail(p.email ?? "")).catch(() => setEmail(""));
  }, [open, email]);
  const [apple, setApple] = useState(false);
  useEffect(() => {
    if (open) getMembership().then((m) => setApple(m.managedBy === "apple")).catch(() => { /* the server still checks */ });
  }, [open]);

  async function confirmDelete() {
    if (!confirmed || busy) return;
    setBusy(true); setError(null);
    try {
      await deleteAccount(phrase, apple);
      // The session is gone now; the confirmation page names the address we emailed.
      try { if (email) sessionStorage.setItem("hm-deleted-email", email); } catch { /* storage off */ }
      window.location.assign("/account-deleted");
      return;
    } catch (e) {
      if (e instanceof ApiError && e.code === "app_store_membership") setApple(true);
      setError(e instanceof Error ? e.message : "Could not delete your account. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card label="Delete your account" labelId="st-delete" className="st-card--danger">
      <p className="st-lede">Deleting your account permanently removes your financial data from HelloMaal. You can’t undo this.</p>
      <button type="button" className="st-btn st-btn--danger" onClick={() => { setPhrase(""); setError(null); setOpen(true); }}>
        <Trash2 aria-hidden />Delete account
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => { if (!busy) setOpen(o); }}
        title="Delete your account?"
        description="This permanently deletes your HelloMaal account and everything in it, including linked accounts, goals, chats and Vault files. You can’t undo this."
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button type="submit" form="st-delete-form" className="st-btn st-btn--danger-solid" disabled={!confirmed || busy}>
              <Trash2 aria-hidden />{busy ? "Deleting…" : "Delete account"}
            </button>
          </>
        )}
      >
        <ul className="st-lose" style={{ marginTop: 0 }}>
          {apple
            ? <li><CreditCard aria-hidden /><span>Apple keeps charging you until you <a href={APPLE_SUBSCRIPTIONS_URL} style={{ textDecoration: "underline" }} target="_blank" rel="noopener noreferrer">cancel with Apple</a></span></li>
            : <li><CreditCard aria-hidden />Any membership is cancelled and you won’t be charged again</li>}
        </ul>
        <form id="st-delete-form" noValidate onSubmit={(e) => { e.preventDefault(); void confirmDelete(); }}>
          <TextField label={`Type ${DELETE_CONFIRMATION} to confirm`} value={phrase} onChange={setPhrase} autoComplete="off" error={error ?? undefined} />
        </form>
      </ConfirmDialog>
    </Card>
  );
}
