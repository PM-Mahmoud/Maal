// Numbers typed as text. The point is kept, so "2,450.75" never becomes
// 245075, and what someone typed stays as they typed it until they leave the
// field (useTypedNumber). Tested in test/typed-number.test.js.

/** Digits, one point and (if allowed) a leading minus. Extra decimals are dropped. */
export function cleanNumber(raw, { decimals = 2, negative = false, digits = 10 } = {}) {
  const s = String(raw ?? "");
  const minus = negative && /^\s*[-\u2212]/.test(s) ? "-" : "";
  const [whole, ...rest] = s.replace(/[^\d.]/g, "").split(".");
  const int = whole.slice(0, digits).replace(/^0+(?=\d)/, "");
  if (!rest.length) return minus + int;
  return `${minus}${int || "0"}.${rest.join("").slice(0, Math.max(decimals, 1))}`;
}

/** True when text holds something a number field leaves out. Spaces and commas go quietly, and so does a second point. */
export function hasOtherCharacters(raw, { negative = false } = {}) {
  const s = String(raw ?? "").trim();
  return /[^\d.,\s]/.test(negative ? s.replace(/^[-\u2212]/, "") : s);
}

/** The value behind cleaned text: "" while there is no number yet. Whole-number fields ignore what follows the point. */
export function numberValue(text, { decimals = 2 } = {}) {
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!m) return "";
  const part = decimals ? (m[3] || "").slice(0, decimals).replace(/0+$/, "") : "";
  const n = part ? `${m[2]}.${part}` : m[2];
  return Number(n) === 0 ? "0" : m[1] + n;
}

/** "12345.6" → "12,345.6", keeping an unfinished "12345." as it is. */
export function groupNumber(text) {
  const [int, ...rest] = String(text).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+$)/g, ",");
  return rest.length ? `${grouped}.${rest[0]}` : grouped;
}
