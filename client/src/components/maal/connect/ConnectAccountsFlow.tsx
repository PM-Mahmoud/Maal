import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownRight, ArrowUpRight, Banknote, Building2, Car, ChevronDown, ChevronLeft, FileUp,
  Gem, Home, Landmark, X,
} from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { saveManual, type BankAccountType, type LinkedAccountSummary, type ManualKind } from "./api";
import { canBeOverdrawn } from "../../../../../shared/manual-account.mjs";
import { checkMoney } from "../../../../../shared/typed-money.mjs";
import "../../../v2-landing.css"; // Lora + Inter font import (styles there are scoped to .v2)
import "./connect-accounts.css";

/* ------------------------------------------------------------------
   ConnectAccountsFlow — "Add account", for both entry points:
     mode="onboarding"  /welcome: dark intro → manual account dialogs
     mode="app"         in-app "Add account"
   Bank connections are not available yet, so the page says so and sends
   people to the manual account flow (and statement import).
   ------------------------------------------------------------------ */

export interface ConnectResult {
  source: "manual";
  linked: LinkedAccountSummary[];
  /** Accounts added. */
  count: number;
}

export interface ConnectAccountsFlowProps {
  mode: "onboarding" | "app";
  /** Continue after a manual account is saved. */
  onDone: (result: ConnectResult) => void;
  /** Onboarding: the top-left Back button. */
  onBack?: () => void;
  /** Onboarding: the top-right Skip button. */
  onSkip?: () => void;
  /** App mode: the dialog was closed without finishing. */
  onClose?: () => void;
  /** Onboarding: render the Back / Maal / Skip bar and footer (default true).
   *  Pass false when the host page already renders its own chrome. */
  chrome?: boolean;
  /** App mode: open straight on the manual-account picker. */
  initialStep?: "intro" | "manual";
}

type Step = "intro" | "manual" | "manual-form";

const MANUAL_TILES: { kind: ManualKind; label: string; icon: ReactNode }[] = [
  { kind: "bank", label: "Bank account", icon: <Landmark className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "cash", label: "Cash", icon: <Banknote className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "super", label: "Super", icon: <Building2 className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "property", label: "Property", icon: <Home className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "vehicle", label: "Vehicles", icon: <Car className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "valuables", label: "Valuables", icon: <Gem className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "debt", label: "Unpaid debt", icon: <ArrowDownRight className="size-[18px]" strokeWidth={1.5} /> },
  { kind: "other", label: "Other", icon: <ArrowUpRight className="size-[18px]" strokeWidth={1.5} /> },
];

const MANUAL_HEADINGS: Record<ManualKind, { label: string; name: string; amount: string; placeholder: string }> = {
  bank: { label: "Bank accounts", name: "Account name", amount: "Current balance", placeholder: "e.g. Everyday account" },
  cash: { label: "Cash", name: "Name", amount: "Amount", placeholder: "e.g. Cash at home" },
  super: { label: "Super", name: "Fund name", amount: "Current balance", placeholder: "e.g. AustralianSuper" },
  property: { label: "Property", name: "Property name", amount: "Estimated value", placeholder: "e.g. Home" },
  vehicle: { label: "Vehicles", name: "Vehicle", amount: "Estimated value", placeholder: "e.g. Family car" },
  valuables: { label: "Valuables", name: "Item", amount: "Estimated value", placeholder: "e.g. Jewellery" },
  debt: { label: "Unpaid debt", name: "Debt name", amount: "Amount owing", placeholder: "e.g. Tax bill" },
  other: { label: "Other assets", name: "Name", amount: "Estimated value", placeholder: "e.g. Shares in a family business" },
};

const aud = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2 });
/* ---------------- Small building blocks ---------------- */

