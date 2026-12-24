import { useState, type FormEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronDown, Lightbulb, X } from "lucide-react";
import { updateCompany, type Company, type Employment } from "./api";
import { priceText, readPrice } from "./price-input.mjs";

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

/** Edit info (HEL-155): name, market value, latest share price, employment status, and deleting the company. */
export function EditCompanyDialog({ company, onClose, onSaved, onDelete }: { company: Company; onClose: () => void; onSaved: () => void; onDelete: () => void }) {
  const [name, setName] = useState(company.name);
  const [mv, setMv] = useState(priceText(company.market_value));
  const [price, setPrice] = useState(priceText(company.latest_share_price));
  const [employment, setEmployment] = useState<Employment>(company.employment_status);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Add the company name.");
    const marketValue = readPrice(mv) ?? 0;
    const sharePrice = readPrice(price) ?? 0;
    if (!(marketValue > 0) || !(sharePrice > 0)) return setError("Enter the market value and latest share price as dollar amounts above $0.");
    setBusy(true);
    try {
      await updateCompany(company.id, { name: name.trim(), market_value: marketValue, latest_share_price: sharePrice, employment_status: employment });
      onSaved();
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
              <label className="eq-field">
                <span className="eq-field-label">Company name*</span>
                <span className="eq-field-row"><input value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setError(null); }} /></span>
              </label>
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
              <button type="button" className="mh-btn-outline" onClick={onDelete}>Delete company</button>
              <button type="submit" className="mh-btn-ink" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            </footer>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
