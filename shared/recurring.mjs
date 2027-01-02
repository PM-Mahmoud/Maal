// shared/recurring.mjs — pure maths for the Spending › Recurring page
// (redesign session 2, HEL-104/105). Used by the server (routes/api.js merges
// manual items into GET /v1/transactions/recurring) and the React client
// (calendar, list, totals). No DB, no network, no Date.now() unless a caller
// omits `today`. Tested in test/recurring-items.test.js.
//
// Dates are local calendar days as "YYYY-MM-DD". Amounts are positive AUD
// (the expected size); `kind` says which way the money goes.

export const FREQUENCIES = ["weekly", "fortnightly", "monthly", "yearly"];
export const KINDS = ["bill", "subscription", "income"];
export const FREQUENCY_LABELS = { weekly: "Weekly", fortnightly: "Fortnightly", monthly: "Monthly", yearly: "Yearly" };
export const KIND_LABELS = { bill: "Bill", subscription: "Subscription", income: "Income" };

const MAX_AMOUNT = 10_000_000;
const NAME_MAX = 80;

const pad = (n) => String(n).padStart(2, "0");
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Local Date → "YYYY-MM-DD". */
export function isoDay(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "YYYY-MM-DD" (or an ISO timestamp) → local Date at midnight, or null. */
export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

/** Same day-of-month `months` later, clamped to the month's last day (31 Jan + 1 → 28/29 Feb). */
function addMonthsClamped(d, months, anchorDay) {
  const day = anchorDay || d.getDate();
  const first = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return new Date(first.getFullYear(), first.getMonth(), Math.min(day, last));
}

/** The occurrence after `d` for a cadence. `anchorDay` keeps 31st-of-month bills on the 31st when possible. */
export function stepDate(d, cadence, anchorDay) {
  switch (cadence) {
    case "weekly": return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
    case "fortnightly": return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 14);
    case "monthly": return addMonthsClamped(d, 1, anchorDay);
    case "yearly": return addMonthsClamped(d, 12, anchorDay);
    default: return null;
  }
}

/**
 * Every occurrence date ("YYYY-MM-DD") of a schedule between from..to inclusive.
 * `anchorDay` is the day of the month the bill is really due, when startDay had
 * to be cut short (a bill due on the 31st that starts on 28 February).
 */
export function occurrencesBetween(startDay, cadence, from, to, max = 400, anchorDay) {
  let d = parseDay(startDay);
  const start = parseDay(from);
  const end = parseDay(to);
  if (!d || !start || !end || !FREQUENCIES.includes(cadence)) return [];
  const anchor = anchorDay || d.getDate();
  const out = [];
  for (let guard = 0; d && d <= end && guard < 5000 && out.length < max; guard++) {
    if (d >= start) out.push(isoDay(d));
    d = stepDate(d, cadence, anchor);
  }
  return out;
}

/** First occurrence on or after `today` (rolls a stale next date forward). */
export function rollForward(startDay, cadence, today = new Date(), anchorDay) {
  const d = parseDay(startDay);
  if (!d || !FREQUENCIES.includes(cadence)) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!(d < t)) return isoDay(d);

  if (cadence === "weekly" || cadence === "fortnightly") {
    const interval = cadence === "weekly" ? 7 : 14;
    // Compare calendar days, since local midnights can be 23 or 25 hours apart.
    const calendarDay = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
    const periods = Math.ceil((calendarDay(t) - calendarDay(d)) / interval);
    return isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + periods * interval));
  }

  const interval = cadence === "monthly" ? 1 : 12;
  const elapsedMonths = (t.getFullYear() - d.getFullYear()) * 12 + t.getMonth() - d.getMonth();
  const months = Math.floor(elapsedMonths / interval) * interval;
  const candidate = addMonthsClamped(d, months, anchorDay);
  return isoDay(candidate < t ? addMonthsClamped(d, months + interval, anchorDay) : candidate);
}

/** Average monthly cost of a schedule (weekly × 52 / 12, etc.). */
export function monthlyEquivalent(amount, cadence) {
  const a = Math.abs(Number(amount) || 0);
  const perYear = { weekly: 52, fortnightly: 26, monthly: 12, yearly: 1 }[cadence];
  return perYear ? round2((a * perYear) / 12) : 0;
}

