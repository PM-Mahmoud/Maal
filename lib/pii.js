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
const ADDRESS = new RegExp(`\\b\\d{1,5}[A-Za-z]?\\s+(?:[A-Z][a-z']+\\s+){1,3}${STREET}\\b\\.?`, 'g');
const STATE_POSTCODE = /\b(?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT)\s+\d{4}\b/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// 0412 345 678, (02) 9123 4567, 0412.345.678, +61 412 345 678, +61 (0)2 9123 4567.
// Not the middle of a date range ("2024-07-01 2025-06-30").
const PHONE = /(?:\+61[\s.-]?(?:\(0\)|0)?[\s.-]?|\(0(?=[2-478]\))|(?<!\d[-/.])\b0)[2-478]\)?(?:[\s.-]?\d){8}\b/g;

// "TFN: 123 456 78", "tax file number 12345678" (older TFNs have 8 digits).
const LABELLED_TFN = /\b(TFN|tax\s+file\s+(?:number|no\.?))(\s*[:#-]?\s*)\d(?:[ -]?\d){7,8}\b/gi;
// "Account number: 123456", "Acct no 1234 5678", "A/C 123456".
const LABELLED_ACCOUNT = /\b((?:acc(?:oun)?t|a\/c)\.?(?:\s*(?:number|no\.?|#))?)(\s*[:#-]?\s*)\d(?:[ -]?\d){4,}\b/gi;
const LABELLED_BSB = /\b(BSB)(\s*[:#-]?\s*)\d{3}[ -]?\d{3}\b/gi;
const BSB = /(?<![$\d-])\b\d{3}-\d{3}\b(?![\d-])/g;
// Card numbers grouped with dots, spaces or hyphens: 4111.1111.1111.1111.
const GROUPED_CARD = /\b\d{4}([ .-])\d{4}\1\d{4}\1\d{1,7}\b/g;
// 9+ digits, each pair joined by at most one space or hyphen (never a line
// break, so a column of figures is not read as one number).
const LONG_NUMBER = /\b\d(?:[ -]?\d){8,}\b/g;
// Runs made only of dates or financial years ("2026-12-16", "2025-26 2026-27").
const DATE_TOKEN = '(?:(?:19|20)\\d{2}-\\d{2}(?:-\\d{2})?|\\d{2}-\\d{2}-(?:19|20)\\d{2}|(?:19|20)\\d{2})';
const DATE_RUN = new RegExp(`^${DATE_TOKEN}(?:[ -]${DATE_TOKEN})*$`);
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

// Keep a long digit run only when it is plainly not an identifier: a whole
// dollar amount ("$1250000000", "1250000000.50"), or a run of dates that does
// not also check out as a card or tax file number.
function longNumber(match, offset, whole) {
  const digits = match.replace(/\D/g, '');
  // Anything that checks out as a card or tax file number goes, whatever is around it.
  if (passesTfnCheck(digits) || (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits))) return '[number]';
  if (digits === match) {
    if (whole[offset - 1] === '$') return match;
    if (/^\.\d{2}(?!\d)/.test(whole.slice(offset + match.length, offset + match.length + 4))) return match;
  }
  if (DATE_RUN.test(match)) return match;
  return isYearAndAmountRow(match) ? match : '[number]';
}

// A table row such as "2026-27 90000" or "2026 150000 160000": space-separated
// cells, at least one a year or date, the rest whole amounts with no leading
// zero. Amount cells need 5+ digits, or 4 when there is only one, so a card
// grouped in fours ("2012 3456 7890 1234") still goes. Hyphen-grouped digits
// that are not dates never count as a cell.
function isYearAndAmountRow(match) {
  const cells = match.split(' ');
  if (cells.length < 2 || !cells.some((c) => DATE_CELL.test(c))) return false;
  const amounts = cells.filter((c) => !DATE_CELL.test(c));
  if (!amounts.length) return false;
  const minDigits = amounts.length === 1 ? 4 : 5;
  return amounts.every((c) => /^[1-9]\d*$/.test(c) && c.length >= minDigits);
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
    .replace(LABELLED_ACCOUNT, '$1$2[account]')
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
