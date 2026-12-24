import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { TrendingDown, TrendingUp } from "lucide-react";
import { monthSpending, monthToDateComparison, spendingHeat } from "../../../../../shared/home-accounts.mjs";
import { AskSparkButton, HomeCard } from "./HomeCard";
import type { Txn } from "./useHomeData";
import { aud, audCompact } from "./format";
import { usePrivacy } from "./prefs";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthLong = (m: number, y: number) => new Date(y, m, 1).toLocaleDateString("en-AU", { month: "long" });

/**
 * "Spent in <month>" (Figma 109:31): month-to-date total, the change against
 * the same days last month, and a Sunday-first calendar whose days are shaded
 * by heat level (DESIGN.md section 7).
 */
export function SpendingCard({ transactions, excluded, loading, error, order }: {
  transactions: Txn[];
  excluded: string[] | undefined;
  loading: boolean;
  error?: boolean;
  order?: number;
}) {
  const privacy = usePrivacy();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthName = monthLong(month, year);
  const rows = transactions as Array<Record<string, unknown>>;
  const { total, byDay } = useMemo(() => monthSpending(rows, year, month, now, excluded),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, excluded]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cmp = useMemo(() => monthToDateComparison(rows, now, excluded), [transactions, excluded]);
  const blanks = new Date(year, month, 1).getDay();
  const today = now.getDate();
  const empty = !loading && !error && transactions.length === 0;
  const prevName = monthLong(cmp.previousMonth, cmp.previousYear);
  const less = cmp.difference < 0;

  return (
    <HomeCard label={`Spent in ${monthName}`} to="/app/spending" labelId="hp-spend-label" order={order}
      actions={<AskSparkButton label="Ask HelloMaal about your spending" question={`Where did my money go in ${monthName}? Anything unusual?`}
        context={!loading && !error && transactions.length ? {
          label: `Spent in ${monthName}`,
          value: aud(total),
          note: cmp.difference !== 0 ? `${aud(Math.abs(cmp.difference))} ${less ? "less" : "more"} than this time in ${prevName}` : undefined,
        } : undefined} />}>
      {empty ? (
        <div className="hp-empty">
          <p className="hp-title">See where your money goes</p>
          <p>Automated, read-only Open Banking is coming soon. For now, add your transactions or upload a bank statement and HelloMaal builds this calendar from them.</p>
          <Link to="/app/transactions" className="hp-btn">Add a transaction</Link>
        </div>
      ) : (
        <>
          <div className="hp-spend-top">
            {loading ? <div className="mh-skel" style={{ width: 120, height: 36 }} /> : (
              <p className={error ? "hp-num-l" : "hp-num-l mh-amount"}>{error ? "—" : aud(total)}</p>
            )}
            {!loading && !error && cmp.hasPrevious && cmp.difference !== 0 && (
              <p className="hp-change m-0" data-tone={less ? "good" : "bad"}>
                {less ? <TrendingDown aria-hidden /> : <TrendingUp aria-hidden />}
                {/* Copy that quotes an amount drops it in privacy mode (DESIGN.md section 8). */}
                {privacy
                  ? `${less ? "Less" : "More"} than this time in ${prevName}`
                  : `${aud(Math.abs(cmp.difference))} ${less ? "less" : "more"} than this time in ${prevName}`}
              </p>
            )}
          </div>
          {error ? (
            <p className="hp-muted hp-small" style={{ marginTop: 12 }}>Transactions couldn’t load right now.</p>
          ) : (
            <div className="hp-cal" role="list" aria-label={`Daily spending in ${monthName}`}>
              {DOW.map((d) => <span key={d} className="hp-cal-dow" aria-hidden>{d.toUpperCase()}</span>)}
              {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} className="hp-day hp-day-blank" aria-hidden />)}
              {byDay.map((v, i) => {
                const day = i + 1;
                const future = v === null;
                const heat = future ? 0 : spendingHeat(v);
                const amount = (v ?? 0) >= 10000 ? audCompact(v ?? 0) : aud(v ?? 0);
                return (
                  <div key={day} role="listitem" className="hp-day" data-heat={heat || undefined} data-today={day === today || undefined}
                    aria-label={`${day} ${monthName}${day === today ? ", today" : ""}: ${future ? "upcoming" : privacy ? "amount hidden" : `${aud(v ?? 0)} spent`}`}>
                    <span aria-hidden>{day}</span>
                    <b aria-hidden className={future || loading ? undefined : "mh-amount"}>{future || loading ? "–" : amount}</b>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </HomeCard>
  );
}
