import * as Form from "../form/Field";
import { Why } from "../MoreText";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ChevronDown, X, type LucideIcon } from "lucide-react";
import { itemCents, sharePercent, type ZakatItem, type ZakatLine } from "../../../../../shared/zakat.mjs";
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

/** Money or number box; the unit sits in the label. */
export function Field({ suffix, prefix, money = true, ...rest }: Omit<Parameters<typeof Form.NumberField>[0], "dollars" | "unit" | "prefix"> & { prefix?: string; suffix?: string; money?: boolean }) {
  return <Form.NumberField {...rest} dollars={money ? prefix ?? "A$" : undefined} unit={suffix} decimals={rest.decimals ?? (money ? 2 : 3)} />;
}

/** Two side-by-side choice tiles (Weight/Value, Silver/Gold, Lunar/Gregorian). */
export function Choice<T extends string>({ label, value, onChange, options, info, hint, why }: {
  label: string; value: T; onChange: (v: T) => void; info?: ReactNode; hint?: string; why?: ReactNode;
  options: { value: T; label: string; meta?: string; badge?: string }[];
}) {
  const lid = useId();
  return (
    <div className="zk-field">
      <div className="zk-label-row"><span id={lid} className="zk-label">{label}</span>{info}</div>
      <div className="zk-choice" role="radiogroup" aria-labelledby={lid} aria-describedby={hint ? `${lid}-hint` : undefined}>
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
      {hint && <div className="mf-hint"><Why id={`${lid}-hint`} hint={hint}>{why}</Why></div>}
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
  const noShare = sharePercent(item) === null;
  const badShare = noShare && String(item.share ?? "").trim() !== ""; // blank is a question, not a mistake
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
      <span className="zk-item-amt mh-amount">{noShare ? "—" : aud(itemCents(item))}</span>
      {joint && included && (
        <div className="zk-item-share">
          <Form.NumberField id={`${id}-share`} label="How much of this is yours?" unit="%" decimals={2} digits={3} value={String(item.share ?? "")}
            aria-label={`How much of this is yours? ${item.label}, percent`} error={badShare ? "Enter 0 to 100." : undefined} onChange={(v) => onShare?.(v)} />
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
