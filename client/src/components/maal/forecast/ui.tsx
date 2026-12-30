// Shared building blocks for the Forecast page (Figma page 24): dialogs that
// become bottom sheets on phones, floating-label fields, switches, segmented
// controls and (i) popovers. Pop-ups carry the "mh" class so tokens resolve.
import { type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeft, Info, X } from "lucide-react";
import * as Form from "../form/Field";

export function FcDialog({ open, onOpenChange, label, onBack, children, footer, size = "md", describedBy }: {
  open: boolean; onOpenChange: (open: boolean) => void; label: string; onBack?: () => void;
  children: ReactNode; footer?: ReactNode; size?: "sm" | "md" | "side"; describedBy?: string;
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

// Forecast names for the shared form boxes; `info` is the text behind an (i).
type FieldProps = { label: string; hint?: ReactNode; error?: string; info?: ReactNode; disabled?: boolean; id?: string };
const tip = (label: string, info: ReactNode) => (info ? <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip> : undefined);

export function TextField({ info, maxLength = 60, ...rest }: FieldProps & { value: string; onChange: (v: string) => void; maxLength?: number }) {
  return <Form.TextField {...rest} maxLength={maxLength} info={tip(rest.label, info)} />;
}

/** Money takes cents, `decimals` allows finer amounts (rates, share prices) and anything else is a whole number. */
export function NumberField({ info, prefix, suffix, money, decimals = false, ...rest }: FieldProps & {
  value: number | string | null | undefined; onChange: (v: string) => void; prefix?: string; suffix?: string; money?: boolean; decimals?: boolean; negative?: boolean;
}) {
  return <Form.NumberField {...rest} info={tip(rest.label, info)} unit={suffix} dollars={money ? prefix ?? "$" : undefined} decimals={decimals ? 4 : money ? 2 : 0} />;
}

/** Four digits kept as text, because NT postcodes start with 0. */
export function PostcodeField({ info, ...rest }: FieldProps & { value: string; onChange: (v: string) => void }) {
  return <Form.TextField {...rest} info={tip(rest.label, info)} only={/\d/} inputMode="numeric" maxLength={4} />;
}

export function SelectField({ info, ...rest }: FieldProps & { value: string; onChange: (v: string) => void; options: Form.Option[] }) {
  return <Form.SelectField {...rest} info={tip(rest.label, info)} />;
}

export function DateField({ info, value, ...rest }: FieldProps & { max?: string; value: string | null | undefined; onChange: (v: string) => void }) {
  return <Form.DateField {...rest} value={value || ""} info={tip(rest.label, info)} />;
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
