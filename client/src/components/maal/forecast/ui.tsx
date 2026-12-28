// Shared building blocks for the Forecast page (Figma page 24): dialogs that
// become bottom sheets on phones, floating-label fields, switches, segmented
// controls and (i) popovers. Pop-ups carry the "mh" class so tokens resolve.
import { useId, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeft, ChevronDown, Info, X } from "lucide-react";
import { useTypedNumber } from "@/lib/useTypedNumber";

export function FcDialog({ open, onOpenChange, label, onBack, children, footer, size = "md", describedBy }: {
  open: boolean; onOpenChange: (open: boolean) => void; label: string; onBack?: () => void;
  children: ReactNode; footer?: ReactNode; size?: "sm" | "md"; describedBy?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fc-scrim" />
        <Dialog.Content className="mh fc-dialog" data-size={size} aria-describedby={describedBy}>
          <DialogHead label={label} onBack={onBack} />
          <div className="fc-dbody">{children}</div>
          {footer && <div className="fc-dfoot">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DialogHead({ label, onBack }: { label: string; onBack?: () => void }) {
  return (
    <>
      <span className="fc-grabber" aria-hidden />
      <div className="fc-dhead">
        {onBack && <button type="button" className="fc-iconbtn" aria-label="Back" onClick={onBack}><ArrowLeft aria-hidden /></button>}
        <Dialog.Title className="fc-dlabel">{label}</Dialog.Title>
        <Dialog.Close className="fc-iconbtn" aria-label="Close"><X aria-hidden /></Dialog.Close>
      </div>
    </>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="fc-switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="fc-info" aria-label={label}><Info aria-hidden /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="mh fc-pop" sideOffset={6} collisionPadding={12}>{children}</Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type FieldProps = { label: string; hint?: ReactNode; error?: string; info?: ReactNode; disabled?: boolean };

function Shell({ id, label, hint, error, info, children, trailing }: FieldProps & { id: string; children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="fc-field" data-error={error ? "" : undefined}>
      <div className="fc-fl">
        <label htmlFor={id} className="fc-fl-label">{label}</label>
        <div className="fc-fl-row">{children}{trailing}{info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}</div>
      </div>
      {error ? <small id={`${id}-note`} className="fc-err">{error}</small> : hint ? <small id={`${id}-note`}>{hint}</small> : null}
    </div>
  );
}

export function TextField({ value, onChange, maxLength = 60, ...rest }: FieldProps & { value: string; onChange: (v: string) => void; maxLength?: number }) {
  const id = useId();
  return (
    <Shell id={id} {...rest}>
      <input id={id} value={value} maxLength={maxLength} disabled={rest.disabled} onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!rest.error} aria-describedby={rest.error || rest.hint ? `${id}-note` : undefined} />
    </Shell>
  );
}

/**
 * Numbers typed as text so a field can be blank; prefix $ or suffix %, "a year"
 * etc. Money takes cents, `decimals` allows finer amounts (rates, share prices)
 * and anything else is a whole number.
 */
export function NumberField({ value, onChange, prefix, suffix, money, decimals = false, negative, ...rest }: FieldProps & {
  value: number | string | null | undefined; onChange: (v: string) => void; prefix?: string; suffix?: string; money?: boolean; decimals?: boolean; negative?: boolean;
}) {
  const id = useId();
  const field = useTypedNumber({ value, onChange, group: money, decimals: decimals ? 4 : money ? 2 : 0, negative });
  return (
    <Shell id={id} {...rest} trailing={suffix ? <span className="fc-fl-unit">{suffix}</span> : undefined}>
      {prefix && <span className="fc-fl-unit">{prefix}</span>}
      <input id={id} {...field} disabled={rest.disabled} className={money ? "mh-amount" : undefined}
        aria-invalid={!!rest.error} aria-describedby={rest.error || rest.hint ? `${id}-note` : undefined} />
    </Shell>
  );
}

/** Four digits kept as text, because NT postcodes start with 0. */
export function PostcodeField({ value, onChange, ...rest }: FieldProps & { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <Shell id={id} {...rest}>
      <input id={id} inputMode="numeric" value={value} maxLength={4} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
        aria-invalid={!!rest.error} aria-describedby={rest.error || rest.hint ? `${id}-note` : undefined} />
    </Shell>
  );
}

export function SelectField({ value, onChange, options, ...rest }: FieldProps & {
  value: string; onChange: (v: string) => void; options: { value: string; label: string; disabled?: boolean }[];
}) {
  const id = useId();
  return (
    <Shell id={id} {...rest} trailing={<ChevronDown aria-hidden className="fc-fl-chev" />}>
      <select id={id} value={value} disabled={rest.disabled} onChange={(e) => onChange(e.target.value)}
        aria-describedby={rest.error || rest.hint ? `${id}-note` : undefined}>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
    </Shell>
  );
}

export function DateField({ value, onChange, ...rest }: FieldProps & { value: string | null | undefined; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <Shell id={id} {...rest}>
      <input id={id} type="date" value={value || ""} disabled={rest.disabled} onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!rest.error} aria-describedby={rest.error || rest.hint ? `${id}-note` : undefined} />
    </Shell>
  );
}

export function ToggleRow({ label, hint, checked, onChange, disabled }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="fc-toggle-row">
      <div><span className="fc-toggle-label">{label}</span>{hint && <small>{hint}</small>}</div>
      <Switch label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; sub?: string }[]; label: string;
}) {
  return (
    <div className="fc-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}

export function Note({ children, tone = "sage" }: { children: ReactNode; tone?: "sage" | "muted" }) {
  return <p className="fc-note" data-tone={tone}>{children}</p>;
}
