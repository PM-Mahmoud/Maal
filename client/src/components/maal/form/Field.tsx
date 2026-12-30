// The one form box for every form in the app (DESIGN.md section 5, Input).
// The label sits inside the empty box, then shrinks and stays at the top.
// Number boxes take numbers only and say so when something else is typed.
import { Why } from "../MoreText";
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import { ChevronDown } from "lucide-react";
import { FieldContext, useField } from "@/lib/field-context";
import { useTypedNumber } from "@/lib/useTypedNumber";
import type { NumberOptions } from "@/lib/typed-number.mjs";
import "./field.css";

const WARN_MS = 4000;

export type FieldProps = {
  label: string;
  hint?: ReactNode;
  /** The reasoning behind the hint, folded under it. */
  why?: ReactNode;
  whyLabel?: string;
  error?: ReactNode;
  /** An (i) button or tip, at the right of the box. */
  info?: ReactNode;
  id?: string;
  className?: string;
};

/** "Numbers only" under a box: on when a letter is left out, off at the next number or after 4 seconds. */
function useNumbersOnly() {
  const [on, setOn] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flag = useCallback((left: boolean) => {
    window.clearTimeout(timer.current);
    setOn(left);
    if (left) timer.current = window.setTimeout(() => setOn(false), WARN_MS);
  }, []);
  return [on, flag] as const;
}

/** The box, its label and the line under it. Put one of the controls below inside. */
export function Field({ label, hint, why, whyLabel, error, info, id, className, prefix, trailing, area, bare, children }: FieldProps & {
  prefix?: ReactNode; trailing?: ReactNode; area?: boolean;
  /** For tables and rows that name the box themselves: no label, 44px high. */
  bare?: boolean; children: ReactNode;
}) {
  const auto = useId();
  const fid = id || auto;
  const [numbersOnly, flagNumbersOnly] = useNumbersOnly();
  const bad = numbersOnly || !!error;
  const note = bad ? `${fid}-err` : hint ? `${fid}-hint` : undefined;
  const ctx = useMemo(() => ({ id: fid, describedBy: note, invalid: bad, flagNumbersOnly }), [fid, note, bad, flagNumbersOnly]);
  return (
    <div className={`mf${bare ? " mf--bare" : ""}${className ? ` ${className}` : ""}`}>
      <div className="mf-box" data-bad={bad || undefined} data-area={area || undefined} data-suffix={typeof trailing === "string" ? "" : undefined}>
        {!bare && <label className="mf-label" htmlFor={fid}>{label}</label>}
        {prefix && <span className="mf-prefix" aria-hidden>{prefix}</span>}
        <FieldContext.Provider value={ctx}>{children}</FieldContext.Provider>
        {trailing && <span className="mf-trailing" aria-hidden={typeof trailing !== "string" || undefined}>{trailing}</span>}
        {info && <span className="mf-info">{info}</span>}
      </div>
      {numbersOnly ? <p id={note} className="mf-err" role="alert">Numbers only</p>
        : error ? <p id={note} className="mf-err" role="alert">{error}</p>
        : hint && why ? <div className="mf-hint"><Why id={note} hint={hint} label={whyLabel}>{why}</Why></div>
        : hint ? <p id={note} className="mf-hint">{hint}</p> : null}
    </div>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "id" | "prefix">;

/** A placeholder shows only while the box is empty and in use, so it never sits under the label. */
export function Input({ value, onChange, only, placeholder = " ", ...rest }: InputProps & {
  value: string; onChange: (v: string) => void;
  /** Characters the box takes, such as /[\d/]/ for a date typed as text. Others are left out, with "Numbers only". */
  only?: RegExp;
}) {
  const { id, describedBy, invalid, flagNumbersOnly } = useField();
  // Keep the cursor where it was when a character is left out mid-way.
  const cursor = useRef<{ el: HTMLInputElement; at: number } | null>(null);
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    const c = cursor.current;
    cursor.current = null;
    if (c && document.activeElement === c.el) c.el.setSelectionRange(c.at, c.at);
  });
  return (
    <input {...rest} id={id} value={value} placeholder={placeholder || " "} aria-invalid={invalid || undefined} aria-describedby={describedBy}
      onChange={(e) => {
        if (!only) return onChange(e.target.value);
        const el = e.target;
        const keep = (s: string) => [...s].filter((c) => only.test(c) || c === " ").join("");
        const kept = keep(el.value);
        flagNumbersOnly(kept !== el.value);
        if (kept !== el.value) { cursor.current = { el, at: keep(el.value.slice(0, el.selectionStart ?? el.value.length)).length }; redraw((n) => n + 1); }
        onChange(kept);
      }} />
  );
}

