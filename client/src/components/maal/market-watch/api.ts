// Client for the Market watch API (routes/market-watch.js → /api/v1/market-watch).
// Market recap + Markets at a glance reuse the daily market brief (briefs/api).

export type MarketStatus = { exchange: string; open: boolean; label: string; date: string; reason: string | null; timezone: string; us?: { exchange: string; open: boolean; label: string } };

export type Sector = { code?: string; name: string; symbol: string; changePercent: number | null; barPct: number; direction: "up" | "down" | "flat" | "none" };
export type SectorsResponse = { available: boolean; source?: string; sectors: Sector[] };

export type Coin = { symbol: string; name: string; priceAud: number | null; changePercent: number | null };
export type CryptoResponse = { available: boolean; coins: Coin[] };

export type QuoteRow = {
  symbol: string; name: string; exchange: string | null; currency: string;
  price: number | null; change: number | null; changePercent: number | null; starred: boolean;
};
export type WatchlistResponse = { items: QuoteRow[]; suggestions: QuoteRow[] };

export type SearchResult = { symbol: string; name: string; type: string };

export type EarningsItem = { symbol: string; name: string | null; hour: string | null; mine: boolean };
export type EarningsDay = { date: string; weekday: string; total: number; items: EarningsItem[] };
export type EarningsResponse = {
  start: string; end: string; today: string; available: boolean; days: EarningsDay[];
  season: { month: string; label: string; body: string } | null;
};
export type EarningsDayResponse = { date: string; total: number; items: EarningsItem[] };

export type Holding = {
  symbol: string;
  available: boolean;
  profile: {
    name: string; exchange: string | null; industry: string | null; country: string | null;
    currency: string | null; marketCap: number | null; weburl: string | null; ipo: string | null;
  } | null;
  quote: { price: number; change: number; percent: number; high?: number; low?: number; prevClose?: number } | null;
  metrics: { high52: number | null; low52: number | null; peTTM: number | null; dividendYield: number | null; beta: number | null } | null;
  news: { headline: string; source: string; url: string; datetime: string | null }[];
  position: { units: number; value: number; costBasis: number | null; gain: number | null; gainPercent: number | null; accounts: number } | null;
  watchlisted: boolean;
};
export type Range = "1W" | "1M" | "3M" | "6M" | "YTD" | "1Y";
export const RANGES: Range[] = ["1W", "1M", "3M", "6M", "YTD", "1Y"];
export type History = { symbol: string; range: Range; points: { date: string; close: number }[]; change: number | null; changePercent: number | null };

const BASE = "/api/v1/market-watch";

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.json() as Promise<T>;
}
async function send(method: "POST" | "DELETE", url: string, body?: unknown) {
  const r = await fetch(url, {
    method, credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error((j as { error?: string }).error || "Something went wrong. Try again.");
  }
}

export const getStatus = () => getJson<MarketStatus>(`${BASE}/status`);
export const getSectors = () => getJson<SectorsResponse>(`${BASE}/sectors`);
export const getCrypto = () => getJson<CryptoResponse>(`${BASE}/crypto`);
export const getWatchlist = () => getJson<WatchlistResponse>(`${BASE}/watchlist`);
export const searchSymbols = (q: string) => getJson<{ results: SearchResult[] }>(`${BASE}/search?q=${encodeURIComponent(q)}`);
export const getEarnings = (start?: string) => getJson<EarningsResponse>(`${BASE}/earnings${start ? `?start=${start}` : ""}`);
export const getEarningsDay = (date: string) => getJson<EarningsDayResponse>(`${BASE}/earnings/day?date=${date}`);
export const getHolding = (symbol: string) => getJson<Holding>(`${BASE}/holding/${encodeURIComponent(symbol)}`);
export const getHistory = (symbol: string, range: Range) => getJson<History>(`${BASE}/holding/${encodeURIComponent(symbol)}/history?range=${range}`);
export const addToWatchlist = (symbol: string, name?: string) => send("POST", `${BASE}/watchlist`, { symbol, name });
export const removeFromWatchlist = (symbol: string) => send("DELETE", `${BASE}/watchlist/${encodeURIComponent(symbol)}`);

export const mwKeys = {
  status: ["market-watch", "status"] as const,
  sectors: ["market-watch", "sectors"] as const,
  crypto: ["market-watch", "crypto"] as const,
  watchlist: ["market-watch", "watchlist"] as const,
  search: (q: string) => ["market-watch", "search", q] as const,
  earnings: (start: string) => ["market-watch", "earnings", start] as const,
  earningsDay: (date: string) => ["market-watch", "earnings-day", date] as const,
  holding: (s: string) => ["market-watch", "holding", s] as const,
  history: (s: string, r: Range) => ["market-watch", "history", s, r] as const,
};

// ── Display helpers (no arithmetic beyond formatting) ─────────────────────
const audFmt = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const audSmall = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** A coin's page and watchlist entry, 'CRYPTO:BTC' (lib/market-watch.js coinSymbol). */
export const isCoin = (symbol: string) => symbol.startsWith("CRYPTO:");

/** 'ASX' or 'US' for a share or fund, matching lib/listings.js marketOf; null for a coin. */
export const marketTag = (symbol: string) => (symbol.includes(":") ? null : /\.AX$/i.test(symbol) ? "ASX" : /\.(?![AB]$)/i.test(symbol) ? null : "US");

/** What goes in front of an amount: "$" for AUD, "US$" for USD, "NZ$", "£", or the code ("CHF ") when there is no symbol. */
export function currencyPrefix(currency: string) {
  if (currency === "AUD") return "$";
  if (currency === "USD") return "US$";
  // Codes such as "GBX" or "GBp" (pence) must not be shown as pounds.
  if (!/^[A-Z]{3}$/.test(currency)) return `${currency} `;
  const symbol = new Intl.NumberFormat("en-US", { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
  return symbol === currency ? `${currency} ` : symbol;
}
/** Price in its listing currency: "US$177.19" for USD, "$54.12" for AUD, "£12.30" for GBP. */
export function price(n: number | null | undefined, currency = "USD") {
  if (n == null || !Number.isFinite(n)) return "—";
  if (currency === "AUD") return audPrice(n);
  return `${n < 0 ? "-" : ""}${currencyPrefix(currency)}${Math.abs(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function audPrice(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.abs(n) < 1 ? audSmall.format(n) : audFmt.format(n);
}
export function pct(n: number | null | undefined, signed = true) {
  if (n == null || !Number.isFinite(n)) return "—";
  const s = signed ? (n > 0 ? "+" : n < 0 ? "−" : "") : "";
  return `${s}${Math.abs(n).toFixed(2)}%`;
}
export function tone(n: number | null | undefined): "up" | "down" | "flat" {
  if (n == null || !Number.isFinite(n) || n === 0) return "flat";
  return n > 0 ? "up" : "down";
}
/** "about 2 hours ago" style relative time. */
export function ago(isoTime: string | null | undefined, now = Date.now()) {
  if (!isoTime) return "";
  const t = new Date(isoTime).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((now - t) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `about ${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
/** "2026-11-30" → Date at local noon (safe for display). */
export function day(isoDate: string) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