/**
 * Monthly totals across items: { bills, subscriptions, income, outgoing, net }.
 * Each value is the average-month equivalent, not a calendar-month sum.
 */
export function monthlyTotals(items) {
  const t = { bills: 0, subscriptions: 0, income: 0 };
  for (const it of items || []) {
    const m = monthlyEquivalent(it.averageAmount ?? it.amount, it.cadence);
    if (it.kind === "income") t.income += m;
    else if (it.kind === "subscription") t.subscriptions += m;
    else t.bills += m;
  }
  const bills = round2(t.bills);
  const subscriptions = round2(t.subscriptions);
  const income = round2(t.income);
  return { bills, subscriptions, income, outgoing: round2(bills + subscriptions), net: round2(income - bills - subscriptions) };
}

/** Sunday-first two-week window, `offset` fortnights from the one holding `today`. */
export function fortnightWindow(today = new Date(), offset = 0) {
  const sun = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay() + offset * 14);
  return Array.from({ length: 14 }, (_, i) => new Date(sun.getFullYear(), sun.getMonth(), sun.getDate() + i));
}

/** Fortnight offset (from today's window) of the window containing `day`. */
export function offsetForDay(day, today = new Date()) {
  const d = parseDay(day);
  if (!d) return 0;
  const sun = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  const diff = Math.round((d - sun) / 86400000);
  return Math.floor(diff / 14);
}

/**
 * Project merged recurring items onto from..to. Returns
 * [{ date, id, merchant, amount, kind, cadence, source }] sorted by date,
 * outgoing before income on the same day, bigger first. Nothing shows before
 * an item's startDate.
 */
export function projectItems(items, from, to) {
  const out = [];
  for (const it of items || []) {
    const amount = round2(Math.abs(Number(it.averageAmount ?? it.amount) || 0));
    for (const date of occurrencesBetween(it.nextEstimate, it.cadence, from, to, 60, it.anchorDay)) {
      if (it.startDate && date < it.startDate) continue;
      out.push({ date, id: it.id, merchant: it.merchant || "Recurring payment", amount, kind: it.kind || "bill", cadence: it.cadence, source: it.source || "detected",
        ...(it.waitingFrom && date >= it.waitingFrom && { unseen: true }) });
    }
  }
  const rank = (k) => (k === "income" ? 1 : 0);
  return out.sort((a, b) => a.date.localeCompare(b.date) || rank(a.kind) - rank(b.kind) || b.amount - a.amount);
}

/**
 * Every occurrence in one calendar month (year, month 0-11), including days
 * before an item's next date: each schedule is stepped back from its next
 * date by its cadence to before the month starts, then projected forward. An
 * item with a startDate never shows before it.
 * Same row shape and order as projectItems(). A row is `unseen` when the item is
 * read from real payments and none has arrived for that date yet: its next date
 * moves on only when a payment does. A typed-in item has no payments to check.
 */
export function monthOccurrences(items, year, month) {
  const from = isoDay(new Date(year, month, 1));
  const to = isoDay(new Date(year, month + 1, 0));
  const start = new Date(year, month, 1);
  const shifted = [];
  for (const it of items || []) {
    let d = parseDay(it.nextEstimate);
    if (!d || !FREQUENCIES.includes(it.cadence)) continue;
    const anchor = it.anchorDay || d.getDate();
    for (let guard = 0; d >= start && guard < 2000; guard++) {
      if (it.cadence === "weekly") d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7);
      else if (it.cadence === "fortnightly") d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 14);
      else d = addMonthsClamped(d, it.cadence === "yearly" ? -12 : -1, anchor);
    }
    const waitingFrom = it.waitingFrom || (it.lastDate ? it.nextEstimate : null);
    shifted.push({ ...it, nextEstimate: isoDay(d), anchorDay: anchor, waitingFrom });
  }
  return projectItems(shifted, from, to);
}

/** Whether a payment has gone through: its day has passed, and it isn't one we are still waiting to see. */
export function hasHappened(occurrence, todayIso) {
  return occurrence.date < todayIso && !occurrence.unseen;
}

/**
 * Net recurring for a month: expected income and expenses, and how much of
 * each has gone through before `todayIso` (hasHappened; a payment due today
 * is still to come, as in the rest of the Recurring page).
 * Returns { income: { soFar, expected }, expenses: { soFar, expected }, net }.
 */
