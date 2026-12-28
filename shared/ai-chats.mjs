// Pure helpers for the HelloMaal AI page (Figma page 27): chat history groups,
// the monthly-limit reset date, the financial-year label in the working steps
// and the money spans that privacy mode hides inside answers. Tested in
// test/ai-chats.test.js; used by client/src/components/maal/ai/.

const DAY = 86400000;
const TZ = "Australia/Sydney";

/** YYYY-MM-DD of `date` in Sydney (quotas and "today" roll over at AU midnight). */
export function sydneyDay(date) {
  return new Date(date).toLocaleDateString("en-CA", { timeZone: TZ });
}

function dayNumber(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
}

export const GROUP_LABELS = {
  favourites: "Favourites",
  today: "Today",
  yesterday: "Yesterday",
  week: "Last week",
  month: "Last 30 days",
  older: "Older",
};

/**
 * Recent chats in the drawer and full page: favourites first (in their own
 * group only), then by last activity. Empty groups are left out.
 * threads: [{ id, title, is_favourite, updated_at }]
 */
export function groupThreads(threads, now = new Date()) {
  const today = dayNumber(sydneyDay(now));
  const buckets = { favourites: [], today: [], yesterday: [], week: [], month: [], older: [] };
  const sorted = [...(threads || [])].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  for (const t of sorted) {
    if (t.is_favourite) { buckets.favourites.push(t); continue; }
    const when = t.updated_at ? Date.parse(t.updated_at) : NaN;
    const age = Number.isFinite(when) ? today - dayNumber(sydneyDay(when)) : Infinity;
    const key = age <= 0 ? "today" : age === 1 ? "yesterday" : age <= 7 ? "week" : age <= 30 ? "month" : "older";
    buckets[key].push(t);
  }
  return Object.keys(buckets)
    .filter((k) => buckets[k].length)
    .map((k) => ({ key: k, label: GROUP_LABELS[k], threads: buckets[k] }));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The 1st of next month in Sydney, when the monthly AI allowance resets: { iso, label: "1 January" }. */
export function nextReset(now = new Date()) {
  const [y, m] = sydneyDay(now).split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { iso: `${ny}-${String(nm).padStart(2, "0")}-01`, label: `1 ${MONTHS[nm - 1]}` };
}

/** Australian financial year in Sydney time, e.g. "2026–27" (en dash). */
export function financialYearLabel(now = new Date()) {
  const [y, m] = sydneyDay(now).split("-").map(Number);
  const start = m >= 7 ? y : y - 1;
  return `${start}–${String((start + 1) % 100).padStart(2, "0")}`;
}

// $1,234 · -$18,200 · −$18,200 · $1.2k · $3.5m · $12.50 (a leading minus sign stays with its amount)
const MONEY_RE = /[−-]?\$\s?\d+(?:,\d{3})*(?:\.\d+)?(?:\s?(?:k|m|bn|K|M)\b)?/g;

/** Split text into plain and money parts so privacy mode can blur figures in answers. */
export function splitMoney(text) {
  const s = String(text ?? "");
  const out = [];
  let last = 0;
  for (const m of s.matchAll(MONEY_RE)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), money: false });
    out.push({ text: m[0], money: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), money: false });
  return out;
}

/** Title for a chat started from a card's sparkle: "Net worth insights". */
export function insightTitle(label) {
  const s = String(label || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 48) + " insights";
}

/**
 * The chat so far, as sent with a new question: answered questions and their
 * answers only. `repeat` is true when `question` is the one still waiting for
 * an answer (Try again, or asked again after Stop), so it isn't added twice.
 */
export function askHistory(messages, question) {
  const list = (messages || []).filter((m) => !m.stopped);
  const last = list[list.length - 1];
  return {
    history: list
      .filter((m, i) => m.role !== "user" || list[i + 1]?.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content })),
    repeat: last?.role === "user" && last.content === question,
  };
}

const LINK_HOSTS = ["gov.au", "hellomaal.com", "ndh.org.au", "lifeline.org.au"];

/**
 * The address of a link in an answer when it goes somewhere we trust: https, on
 * an Australian government site, HelloMaal or the helplines the AI may name.
 * Null for anything else, because a document the AI read could plant a link.
 */
export function answerLink(url) {
  try {
    const u = new URL(String(url));
    const host = u.hostname.toLowerCase();
    const known = LINK_HOSTS.some((h) => host === h || host.endsWith("." + h));
    return u.protocol === "https:" && !u.username && !u.password && known ? u.toString() : null;
  } catch { return null; }
}

/** The cells of one "| a | b |" row; "\\|" is a bar inside a cell. */
function tableCells(line) {
  return line.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/**
 * A markdown table starting at `lines[start]`, as { head, align, rows, next }
 * where `next` is the first line after it, or null when there is no table.
 * Rows are cut or padded to the header's width.
 */
export function parseTable(lines, start) {
  const top = lines[start] ?? "";
  const rule = (lines[start + 1] ?? "").trim();
  if (!top.includes("|") || !rule.includes("-") || !/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(rule)) return null;
  const head = tableCells(top);
  const marks = tableCells(rule);
  if (marks.length !== head.length) return null;
  const rows = [];
  let next = start + 2;
  for (; next < lines.length && lines[next].trim() && lines[next].includes("|"); next++) {
    const cells = tableCells(lines[next]);
    rows.push(head.map((_, i) => cells[i] ?? ""));
  }
  return { head, align: marks.map((m) => (m.endsWith(":") ? "end" : "start")), rows, next };
}
