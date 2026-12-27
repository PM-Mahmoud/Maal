// shared/rule-text.mjs
// The text to suggest when a member makes a rule from one transaction, e.g.
// "Transport for NSW" from "EFTPOS TRANSPORT FOR NSW 0412 SYDNEY". Pure.
//
// Rules match by "description contains" (services/transaction-rules.js), so the
// result is always copied exactly from the description, never tidied up: a
// changed space or letter would make the rule miss the very transaction it was
// made from.

// Words a bank puts before the name: how it was paid, not who was paid.
const LEAD = new Set([
  "pos", "eftpos", "visa", "mastercard", "amex", "debit", "credit", "direct", "card", "purchase", "payment", "pay",
  "bpay", "osko", "payid", "transfer", "transaction", "withdrawal", "deposit", "value", "date", "aus", "au",
  "to", "from", "by", "authority", "commbank", "app", "tfr", "tfer", "eft", "internet", "online", "mobile", "banking",
  "fast", "tap", "contactless", "paywave", "paypass", "recurring", "regular", "automatic", "refund", "miscellaneous", "misc",
  "bill", "ref", "reference", "receipt", "international", "foreign",
]);
// Words that end a name: the kind of company, or where the shop is.
const TAIL = new Set([
  "pty", "ltd", "limited", "tap", "au", "aus", "australia", "card", "value", "date", "nsw", "vic", "qld", "wa", "sa", "tas", "act", "nt",
  "sydney", "melbourne", "brisbane", "perth", "adelaide", "hobart", "canberra", "darwin",
]);
// Words that join two halves of one name: "Transport for NSW".
const JOIN = new Set(["for", "of", "and", "the", "&"]);
const NAME_WORDS = 2;

/**
 * The shop or payer's name inside a bank description, or "" when there is no
 * name to match on ("EFTPOS 99"). At most two words, plus joining words.
 */
export function ruleTextFor(description) {
  const text = String(description ?? "");
  const words = [...text.matchAll(/[^\s/]+/g)].map((m) => ({ start: m.index, raw: m[0], key: m[0].toLowerCase().replace(/^[^a-z0-9&]+|[^a-z0-9&]+$/g, "") }));
  const isRef = (w) => /\d/.test(w.key) || !/[a-z&]/.test(w.key);
  // "WITHDRAWAL-OSKO" is two bank words, not a name.
  const isLead = (w) => w.key.split("-").every((part) => LEAD.has(part));
  const first = words.findIndex((w) => !isLead(w) && !JOIN.has(w.key) && (!isRef(w) || /^\d+-[a-z]{3,}/.test(w.key)));
  if (first < 0) return "";
  let last = first;
  let named = words[first].key.length > 1 ? 1 : 0; // an initial isn't a whole word of the name
  for (let i = first + 1; i < words.length; i++) {
    const joined = JOIN.has(words[i - 1].key);
    if (isRef(words[i]) || (TAIL.has(words[i].key) && !joined)) break;
    if (JOIN.has(words[i].key)) continue; // kept only if another word follows it
    if (named >= NAME_WORDS && !joined) break;
    last = i;
    if (words[i].key.length > 1) named++;
  }
  const from = words[first].start + words[first].raw.search(/[a-z0-9&]/i);
  const end = words[last].start + words[last].raw.length;
  const name = text.slice(from, end).replace(/[^\p{L}\p{N}]+$/u, "");
  return name.length >= 3 ? name : "";
}
