import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { EstateApiError, estateApi, type Person } from "./api";
import { useRefreshEstate, useSetEstate } from "./shared";

const contentClass = "mh es-root max-w-[calc(100vw-32px)] sm:max-w-lg rounded-2xl";
const contentStyle = { background: "var(--mh-card)", color: "var(--mh-ink)", borderColor: "var(--mh-line)" };

/** HEL-167: Add / edit contact info for a person in the plan. Contact details are never logged. */
export function ContactDialog({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const refresh = useRefreshEstate();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [relationship, setRelationship] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEmail(person?.email || "");
    setPhone(person?.phoneDisplay ? person.phoneDisplay.replace(/^\+61\s?/, "0") : "");
    setRelationship(person?.relationship || "");
    setErrors({});
  }, [person]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!person) return;
    setBusy(true);
    try {
      await estateApi.saveContact(person.id, { email, phone, relationship });
      await refresh();
      toast.success("Contact info saved");
      onClose();
    } catch (err) {
      if (err instanceof EstateApiError && err.errors) setErrors(err.errors);
      else toast.error(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={contentClass} style={contentStyle}>
        <form className="es-dialog" onSubmit={save} noValidate>
          <div>
            <p className="es-label">Edit information</p>
            <DialogTitle className="es-h2" style={{ marginTop: 10 }}>{person?.name}</DialogTitle>
            <DialogDescription className="es-small es-muted" style={{ marginTop: 4 }}>{person?.roleLabel}</DialogDescription>
          </div>
          <label className="es-field" data-error={!!errors.email}>
            <span>Email</span>
            <input className="es-input" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
            {errors.email && <p className="es-error">{errors.email}</p>}
          </label>
          <label className="es-field" data-error={!!errors.phone}>
            <span>Phone number</span>
            <div className="es-phone">
              <span className="es-prefix" aria-hidden>+61</span>
              <input className="es-input" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={!!errors.phone} placeholder="0412 345 678" />
            </div>
            {errors.phone && <p className="es-error">{errors.phone}</p>}
          </label>
          <label className="es-field">
            <span>Relationship to you</span>
            <input className="es-input" value={relationship} maxLength={60} onChange={(e) => setRelationship(e.target.value)} placeholder="For example, sister or friend" />
          </label>
          <div className="es-dialog-actions">
            <button type="button" className="es-btn es-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="es-btn" disabled={busy}>{busy ? "Saving…" : "Update"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const todayAu = () => new Date().toLocaleDateString("en-AU", { day: "2-digit", month: "2-digit", year: "numeric" });

/** HEL-168: upload the signed and witnessed will. Stored in the Vault. */
export function SignedUploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const setEstate = useSetEstate();
  const [file, setFile] = useState<File | null>(null);
  const [signedOn, setSignedOn] = useState(todayAu());
  const [witnessed, setWitnessed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setFile(null); setSignedOn(todayAu()); setWitnessed(false); setError(null); }
  }, [open]);

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose the file to upload.");
    if (!witnessed) return setError("Confirm that two adult witnesses watched you sign.");
    setBusy(true);
    setError(null);
    try {
      setEstate(await estateApi.uploadSigned(file, signedOn));
      toast.success("Signed will saved to your Vault");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={contentClass} style={contentStyle}>
        <form className="es-dialog" onSubmit={upload} noValidate>
          <div>
            <p className="es-label">Signed will</p>
            <DialogTitle className="es-h2" style={{ marginTop: 10 }}>Upload your signed will</DialogTitle>
            <DialogDescription className="es-small es-muted" style={{ marginTop: 4 }}>
              Scan or photograph every page of the signed and witnessed will. Keep the original somewhere safe.
            </DialogDescription>
          </div>
          <label className="es-field">
            <span>File (PDF, JPG, PNG or HEIC, up to 10 MB)</span>
            <input className="es-input" type="file" accept="application/pdf,image/jpeg,image/png,image/heic" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
          <label className="es-field">
            <span>Date you signed (DD/MM/YYYY)</span>
            <input className="es-input" inputMode="numeric" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
          </label>
          <label className="es-check">
            <input type="checkbox" checked={witnessed} onChange={(e) => setWitnessed(e.target.checked)} />
            <span>I signed in front of two adult witnesses who are not beneficiaries, and we were all present at the same time.</span>
          </label>
          {error && <p className="es-error" role="alert">{error}</p>}
          <div className="es-dialog-actions">
            <button type="button" className="es-btn es-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="es-btn" disabled={busy}>{busy ? "Uploading…" : "Upload"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
