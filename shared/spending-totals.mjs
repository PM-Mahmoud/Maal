// shared/spending-totals.mjs — reads the answer of GET /api/v1/spending/totals
// (db/spending-totals.js). No I/O, no DOM. Tests: test/spending-answers-db.test.js.

const DAY = 86400000;

/**
 * The totals as rows shaped like transactions, for shared/spending-overview.mjs
 * and the other spending maths. A row is one category on one day, or in one
 * month further back, dated at its first transaction. `relationship_type` is
 * set on moves that are neither spending nor income, without saying which kind.
 */
export function totalRows(answer) {
  const start = Date.parse(answer.from);
  const names = new Map();
  const dayName = (offset) => {
    let name = names.get(offset);
    if (!name) names.set(offset, name = new Date(start + offset * DAY).toISOString().slice(0, 10));
    return name;
  };
  return answer.totals.flatMap(([group, category, moved, days, cents]) => {
    const amounts = cents.split(",");
    return days.split(",").map((day, i) => ({
      post_date: dayName(day), amount: amounts[i] / 100, category_group: group, category,
      ...(moved && { relationship_type: "own_move" }),
    }));
  });
}
