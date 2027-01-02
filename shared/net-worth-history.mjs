// shared/net-worth-history.mjs — daily net worth in a small form, for Home.
// Each figure is in whole cents and written as the change from the day before,
// so a day without changes costs a few characters. Pure; lossless.
// Tests: test/spending-answers-db.test.js.

const DAY = 86400000;
const FIGURES = ["netWorth", "assets", "investments", "debts"];
const cents = (value) => Math.round((Number(value) || 0) * 100);

/** @param {{date: string|Date}[]} days oldest first */
export function packHistory(days) {
  const from = days.length ? new Date(days[0].date).toISOString().slice(0, 10) : null;
  const changes = (values) => values.map((value, i) => value - (i ? values[i - 1] : 0)).join(",");
  return {
    from,
    days: changes(days.map((day) => Math.round((Date.parse(new Date(day.date).toISOString()) - Date.parse(from)) / DAY))),
    ...Object.fromEntries(FIGURES.map((name) => [name, changes(days.map((day) => cents(day[name])))])),
  };
}

/** packHistory() undone: [{ date: "YYYY-MM-DD", netWorth, assets, investments, debts }]. */
export function unpackHistory(packed) {
  if (!packed?.from) return [];
  const read = (text) => { let at = 0; return text.split(",").map((change) => (at += Number(change))); };
  const figures = FIGURES.map((name) => [name, read(packed[name])]);
  return read(packed.days).map((day, i) => ({
    date: new Date(Date.parse(packed.from) + day * DAY).toISOString().slice(0, 10),
    ...Object.fromEntries(figures.map(([name, values]) => [name, values[i] / 100])),
  }));
}
