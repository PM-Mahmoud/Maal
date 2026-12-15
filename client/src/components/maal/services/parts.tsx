// Shared parts for the Services pages (Income fund, Tax and Financial
// planning sessions Coming soon). Figma pages 29 (418:30) and 30 (421:30).
import { useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Toaster, toast } from "sonner";
import { ChevronDown, X, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/maal/page/PageHeader";
import "@/components/maal/goals/goals.css";
import "./services.css";

export const TOASTER = "services";

export function say(text: string, icon?: ReactNode) {
  toast(text, { toasterId: TOASTER, icon, duration: 5000 });
}

/** Dark toasts, bottom centre, same look as every app page. */
export function ServicesToaster() {
  return (
    <Toaster id={TOASTER} position="bottom-center" closeButton
      toastOptions={{ unstyled: true, classNames: { toast: "mh gl-toast", actionButton: "gl-toast-action", closeButton: "gl-toast-close", icon: "gl-toast-icon" } }} />
  );
}

/** Page frame: title bar, lede, two columns, page note above the app disclaimer. */
export function ServicePage({ title, lede, actions, main, side, foot, busy }: {
  title: string; lede: ReactNode; actions?: ReactNode; main: ReactNode; side: ReactNode; foot: ReactNode; busy?: boolean;
}) {
  return (
    <div className="mp sv">
      <PageHeader title={title} />
      <div className="mp-body sv-body" aria-busy={busy || undefined}>
        <div className="sv-intro">
          <p className="mp-lede">{lede}</p>
          {actions && <div className="sv-intro-actions">{actions}</div>}
        </div>
        <div className="sv-grid">
          <div className="sv-main">{main}</div>
          <aside className="sv-side" aria-label={`${title} details`}>{side}</aside>
        </div>
        <div className="sv-foot">{foot}</div>
      </div>
      <ServicesToaster />
    </div>
  );
}

export function Badge({ children, quiet }: { children: ReactNode; quiet?: boolean }) {
  return <span className="sv-badge" data-quiet={quiet || undefined}>{children}</span>;
}

export function Tile({ icon: Icon, size = "md", tone }: { icon: LucideIcon; size?: "sm" | "md" | "lg"; tone?: "card" | "tint" }) {
  return <span className="sv-tile" data-size={size} data-tone={tone}><Icon aria-hidden /></span>;
}

/** Card head: optional icon tile, heading, optional trailing pill or text. */
export function CardHead({ icon, title, id, trailing }: { icon?: LucideIcon; title: string; id: string; trailing?: ReactNode }) {
  return (
    <div className="sv-head">
      {icon && <Tile icon={icon} />}
      <h2 id={id} className="sv-h3">{title}</h2>
      {trailing && <span className="sv-head-trail">{trailing}</span>}
    </div>
  );
}

/** Questions accordion, first item open (Figma). */
export function Faq({ id, items }: { id: string; items: { q: string; a: ReactNode }[] }) {
  const [open, setOpen] = useState(0);
  return (
    <section className="mp-card sv-card" aria-labelledby={id}>
      <h2 id={id} className="sv-h2s">Questions</h2>
      <div className="sv-faq">
        {items.map((f, i) => (
          <div key={f.q} className="sv-faq-item">
            <h3 className="sv-faq-h">
              <button type="button" className="sv-faq-q" aria-expanded={open === i} aria-controls={`${id}-${i}`} onClick={() => setOpen(open === i ? -1 : i)}>
                {f.q}<ChevronDown aria-hidden />
              </button>
            </h3>
            {open === i && <p id={`${id}-${i}`} className="sv-faq-a">{f.a}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Numbered steps (How each month works, How it will work). */
export function Steps({ items, current, large }: { items: { title: string; text: string; pill?: string }[]; current?: number; large?: boolean }) {
  return (
    <ol className="sv-steps" data-large={large || undefined}>
      {items.map((s, i) => (
        <li key={s.title} className="sv-step" data-current={current === i || undefined} aria-current={current === i ? "step" : undefined}>
          <span className="sv-num" aria-hidden>{i + 1}</span>
          <div>
            <p className="sv-step-t">{s.title}{s.pill && <Badge>{s.pill}</Badge>}</p>
            <p className="sv-step-d">{s.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Label / value rows. */
export function Rows({ rows }: { rows: { k: ReactNode; v: ReactNode }[] }) {
  return (
    <dl className="sv-rows">
      {rows.map((r, i) => (
        <div key={i} className="sv-row"><dt>{r.k}</dt><dd>{r.v}</dd></div>
      ))}
    </dl>
  );
}

/** Dialog on desktop, bottom sheet on phones (bg/elevated, standard scrim). */
export function SvDialog({ open, onOpenChange, icon: Icon, title, children, footer }: {
  open: boolean; onOpenChange: (o: boolean) => void; icon?: LucideIcon; title: string; children: ReactNode; footer?: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content className="mh sv sv-dialog" aria-describedby={undefined}>
          <span className="sv-grabber" aria-hidden />
          <div className="sv-dhead">
            {Icon && <Tile icon={Icon} />}
            <DialogPrimitive.Title className="sv-dtitle">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="sv-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          <div className="sv-dbody">{children}</div>
          {footer && <div className="sv-dfoot">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
