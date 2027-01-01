import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Award, Banknote, Car, ChartLine, ChevronLeft, ChevronRight, Gem, HandCoins, House, Landmark, Lock, PiggyBank, Plus,
  Search, Sprout, Umbrella, Upload, X, type LucideIcon,
} from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { INSTITUTIONS, resolveInstitution } from "@/lib/institutions";
import { internalPath } from "@/lib/app-url";
import { NumberField } from "@/components/maal/form/Field";
import { TextField, SelectField } from "@/components/maal/settings/ui";
import { getSettingsProfile } from "@/components/maal/settings/api";
import { Switch } from "@/components/maal/spending/ui";
import { aud } from "@/components/maal/home/format";
import { debtKind } from "../../../../../shared/debt-kind.mjs";
import { canBeOverdrawn } from "../../../../../shared/manual-account.mjs";
import { checkMoney, readMoney } from "../../../../../shared/typed-money.mjs";
import {
  ACCOUNT_DETAILS, ACCOUNTS_CHANGED_EVENT, BANK_TYPES, DEBT_TYPES, PROPERTY_TYPES, OPEN_ADD_ACCOUNT_EVENT, saveManual,
  type AccountDetail, type BankAccountType, type DebtType, type ManualKind, type Owner, type PropertyType,
} from "./api";
import { useHomeLoanNote } from "./homeLoanNote";
import { ConnectResult, ConnectStep } from "./ConnectBank";
import { readOutcome, useBankFeeds, type ConnectOutcome } from "./bankFeeds";
import { BrokerStep, BrokerWarning, SharesResult } from "./ShareAccounts";
import { readSharesOutcome, useShareAccounts, type Broker, type SharesOutcome } from "./shareAccounts";
import "./accounts.css";

/* ------------------------------------------------------------------
   Add account (Figma 145:4334 → 145:4978, mobile 583:207601 …).
   1 Add account: search, popular institutions, connect categories,
     "Add an account or asset manually".
   Banks: where a feed is open to this member (bankFeeds.ts) the bank
   path explains sharing and leaves for the bank; ?bankfeed= brings
   them back to a result step. Brokers work the same way through
   SnapTrade (shareAccounts.ts, ?shares=). For everyone else, and for
   super, "Connect" lands on an honest Coming soon step that offers
   the manual form instead (prefilled with the bank when one was picked).
   2 Add manually → 3–5 Bank account form → 6 toast.
   ------------------------------------------------------------------ */

const POPULAR = ["CommBank", "Westpac", "NAB", "ANZ", "Macquarie", "ING", "ubank", "Up"];

type Step =
  | { id: "add" }
  | { id: "soon"; what: "bank" | "super" | "investment"; institution?: string }
  | { id: "connect"; institution?: string }
  | { id: "result"; outcome: ConnectOutcome }
  | { id: "brokers"; search?: string }
  | { id: "broker-warning"; broker: Broker }
  | { id: "shares-result"; outcome: SharesOutcome }
  | { id: "manual" }
  | { id: "form"; kind: ManualKind; institution?: string };

const MANUAL_ROWS: { kind: ManualKind | "csv"; icon: LucideIcon; title: string; text: string }[] = [
  { kind: "bank", icon: Landmark, title: "Bank account", text: "Transaction, savings or credit card" },
  { kind: "csv", icon: Upload, title: "Import from a CSV file", text: "Bring in transactions exported from your bank or another app" },
  { kind: "property", icon: House, title: "Property", text: "Your home or an investment property" },
  { kind: "super", icon: PiggyBank, title: "Super", text: "A super fund you can’t connect yet" },
];

const MANUAL_TILES: { kind: ManualKind; icon: LucideIcon; label: string }[] = [
  { kind: "shares", icon: ChartLine, label: "Shares and ETFs" },
  { kind: "crypto", icon: Gem, label: "Crypto" },
  { kind: "vehicle", icon: Car, label: "Vehicles" },
  { kind: "insurance", icon: Umbrella, label: "Insurance" },
  { kind: "valuables", icon: Award, label: "Valuables" },
  { kind: "cash", icon: Banknote, label: "Cash" },
  { kind: "debt", icon: HandCoins, label: "Money you owe" },
  { kind: "other", icon: Plus, label: "Other" },
];

