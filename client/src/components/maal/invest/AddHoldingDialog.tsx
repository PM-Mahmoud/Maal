import { useEffect, useId, useState, type FormEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, Search, X } from "lucide-react";
import { addHolding, searchSymbols, type Holding, type SymbolResult } from "./api";
import { HoldingLogo } from "./HoldingLogo";
import { displaySymbol } from "./format";

const KIND_LABELS: Record<Holding["kind"], string> = {
  stock: "Shares", etf: "ETF", managed_fund: "Managed fund", crypto: "Crypto", other: "Other",
};
const NEW_ACCOUNT = "__new__";

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Add a holding manually (HEL-145). Step 1: search a ticker (ASX first).
 * Step 2: units, price paid per unit (AUD), purchase date, account and type.
 * Saved to the member's own records only; it counts in net worth.
 */
export function AddHoldingDialog({ open, onClose, onSaved, accounts }: {
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  accounts: string[];
}) {
  const ids = useId();
  const [step, setStep] = useState<"search" | "form">("search");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SymbolResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<SymbolResult | null>(null);
  const [unitsVal, setUnits] = useState("");
  const [cost, setCost] = useState("");
  const [date, setDate] = useState("");
  const [account, setAccount] = useState("");
  const [newAccount, setNewAccount] = useState("");
  const [kind, setKind] = useState<Holding["kind"]>("stock");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep("search"); setQ(""); setResults([]); setPicked(null); setUnits(""); setCost(""); setDate("");
    setAccount(accounts[0] || NEW_ACCOUNT); setNewAccount(accounts.length ? "" : "Manual holdings");
    setErrors({}); setFormError(""); setSaving(false);
  }, [open, accounts]);

  useEffect(() => {
    const term = q.trim();
    if (!term) { setResults([]); return; }
    const ctrl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      searchSymbols(term, ctrl.signal)
        .then((r) => { setResults(r); setSearching(false); })
        .catch((e) => { if (e.name !== "AbortError") { setResults([]); setSearching(false); } });
    }, 220);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  function pick(r: SymbolResult) {
    setPicked(r);
    setKind(r.kind || "stock");
    setStep("form");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!picked || saving) return;
    const errs: Record<string, string> = {};
    const u = Number(unitsVal);
    if (!(u > 0)) errs.units = "Enter how many units you hold.";
    const c = cost.trim() === "" ? null : Number(cost);
    if (c !== null && !(c >= 0)) errs.unit_cost = "Enter the price you paid per unit in AUD.";
    if (date && date > todayIso()) errs.purchase_date = "The purchase date cannot be in the future.";
    const acct = account === NEW_ACCOUNT ? newAccount.trim() : account;
    if (!acct) errs.account_name = "Name the account this holding sits in.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    setFormError("");
    try {
      await addHolding({
        symbol: picked.symbol, name: picked.name, kind, exchange: picked.exchange || undefined,
        units: u, unit_cost: c, purchase_date: date || null, account_name: acct,
      });
      onSaved(`${displaySymbol(picked.symbol)} was added to ${acct}.`);
    } catch (err) {
      const e2 = err as Error & { fields?: Record<string, string> };
      if (e2.fields) setErrors(e2.fields);
      setFormError(e2.message);
      setSaving(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="iv-scrim" />
        <DialogPrimitive.Content className="mh-shell iv-dialog" aria-describedby={`${ids}-desc`}>
          <header className="iv-dialog-head">
            {step === "form" && (
              <button type="button" className="iv-icon-btn" onClick={() => setStep("search")} aria-label="Back to search"><ChevronLeft aria-hidden /></button>
            )}
            <DialogPrimitive.Title className="iv-dialog-title">Add holding</DialogPrimitive.Title>
            <DialogPrimitive.Close className="iv-icon-btn iv-dialog-x" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <p id={`${ids}-desc`} className="sr-only">Search for a listing, then enter how many units you hold.</p>

          {step === "search" ? (
            <div className="iv-dialog-body">
              <label className="iv-search iv-search--lg">
                <Search aria-hidden />
                <span className="sr-only">Search by ticker or name</span>
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ASX, US shares or crypto, e.g. VAS" />
              </label>
              <ul className="iv-results" aria-live="polite" aria-busy={searching}>
                {results.map((r) => (
                  <li key={r.symbol}>
                    <button type="button" onClick={() => pick(r)}>
                      <HoldingLogo symbol={r.symbol} kind={r.kind} size={30} />
                      <span className="iv-res-main"><b>{displaySymbol(r.symbol)}</b><span className="mh-muted">{r.name}</span></span>
                      <span className="iv-res-ex">{r.exchange}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {q.trim() && !searching && !results.length && <p className="mh-empty">No listings match “{q.trim()}”.</p>}
              {!q.trim() && <p className="iv-hint">Search by ticker or company name, for example VAS or Commonwealth Bank.</p>}
            </div>
          ) : picked && (
            <form className="iv-dialog-body" onSubmit={submit} noValidate>
              <div className="iv-picked">
                <HoldingLogo symbol={picked.symbol} kind={kind} size={36} />
                <span className="iv-res-main"><b>{displaySymbol(picked.symbol)}</b><span className="mh-muted">{picked.name}</span></span>
                <span className="iv-res-ex">{picked.exchange}</span>
              </div>
              <Field id={`${ids}-units`} label="Units" error={errors.units}>
                <input id={`${ids}-units`} inputMode="decimal" value={unitsVal} onChange={(e) => setUnits(e.target.value)} placeholder="e.g. 25" autoFocus />
              </Field>
              <div className="iv-field-pair">
                <Field id={`${ids}-cost`} label="Price paid per unit (AUD)" error={errors.unit_cost}>
                  <input id={`${ids}-cost`} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="e.g. 98.40" />
                </Field>
                <Field id={`${ids}-date`} label="Purchase date" error={errors.purchase_date}>
                  <input id={`${ids}-date`} type="date" lang="en-AU" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
                </Field>
              </div>
              <Field id={`${ids}-acct`} label="Account" error={errors.account_name}>
                <select id={`${ids}-acct`} value={account} onChange={(e) => setAccount(e.target.value)}>
                  {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
                  <option value={NEW_ACCOUNT}>New account…</option>
                </select>
              </Field>
              {account === NEW_ACCOUNT && (
                <Field id={`${ids}-new`} label="Account name">
                  <input id={`${ids}-new`} value={newAccount} onChange={(e) => setNewAccount(e.target.value)} placeholder="e.g. My brokerage account" maxLength={80} />
                </Field>
              )}
              <Field id={`${ids}-kind`} label="Type">
                <select id={`${ids}-kind`} value={kind} onChange={(e) => setKind(e.target.value as Holding["kind"])}>
                  {(Object.keys(KIND_LABELS) as Holding["kind"][]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
                </select>
              </Field>
              <p className="iv-hint">Where no live AUD price is available, HelloMaal values the holding at the price you paid.</p>
              {formError && <p className="iv-error" role="alert">{formError}</p>}
              <div className="iv-dialog-foot">
                <button type="button" className="mh-btn-outline" onClick={onClose}>Cancel</button>
                <button type="submit" className="mh-btn-ink" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
              </div>
            </form>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="iv-field" data-error={error ? "true" : undefined}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error && <p className="iv-field-err" role="alert">{error}</p>}
    </div>
  );
}
