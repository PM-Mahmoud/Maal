import { useId, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ChevronDown, X, type LucideIcon } from "lucide-react";

/** Accordion section card (Figma "Zakat / Section"). */
export function Section({ id, icon: Icon, title, sub, right, rightTone, open, onToggle, children }: {
  id: string; icon: LucideIcon; title: string; sub: string; right: ReactNode; rightTone?: "add" | "value" | "muted";
  open: boolean; onToggle: () => void; children: ReactNode;
}) {
  const bodyId = `${id}-body`;
  return (
    <section className="zk-sec" data-open={open || undefined}>
      <button type="button" className="zk-sec-head" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <span className="zk-tile" data-on={open || undefined}><Icon aria-hidden /></span>
        <span className="zk-sec-text">
          <span className="zk-sec-title">{title}</span>
          <span className="zk-sec-sub">{sub}</span>
        </span>
        <span className={`zk-sec-right mh-amount`} data-tone={rightTone || "value"}>{right}</span>
        <ChevronDown className="zk-chev" aria-hidden />
      </button>
      {open && <div id={bodyId} className="zk-sec-body">{children}</div>}
    </section>
  );
}

/** Money or number input with a prefix/suffix, label above, hint below. */
export function Field({ label, value, onChange, prefix, suffix, hint, placeholder = "0", inputMode = "decimal", id, money = true, autoFocus, describedBy }: {
  label: string; value: string; onChange: (v: string) => void; prefix?: string; suffix?: string; hint?: ReactNode;
  placeholder?: string; inputMode?: "decimal" | "numeric"; id?: string; money?: boolean; autoFocus?: boolean; describedBy?: string;
}) {
  const auto = useId();
  const fid = id || auto;
  const hintId = hint ? `${fid}-hint` : undefined;
  return (
    <div className="zk-field">
      <label htmlFor={fid} className="zk-label">{label}</label>
      <div className="zk-input">
        {prefix && <span className="zk-affix" aria-hidden>{prefix}</span>}
        <input
          id={fid} value={value} placeholder={placeholder} inputMode={inputMode} autoComplete="off" autoFocus={autoFocus}
          className={money ? "mh-amount" : undefined}
          aria-describedby={[hintId, describedBy].filter(Boolean).join(" ") || undefined}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
        />
        {suffix && <span className="zk-affix zk-affix--end" aria-hidden>{suffix}</span>}
      </div>
      {hint && <p id={hintId} className="zk-hint">{hint}</p>}
    </div>
  );
}

/** Two side-by-side choice tiles (Weight/Value, Silver/Gold, Lunar/Gregorian). */
export function Choice<T extends string>({ label, value, onChange, options, info }: {
  label: string; value: T; onChange: (v: T) => void; info?: ReactNode;
  options: { value: T; label: string; meta?: string; badge?: string }[];
}) {
  const lid = useId();
  return (
    <div className="zk-field">
      <div className="zk-label-row"><span id={lid} className="zk-label">{label}</span>{info}</div>
      <div className="zk-choice" role="radiogroup" aria-labelledby={lid}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="zk-choice-btn"
            onClick={() => onChange(o.value)}>
            <span className="zk-choice-label">{o.label}</span>
            <span className="zk-choice-end">
              {o.badge && <span className="zk-badge">{o.badge}</span>}
              {o.meta && <span className="zk-choice-meta">{o.meta}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Radio card with a title, description and eyebrow. */
export function RadioCards<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (v: T) => void;
  options: { value: T; title: string; text: string; eyebrow?: string }[];
}) {
  const lid = useId();
  return (
    <div className="zk-field">
      <span id={lid} className="zk-label">{label}</span>
      <div className="zk-cards" role="radiogroup" aria-labelledby={lid}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="zk-card-opt" onClick={() => onChange(o.value)}>
            <span className="zk-card-top"><span className="zk-card-title">{o.title}</span><span className="zk-radio" aria-hidden /></span>
            <span className="zk-card-text">{o.text}</span>
            {o.eyebrow && <span className="zk-card-eyebrow">{o.eyebrow}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A ticked account line (from the member's accounts). */
export function ItemRow({ icon: Icon, label, sub, amount, included, onToggle }: {
  icon: LucideIcon; label: string; sub: string; amount: string; included: boolean; onToggle: () => void;
}) {
  const id = useId();
  return (
    <div className="zk-item" data-off={!included || undefined}>
      <span className="zk-check">
        <input id={id} type="checkbox" checked={included} onChange={onToggle} />
        <Check aria-hidden />
      </span>
      <span className="zk-item-icon" aria-hidden><Icon /></span>
      <label htmlFor={id} className="zk-item-text">
        <span className="zk-item-label">{label}</span>
        <span className="zk-item-sub">{sub}</span>
      </label>
      <span className="zk-item-amt mh-amount">{amount}</span>
    </div>
  );
}

export function Note({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return <p className="zk-note"><Icon aria-hidden />{" "}<span>{children}</span></p>;
}

/** Dialog on desktop, bottom sheet on phones (bg/elevated; 16px corners). */
export function ZkDialog({ open, onOpenChange, icon: Icon, title, description, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; icon?: LucideIcon; title: string; description?: ReactNode;
  children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content className="mh zk zk-dialog" data-wide={wide || undefined}
          aria-describedby={description ? undefined : undefined}>
          <span className="zk-grabber" aria-hidden />
          <div className="zk-dhead">
            {Icon && <span className="zk-tile"><Icon aria-hidden /></span>}
            <DialogPrimitive.Title className="zk-dtitle">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="zk-dclose" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          {description ? <DialogPrimitive.Description className="zk-ddesc">{description}</DialogPrimitive.Description>
            : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          <div className="zk-dbody">{children}</div>
          {footer && <div className="zk-dfoot">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