const FORM_COPY: Record<ManualKind, { title: string; name: string; amount: string; placeholder: string }> = {
  bank: { title: "Bank account", name: "Account name", amount: "Current balance", placeholder: "e.g. Everyday account" },
  property: { title: "Property", name: "Property name", amount: "Estimated value", placeholder: "e.g. Home" },
  super: { title: "Super", name: "Fund name", amount: "Current balance", placeholder: "e.g. AustralianSuper" },
  shares: { title: "Shares and ETFs", name: "Account or holding name", amount: "Current value", placeholder: "e.g. Share portfolio" },
  crypto: { title: "Crypto", name: "Wallet or exchange", amount: "Current value", placeholder: "e.g. Bitcoin wallet" },
  vehicle: { title: "Vehicles", name: "Vehicle", amount: "Estimated value", placeholder: "e.g. Family car" },
  insurance: { title: "Insurance", name: "Policy name", amount: "Cash value", placeholder: "e.g. Whole of life policy" },
  valuables: { title: "Valuables", name: "Item", amount: "Estimated value", placeholder: "e.g. Jewellery" },
  cash: { title: "Cash", name: "Name", amount: "Amount", placeholder: "e.g. Cash at home" },
  debt: { title: "Money you owe", name: "Debt name", amount: "Amount owing", placeholder: "e.g. Tax bill" },
  other: { title: "Other", name: "Name", amount: "Estimated value", placeholder: "e.g. Shares in a family business" },
};

const SOON_COPY = {
  bank: { title: "Bank connections are coming", text: "Add it by hand for now.", cta: "Add a bank account manually", kind: "bank" as ManualKind },
  super: { title: "Super connections are coming", text: "Add it by hand for now.", cta: "Add super manually", kind: "super" as ManualKind },
  investment: { title: "Broker connections are coming", text: "Add it by hand for now.", cta: "Add investments manually", kind: "shares" as ManualKind },
};

