/**
 * "How to cancel" guide for common Australian subscriptions (HEL-312).
 *
 * The entries live in shared/cancel-guide.json. Each has keywords to match a
 * recurring item's merchant, the merchant's own cancellation page, 2 to 4 short
 * steps and the day a person opened that page and checked the steps.
 *
 * Matching is deterministic: the merchant name is lower-cased and every run of
 * characters other than a-z and 0-9 becomes one space ("NETFLIX.COM" becomes
 * "netflix com"). A keyword matches when it appears as whole words. When more
 * than one keyword matches, the longest wins, then the earlier entry, so
 * "amazon prime video" beats "amazon".
 *
 * HelloMaal never cancels for the member: the guide only links out.
 */

/** Lower-case, accents dropped, anything but a-z0-9 collapsed to one space. */
export function normaliseMerchant(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The guide entry for a merchant name, or null. Entries without a `reviewed`
 * date are never returned, so an unchecked link can't reach a member.
 */
export function findCancelGuide(merchant, entries) {
  const name = normaliseMerchant(merchant);
  if (!name || !Array.isArray(entries)) return null;
  const hay = ` ${name} `;
  let best = null;
  let bestLen = 0;
  for (const e of entries) {
    if (!e || !e.reviewed || !Array.isArray(e.match)) continue;
    for (const kw of e.match) {
      const k = normaliseMerchant(kw);
      if (k && k.length > bestLen && hay.includes(` ${k} `)) {
        best = e;
        bestLen = k.length;
      }
    }
  }
  return best;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Problems with the guide data, as strings (empty when it is valid). Used by
 * test/cancel-guide.test.js so a bad edit to the JSON fails CI.
 */
export function validateCancelGuide(entries) {
  const errors = [];
  if (!Array.isArray(entries) || entries.length === 0) return ["guide has no entries"];
  const ids = new Set();
  const owner = new Map();
  for (const [i, e] of entries.entries()) {
    const at = e?.id || `#${i}`;
    if (!e || typeof e !== "object") { errors.push(`${at}: not an object`); continue; }
    if (!/^[a-z0-9-]+$/.test(e.id || "")) errors.push(`${at}: id must be lower-case kebab`);
    if (ids.has(e.id)) errors.push(`${at}: duplicate id`);
    ids.add(e.id);
    if (!e.name || typeof e.name !== "string") errors.push(`${at}: missing name`);
    let url = null;
    try { url = new URL(e.url); } catch { /* reported below */ }
    if (!url || url.protocol !== "https:") errors.push(`${at}: url must be https`);
    if (!Array.isArray(e.steps) || e.steps.length < 2 || e.steps.length > 4) errors.push(`${at}: needs 2 to 4 steps`);
    else if (e.steps.some((s) => typeof s !== "string" || !s.trim() || s.length > 160)) errors.push(`${at}: each step is 1 to 160 characters`);
    if (!ISO_DAY.test(e.reviewed || "") || Number.isNaN(Date.parse(e.reviewed))) errors.push(`${at}: reviewed must be YYYY-MM-DD`);
    if (e.note != null && (typeof e.note !== "string" || e.note.length > 200)) errors.push(`${at}: note is a string up to 200 characters`);
    if (!Array.isArray(e.match) || e.match.length === 0) { errors.push(`${at}: needs match keywords`); continue; }
    for (const kw of e.match) {
      const k = normaliseMerchant(kw);
      if (k !== kw) errors.push(`${at}: keyword "${kw}" must be written normalised as "${k}"`);
      if (k.length < 3) errors.push(`${at}: keyword "${kw}" is too short`);
      if (owner.has(k) && owner.get(k) !== e.id) errors.push(`${at}: keyword "${k}" also belongs to ${owner.get(k)}`);
      owner.set(k, e.id);
    }
  }
  return errors;
}
