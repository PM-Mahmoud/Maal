import { useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { useField } from "./field-context";
import { cleanNumber, groupNumber, hasOtherCharacters, numberValue, type NumberOptions } from "./typed-number.mjs";

/**
 * Input props for a number typed as text. While someone types, the field shows
 * their own text (so "2." and a cleared field stay put). After they leave it,
 * the text stays while it means the saved value, so "12.50" keeps its zero. `onChange` gets "" or a plain number like "2450.75".
 * Letters are left out as they are typed or pasted, and the form box around
 * the input says "Numbers only".
 */
export function useTypedNumber({ value, onChange, group = false, max, ...options }: NumberOptions & {
  value: number | string | null | undefined; onChange: (v: string) => void; group?: boolean; /** The most the box holds: more becomes this. */ max?: number;
}) {
  const { flagNumbersOnly } = useField();
  const [text, setText] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [, redraw] = useState(0);
  // Commas come and go as someone types, so put the cursor back after the same digit.
  const cursor = useRef<{ el: HTMLInputElement; kept: number } | null>(null);
  useLayoutEffect(() => {
    if (!cursor.current) return;
    const { el, kept } = cursor.current;
    cursor.current = null;
    if (document.activeElement !== el) return;
    let at = 0;
    for (let left = kept; at < el.value.length && left > 0; at++) if (el.value[at] !== ",") left--;
    el.setSelectionRange(at, at);
  });
  const saved = value == null ? "" : String(value).replace(/,/g, "");
  const same = text !== null && text !== "" && saved !== "" && Number(text) === Number(saved);
  const raw = text !== null && (typing || same) ? text : saved;
  return {
    value: group ? groupNumber(raw) : raw,
    // The number pads on phones have no minus sign.
    inputMode: options.negative ? "text" as const : "decimal" as const,
    autoComplete: "off",
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const el = e.target;
      const typed = cleanNumber(el.value, options);
      const next = max != null && Number(typed) > max ? String(max) : typed;
      cursor.current = { el, kept: cleanNumber(el.value.slice(0, el.selectionStart ?? el.value.length), options).length };
      flagNumbersOnly(hasOtherCharacters(el.value, options));
      setText(next);
      setTyping(true);
      redraw((n) => n + 1);
      onChange(numberValue(next, options));
    },
    onBlur: () => { setTyping(false); setText((t) => t && t.replace(/\.$/, "")); },
  };
}
