import { useEffect, useId, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Info, Lightbulb, UserPlus, X, type LucideIcon } from "lucide-react";
import { isAuMobile, printsAsName, RELATIONSHIPS, type Person } from "../../../../../shared/estate-will.mjs";
import { pdfText, unprintable } from "../../../../../shared/pdf-text.mjs";
import { newId } from "./api";

/** Dialog on desktop, bottom sheet on phones (bg/elevated, 16px corners). */
export function EpDialog({ open, onOpenChange, icon: Icon, title, children, footer, describe }: {
  open: boolean; onOpenChange: (o: boolean) => void; icon?: LucideIcon; title: string; children: ReactNode; footer?: ReactNode; describe?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content className="mh ep ep-dialog">
          <span className="ep-grabber" aria-hidden />
          <div className="ep-dhead">
            {Icon && <span className="ep-tile"><Icon aria-hidden /></span>}
            <DialogPrimitive.Title className="ep-dtitle">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ep-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="sr-only">{describe || title}</DialogPrimitive.Description>
          <div className="ep-dbody">{children}</div>
          {footer && <div className="ep-dfoot">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** (i) button with a short explanation. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={150}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          <button type="button" className="ep-info" aria-label={label}><Info aria-hidden /></button>
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content className="mh ep-tip" sideOffset={6} collisionPadding={12}>{children}</TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

export function TextField({ label, value, onChange, error, hint, type = "text", autoComplete, inputMode, id: given, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; error?: string; hint?: ReactNode; type?: string;
  autoComplete?: string; inputMode?: "text" | "email" | "tel" | "numeric"; id?: string; placeholder?: string;
}) {
  const auto = useId();
  const id = given || auto;
  const note = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="ep-field">
      <label htmlFor={id} className="ep-label">{label}</label>
      <div className="ep-input" data-error={error ? "" : undefined}>
        <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} inputMode={inputMode}
          placeholder={placeholder} aria-invalid={!!error} aria-describedby={note} />
      </div>
      {error ? <p id={note} className="ep-err">{error}</p> : hint ? <p id={note} className="ep-small">{hint}</p> : null}
    </div>
  );
}

export function SelectField({ label, value, onChange, options, error, hint, placeholder = "Choose…" }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; error?: string; hint?: ReactNode; placeholder?: string;
}) {
  const id = useId();
  const note = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="ep-field">
      <label htmlFor={id} className="ep-label">{label}</label>
      <div className="ep-input" data-error={error ? "" : undefined}>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={note}>
          {!value && <option value="">{placeholder}</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      {error ? <p id={note} className="ep-err">{error}</p> : hint ? <p id={note} className="ep-small">{hint}</p> : null}
    </div>
  );
}

export function AreaField({ label, value, onChange, hint, error, max }: { label: string; value: string; onChange: (v: string) => void; hint?: ReactNode; error?: string; max: number }) {
  const id = useId();
  return (
    <div className="ep-field">
      <label htmlFor={id} className="ep-label">{label}</label>
      <div className="ep-input ep-input--area" data-error={error ? "" : undefined}><textarea id={id} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error || hint ? `${id}-hint` : undefined} /></div>
      {(error || hint) && <p id={`${id}-hint`} className={error ? "ep-err" : "ep-small"}>{error || hint}</p>}
    </div>
  );
}

/** Segmented choice chips (10px). */
export function Chips<T extends string>({ label, value, onChange, options, error, hint }: {
  label?: string; value: T | ""; onChange: (v: T) => void; options: { value: T; label: string }[]; error?: string; hint?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="ep-field">
      {label && <span id={id} className="ep-label">{label}</span>}
      <div className="ep-chips" role="radiogroup" aria-labelledby={label ? id : undefined}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="ep-chip" onClick={() => onChange(o.value)}>{o.label}</button>
        ))}
      </div>
      {error ? <p className="ep-err">{error}</p> : hint ? <p className="ep-small">{hint}</p> : null}
    </div>
  );
}

export function Note({ icon: Icon = Info, title, children, tone }: { icon?: LucideIcon; title?: string; children: ReactNode; tone?: "tint" | "warn" }) {
  return (
    <div className={`ep-note${tone ? ` ep-note--${tone}` : ""}`}>
      <Icon aria-hidden />
      <div>{title && <strong>{title}</strong>}{children}</div>
    </div>
  );
}
export const Tip = ({ children }: { children: ReactNode }) => <Note icon={Lightbulb}>{children}</Note>;

export const Avatar = ({ p, label }: { p?: Person | null; label?: string }) => {
  const text = label ?? (p ? (p.relationship === "charity" ? p.firstName.slice(0, 2) : [p.firstName[0], p.lastName[0]].filter(Boolean).join("").toUpperCase()) : "?");
  return <span className="ep-avatar" aria-hidden>{text}</span>;
};

