/**
 * Reading an amount of money someone typed. One rule for the forms that use it,
 * so "10k", "$1,234.50" and "-250" mean what they say, and text that can't be
 * read is refused instead of being saved as $0. Covered by test/typed-money.test.js.
 */

/** Under $1 billion: a typo guard that also keeps every figure exact. */
export const MAX_TYPED_MONEY = 999999999;

// Sign, currency, sign ("-$250" and "$-250"), whole dollars with or without
// proper thousands commas, cents, then k or m.
const AMOUNT = /^(-?)(?:(?:aud|a)?\$|aud)?(-?)(\d{1,3}(?:,\d{3})+|\d*)(\.\d*)?([km]?)$/i;
const TIMES = { k: 1000, m: 1000000 };

/** The amount in dollars and cents; null when blank; undefined when it can't be read. */
export function readMoney(raw) {
  let text = String(raw ?? "").replace(/\s/g, "").replace(/[−–—]/g, "-");
  if (!text) return null;
  // Bank statements write an overdrawn balance as (250.00).
  const bracketed = /^\(([^-]+)\)$/.exec(text);
  if (bracketed) text = bracketed[1];
  const m = AMOUNT.exec(text);
  if (!m || (m[1] && m[2]) || !/\d/.test(text)) return undefined;
  const dollars = Number(`${m[3].replace(/,/g, "") || 0}${m[4] || ""}`) * (TIMES[m[5].toLowerCase()] || 1);
  const value = Math.round((dollars + Number.EPSILON) * 100) / 100;
  return value && (bracketed || m[1] || m[2]) ? -value : value;
}

/**
 * One money field, checked before it is saved. Returns { value, error }: value
 * is whole dollars (the account tables store whole dollars) or null when an
 * optional field is blank, and error is the sentence to show, or null.
 */
export function checkMoney(raw, { label = "Amount", required = true, allowNegative = false } = {}) {
  const fail = (error) => ({ value: null, error });
  const n = readMoney(raw);
  if (n === null) return required ? fail(`${label} is blank. Enter an amount, or 0.`) : { value: null, error: null };
  if (n === undefined) return fail(`${label} needs to be a number, such as 2,500.`);
  if (n < 0 && !allowNegative) return fail(`${label} can’t be a minus amount.`);
  if (Math.abs(n) > MAX_TYPED_MONEY) return fail(`${label} needs to be under $1 billion.`);
  // Half dollars round away from zero, so -$2.50 and $2.50 round the same way.
  const whole = Math.round(Math.abs(n));
  return { value: n < 0 && whole ? -whole : whole, error: null };
}

/**
 * Formats a money field as it is typed: "1234.5" becomes "$1,234.5" and "10k"
 * becomes "$10,000". Anything else stays as typed, so the form can refuse it.
 */
export function maskMoney(text) {
  const typed = String(text ?? "");
  if (/^[\s$,.\d]*$/.test(typed)) {
    const [whole, ...rest] = typed.replace(/[\s$,]/g, "").split(".");
    if (!whole && !rest.length) return "";
    const cents = rest.length ? `.${rest.join("").slice(0, 2)}` : "";
    return `$${Number(whole || 0).toLocaleString("en-AU")}${cents}`;
  }
  const n = /[km]\s*$/i.test(typed) ? readMoney(typed) : undefined;
  return typeof n === "number" && n >= 0 ? maskMoney(String(n)) : typed;
}