export function monthNet(occurrences, todayIso) {
  const r = { income: { soFar: 0, expected: 0 }, expenses: { soFar: 0, expected: 0 } };
  for (const o of occurrences || []) {
    const k = o.kind === "income" ? "income" : "expenses";
    r[k].expected = round2(r[k].expected + o.amount);
    if (hasHappened(o, todayIso)) r[k].soFar = round2(r[k].soFar + o.amount);
  }
  return { ...r, net: round2(r.income.expected - r.expenses.expected) };
}

/** "one income payment of $50.00 is due on 28 December", or the total when there are several; null for none. */
export function incomeToCome(occurrences, todayIso, money, date) {
  const due = (occurrences || []).filter((o) => o.kind === "income" && o.date >= todayIso);
  if (!due.length) return null;
  if (due.length === 1) return `one income payment of ${money(due[0].amount)} is due on ${date(due[0].date)}`;
  const total = round2(due.reduce((sum, o) => sum + o.amount, 0));
  const days = [...new Set(due.map((o) => o.date))].sort();
  const when = days.length === 1 ? `on ${date(days[0])}` : `from ${date(days[0])} to ${date(days.at(-1))}`;
  return `${due.length} income payments totalling ${money(total)} are due ${when}`;
}

/**
 * Payments scheduled at the bank that fall in a month (year, month 0-11) from
 * `todayIso` on and that the month's recurring items don't already count:
 * [{ date, amount }]. One is counted when an outgoing item repeats as often and
 * has its amount or its name; each item stands for one payment. Only AUD
 * payments with a set amount.
 */
export function uncountedScheduled(scheduled, items, year, month, todayIso) {
  const from = isoDay(new Date(year, month, 1));
  const to = isoDay(new Date(year, month + 1, 0));
  const plain = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const due = [];
  for (const p of scheduled || []) {
    const amount = Number(p.amount);
    if (!(amount > 0) || p.currency !== "AUD" || !p.next_date) continue;
    const repeats = FREQUENCIES.includes(p.frequency);
    const dates = (repeats ? occurrencesBetween(p.next_date, p.frequency, from, to) : [p.next_date])
      .filter((date) => date >= from && date <= to && date >= todayIso && !(p.final_date && date > p.final_date) && !(p.skip_next && date === p.next_date));
    if (dates.length) due.push({ name: plain(p.name), amount, cadence: repeats ? p.frequency : null, dates });
  }
  // The surest matches first, so a payment doesn't take another one's item.
  const free = (items || []).filter((it) => it.kind !== "income");
  const sameName = (p, it) => Boolean(p.name) && plain(it.merchant) === p.name;
  const sameAmount = (p, it) => Math.abs(Number(it.averageAmount) - p.amount) < 0.01;
  for (const same of [(p, it) => sameName(p, it) && sameAmount(p, it), sameAmount, sameName]) {
    for (const p of due) {
      const at = p.counted || !p.cadence ? -1 : free.findIndex((it) => it.cadence === p.cadence && same(p, it));
      if (at >= 0) { free.splice(at, 1); p.counted = true; }
    }
  }
  return due.filter((p) => !p.counted).flatMap(({ dates, amount }) => dates.map((date) => ({ date, amount })));
}

/** Window summary: counts + totals per kind for projected occurrences. */
export function summarise(occurrences) {
  const s = { bills: { count: 0, total: 0 }, subscriptions: { count: 0, total: 0 }, income: { count: 0, total: 0 } };
  for (const o of occurrences || []) {
    const k = o.kind === "income" ? "income" : o.kind === "subscription" ? "subscriptions" : "bills";
    s[k].count += 1;
    s[k].total = round2(s[k].total + o.amount);
  }
  return { ...s, outgoing: round2(s.bills.total + s.subscriptions.total) };
}

/** First projected occurrence on/after `today` across all items, or null. */
export function nextOccurrence(items, today = new Date()) {
  let best = null;
  for (const it of items || []) {
    const d = rollForward(it.nextEstimate, it.cadence, today, it.anchorDay);
    if (d && (!best || d < best.date)) best = { date: d, merchant: it.merchant, kind: it.kind };
  }
  return best;
}

/**
 * Validate a manual recurring item from a request body. Returns
 * { item } (normalised) or { error } (user-facing message).
 * Amount must be > 0; kind carries the direction.
 */
