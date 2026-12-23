import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ChevronDown, X, type LucideIcon } from "lucide-react";
import { isInvalidAmount, itemCents, type ZakatItem, type ZakatLine } from "../../../../../shared/zakat.mjs";
import { getNotificationPrefs } from "@/lib/notification-prefs.functions";
import { aud, audWhole, grams } from "./format";

/** Accordion section card (Figma "Zakat / Section"). */
export function Section({ id, icon: Icon, title, sub, right, rightTone, open, onToggle, children }: {
  id: string; icon: LucideIcon; title: string; sub: string; right: string; rightTone?: "add" | "value" | "muted";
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
        {/* Only figures are hidden: "Check amount" has to stay readable. */}
        <span className={`zk-sec-right${/\d/.test(right) ? " mh-amount" : ""}`} data-tone={rightTone || "value"}>{right}</span>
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
  // Say so once they leave the box, not while they are still typing.
  const [typing, setTyping] = useState(false);
  const bad = !typing && isInvalidAmount(value);
  return (
    <div className="zk-field">
      <label htmlFor={fid} className="zk-label">{label}</label>
      <div className="zk-input" data-bad={bad || undefined}>
        {prefix && <span className="zk-affix" aria-hidden>{prefix}</span>}
        <input
          id={fid} value={value} placeholder={placeholder} inputMode={inputMode} autoComplete="off" autoFocus={autoFocus}
          className={money ? "mh-amount" : undefined}
          aria-describedby={[bad && `${fid}-err`, hintId, describedBy].filter(Boolean).join(" ") || undefined}
          aria-invalid={bad || undefined} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
          onChange={(e) => onChange(e.target.value)}
        />
        {suffix && <span className="zk-affix zk-affix--end" aria-hidden>{suffix}</span>}
      </div>
      {bad && <p id={`${fid}-err`} className="zk-field-err" role="alert">Enter a number, like 1,500 or 1500.50.</p>}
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
export function ItemRow({ icon: Icon, item, onToggle, onShare }: {
  icon: LucideIcon; item: ZakatItem; onToggle: () => void; onShare?: (share: string) => void;
}) {
  const id = useId();
  const included = item.included !== false;
  const joint = item.share !== undefined;
  const share = isInvalidAmount(item.share) || item.share === "" || item.share === null ? null : parseFloat(String(item.share));
  const badShare = included && joint && (share === null || share > 100);
  return (
    <div className="zk-item" data-off={!included || undefined}>
      <span className="zk-check">
        <input id={id} type="checkbox" checked={included} onChange={onToggle} />
        <Check aria-hidden />
      </span>
      <span className="zk-item-icon" aria-hidden><Icon /></span>
      <label htmlFor={id} className="zk-item-text">
        <span className="zk-item-label">{item.label}</span>
        <span className="zk-item-sub">{item.sub}</span>
        {joint && <span className="zk-item-sub mh-amount">{aud(Math.round(Number(item.amount) * 100))} in total</span>}
      </label>
      <span className="zk-item-amt mh-amount">{badShare ? "—" : aud(itemCents(item))}</span>
      {joint && included && (
        <div className="zk-item-share">
          <label htmlFor={`${id}-share`}>Your share</label>
          <div className="zk-input" data-bad={badShare || undefined}>
            <input id={`${id}-share`} value={String(item.share ?? "")} inputMode="decimal" autoComplete="off" aria-invalid={badShare || undefined}
              aria-label={`Your share of ${item.label}, percent`} aria-describedby={badShare ? `${id}-share-err` : undefined} onChange={(e) => onShare?.(e.target.value)} />
            <span className="zk-affix zk-affix--end" aria-hidden>%</span>
          </div>
          {badShare && <p id={`${id}-share-err`} className="zk-field-err" role="alert">Enter 0 to 100.</p>}
        </div>
      )}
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

export function lineNote(l: ZakatLine): string | null {
  if (l.key === "gold" || l.key === "silver") return l.by === "value" ? "Resale value" : l.pureGrams != null ? `${grams(l.pureGrams)} pure` : null;
  if (l.key === "shares") return l.percent === null ? "Needs a %" : `${audWhole(l.totalCents ?? 0)} × ${l.percent}%`;
  if (l.key === "crypto") return "Full market value";
  if (l.key === "super") return l.method === "leave_out" ? "Left out until preservation age"
    : l.method === "withdrawable" ? "What you can withdraw now"
    : `${audWhole(l.balanceCents ?? 0)} × ${l.percent}%`;
  return null;
}

/** Notes that show a balance or weight, so hiding amounts hides them too. */
export const noteShowsMoney = (l: ZakatLine) => l.pureGrams != null || l.key === "shares" || (l.key === "super" && l.percent != null);

/** One line of the breakdown. `noteMoney` hides the note with the amounts. */
export function Row({ sign, label, note, noteMoney, value, strong, struck, plain }: { sign?: string; label: string; note?: string | null; noteMoney?: boolean; value: string; strong?: boolean; struck?: boolean; plain?: boolean }) {
  return (
    <div className="zk-brow" data-strong={strong || undefined} data-struck={struck || undefined}>
      <dt><span className="zk-sign" aria-hidden>{sign || ""}</span><span><span className="zk-brow-label">{label}</span>{note && <span className={`zk-brow-note${noteMoney ? " mh-amount" : ""}`}>{note}</span>}</span></dt>
      <dd className={plain ? undefined : "mh-amount"}>{value}</dd>
    </div>
  );
}

/** True when the member switched Email off in Settings, so no reminder is sent. */
export function useEmailOff(check = true): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!check) return;
    let live = true;
    getNotificationPrefs().then((p) => { if (live) setOff(!p.email_enabled); }).catch(() => {}); // on unless we know otherwise
    return () => { live = false; };
  }, [check]);
  return off;
}

/** Said in place of "We'll email you" when Email is off. */
export const EmailOffText = () => <>Email is off, so we won’t send a reminder. <Link to="/app/settings/notifications" className="zk-inline-link">Turn it on in Settings</Link>.</>;
