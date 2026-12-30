// Shared pieces for Settings (Figma page 20): field boxes with the label
// inside, Yes/No segmented control, drawer (desktop) / sheet (phones),
// confirmation dialog. Styles in settings-page.css (prefix .st-).
import { useId, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import * as Form from "../form/Field";
import "./settings-page.css";

export { TextField } from "../form/Field";

export function SelectField({ placeholder = "Choose", ...rest }: Parameters<typeof Form.SelectField>[0]) {
  return <Form.SelectField {...rest} placeholder={placeholder} />;
}

export function YesNoField({ label, value, onChange, error }: {
  label: string; value: boolean | null; onChange: (v: boolean) => void; error?: string;
}) {
  const id = useId();
  return (
    <div>
      <div className="st-yesno">
        <span id={id}>{label}</span>
        <div className="st-seg" role="radiogroup" aria-labelledby={id}>
          {[true, false].map((v) => (
            <button key={String(v)} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
              {v ? "Yes" : "No"}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="st-err" role="alert">{error}</p>}
    </div>
  );
}

/** Right-hand drawer on desktop, bottom sheet on phones (same component, CSS decides). */
export function Drawer({ open, onOpenChange, title, description, children, footer, variant, focusPanel }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string;
  children: ReactNode; footer?: ReactNode; variant?: "menu";
  /** Start on the panel itself, so the first thing highlighted isn't Close. */
  focusPanel?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className={`mh st-drawer${variant === "menu" ? " st-drawer--menu" : ""}`}
          tabIndex={-1}
          onOpenAutoFocus={focusPanel ? (e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); } : undefined}>
          <span className="st-grabber" aria-hidden />
          <div className="st-drawer-head">
            <DialogPrimitive.Title className="st-drawer-title">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="st-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          {description
            ? <DialogPrimitive.Description className="st-drawer-desc">{description}</DialogPrimitive.Description>
            : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          <div className="st-drawer-body">{children}</div>
          {footer && <div className="st-drawer-foot">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, children, actions }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; children?: ReactNode; actions: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className="mh st-dialog">
          <DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>
          <DialogPrimitive.Description asChild><p>{description}</p></DialogPrimitive.Description>
          {children}
          <div className="st-dialog-foot">{actions}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Card({ label, labelId, aside, icon, children, className }: {
  label?: string; labelId?: string; aside?: ReactNode; icon?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`st-card${className ? ` ${className}` : ""}`} aria-labelledby={label ? labelId : undefined}>
      {label && (
        <div className="st-card-head">
          <h2 id={labelId} className="st-eyebrow">{icon}{label}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="st-alert" data-tone="bad" role="alert">
      <span>{message}</span>
      <button type="button" className="st-btn st-btn--secondary" onClick={onRetry}>Try again</button>
    </div>
  );
}