const REL_OPTIONS = Object.entries(RELATIONSHIPS).map(([value, r]) => ({ value, label: r.label }));

/** Add a person (Figma 441:5173): names, relationship, contact, Muslim (Islamic will). */
export function PersonDialog({ open, onOpenChange, person, onSave, islamic, relationships, title, defaultRel }: {
  open: boolean; onOpenChange: (o: boolean) => void; person?: Person | null; onSave: (p: Person) => void; islamic: boolean;
  relationships?: string[]; title?: string; defaultRel?: string;
}) {
  const blank = (): Person => ({ id: newId(), relationship: defaultRel || relationships?.[0] || "friend", firstName: "", lastName: "", email: "", mobile: "", dob: "", muslim: "unsure" });
  const [p, setP] = useState<Person>(person || blank());
  const [tried, setTried] = useState(false);
  useEffect(() => { if (open) { setP(person || blank()); setTried(false); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open, person]);
  const set = <K extends keyof Person>(k: K, v: Person[K]) => setP((cur) => ({ ...cur, [k]: v }));
  const charity = p.relationship === "charity";
  const child = !!RELATIONSHIPS[p.relationship]?.child;
  const errors = {
    firstName: !p.firstName.trim() ? (charity ? "Enter the charity’s name." : "Enter a first name.") : charity ? (unprintable(p.firstName) ? "Use English letters, so the name prints on your will." : "") : !printsAsName(p.firstName) ? "Use English letters, as on their ID." : "",
    lastName: !charity && !p.lastName.trim() ? "Enter a last name." : !charity && !printsAsName(p.lastName) ? "Use English letters, as on their ID." : "",
    email: p.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email) || pdfText(p.email) !== p.email) ? "Enter a valid email address." : "",
    mobile: p.mobile && !isAuMobile(p.mobile) ? "Enter an Australian mobile number, like 0412 345 678." : "",
  };
  const ok = !Object.values(errors).some(Boolean);
  const save = () => { setTried(true); if (ok) { onSave({ ...p, firstName: p.firstName.trim(), lastName: charity ? "" : p.lastName.trim() }); onOpenChange(false); } };
  const opts = relationships ? REL_OPTIONS.filter((o) => relationships.includes(o.value)) : REL_OPTIONS;
  return (
    <EpDialog open={open} onOpenChange={onOpenChange} icon={UserPlus} title={title || (person ? "Edit person" : "Add a person")}
      footer={<><button type="button" className="ep-btn ep-btn--ghost" onClick={() => onOpenChange(false)}>Cancel</button>
        <button type="button" className="ep-btn ep-btn--primary" onClick={save}>{person ? "Save" : charity ? "Add charity" : "Add person"}</button></>}>
      {opts.length > 1 && <SelectField label="Relationship to you" value={p.relationship} onChange={(v) => set("relationship", v)} options={opts} />}
      {charity ? (
        <TextField label="Charity name" value={p.firstName} onChange={(v) => set("firstName", v)} error={tried ? errors.firstName : ""} />
      ) : (
        <div className="ep-grid2">
          <TextField label="First name" value={p.firstName} onChange={(v) => set("firstName", v)} autoComplete="off" error={tried ? errors.firstName : ""} />
          <TextField label="Last name" value={p.lastName} onChange={(v) => set("lastName", v)} autoComplete="off" error={tried ? errors.lastName : ""} />
        </div>
      )}
      {!charity && (child || p.relationship === "wife" || p.relationship === "husband" || p.relationship === "partner") && (
        <TextField label="Date of birth" type="date" value={p.dob} onChange={(v) => set("dob", v)} hint={child ? "So we know if they’re under 18." : "Optional."} />
      )}
      {!charity && !child && (
        <div className="ep-grid2">
          <TextField label="Email" type="email" inputMode="email" value={p.email} onChange={(v) => set("email", v)} error={errors.email} hint="Optional." />
          <TextField label="Mobile" type="tel" inputMode="tel" value={p.mobile} onChange={(v) => set("mobile", v)} error={errors.mobile} hint="Optional." />
        </div>
      )}
      {islamic && !charity && (
        <>
          <Chips label="Is this person Muslim?" value={p.muslim} onChange={(v) => set("muslim", v)}
            options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }, { value: "unsure", label: "Not sure" }]} />
          <Note>For an Islamic will. Relatives who aren’t Muslim don’t receive a fixed share, but can receive a bequest.</Note>
        </>
      )}
    </EpDialog>
  );
}
