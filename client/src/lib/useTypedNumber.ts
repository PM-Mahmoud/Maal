import { useState, type ChangeEvent } from "react";
import { cleanNumber, groupNumber, numberValue, type NumberOptions } from "./typed-number.mjs";

/**
 * Input props for a number typed as text. While someone types, the field shows
 * their own text (so "2." and a cleared field stay put); leaving it shows the
 * saved value again. `onChange` gets "" or a plain number like "2450.75".
 */
export function useTypedNumber({ value, onChange, group = false, prefix = "", ...options }: NumberOptions & {
  value: number | string | null | undefined; onChange: (v: string) => void; group?: boolean; prefix?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const raw = text ?? (value == null ? "" : String(value));
  return {
    value: raw === "" ? "" : prefix + (group ? groupNumber(raw) : raw),
    // The number pads on phones have no minus sign.
    inputMode: options.negative ? "text" as const : "decimal" as const,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const next = cleanNumber(e.target.value, options);
      setText(next);
      onChange(numberValue(next, options));
    },
    onBlur: () => setText(null),
  };
}
