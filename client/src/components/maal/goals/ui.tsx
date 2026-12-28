// Goals pop-ups and form parts (Figma page 25): modal 560 (full-screen sheet
// on phones), labelled fields, segmented control, switch, (i) popover and the
// goal ⋯ menu. Pop-ups carry "mh" so tokens resolve and use bg/elevated.
import { useId, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import {
  Archive, ArrowUpRight, ChartLine, CircleCheck, CircleDollarSign, Info, MoreHorizontal, Pencil, RotateCcw, Trash2, X,
} from "lucide-react";
import { useTypedNumber } from "@/lib/useTypedNumber";

export function GlDialog({ open, onOpenChange, eyebrow, title, sub, steps, step, children, footer, size = "md" }: {
  open: boolean; onOpenChange: (v: boolean) => void; eyebrow?: string; title: string; sub?: ReactNode;
  steps?: number; step?: number; children?: ReactNode; footer?: ReactNode; size?: "sm" | "md";
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="gl-scrim" />
        <Dialog.Content className="mh gl-dialog" data-size={size} aria-describedby={undefined}>
          <div className="gl-dhead">
            {eyebrow && <p className="gl-eyebrow">{eyebrow}</p>}
            <Dialog.Close className="gl-x" aria-label="Close"><X aria-hidden /></Dialog.Close>
          </div>
          {steps ? (
            <div className="gl-steps" aria-hidden>{Array.from({ length: steps }, (_, i) => <i key={i} data-on={i < (step ?? 0) ? "" : undefined} />)}</div>
          ) : null}
          <div className="gl-dbody">
            <Dialog.Title className="gl-dtitle">{title}</Dialog.Title>
            {sub && <p className="gl-dsub">{sub}</p>}
            {children}
          </div>
          {footer && <div className="gl-dfoot">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Field({ label, hint, error, info, children, id }: {
  label: string; hint?: ReactNode; error?: string; info?: ReactNode; children: (id: string, describedBy?: string) => ReactNode; id?: string;
}) {
  const auto = useId();
  const fid = id || auto;
  const note = error || hint ? `${fid}-note` : undefined;
  return (
    <div className="gl-field" data-error={error ? "" : undefined}>
      <div className="gl-flabel">
        <label htmlFor={fid}>{label}</label>
        {info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}
      </div>
      {children(fid, note)}
      {error ? <small id={note} className="gl-err">{error}</small> : hint ? <small id={note}>{hint}</small> : null}
    </div>
  );
}

/** Dollar input shown as "$25,200" or "$2,450.75"; blank allowed. Blurred in privacy mode until focus. */
export function MoneyInput({ id, value, onChange, describedBy, placeholder = "$0", invalid }: {
  id: string; value: string; onChange: (v: string) => void; describedBy?: string; placeholder?: string; invalid?: boolean;
}) {
  const field = useTypedNumber({ value, onChange, group: true, prefix: "$" });
  return (
    <input id={id} className="gl-input mh-amount gl-money" {...field} placeholder={placeholder}
      aria-describedby={describedBy} aria-invalid={invalid || undefined} />
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, ranges }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string;
  /** Time ranges under or over a chart: no track, like every chart range. */
  ranges?: boolean;
}) {
  return (
    <div className={ranges ? "gl-seg gl-ranges" : "gl-seg"} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="gl-switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="gl-info" aria-label={label}><Info aria-hidden /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="mh gl-pop" sideOffset={6} collisionPadding={12}>{children}</Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export type MenuAction = "open" | "edit" | "monthly" | "forecast" | "reached" | "archive" | "unarchive" | "delete";

/** Goal ⋯ menu (Figma 279:1549 card, 279:1081 drawer). */
export function GoalMenu({ label, onAction, canForecast, reached, archived, showOpen = true, triggerClass = "gl-iconbtn" }: {
  label: string; onAction: (a: MenuAction) => void; canForecast: boolean; reached: boolean; archived: boolean; showOpen?: boolean; triggerClass?: string;
}) {
  const item = (a: MenuAction, icon: ReactNode, text: string, danger = false) => (
    <DropdownMenu.Item className="gl-mitem" data-danger={danger ? "" : undefined} onSelect={() => onAction(a)}>{icon}{text}</DropdownMenu.Item>
  );
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className={triggerClass} aria-label={`More options for ${label}`}><MoreHorizontal aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh gl-menu" align="end" sideOffset={6} collisionPadding={12}>
          {showOpen && item("open", <ArrowUpRight aria-hidden />, "Open full page")}
          {item("edit", <Pencil aria-hidden />, "Edit goal")}
          {!archived && !reached && item("monthly", <CircleDollarSign aria-hidden />, "Change monthly amount")}
          {canForecast && item("forecast", <ChartLine aria-hidden />, "View in Forecast")}
          <DropdownMenu.Separator className="gl-msep" />
          {!archived && !reached && item("reached", <CircleCheck aria-hidden />, "Mark as reached")}
          {archived ? item("unarchive", <RotateCcw aria-hidden />, "Restore goal") : item("archive", <Archive aria-hidden />, "Archive")}
          {item("delete", <Trash2 aria-hidden />, "Delete goal", true)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
