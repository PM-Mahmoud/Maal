'use strict';
// lib/pii.js — strips personal identifiers from text before it leaves HelloMaal
// for a third-party tool that doesn't need them: Exa web search, Isaacus and
// embeddings always; the model gateway only when a caller passes redact: true
// (the advisor itself sees the member's data). HEL-300. Pure, no I/O.
//
// Removed: emails, Australian phone numbers, street addresses, BSBs, labelled
// account and tax file numbers, and any run of 9+ digits (TFN, ABN, Medicare,
// card and account numbers).
// Kept: dollar amounts, percentages, dates and financial years. The advisor
// needs those to answer. (advisor-memory.js redactSensitive() also strips
// amounts; that is for stored memory and analytics, not for prompts.)
//
// Best effort: a regex cannot find people's names. Covered by test/pii.test.js.

const STREET = '(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Court|Ct|Place|Pl|Lane|Ln|Crescent|Cres|Boulevard|Blvd|Parade|Pde|Way|Terrace|Tce|Highway|Hwy|Close|Cl|Circuit|Cct|Grove|Gr)';
// Title case ("12 Smith Street") or capitals ("12 SMITH STREET") with any
// street type. Lower case only with types that are not everyday words, so
// "3 years along the way" is left alone but "12 smith street" goes.
const STREET_LOWER = '(?:street|st|road|rd|avenue|ave|crescent|cres|boulevard|blvd|parade|pde|terrace|tce|highway|hwy|circuit|cct)';
const ADDRESS = new RegExp(
  `\\b\\d{1,5}[A-Za-z]?\\s+(?:(?:[A-Z][a-z']+\\s+){1,3}${STREET}|(?:[A-Z][A-Z']+\\s+){1,3}${STREET.toUpperCase()}|(?:[a-z][a-z']+\\s+){1,3}${STREET_LOWER})\\b\\.?`,
  'g',
);
const STATE_POSTCODE = /\b(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s+\d{4}\b/g;
// Starts only at the beginning of a token, with lengths capped as in RFC 5321,
// so a long run of letters with no @ is scanned once rather than from every
// position (that took seconds on a 50,000-character token).
const EMAIL = /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,63}/gi;
// 0412 345 678, (02) 9123 4567, 0412.345.678, +61 412 345 678, +61 (0)2 9123 4567.
// Not the middle of a date range ("2024-07-01 2025-06-30") and not a
// day-month-year date ("02-07-2026 03-07-2026").
const PHONE = /(?:\+61[\s.-]?(?:\(0\)|0)?[\s.-]?|\(0(?=[2-478]\))|(?<!\d[-/.])\b(?!0\d[-/.]\d{2}[-/.](?:19|20)\d{2}\b)0)[2-478]\)?(?:[\s.-]?\d){8}\b/g;