function Dialog({
  label, onBack, onClose, children, short, centred, labelledBy,
}: {
  label: string; onBack?: () => void; onClose: () => void; children: ReactNode; short?: boolean; centred?: boolean; labelledBy?: string;
}) {
  // Escape closes; background scroll is locked while open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="cx-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`cx-dialog${short ? " is-short" : ""}${centred ? " is-centred" : ""}`} role="dialog" aria-modal="true" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy}>
        {label ? (
          <div className="cx-dhead">
            {onBack && (
              <button type="button" className="cx-icon-btn" onClick={onBack} aria-label="Back">
                <ChevronLeft className="size-5" strokeWidth={1.5} />
              </button>
            )}
            <span className="cx-dlabel" style={onBack ? undefined : { paddingLeft: 6 }}>{label}</span>
            <button type="button" className="cx-icon-btn cx-close" onClick={onClose} aria-label="Close">
              <X className="size-5" strokeWidth={1.5} />
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/* ---------------- The flow ---------------- */

const COMING_SOON = "Read-only Open Banking is coming soon";
const COMING_SOON_SUB = "Connect manually for now.";

export function ConnectAccountsFlow({
  mode, onDone, onBack, onSkip, onClose, chrome = true, initialStep,
}: ConnectAccountsFlowProps) {
  const isApp = mode === "app";
  const openedOnManual = isApp && initialStep === "manual";
  const [step, setStep] = useState<Step>(openedOnManual ? "manual" : "intro");
  const [manualKind, setManualKind] = useState<ManualKind>("bank");

  const closeDialog = () => {
    if (openedOnManual) onClose?.();
    else setStep("intro");
  };

  const intro = (
    <div className="cx-intro-col">
      <h1 className="cx-h1">{COMING_SOON}</h1>
      <p className="cx-sub">{COMING_SOON_SUB} You can also upload a bank statement (.csv).</p>
      <button type="button" className="cx-btn cx-btn-light cx-btn-block cx-intro-cta" onClick={() => setStep("manual")}>
        Add an account manually
      </button>
      <p className="cx-intro-note">HelloMaal can never move your money.</p>
    </div>
  );

  const manualGrid = (
    <Dialog label="Add account" onBack={openedOnManual ? undefined : () => setStep("intro")} onClose={closeDialog}>
      <div className="cx-dbody">
        <p className="cx-sub" style={{ marginBottom: 16 }}>{COMING_SOON}. {COMING_SOON_SUB}</p>
        <div className="cx-manual-grid">
          <a className="cx-mtile is-wide" href="/app/transactions?import=statement" style={{ textDecoration: "none" }}>
            <span className="cx-micon"><FileUp className="size-[18px]" strokeWidth={1.5} /></span>
            <span className="cx-mtile-title">Upload a bank statement (.csv)</span>
          </a>
          {MANUAL_TILES.map((t) => (
            <button key={t.kind} type="button" className="cx-mtile" onClick={() => { setManualKind(t.kind); setStep("manual-form"); }} aria-label={t.label}>
              <span className="cx-micon" aria-hidden="true">{t.icon}</span>
              <span className="cx-mtile-title">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );

  const manualForm = (
    <ManualForm
      kind={manualKind}
      onBack={() => setStep("manual")}
      onClose={closeDialog}
      onSaved={(name) => {
        onDone({
          source: "manual",
          linked: [{ id: `manual-${Date.now()}`, institution_name: name, institution_type: "Manual" }],
          count: 1,
        });
      }}
    />
  );

  const dialog = step === "manual" ? manualGrid : step === "manual-form" ? manualForm : null;

  /* --- in-app --- */
  if (isApp) {
    return (
      <div className="cx">
        {!openedOnManual && (
          <div className="cx-done" style={{ margin: "48px auto", maxWidth: 520, textAlign: "center" }}>
            <h1 className="cx-h1">{COMING_SOON}</h1>
            <p className="cx-sub">{COMING_SOON_SUB} You can also upload a bank statement (.csv).</p>
            <div className="cx-done-actions">
              <button type="button" className="cx-btn cx-btn-ink cx-btn-block" onClick={() => setStep("manual")}>Add an account manually</button>
            </div>
          </div>
        )}
        {dialog}
      </div>
    );
  }

  /* --- onboarding: full page + dialogs --- */
  return (
    <div className="cx cx-page is-dark cx-intro">
      {chrome && (
        <header className="cx-top">
          {onBack ? <button type="button" className="cx-chip-btn" onClick={onBack}>Back</button> : <span className="cx-spacer" />}
          <span className="cx-logo"><MaalLogo height={26} /></span>
          {onSkip ? <button type="button" className="cx-chip-btn" onClick={onSkip}>Skip</button> : <span className="cx-spacer" />}
        </header>
      )}
      <main className="cx-main">{intro}</main>
      {chrome && (
        <footer>
          <p className="cx-foot"><a href="/security" target="_blank" rel="noreferrer">How HelloMaal keeps your data safe</a></p>
          <div className="cx-disclaimer"><Disclaimer variant="inline" /></div>
        </footer>
      )}
      {dialog}
    </div>
  );
}

/* ---------------- Manual account form ---------------- */

function ManualForm({
  kind, onBack, onClose, onSaved,
}: {
  kind: ManualKind; onBack: () => void; onClose: () => void; onSaved: (name: string, kind: ManualKind) => void;
}) {
  const copy = MANUAL_HEADINGS[kind];
  const [accountType, setAccountType] = useState<BankAccountType>("transaction");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [startDate, setStartDate] = useState("");
  const [includeInNetWorth, setIncludeInNetWorth] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isLiability = kind === "debt" || (kind === "bank" && accountType === "credit_card");
  const total = checkMoney(amount, { required: false, allowNegative: true });
  const amountLabel = isLiability ? "Amount owing" : copy.amount;
  const label = kind === "bank" && accountType === "credit_card" ? "Credit cards" : copy.label;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const input = { kind, accountType, name, amount, startDate, includeInNetWorth };
      onSaved(await saveManual(input, amountLabel), isLiability ? "debt" : kind);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "We couldn’t save that. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog label={label} onBack={onBack} onClose={onClose}>
      <form className="cx-dbody" onSubmit={submit}>
        <p className="cx-prompt">Complete your information</p>
        <div className="cx-form">
          {kind === "bank" && (
            <label className="cx-field">
              <span className="cx-field-label">Account type</span>
              <select value={accountType} onChange={(e) => setAccountType(e.target.value as BankAccountType)}>
                <option value="transaction">Everyday</option>
                <option value="savings">Savings</option>
                <option value="credit_card">Credit card</option>
              </select>
              <ChevronDown className="cx-field-chev size-5" strokeWidth={1.5} />
            </label>
          )}
          <label className="cx-field">
            <span className="cx-field-label">{copy.name}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={copy.placeholder} maxLength={120} required autoFocus />
          </label>
          <label className="cx-field">
            <span className="cx-field-label">{amountLabel}</span>
            <span className="cx-money">
              <span>$</span>
              <input className="mh-amount" inputMode={canBeOverdrawn(kind, accountType) ? "text" : "decimal"} autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label={amountLabel} />
            </span>
          </label>
          <label className="cx-field">
            <span className="cx-field-label">Start date (optional)</span>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <div className="cx-summary">
            <div className="cx-summary-top">
              <span>Total amount</span>
              <span className="cx-summary-total mh-amount">{total.error ? "—" : aud(total.value ?? 0)}</span>
            </div>
            <div className="cx-summary-foot">
              <label className="cx-check cx-net-worth-check">
                <input type="checkbox" checked={includeInNetWorth} onChange={(e) => setIncludeInNetWorth(e.target.checked)} />
                Show in net worth
              </label>
            </div>
          </div>
        </div>
        {err && <p className="cx-error" role="alert" style={{ marginTop: 12 }}>{err}</p>}
        <div className="cx-form-actions" style={{ marginTop: 24 }}>
          <button type="submit" className="cx-btn cx-btn-ink" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export default ConnectAccountsFlow;
