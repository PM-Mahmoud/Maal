import { useState, type FormEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronDown, Lightbulb, X } from "lucide-react";
import { updateCompany, type Company, type Employment } from "./api";
import { n } from "./format";

/** "How to find this information?" callout (company info step and Edit info). */
export function HowToFind() {
  return (
    <div className="eq-callout">
      <Lightbulb aria-hidden />
      <div>
        <p className="eq-callout-title">How to find this information?</p>
        <p className="eq-callout-text">
          Check your offer letter or plan rules, the employee share plan portal your company uses, or ask your people team.
          For a listed company, the latest share price is on the ASX. You can change these details later.
        </p>
      </div>
    </div>
  );
}

/** Edit info (HEL-155): market value, latest share price, employment status. */
export function EditCompanyDialog({ company, onClose, onSaved }: { company: Company; onClose: () => void; onSaved: (msg: string) => void }) {
  const [mv, setMv] = useState(n(company.market_value).toFixed(2));
  const [price, setPrice] = useState(n(company.latest_share_price).toFixed(2));
  const [employment, setEmployment] = useState<Employment>(company.employment_status);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!(n(mv) > 0) || !(n(price) > 0)) return setError("Market value and latest share price must be more than $0.");
    setBusy(true);
    try {
      await updateCompany(company.id, { market_value: n(mv), latest_share_price: n(price), employment_status: employment });
      onSaved("Company valuation updated");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Please try again.");
      setBusy(false);
    }
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="eq-scrim" />
        <DialogPrimitive.Content className="mh-shell eq-dialog eq-dialog--sm" aria-describedby={undefined}>
          <header className="eq-dialog-head">
            <DialogPrimitive.Title className="eq-eyebrow">Edit information · {company.name}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="eq-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <form className="eq-form" onSubmit={save} noValidate>
            <div className="eq-form-body">
              <div className="eq-pair">
                <label className="eq-field">
                  <span className="eq-field-label">Market value per share*</span>
                  <span className="eq-field-row"><span className="eq-affix">$</span><input inputMode="decimal" value={mv} onChange={(e) => { setMv(e.target.value); setError(null); }} /></span>
                </label>
                <label className="eq-field">
                  <span className="eq-field-label">Latest share price*</span>
                  <span className="eq-field-row"><span className="eq-affix">$</span><input inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setError(null); }} /></span>
                </label>
              </div>
              <HowToFind />
              <label className="eq-field eq-field--select eq-field--narrow">
                <span className="eq-field-label">Employment status</span>
                <select value={employment} onChange={(e) => setEmployment(e.target.value as Employment)}>
                  <option value="employed">Employed</option>
                  <option value="left">No longer employed</option>
                </select>
                <ChevronDown aria-hidden />
              </label>
              {employment === "left" && (
                <p className="eq-hint">Leaving can mean unvested units lapse and vested options must be exercised by a deadline. Check your plan rules.</p>
              )}
              {error && <p className="eq-error" role="alert">{error}</p>}
            </div>
            <footer className="eq-dialog-foot eq-dialog-foot--end">
              <button type="submit" className="mh-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            </footer>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