export type NumberInputProps = Omit<InputProps, "max"> & NumberOptions & {
  value: number | string | null | undefined; onChange: (v: string) => void; group?: boolean; max?: number;
};

export function NumberInput({ value, onChange, group, decimals, negative, digits, max, placeholder = " ", onBlur, ...rest }: NumberInputProps) {
  const { id, describedBy, invalid } = useField();
  const typed = useTypedNumber({ value, onChange, group, decimals, negative, digits, max });
  return (
    <input pattern={negative ? ".*\\d.*" : undefined} title={negative ? "Enter a number" : undefined} {...rest} {...typed} id={id} placeholder={placeholder || " "} aria-invalid={invalid || undefined} aria-describedby={describedBy}
      onBlur={(e) => { typed.onBlur(); onBlur?.(e); }} />
  );
}

export function Select({ value, onChange, children, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "id"> & { onChange: (v: string) => void }) {
  const { id, describedBy, invalid } = useField();
  return <select {...rest} id={id} value={value} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)}>{children}</select>;
}

export function Area({ value, onChange, placeholder = " ", ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "id" | "value"> & { value: string; onChange: (v: string) => void }) {
  const { id, describedBy, invalid } = useField();
  return <textarea {...rest} id={id} value={value} placeholder={placeholder || " "} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />;
}

// ── The five boxes forms use ────────────────────────────────────────────────

const split = <T extends FieldProps>({ label, hint, why, whyLabel, error, info, id, className, ...rest }: T) => ({ box: { label, hint, why, whyLabel, error, info, id, className }, rest });

export function TextField(props: FieldProps & Parameters<typeof Input>[0]) {
  const { box, rest } = split(props);
  return <Field {...box}><Input maxLength={120} {...rest} /></Field>;
}

/**
 * Units live in the label: "%" follows it ("Deposit %"), any other unit goes in
 * brackets ("Vesting period (months)"). Dollars show "$" once there is a figure.
 */
export function NumberField({ unit, dollars, decimals, group = !!dollars, ...props }: FieldProps & Omit<NumberInputProps, "className" | "group"> & { group?: boolean; unit?: string; dollars?: boolean | string }) {
  const { box, rest } = split(props);
  const label = !unit || box.label.includes(unit === "%" ? "%" : `(${unit}`) ? box.label : unit === "%" ? `${box.label} %` : `${box.label} (${unit})`;
  return (
    <Field {...box} label={label} prefix={dollars ? (dollars === true ? "$" : dollars) : undefined}>
      <NumberInput {...rest} group={group} decimals={decimals ?? (dollars ? 2 : 0)} className={dollars ? "mh-amount" : undefined} />
    </Field>
  );
}

export type Option = { value: string; label: string; disabled?: boolean };

export function SelectField({ options, leading, placeholder, ...props }: FieldProps & Omit<Parameters<typeof Select>[0], "className" | "children" | "value"> & {
  value: string; options: Option[]; leading?: ReactNode; placeholder?: string;
}) {
  const { box, rest } = split(props);
  return (
    <Field {...box} prefix={leading} trailing={<ChevronDown />}>
      <Select {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </Select>
    </Field>
  );
}

export function DateField(props: FieldProps & Parameters<typeof Input>[0]) {
  const { box, rest } = split(props);
  return <Field {...box}><Input {...rest} type="date" /></Field>;
}

export function AreaField(props: FieldProps & Parameters<typeof Area>[0]) {
  const { box, rest } = split(props);
  return <Field {...box} area><Area rows={3} {...rest} /></Field>;
}