export function validateRecurringInput(body, { partial = false } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const item = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name ?? "").trim().replace(/\s+/g, " ");
    if (!name) return { error: "Give this recurring item a name." };
    if (name.length > NAME_MAX) return { error: `Keep the name under ${NAME_MAX} characters.` };
    item.name = name;
  }
  if (!partial || b.amount !== undefined) {
    const raw = typeof b.amount === "string" ? b.amount.replace(/[$,\s]/g, "") : b.amount;
    const amount = Number(raw);
    if (raw === "" || raw === null || !Number.isFinite(amount) || amount <= 0) return { error: "Enter an amount above $0." };
    if (amount > MAX_AMOUNT) return { error: "That amount looks too large." };
    item.amount = round2(amount);
  }
  if (!partial || b.frequency !== undefined) {
    if (!FREQUENCIES.includes(b.frequency)) return { error: "Choose how often this happens." };
    item.frequency = b.frequency;
  }
  if (!partial || b.kind !== undefined) {
    if (!KINDS.includes(b.kind)) return { error: "Choose bill, subscription or income." };
    item.kind = b.kind;
  }
  if (!partial || b.next_date !== undefined) {
    const d = parseDay(b.next_date);
    if (!d) return { error: "Choose the next payment date." };
    item.next_date = isoDay(d);
  }
  if (b.category_group !== undefined) item.category_group = b.category_group ? String(b.category_group).slice(0, 60) : null;
  if (b.source_key !== undefined) item.source_key = b.source_key ? String(b.source_key).slice(0, 80) : null;
  if (b.transaction_id !== undefined) item.transaction_id = b.transaction_id == null || b.transaction_id === "" ? null : String(b.transaction_id).slice(0, 40);
  if (partial && Object.keys(item).length === 0) return { error: "Nothing to update." };
  return { item };
}

/** A recurring_items DB row → the GET /v1/transactions/recurring item shape. */
export function manualToRecurring(row, today = new Date()) {
  const amount = round2(Math.abs(Number(row.amount) || 0));
  const next = row.next_date instanceof Date ? isoDay(row.next_date) : String(row.next_date || "").slice(0, 10);
  // A new item starts on the date the member gave, so earlier months must not
  // show it as paid. One made from a detected row or a transaction already has
  // payments behind it, so it carries no start date.
  const isNew = !row.source_key && !row.transaction_id;
  return {
    id: `manual:${row.id}`,
    kind: row.kind,
    merchant: row.name,
    merchant_key: row.source_key || null,
    averageAmount: amount,
    minAmount: amount,
    maxAmount: amount,
    cadence: row.frequency,
    confidence: 1,
    occurrences: null,
    lastDate: null,
    nextEstimate: rollForward(next, row.frequency, today) || next,
    startDate: isNew ? next : null,
    // As saved, for putting a removed item back exactly as it was.
    savedDate: next,
    transaction_id: row.transaction_id ? String(row.transaction_id) : null,
    anchorDay: Number(next.slice(8, 10)) || null,
    category_group: row.category_group || null,
    source: "manual",
  };
}

/**
 * A merchant read in two accounts gets a key for each. Where the member already
 * saved a decision under the merchant's plain key (`former_key`), the account it
 * was about goes on using that key. `savedKeys` holds every key with a decision.
 */
export function keepSavedKeys(detected, savedKeys) {
  const saved = new Set(savedKeys);
  return (detected || []).map(({ former_key: former, ...row }) =>
    (former && saved.has(former) && !saved.has(row.merchant_key) ? { ...row, merchant_key: former } : row));
}

/**
 * The first day a payment made on `lastDate` no longer covers, for an item whose
 * day the member chose: half a cycle on, so a payment a few days off still counts.
 */
function dayAfterPayment(lastDate, cadence) {
  const d = parseDay(lastDate);
  const half = { weekly: 3, fortnightly: 7, monthly: 15, yearly: 182 }[cadence];
  return d && half ? isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + half + 1)) : null;
}

/**
 * Merge auto-detected recurring rows with the user's manual items and
 * decisions. `rows` are recurring_items DB rows with status:
 *   active    — a manual item (shown; if source_key matches a detected
 *               merchant_key it replaces that detected row — an edit)
 *   dismissed — hides the detected row with that source_key
 *   confirmed — marks the detected row with that source_key confirmed
 * Detected rows keep their original fields and gain id, source, confirmed.
 * Output: manual + detected, sorted by next date then name.
 */
