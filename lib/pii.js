'use strict';
// lib/pii.js — strips personal identifiers from text before it leaves HelloMaal
// for a third-party model provider (HEL-300). Pure, no I/O.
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
const PHONE = /(?:\+61\s?|\b0)[2-478](?:[\s-]?\d){8}\b/g;

// "TFN: 123 456 78", "tax file number 12345678" (older TFNs have 8 digits).
const LABELLED_TFN = /\b(TFN|tax\s+file\s+(?:number|no\.?))(\s*[:#-]?\s*)\d(?:[ -]?\d){7,8}\b/gi;
// "Account number: 123456", "Acct no 1234 5678", "A/C 123456".
const LABELLED_ACCOUNT = /\b((?:acc(?:oun)?t|a\/c)\.?(?:\s*(?:number|no\.?|#))?)(\s*[:#-]?\s*)\d(?:[ -]?\d){4,}\b/gi;
const LABELLED_BSB = /\b(BSB)(\s*[:#-]?\s*)\d{3}[ -]?\d{3}\b/gi;
const BSB = /(?<![$\d-])\b\d{3}-\d{3}\b(?![\d-])/g;
// 9+ digits, each pair joined by at most one space or hyphen (never a line
// break, so a column of figures is not read as one number). Not a dollar
// amount and not the whole part of a decimal.
const LONG_NUMBER = /(?<![$\d.,])\b\d(?:[ -]?\d){8,}\b(?!\.\d)/g;
// Runs made only of dates or financial years ("2026-12-16", "2025-26 2026-27").
const DATE_TOKEN = '(?:(?:19|20)\\d{2}-\\d{2}(?:-\\d{2})?|\\d{2}-\\d{2}-(?:19|20)\\d{2}|(?:19|20)\\d{2})';
const DATE_RUN = new RegExp(`^${DATE_TOKEN}(?:[ -]${DATE_TOKEN})*$`);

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
    .replace(LONG_NUMBER, (m) => (DATE_RUN.test(m) ? m : '[number]'));
}

/** Chat messages with every string `content` redacted. Other fields are kept. */
function redactMessages(messages) {
  return (messages || []).map((m) => (
    m && typeof m.content === 'string' ? { ...m, content: redactIdentifiers(m.content) } : m
  ));
}

module.exports = { redactIdentifiers, redactMessages };
