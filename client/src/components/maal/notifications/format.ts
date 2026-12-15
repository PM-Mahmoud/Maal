/** Only follow in-app paths a notification carries (never an off-site URL). */
export function safeInternalLink(n: { link?: unknown; data?: unknown }): string | null {
  const data = (n.data && typeof n.data === "object" ? n.data : {}) as Record<string, unknown>;
  const raw = [n.link, data.link, data.url, data.href].find((v) => typeof v === "string") as string | undefined;
  if (!raw) return null;
  return raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : null;
}

/** Inbox meta (Figma 491:1840): "Just now", "5m ago", "2h ago", "Yesterday", "Mon", then "3 Dec". */
export function shortTime(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.floor((now - t) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  if (hours < 24 && day(t) === day(now)) return `${hours}h ago`;
  const days = Math.round((Date.parse(day(now)) - Date.parse(day(t))) / 86400000);
  if (days <= 1) return "Yesterday";
  if (days < 7) return new Date(t).toLocaleDateString("en-AU", { weekday: "short", timeZone: "Australia/Sydney" });
  return new Date(t).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Sydney" });
}

/** Wrap dollar figures so privacy mode can blur them ("$2,486 of $3,500" → two pieces). */
export function splitMoney(text: string): { text: string; money: boolean }[] {
  const out: { text: string; money: boolean }[] = [];
  const re = /-?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?[kKmM]\b)?/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), money: false });
    out.push({ text: m[0], money: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), money: false });
  return out;
}