export function mergeRecurring(detected, rows, today = new Date()) {
  const dismissed = new Set();
  const confirmed = new Set();
  const replaced = new Set();
  const manual = [];
  const byKey = new Map((detected || []).filter((d) => d.merchant_key).map((d) => [d.merchant_key, d]));
  for (const r of rows || []) {
    const key = r.source_key || null;
    if (r.status === "dismissed") { if (key) dismissed.add(key); continue; }
    if (r.status === "confirmed") { if (key) confirmed.add(key); continue; }
    if (key) replaced.add(key);
    // An edit changes how the item reads, not which payments it is made of.
    const from = key ? byKey.get(key) : null;
    manual.push({ ...manualToRecurring(r, today),
      ...(from?.lastDate && { waitingFrom: dayAfterPayment(from.lastDate, r.frequency) }),
      ...(from?.loan_repayment && { loan_repayment: true }),
      ...(from?.account_reference !== undefined && { account_reference: from.account_reference, description: from.description }) });
  }
  const auto = [];
  for (const d of detected || []) {
    const key = d.merchant_key || null;
    if (key && (dismissed.has(key) || replaced.has(key))) continue;
    auto.push({ ...d, id: `detected:${key || d.merchant}`, source: "detected", confirmed: Boolean(key && confirmed.has(key)) });
  }
  return [...manual, ...auto]
    .map((item) => ({ item, date: rollForward(item.nextEstimate, item.cadence, today, item.anchorDay) || "9999-12-31" }))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.item.merchant).localeCompare(String(b.item.merchant)))
    .map(({ item }) => item);
}

/**
 * The key a cancellation is stored under (HEL-191): the detected merchant key
 * when there is one (so a returning charge can be matched), else the item id
 * ("manual:12" for a manual item with no detected merchant).
 */
export function cancelKey(item) {
  return String(item?.merchant_key || item?.id || "").slice(0, 80) || null;
}

/**
 * Validate a "Mark as cancelled" body: { key, name, amount?, kind?, cadence?,
 * cancelled_on? }. `today` is the server's day; a cancel date may be up to one
 * day ahead of it (time zones) and no earlier than 2000. Returns { item } or
 * { error }.
 */
export function validateCancelInput(body, today = new Date()) {
  const b = body && typeof body === "object" ? body : {};
  const key = typeof b.key === "string" ? b.key.trim().slice(0, 80) : "";
  if (!key) return { error: "Missing recurring item." };
  const name = String(b.name ?? "").trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
  if (!name) return { error: "Missing recurring item." };
  let cancelledOn = isoDay(today);
  if (b.cancelled_on !== undefined && b.cancelled_on !== null && b.cancelled_on !== "") {
    const d = typeof b.cancelled_on === "string" ? parseDay(b.cancelled_on) : null;
    const latest = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    if (!d || d > latest || d.getFullYear() < 2000) return { error: "Choose the day you cancelled it." };
    cancelledOn = isoDay(d);
  }
  const raw = Number(b.amount);
  const amount = Number.isFinite(raw) && raw > 0 && raw <= MAX_AMOUNT ? round2(raw) : null;
  return {
    item: {
      key, name, amount,
      kind: KINDS.includes(b.kind) ? b.kind : null,
      cadence: FREQUENCIES.includes(b.cadence) ? b.cadence : null,
      cancelled_on: cancelledOn,
    },
  };
}

/**
 * Apply the member's cancellations (HEL-191) to merged recurring items.
 *   merged        — mergeRecurring() output
 *   cancellations — rows { key, name, amount, kind, cadence, cancelled_on }
 *   detected      — detector rows (their lastDate is the latest real charge)
 * A cancelled item leaves `active`, so it stops counting in upcoming bills,
 * and is listed in `cancelled`. If a charge for the same merchant is dated
 * after the cancel day, the item stays in `active` with `cancelledOn` and
 * `cameBackOn` so the page can warn that it came back.
 * Returns { active, cancelled }; cancelled is newest cancel first.
 */
