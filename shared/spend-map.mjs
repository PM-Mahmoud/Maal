// shared/spend-map.mjs — layout of the spending map: one shape split into
// blocks whose areas are the amounts. No I/O, no DOM.
// Tests: test/spend-map.test.js.

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The worst width-to-height ratio in a row of areas laid along a side. */
function worst(row, side) {
  const sum = row.reduce((a, b) => a + b.area, 0);
  const max = Math.max(...row.map((b) => b.area));
  const min = Math.min(...row.map((b) => b.area));
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

/**
 * Blocks for `rows` ([{ key, amount }]), largest first, as fractions (0 to 1)
 * of a shape `aspect` times as wide as it is high.
 * Amounts under `minShare` of the total would be too small to press, so they
 * share one block: { key: null, keys: [...] }. One small amount on its own
 * keeps its own block. Rows of zero or less are left out.
 * Returns [{ key, keys, amount, pct, x, y, w, h }]; the areas always add up to 1.
 */
export function spendMap(rows, { aspect = 1.6, minShare = 0.05 } = {}) {
  const list = (rows || []).map((r) => ({ key: r.key, keys: [r.key], cents: Math.round(num(r.amount) * 100) }))
    .filter((r) => r.cents > 0)
    .sort((a, b) => b.cents - a.cents || String(a.key).localeCompare(String(b.key)));
  const total = list.reduce((a, r) => a + r.cents, 0);
  if (!total) return [];
  const small = list.filter((r) => r.cents / total < minShare);
  const blocks = small.length < 2 ? list : [
    ...list.filter((r) => !small.includes(r)),
    { key: null, keys: small.map((r) => r.key), cents: small.reduce((a, r) => a + r.cents, 0) },
  ];

  // Squarified treemap: fill the shorter side row by row while blocks get squarer.
  const W = aspect;
  let todo = blocks.map((b) => ({ ...b, area: (b.cents / total) * W }));
  let x = 0, y = 0, w = W, h = 1;
  const out = [];
  while (todo.length) {
    const side = Math.min(w, h);
    let n = 1;
    while (n < todo.length && worst(todo.slice(0, n + 1), side) <= worst(todo.slice(0, n), side)) n++;
    const row = todo.slice(0, n);
    todo = todo.slice(n);
    const area = row.reduce((a, b) => a + b.area, 0);
    const down = w >= h; // the row is a column at the left, else a line across the top
    const depth = todo.length ? area / side : down ? w : h;
    let at = 0;
    row.forEach((b, i) => {
      const len = i === row.length - 1 ? side - at : (b.area / area) * side;
      out.push({
        key: b.key, keys: b.keys, amount: b.cents / 100, pct: Math.round((b.cents / total) * 1000) / 10,
        x: (down ? x : x + at) / W, y: down ? y + at : y,
        w: (down ? depth : len) / W, h: down ? len : depth,
      });
      at += len;
    });
    if (down) { x += depth; w -= depth; } else { y += depth; h -= depth; }
  }
  return out;
}