/** The Add account dialog. Mounted once in the app shell (AddAccountHost). */
export function AddAccountDialog({ open, onOpenChange, start = "add", outcome = null, sharesOutcome = null }: {
  open: boolean; onOpenChange: (o: boolean) => void; start?: "add" | "manual" | "brokers"; outcome?: ConnectOutcome | null; sharesOutcome?: SharesOutcome | null;
}) {
  const [step, setStep] = useState<Step>({ id: start });
  const feeds = useBankFeeds(open);
  const provider = feeds?.available ? feeds.provider : null;
  const shares = useShareAccounts(open);
  const brokers = shares?.available ? shares.brokers : [];
  const [history, setHistory] = useState<Step[]>([]);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { setStep(sharesOutcome ? { id: "shares-result", outcome: sharesOutcome } : outcome ? { id: "result", outcome } : { id: start }); setHistory([]); } }, [open, start, outcome, sharesOutcome]);

  const go = (next: Step) => { setHistory((h) => [...h, step]); setStep(next); };
  const back = () => setHistory((h) => { const prev = h[h.length - 1]; if (prev) setStep(prev); return h.slice(0, -1); });

  let title = "Add account";
  if (step.id === "manual") title = "Add manually";
  if (step.id === "soon") title = step.institution || (step.what === "bank" ? "Bank accounts" : step.what === "super" ? "Super" : "Investments");
  if (step.id === "connect") title = step.institution ? `Connect ${step.institution}` : "Connect your bank";
  if (step.id === "result") title = "Bank connection";
  if (step.id === "brokers") title = step.search === undefined ? "Connect your investments" : "Brokers and exchanges";
  if (step.id === "broker-warning") title = step.broker.name;
  if (step.id === "shares-result") title = "Broker connection";
  if (step.id === "form") title = FORM_COPY[step.kind].title;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ac-scrim" />
        <DialogPrimitive.Content className="mh ac-dialog" aria-describedby={undefined} tabIndex={-1} ref={contentRef} onOpenAutoFocus={(e) => { e.preventDefault(); contentRef.current?.focus(); }}>
          <span className="ac-grabber" aria-hidden />
          <div className="ac-dhead">
            {history.length > 0 && (
              <button type="button" className="ac-iconbtn" onClick={back} aria-label="Back"><ChevronLeft aria-hidden /></button>
            )}
            <DialogPrimitive.Title className="ac-dtitle">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ac-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          <div className="ac-dbody">
            {step.id === "add" && <AddStep go={go} canConnectBank={!!provider} brokers={brokers} />}
            {step.id === "connect" && provider && (
              <ConnectStep provider={provider} institution={step.institution} onManual={() => go({ id: "form", kind: "bank", institution: step.institution })} />
            )}
            {step.id === "result" && (
              <ConnectResult outcome={step.outcome} onRetry={() => go(provider ? { id: "connect" } : { id: "add" })}
                onManual={() => go({ id: "form", kind: "bank" })} onDone={() => onOpenChange(false)} />
            )}
            {step.id === "brokers" && brokers.length > 0 && (
              <BrokerStep key={step.search ?? "start"} brokers={brokers} search={step.search} onSearch={() => go({ id: "brokers", search: "" })}
                onWarn={(broker) => go({ id: "broker-warning", broker })} onManual={() => go({ id: "form", kind: "shares" })} />
            )}
            {step.id === "broker-warning" && <BrokerWarning broker={step.broker} onManual={() => go({ id: "form", kind: "shares" })} />}
            {step.id === "shares-result" && (
              <SharesResult outcome={step.outcome} onRetry={() => go({ id: brokers.length ? "brokers" : "add" })}
                onManual={() => go({ id: "form", kind: "shares" })} onDone={() => onOpenChange(false)} />
            )}
            {step.id === "soon" && <SoonStep step={step} go={go} />}
            {step.id === "manual" && <ManualStep go={go} close={() => onOpenChange(false)} />}
            {step.id === "form" && (
              <ManualForm key={`${step.kind}-${step.institution ?? ""}`} kind={step.kind} institution={step.institution} onSaved={() => onOpenChange(false)} />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function AddStep({ go, canConnectBank, brokers }: { go: (s: Step) => void; canConnectBank: boolean; brokers: Broker[] }) {
  const pick = (what: "bank" | "super" | "investment", institution?: string) => {
    if (what === "bank" && canConnectBank) return go({ id: "connect", institution });
    // A broker picked by name that can't be connected yet still gets its own "coming" step.
    if (what === "investment" && brokers.some((b) => !institution || b.name === institution)) {
      return go({ id: "brokers", search: brokers.some((b) => b.name === institution && !b.featured) ? institution : undefined });
    }
    return go({ id: "soon", what, institution });
  };
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const more = brokers.filter((b) => !resolveInstitution(b.name)).map((b) => ({ slug: b.id, name: b.name, category: "investment" as const }));
    return [...more, ...Object.values(INSTITUTIONS)].filter((i) => i.name.toLowerCase().includes(q)).slice(0, 8);
  }, [query, brokers]);
  return (
    <>
      <p className="ac-trust"><Lock aria-hidden />Read-only. HelloMaal can’t move your money.</p>
      <label className="ac-search">
        <Search aria-hidden />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search banks, super funds and brokers"
          aria-label="Search banks, super funds and brokers" />
      </label>
      {query.trim() ? (
        <div className="ac-results" role="list" aria-label="Search results">
          {matches.map((i) => (
            <button key={i.slug} type="button" role="listitem" className="ac-option" onClick={() => pick(i.category, i.name)}>
              <InstitutionLogo name={i.name} size={36} />
              <span className="ac-option-title">{i.name}</span>
              <ChevronRight aria-hidden />
            </button>
          ))}
          {!matches.length && <p className="ac-note">No matches. You can still add it by hand.</p>}
          <button type="button" className="ac-option" onClick={() => go({ id: "manual" })}>
            <span className="ac-lead-icon"><Plus aria-hidden /></span>
            <span className="ac-option-title">Add an account or asset manually</span>
            <ChevronRight aria-hidden />
          </button>
        </div>
      ) : (
        <>
          <p className="ac-section-label" id="ac-popular">Popular institutions</p>
          <div className="ac-popular" role="list" aria-labelledby="ac-popular">
            {POPULAR.map((name) => (
              <button key={name} type="button" role="listitem" className="ac-bank-tile" aria-label={name}
                onClick={() => pick("bank", name)}>
                <InstitutionLogo name={name} size={40} />
              </button>
            ))}
          </div>
          <hr className="ac-divider" />
          <p className="ac-section-label">Categories</p>
          <div className="ac-options">
            <button type="button" className="ac-option" onClick={() => pick("bank")}>
              <span className="ac-logo-stack" aria-hidden>
                {POPULAR.slice(0, 3).map((n) => <span key={n}><InstitutionLogo name={n} size={36} /></span>)}
              </span>
              <span className="ac-option-title">Connect bank accounts and credit cards</span>
              <ChevronRight aria-hidden />
            </button>
            <button type="button" className="ac-option" onClick={() => pick("super")}>
              <span className="ac-lead"><span className="ac-lead-icon"><Sprout aria-hidden /></span></span>
              <span className="ac-option-title">Connect your super</span>
              {canConnectBank && <span className="ac-soon-badge">Soon</span>}
              <ChevronRight aria-hidden />
            </button>
            <button type="button" className="ac-option" onClick={() => pick("investment")}>
              <span className="ac-lead"><span className="ac-lead-icon"><ChartLine aria-hidden /></span></span>
              <span className="ac-option-title">Connect investment accounts</span>
              {canConnectBank && !brokers.length && <span className="ac-soon-badge">Soon</span>}
              <ChevronRight aria-hidden />
            </button>
            <button type="button" className="ac-option" onClick={() => go({ id: "manual" })}>
              <span className="ac-lead"><span className="ac-lead-icon"><Plus aria-hidden /></span></span>
              <span className="ac-option-title">Add an account or asset manually</span>
              <ChevronRight aria-hidden />
            </button>
          </div>
        </>
      )}
      <p className="ac-foot">
        {canConnectBank ? "Bank connections go through an accredited data recipient." : "Bank connections are coming, through an accredited data recipient."}
      </p>
    </>
  );
}

