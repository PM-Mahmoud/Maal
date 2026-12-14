const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A$1,022.04 from cents. */
export function aud(cents: number | null | undefined, opts: { whole?: boolean } = {}): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "—";
  const dollars = cents / 100;
  return "A$" + dollars.toLocaleString("en-AU", opts.whole
    ? { maximumFractionDigits: 0 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A$1,022 for section totals (whole dollars, rounded). */
export const audWhole = (cents: number | null | undefined) => aud(cents === null || cents === undefined ? cents : Math.round(cents / 100) * 100, { whole: true });

/** 10 Dec 2026 from YYYY-MM-DD. */
export function niceDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Today in Sydney as YYYY-MM-DD. */
export function todayIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return parts.slice(0, 10);
}

/** Price date label from an ISO timestamp, in Sydney. */
export function priceDate(iso: string | null | undefined): string {
  if (!iso) return niceDate(todayIso());
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return niceDate(todayIso());
  return niceDate(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(d));
}

export const grams = (g: number | null | undefined) =>
  g === null || g === undefined ? "" : `${(Math.round(g * 100) / 100).toLocaleString("en-AU", { maximumFractionDigits: 2 })} g`;

export const pct = (p: number) => `${p.toLocaleString("en-AU", { maximumFractionDigits: 3 })}%`;