export function applyCancellations(merged, cancellations, detected = []) {
  const byKey = new Map();
  for (const c of cancellations || []) {
    const day = c?.cancelled_on instanceof Date ? isoDay(c.cancelled_on) : String(c?.cancelled_on || "").slice(0, 10);
    if (c?.key && parseDay(day)) byKey.set(String(c.key), { ...c, cancelled_on: day });
  }
  const lastCharge = new Map();
  for (const d of detected || []) {
    const day = String(d?.lastDate || "").slice(0, 10);
    if (!d?.merchant_key || !parseDay(day)) continue;
    const cur = lastCharge.get(d.merchant_key);
    if (!cur || day > cur) lastCharge.set(d.merchant_key, day);
  }
  const active = [];
  const cancelled = [];
  const seen = new Set();
  for (const item of merged || []) {
    const key = cancelKey(item);
    const c = key ? byKey.get(key) : null;
    if (!c) { active.push(item); continue; }
    seen.add(key);
    const own = String(item.lastDate || "").slice(0, 10);
    const last = [lastCharge.get(key), parseDay(own) ? own : null].filter(Boolean).sort().pop() || null;
    if (last && last > c.cancelled_on) {
      active.push({ ...item, cancelledOn: c.cancelled_on, cameBackOn: last });
      continue;
    }
    cancelled.push({
      key, merchant: item.merchant || c.name, kind: item.kind || c.kind || "subscription",
      averageAmount: round2(Math.abs(Number(item.averageAmount ?? c.amount) || 0)),
      cadence: item.cadence || c.cadence || null, cancelledOn: c.cancelled_on, lastDate: last,
    });
  }
  // A cancelled merchant the detector no longer reports (it stopped charging).
  for (const [key, c] of byKey) {
    if (seen.has(key)) continue;
    cancelled.push({
      key, merchant: c.name, kind: c.kind || "subscription", averageAmount: round2(Math.abs(Number(c.amount) || 0)),
      cadence: c.cadence || null, cancelledOn: c.cancelled_on, lastDate: lastCharge.get(key) || null,
    });
  }
  cancelled.sort((a, b) => b.cancelledOn.localeCompare(a.cancelledOn) || String(a.merchant).localeCompare(String(b.merchant)));
  return { active, cancelled };
}

/** Suggest a kind for a picked transaction: credit → income, else subscription if it looks like one, else bill. */
export function suggestKind(txn) {
  const amt = Number(txn?.amount) || 0;
  if (amt > 0) return "income";
  const text = `${txn?.description || ""} ${txn?.merchant || ""}`.toLowerCase();
  if (txn?.category_group === "Recurring & Subscriptions"
    || /\b(netflix|spotify|stan|binge|kayo|disney|youtube|apple|icloud|adobe|microsoft|subscription|membership|streaming|audible|amazon prime|chatgpt|openai)\b/.test(text)) return "subscription";
  return "bill";
}

/**
 * Credit card repayments seen in transactions (category group "Credit Card
 * Payments"), one row per card/payee: { key, name, institution, lastAmount,
 * lastDate, count }. Only payments within `days` of `today`; newest first.
 * Shows what was actually paid — never a guessed statement balance.
 */
export function creditCardPayments(txns, today = new Date(), days = 120) {
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  const map = new Map();
  for (const t of txns || []) {
    if ((t.category_group || "") !== "Credit Card Payments") continue;
    const d = parseDay(t.post_date);
    if (!d || d < t0 || d > today) continue;
    const name = String(t.merchant || t.description || "Card payment").trim();
    const key = String(t.institution || name).toLowerCase();
    const amount = round2(Math.abs(Number(t.amount) || 0));
    const day = isoDay(d);
    const cur = map.get(key);
    if (!cur) map.set(key, { key, name, institution: t.institution || null, lastAmount: amount, lastDate: day, count: 1 });
    else {
      cur.count += 1;
      if (day > cur.lastDate) Object.assign(cur, { name, lastAmount: amount, lastDate: day });
    }
  }
  return [...map.values()].sort((a, b) => b.lastDate.localeCompare(a.lastDate));
}

/** Next date for a picked transaction: its date stepped forward by the cadence until on/after today. */
export function suggestNextDate(txnDay, cadence, today = new Date()) {
  const d = parseDay(txnDay);
  if (!d) return isoDay(today);
  const anchor = d.getDate();
  const next = stepDate(d, cadence, anchor);
  return rollForward(isoDay(next), cadence, today);
}