function SoonStep({ step, go }: { step: Extract<Step, { id: "soon" }>; go: (s: Step) => void }) {
  const c = SOON_COPY[step.what];
  return (
    <div className="ac-soon">
      {step.institution
        ? <InstitutionLogo name={step.institution} size={48} />
        : <span className="ac-lead-icon ac-lead-icon--lg">{step.what === "super" ? <Sprout aria-hidden /> : step.what === "investment" ? <ChartLine aria-hidden /> : <Landmark aria-hidden />}</span>}
      <h3 className="ac-soon-title">{c.title}</h3>
      <p className="ac-soon-text">{c.text}</p>
      <button type="button" className="ac-btn ac-btn--block" onClick={() => go({ id: "form", kind: c.kind, institution: step.institution })}>
        {step.institution ? `Add ${step.institution} manually` : c.cta}
      </button>
      <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => go({ id: "manual" })}>See everything you can add</button>
    </div>
  );
}

function ManualStep({ go, close }: { go: (s: Step) => void; close: () => void }) {
  const router = useRouter();
  return (
    <div className="ac-options">
      {MANUAL_ROWS.map((r) => (
        <button key={r.kind} type="button" className="ac-option ac-option--two"
          onClick={() => {
            if (r.kind === "csv") { close(); router.history.push("/app/transactions?import=statement"); return; }
            go({ id: "form", kind: r.kind });
          }}>
          <span className="ac-tile" aria-hidden><r.icon /></span>
          <span className="ac-option-text"><span className="ac-option-title">{r.title}</span><span className="ac-option-sub">{r.text}</span></span>
          <ChevronRight aria-hidden />
        </button>
      ))}
      <div className="ac-grid">
        {MANUAL_TILES.map((t) => (
          <button key={t.kind} type="button" className="ac-grid-tile" onClick={() => go({ id: "form", kind: t.kind })}>
            <span className="ac-tile" aria-hidden><t.icon /></span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

let profileCache: { me: string; partner: string | null } | null = null;
function useOwnerNames() {
  const [names, setNames] = useState(profileCache);
  useEffect(() => {
    if (profileCache) return;
    let live = true;
    getSettingsProfile().then((p) => {
      profileCache = { me: (p.display_name || "").split(" ")[0] || "You", partner: p.partner?.name ? p.partner.name.split(" ")[0] : null };
      if (live) setNames(profileCache);
    }).catch(() => { if (live) setNames({ me: "You", partner: null }); });
    return () => { live = false; };
  }, []);
  return names ?? { me: "You", partner: null };
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ManualForm({ kind, institution, onSaved }: { kind: ManualKind; institution?: string; onSaved: () => void }) {
  const copy = FORM_COPY[kind];
  const names = useOwnerNames();
  const [accountType, setAccountType] = useState<BankAccountType>("transaction");
  const [propertyType, setPropertyType] = useState<PropertyType>("ppor");
  const [debtType, setDebtType] = useState<DebtType>("other");
  const [owner, setOwner] = useState<Owner>("me");
  const [detail, setDetail] = useState<AccountDetail>("");
  const [name, setName] = useState(!institution ? "" : kind === "super" ? institution : `${institution} account`);
  const [amount, setAmount] = useState("");
  const [address, setAddress] = useState("");
  const [homeLoan, setHomeLoan] = useState("");
  const [startDate, setStartDate] = useState(todayIso());
  const [include, setInclude] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isCard = kind === "bank" && accountType === "credit_card";
  const total = checkMoney(amount, { required: false, allowNegative: true });
  // A property counts for what is left after its loan.
  const loan = checkMoney(kind === "property" ? homeLoan : "", { required: false });
  const left = total.error || loan.error ? null : (total.value ?? 0) - (loan.value ?? 0);
  const hasCents = left !== null && [amount, homeLoan].some((v) => !Number.isInteger(readMoney(v) ?? 0));
  const amountLabel = isCard ? "Amount owing" : copy.amount;
  const loanNote = useHomeLoanNote(!include ? null : kind === "property" ? "property" : kind === "debt" && debtKind({ kind: debtType, label: name }) === "mortgage" ? "debt" : null);
  const nameRef = useRef<HTMLDivElement>(null);
  useEffect(() => { nameRef.current?.querySelector("input")?.focus(); }, []);

  const owners: { value: string; label: string }[] = [
    { value: "me", label: names.me },
    ...(names.partner ? [{ value: "partner", label: names.partner }] : []),
    { value: "shared", label: "Shared account" },
  ];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setErr("Add a name for this account."); return; }
    if (startDate > todayIso()) { setErr("The start date can’t be in the future."); return; }
    setBusy(true);
    setErr(null);
    const input = { kind, accountType, propertyType, address, homeLoan, debtType, owner, detail, name, amount, startDate, includeInNetWorth: include, institution };
    try {
      const saved = await saveManual(input, amountLabel);
      toast.success("Account added", {
        description: include ? `${saved} is now in your net worth.` : `${saved} is saved and hidden from your net worth.`,
      });
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      onSaved();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "We couldn’t save that. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="ac-form" onSubmit={submit} noValidate>
      <p className="ac-prompt">Complete your details</p>
      {kind === "bank" && (
        <SelectField label="Account type" value={accountType} onChange={(v) => setAccountType((v || "transaction") as BankAccountType)}
          options={BANK_TYPES} placeholder="Choose a type" />
      )}
      {kind === "property" && (
        <SelectField label="Type" value={propertyType} onChange={(v) => setPropertyType((v || "ppor") as PropertyType)}
          options={PROPERTY_TYPES} placeholder="Choose a type" />
      )}
      {kind === "debt" && (
        <SelectField label="Type" value={debtType} onChange={(v) => setDebtType((v || "other") as DebtType)}
          options={DEBT_TYPES} placeholder="Choose a type" />
      )}
      {kind === "bank" && (
        <SelectField label="Account owner" value={owner} onChange={(v) => setOwner((v || "me") as Owner)} options={owners} placeholder="Choose an owner"
          leading={<span className={`ac-owner-dot ac-owner-dot--${owner}`} aria-hidden />} />
      )}
      <div ref={nameRef}>
        <TextField label={copy.name} value={name} onChange={setName} placeholder={copy.placeholder} maxLength={60} />
      </div>
      {kind === "bank" && !isCard && (
        <SelectField label="Account detail" value={detail} onChange={(v) => setDetail(v as AccountDetail)}
          options={ACCOUNT_DETAILS.filter((d) => d.value)} placeholder="None" />
      )}
      {/* An overdrawn account needs a minus sign, which the iPhone number pad doesn't have. */}
      <NumberField label={amountLabel} dollars="A$" negative={canBeOverdrawn(kind, accountType)} value={amount} onChange={setAmount}
        hint={kind === "debt" ? loanNote : undefined} />
      {kind === "property" && (
        <>
          <NumberField label="Home loan owing (optional)" dollars="A$" value={homeLoan} onChange={setHomeLoan} hint={loanNote} />
          <TextField label="Address (optional)" value={address} onChange={setAddress} maxLength={120} autoComplete="off" />
        </>
      )}
      <TextField label="Start date" type="date" value={startDate} onChange={setStartDate} />
      <div className="ac-total">
        <div className="ac-total-row"><span>{loan.value ? "Value less loan" : "Total amount"}</span><span className="mh-amount">{left === null ? "—" : aud(left)}</span></div>
        {hasCents && <p className="ac-total-note">Balances are saved to the nearest dollar.</p>}
        {(total.value || name.trim()) && (
          <div className="ac-total-switch">
            <span><span className="ac-switch-title">Show in net worth</span><span className="ac-switch-sub">Include this balance in your net worth</span></span>
            <Switch checked={include} onChange={setInclude} label="Show in net worth" />
          </div>
        )}
      </div>
      {err && <p className="st-err" role="alert">{err}</p>}
      <div className="ac-form-foot">
        <button type="submit" className="ac-btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}

/**
 * Mounted once in the app shell. Opens the dialog for openAddAccount() and
 * for any click on a link to /app/accounts/connect (the + button, Add account
 * buttons, locked states), so every existing link opens it in place.
 */
export function AddAccountHost(): ReactNode {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<"add" | "manual" | "brokers">("add");
  const [outcome, setOutcome] = useState<ConnectOutcome | null>(null);
  const [sharesOutcome, setSharesOutcome] = useState<SharesOutcome | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const onConnectRoute = location.pathname === "/app/accounts/connect";

  useEffect(() => {
    const onOpen = (e: Event) => {
      const s = (e as CustomEvent<{ start?: "add" | "manual" | "brokers" }>).detail?.start;
      setStart(s ?? "add");
      setOutcome(null);
      setSharesOutcome(null);
      setOpen(true);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || internalPath(url.pathname) !== "/app/accounts/connect") return;
      e.preventDefault();
      e.stopPropagation();
      setStart(url.searchParams.get("start") === "manual" ? "manual" : "add");
      setOutcome(null);
      setSharesOutcome(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_ADD_ACCOUNT_EVENT, onOpen);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener(OPEN_ADD_ACCOUNT_EVENT, onOpen);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  // Direct visits to /app/accounts/connect open the dialog over Accounts.
  useEffect(() => {
    if (!onConnectRoute) return;
    const params = new URLSearchParams(location.searchStr ?? "");
    setStart(params.get("start") === "manual" ? "manual" : "add");
    setOutcome(readOutcome(params.get("bankfeed")));
    setSharesOutcome(readSharesOutcome(params.get("shares")));
    setOpen(true);
  }, [onConnectRoute, location.searchStr]);

  const change = (o: boolean) => {
    setOpen(o);
    if (!o && onConnectRoute) navigate({ to: "/app", search: { tab: "accounts" }, replace: true });
  };

  return <AddAccountDialog open={open} onOpenChange={change} start={start} outcome={outcome} sharesOutcome={sharesOutcome} />;
}
