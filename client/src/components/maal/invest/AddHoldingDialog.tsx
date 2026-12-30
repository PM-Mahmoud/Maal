import { useEffect, useState, type FormEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { NumberField } from "@/components/maal/form/Field";
import { SelectField, TextField } from "@/components/maal/settings/ui";
import { addHolding, searchSymbols, updateHolding, type Holding, type SymbolResult } from "./api";
import { displaySymbol } from "./format";
import { AssetLogo } from "@/components/maal/AssetLogo";
import "@/components/maal/accounts/accounts.css";

const KIND_LABELS: Record<Holding["kind"], string> = {
  stock: "Shares", etf: "ETF", managed_fund: "Managed fund", crypto: "Crypto", other: "Other",
};
const NEW_ACCOUNT = "__new__";

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Add a holding by hand, or edit one (Holdings › Edit holdings). Step 1:
 * search a ticker (ASX first). Step 2: units, price paid per unit (AUD),
 * purchase date and account. Uses the shared Add account dialog shell
 * (centred dialog on desktop, bottom sheet on phones) and Settings fields.
 */
export function AddHoldingDialog({ open, onClose, onSaved, accounts, editing = null }: {
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  accounts: string[];
  /** A manual holding to edit: skips search and saves with PUT. */
  editing?: Holding | null;
}) {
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
    setQ(""); setResults([]); setErrors({}); setFormError(""); setSaving(false);
    if (editing) {
      setStep("form");
      setPicked({ symbol: editing.symbol || "", name: editing.name, kind: editing.kind, exchange: "" });
      setKind(editing.kind);
      setUnits(editing.units > 0 ? String(editing.units) : "");
      setCost(editing.avg_cost === null ? "" : String(editing.avg_cost));
      setDate(editing.purchase_date || "");
      setAccount(accounts.includes(editing.account_name) ? editing.account_name : NEW_ACCOUNT);
      setNewAccount(accounts.includes(editing.account_name) ? "" : editing.account_name);
    } else {
      setStep("search"); setPicked(null); setUnits(""); setCost(""); setDate("");
      setAccount(accounts[0] || NEW_ACCOUNT); setNewAccount(accounts.length ? "" : "Manual holdings");
    }
  }, [open, accounts, editing]);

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
      if (editing) {
        await updateHolding(editing.id, { units: u, unit_cost: c, purchase_date: date || null, account_name: acct });
        onSaved(`${displaySymbol(picked.symbol) || picked.name} was updated.`);
      } else {
        await addHolding({
          symbol: picked.symbol, name: picked.name, kind, exchange: picked.exchange || undefined,
          units: u, unit_cost: c, purchase_date: date || null, account_name: acct,
        });
        onSaved(`${displaySymbol(picked.symbol)} was added to ${acct}.`);
      }
    } catch (err) {
      const e2 = err as Error & { fields?: Record<string, string> };
      if (e2.fields) setErrors(e2.fields);
      setFormError(e2.message);
      setSaving(false);
    }
  }

  const title = editing ? "Edit holding" : "Add holding";
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ac-scrim" />
        <DialogPrimitive.Content className="mh ac-dialog iv-hdialog" aria-describedby={undefined}>
          <span className="ac-grabber" aria-hidden />
          <div className="ac-dhead">
            {step === "form" && !editing && (
              <button type="button" className="ac-iconbtn" onClick={() => setStep("search")} aria-label="Back to search"><ChevronLeft aria-hidden /></button>
            )}
            <DialogPrimitive.Title className="ac-dtitle">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ac-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>

          {step === "search" ? (
            <div className="ac-dbody">
              <label className="ac-search">
                <Search aria-hidden />
                <span className="sr-only">Search by ticker or name</span>
                <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ASX shares, ETFs or crypto, e.g. VAS" />
              </label>
              <ul className="ac-results" aria-live="polite" aria-busy={searching}>
                {results.map((r) => (
                  <li key={`${r.kind}:${r.symbol}`}>
                    <button type="button" className="ac-option" onClick={() => pick(r)}>
                      <AssetLogo symbol={r.symbol} kind={r.kind} exchange={r.exchange} size={32} />
                      <span className="ac-option-text"><span className="ac-option-title">{displaySymbol(r.symbol)}</span><span className="ac-option-sub">{r.name}</span></span>
                      <span className="iv-exch">{r.exchange}</span>
                      <ChevronRight aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              {q.trim() && !searching && !results.length && <p className="ac-foot">No listings match “{q.trim()}”.</p>}
              {!q.trim() && <p className="ac-foot">Search by ticker or company name, for example VAS or Commonwealth Bank.</p>}
            </div>
          ) : picked && (
            <form className="ac-form" onSubmit={submit} noValidate>
              <div className="ac-option iv-picked">
                <AssetLogo symbol={picked.symbol} kind={kind} exchange={picked.exchange} size={36} />
                <span className="ac-option-text"><span className="ac-option-title">{displaySymbol(picked.symbol) || picked.name}</span><span className="ac-option-sub">{picked.name}</span></span>
                {picked.exchange && <span className="iv-exch">{picked.exchange}</span>}
              </div>
              <NumberField label="Units" decimals={8} value={unitsVal} onChange={setUnits} placeholder="e.g. 25" error={errors.units} />
              <div className="iv-field-pair">
                <NumberField label="Price paid per unit" dollars="A$" decimals={6} value={cost} onChange={setCost} placeholder="e.g. 98.40" error={errors.unit_cost} />
                <TextField label="Purchase date" type="date" value={date} onChange={setDate} error={errors.purchase_date} />
              </div>
              <SelectField label="Account" value={account} onChange={setAccount} error={account === NEW_ACCOUNT ? undefined : errors.account_name}
                placeholder="Choose an account"
                options={[...accounts.map((a) => ({ value: a, label: a })), { value: NEW_ACCOUNT, label: "New account…" }]} />
              {account === NEW_ACCOUNT && (
                <TextField label="Account name" value={newAccount} onChange={setNewAccount} placeholder="e.g. My share trading account" maxLength={80} error={errors.account_name} />
              )}
              {!editing && (
                <SelectField label="Type" value={kind} onChange={(v) => setKind((v || "other") as Holding["kind"])}
                  options={(Object.keys(KIND_LABELS) as Holding["kind"][]).map((k) => ({ value: k, label: KIND_LABELS[k] }))} />
              )}
              <p className="ac-foot">
                {editing && !editing.symbol
                  ? "This holding has no ticker, so HelloMaal values it at units × the price you paid. For a single total, enter 1 unit at that amount."
                  : "Where no live AUD price is available, HelloMaal values the holding at the price you paid."}
              </p>
              {formError && <p className="st-err" role="alert">{formError}</p>}
              <div className="iv-dfoot">
                <button type="button" className="ac-btn ac-btn--secondary" onClick={onClose}>Cancel</button>
                <button type="submit" className="ac-btn" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
              </div>
            </form>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
