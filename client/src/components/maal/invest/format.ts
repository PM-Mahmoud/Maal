// Display helpers for the Invest pages. Display only: maths is server-side.
export { aud, audCents, signedCents, audCompact, shortDate } from "@/components/maal/home/format";

const price4 = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const unitsFmt = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 8 });
const compact = new Intl.NumberFormat("en-AU", { notation: "compact", maximumFractionDigits: 2 });

/** Unit price with up to 4 decimals for sub-dollar prices. */
export function unitPrice(n: number | null) {
  if (n === null || !Number.isFinite(n)) return "–";
  return n < 1 ? price4.format(n) : price4.format(Math.round(n * 100) / 100);
}
export function units(n: number) {
  return unitsFmt.format(Number.isFinite(n) ? n : 0);
}
/** "1.37%" with optional sign. */
export function pct(n: number | null, signed = false) {
  if (n === null || !Number.isFinite(n)) return "–";
  const s = signed && n > 0 ? "+" : n < 0 ? "-" : "";
  return `${s}${Math.abs(n).toFixed(2)}%`;
}
export function compactNumber(n: number | null) {
  if (n === null || !Number.isFinite(n)) return "N/A";
  return compact.format(n);
}
export function compactAud(n: number | null) {
  if (n === null || !Number.isFinite(n)) return "N/A";
  return `$${compact.format(n)}`;
}
export function tone(n: number | null): "up" | "down" | "flat" {
  if (n === null || !Number.isFinite(n) || n === 0) return "flat";
  return n > 0 ? "up" : "down";
}
/** "6 minutes ago" style relative time. */
export function ago(iso: string | null, now = Date.now()) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
/** DD/MM/YYYY for an ISO date. */
export function auDate(iso: string | null) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
}
/** Ticker for display: without the .AX suffix or the CRYPTO: prefix. */
export function displaySymbol(symbol: string | null) {
  return symbol ? symbol.replace(/\.AX$/i, "").replace(/^CRYPTO:/i, "") : "";
}
/** Ticker for the holding page link. Coins share tickers with listed funds, so they are marked (lib/market-watch.js coinSymbol). */
export function holdingSymbol(h: { symbol: string | null; kind: string }) {
  const s = h.symbol || "";
  return h.kind === "crypto" && s && !s.includes(":") ? `CRYPTO:${s}` : s;
}