// "TFN: 123 456 78", "tax file number 12345678" (older TFNs have 8 digits).
const LABELLED_TFN = /\b(TFN|tax\s+file\s+(?:number|no\.?))(\s*[:#-]?\s*)\d(?:[ \t\u00A0\u202F-]?\d){7,8}\b/gi;
// "Account number: 123456", "Acct no 1234 5678", "A/C 123456".
// Only the account number goes: a date or financial year after it on the same
// line ("Account number: 1234 5678 2026-27 90000") and the cells after that stay.
const LABELLED_ACCOUNT = /\b((?:acc(?:oun)?t|a\/c)\.?(?:\s*(?:number|no\.?|#))?)(\s*[:#-]?\s*)(\d(?:[ \t\u00A0\u202F-]?\d){4,})\b/gi;
const LABELLED_BSB = /\b(BSB)(\s*[:#-]?\s*)\d{3}[ -]?\d{3}\b/gi;
const BSB = /(?<![$\d-])\b\d{3}-\d{3}\b(?![\d-])/g;
// Card numbers grouped with dots, spaces or hyphens: 4111.1111.1111.1111.
const GROUPED_CARD = /\b\d{4}([ .\t\u00A0\u202F-])\d{4}\1\d{4}\1\d{1,7}\b/g;
// 9+ digits, each pair joined by at most one space (ordinary, tab or
// nonbreaking) or hyphen, never a line break, so a column of figures is not
// read as one number.
const LONG_NUMBER = /\b\d(?:[ \t\u00A0\u202F-]?\d){8,}\b/g;
const CELL_SEP = /[ \t\u00A0\u202F]/;
const CELL_SPLIT = /([ \t\u00A0\u202F])/;
// Runs made only of dates or financial years ("2026-12-16", "2025-26 2026-27").
const DATE_TOKEN = '(?:(?:19|20)\\d{2}-\\d{2}(?:-\\d{2})?|\\d{2}-\\d{2}-(?:19|20)\\d{2}|(?:19|20)\\d{2})';
const DATE_RUN = new RegExp(`^${DATE_TOKEN}(?:[ \\t\\u00A0\\u202F-]${DATE_TOKEN})*$`);
// A full hyphenated date or financial year, not a bare year.
const SHAPED_DATE = /(?:19|20)\d{2}-\d{2}|\d{2}-\d{2}-(?:19|20)\d{2}/;
const DATE_CELL = new RegExp(`^${DATE_TOKEN}$`);

function passesLuhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

const TFN_WEIGHTS = [1, 4, 3, 7, 5, 8, 6, 9, 10];
function passesTfnCheck(digits) {
  return digits.length === 9 && TFN_WEIGHTS.reduce((sum, w, i) => sum + w * Number(digits[i]), 0) % 11 === 0;
}

// Keep a long digit run only when it is plainly not an identifier. Structure
// is checked before checksums, because joined dates or table cells can pass a
// card or TFN check by chance ("2026-01-01 2026-01-09", "2026-27 90000"):
// - a run of dates that includes a shaped date or financial year;
// - a table row of a year or date and whole amounts (see yearAndAmountRow),
//   with any cell that checks out as a tax file number taken out;
// - otherwise, anything that checks out as a card or tax file number goes;
// - a whole dollar amount ("$1250000000", "1250000000.50") stays;
// - a run of bare years stays.
function longNumber(match, offset, whole) {
  if (DATE_RUN.test(match) && SHAPED_DATE.test(match)) return match;
  const row = yearAndAmountRow(match);
  if (row !== null) return row;
  const digits = match.replace(/\D/g, '');
  if (passesTfnCheck(digits) || (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits))) return '[number]';
  if (digits === match) {
    if (whole[offset - 1] === '$') return match;
    if (/^\.\d{2}(?!\d)/.test(whole.slice(offset + match.length, offset + match.length + 4))) return match;
  }
  return DATE_RUN.test(match) ? match : '[number]';
}

// A table row such as "2026-27 90000 9500" or "2026 150000 160000":
// space-separated cells, at least one a year or date, the rest whole amounts
// of up to 10 digits with no leading zero (a lone 0 is an amount). Returns the row to keep, or null
// when the run is not such a row and must be judged whole. Not a row:
// - a card layout (4-4-4 then 1 to 7 digits, "2012 3456 7890 1234") or a
//   Medicare layout (4-5-1, with an optional issue digit), whatever the first
//   group looks like;
// - a cell of more than 10 digits ("2026 4111111111111111");
// - hyphen-grouped digits that are not dates.
// Inside a row, a 9-digit cell that passes the tax file number check is
// replaced and the rest kept ("2026 123456782" -> "2026 [number]"); three
// 3-digit cells that pass it make the whole run go. A real amount passes that check about
// 1 time in 11 and is lost, which is the safe way round.
function yearAndAmountRow(match) {
  const parts = match.split(CELL_SPLIT);
  const cells = parts.filter((_, i) => i % 2 === 0);
  if (cells.length < 2 || !cells.some((c) => DATE_CELL.test(c))) return null;
  if (!cells.some((c) => !DATE_CELL.test(c))) return null;
  const lens = cells.map((c) => (/^\d+$/.test(c) ? c.length : -1)).join(',');
  if (/^4,4,4,[1-7]$/.test(lens) || /^4,5,1(,1)?$/.test(lens)) return null;
  const marked = new Set();
  cells.forEach((c, i) => {
    if (/^\d{9}$/.test(c) && passesTfnCheck(c)) marked.add(i);
  });
  // Three-digit groups that pass the TFN check may be part of a longer number
  // with the year ("no. 2026 123 456 782"), so the whole run goes.
  for (let i = 0; i + 3 <= cells.length; i++) {
    const trio = cells.slice(i, i + 3);
    if (trio.every((t) => /^\d{3}$/.test(t)) && passesTfnCheck(trio.join(''))) return null;
  }
  const ok = cells.every((c, i) => marked.has(i) || DATE_CELL.test(c) || /^(?:0|[1-9]\d{0,9})$/.test(c));
  if (!ok) return null;
  return parts.map((p, i) => (i % 2 === 0 && marked.has(i / 2) ? '[number]' : p)).join('');
}

// The labelled account number, up to the first date or financial year cell.
function labelledAccount(_m, label, sep, number) {
  const parts = number.split(CELL_SPLIT);
  const cut = parts.findIndex((p, i) => i > 0 && i % 2 === 0 && DATE_CELL.test(p) && SHAPED_DATE.test(p));
  if (cut === -1) return `${label}${sep}[account]`;
  return `${label}${sep}[account]${parts.slice(cut - 1).join('')}`;
}

function redactIdentifiers(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(EMAIL, '[email]')
    .replace(PHONE, '[phone]')
    .replace(ADDRESS, '[address]')
    .replace(STATE_POSTCODE, '[address]')
    .replace(LABELLED_TFN, '$1$2[tfn]')
    .replace(LABELLED_BSB, '$1$2[bsb]')
    .replace(LABELLED_ACCOUNT, labelledAccount)
    .replace(BSB, '[bsb]')
    .replace(GROUPED_CARD, '[number]')
    .replace(LONG_NUMBER, longNumber);
}

/** Chat messages with every string `content` redacted. Other fields are kept. */
function redactMessages(messages) {
  return (messages || []).map((m) => (
    m && typeof m.content === 'string' ? { ...m, content: redactIdentifiers(m.content) } : m
  ));
}

module.exports = { redactIdentifiers, redactMessages };
