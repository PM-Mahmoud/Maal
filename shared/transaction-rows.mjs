// shared/transaction-rows.mjs — the answer of GET /api/v1/transactions/rows
// (db/transaction-rows.js) as rows with the field names of
// GET /api/v1/transactions. Pure. Tests: test/spending-answers-db.test.js.

const DAY = 86400000;
const SOURCES = { m: "manual", r: "rule", l: "learned", a: "auto" };
const split = (text) => (text ? text.split("\n") : []);

/**
 * { rows: newest first, truncated: there were more than the answer may hold, firstDay }.
 * With accounts left out of Spending asked for, `account_excluded` marks theirs.
 */
export function readRows(answer) {
  const ids = split(answer.ids);
  const columns = ["days", "amounts", "accounts", "groups", "categories"].map((name) => (answer[name] ?? "").split("\n"));
  const [days, amounts, accounts, groups, categories] = columns;
  // A line break inside a name would move every row after it.
  if (ids.length && columns.some((column) => column.length !== ids.length)) throw new Error("The transactions could not be read.");
  const start = Date.parse(answer.from);
  const names = new Map();
  const dayName = (offset) => {
    let name = names.get(offset);
    if (!name) names.set(offset, name = new Date(start + offset * DAY).toISOString().slice(0, 10));
    return name;
  };
  const { statuses, learned, moves, excluded, meta = {}, tags = {}, splits = {} } = answer;
  // One more than the limit was asked for, to know whether there are more.
  const truncated = ids.length > answer.limit;
  if (truncated) ids.length = answer.limit;
  const rows = ids.map((id, i) => {
    const row = {
      id, description: answer.descriptions[i], amount: amounts[i], status: statuses && id in statuses ? statuses[id] : "posted",
      post_date: dayName(days[i]), account_reference: accounts[i] || null, own_entry: answer.own[i] === "1",
      category_group: groups[i] || null, category: categories[i] || null, category_source: SOURCES[answer.sources[i]] ?? null,
      hidden: false, reviewed: false, tags: tags[id] ?? [], splits: splits[id] ?? [], ...meta[id],
    };
    if (learned?.[id]) row.category_confidence = learned[id];
    if (moves?.[id]) { [row.relationship_type, row.relationship_confidence] = moves[id]; }
    if (excluded?.[id]) row.account_excluded = true;
    if (row.merchant_name) row.merchant = row.merchant_name;
    return row;
  });
  return { rows, truncated, firstDay: answer.first_day };
}
