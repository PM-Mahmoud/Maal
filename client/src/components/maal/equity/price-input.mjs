// Share prices typed on the Equity forms. Kept to 4 decimals, as stored.

/** "$2.0525", "1,234.50" or "A$3" as a number. null when it is blank or not a price. */
export function readPrice(text) {
  const s = String(text ?? "").trim().replace(/^A?\$\s*/i, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(s) || !/\d/.test(s)) return null;
  return Math.round(Number(s.replace(/,/g, "")) * 10000) / 10000;
}

/** A stored price as field text: at least 2 decimals, all 4 when they matter ("0.045", "2.0525", "4.00"). */
export function priceText(value) {
  const n = Number(value);
  return (Number.isFinite(n) ? n : 0).toFixed(4).replace(/0{1,2}$/, "");
}
