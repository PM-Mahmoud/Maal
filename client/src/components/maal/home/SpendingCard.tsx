import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { TrendingDown, TrendingUp } from "lucide-react";
import { monthSpending, monthToDateComparison } from "../../../../../shared/home-accounts.mjs";
import { effectiveTransactions } from "../../../../../shared/transaction-splits.mjs";
import { usualMonth } from "../../../../../shared/usual-month.mjs";
import { monthlyCashFlow } from "../../../../../shared/spending-overview.mjs";
import { AskSparkButton, HomeCard } from "./HomeCard";
import { MonthBars, monthBarLabel, monthBarName } from "./MonthBars";
import type { Txn } from "./useHomeData";
import { aud } from "./format";
import { usePrivacy } from "./prefs";

type Month = { key: string; year: number; month: number; expenses: number };
const monthLong = (m: number, y: number) => new Date(y, m, 1).toLocaleDateString("en-AU", { month: "long" });

/**
 * "Spent in <month>" (Figma 109:31): month-to-date total, the change against
 * a usual month by today, and the last six months as bars. Pressing a bar shows
 * that month. The day by day calendar is on Spending.
 */
export function SpendingCard({ transactions, excluded, loading, error }: {
  transactions: Txn[];
  excluded: string[] | undefined;
  loading: boolean;
  error?: boolean;
}) {
  const privacy = usePrivacy();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthName = monthLong(month, year);
  const rows = transactions as Array<Record<string, unknown>>;
  const { total } = useMemo(() => monthSpending(rows, year, month, now, excluded),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, excluded]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cmp = useMemo(() => monthToDateComparison(rows, now, excluded), [transactions, excluded]);
  // Against the member's usual month; last month until there is a full month to average.
  const usual = useMemo(() => usualMonth(effectiveTransactions(rows), now, excluded),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, excluded]);
  const months = useMemo(() => monthlyCashFlow(effectiveTransactions(rows), year, month, 6, excluded) as Month[],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, excluded]);
  const [picked, setPicked] = useState<string | null>(null);
  const thisKey = months[months.length - 1].key;
  const shown = picked ?? thisKey;
  const past = shown === thisKey ? null : months.find((r) => r.key === shown) ?? null;
  const shownName = past ? monthLong(past.month, past.year) : monthName;
  const empty = !loading && !error && transactions.length === 0;
  const prevName = monthLong(cmp.previousMonth, cmp.previousYear);
  const difference = usual ? usual.difference : cmp.hasPrevious ? cmp.difference : 0;
  const less = difference < 0;
  const versus = usual ? `${less ? "under" : "over"} usual` : `${less ? "less" : "more"} than this time in ${prevName}`;

  return (
    <HomeCard label={`Spent in ${shownName}`} to="/app/spending" labelId="hp-spend-label"
      actions={<AskSparkButton label="Ask HelloMaal about your spending" question={`Where did my money go in ${shownName}? Anything unusual?`}
        context={!loading && !error && transactions.length ? {
          label: `Spent in ${shownName}`,
          value: aud(past ? past.expenses : total),
          note: !past && difference !== 0 ? `${aud(Math.abs(difference))} ${versus}` : undefined,
        } : undefined} />}>
      {empty ? (
        <div className="hp-empty">
          <p>Add a transaction or upload a statement to fill this in.</p>
          <Link to="/app/transactions" className="hp-btn">Add a transaction</Link>
        </div>
      ) : (
        <>
          <div className="hp-spend-top">
            {loading ? <div className="mh-skel" style={{ width: 120, height: 36 }} /> : (
              <p className={error ? "hp-num-l" : "hp-num-l mh-amount"}>{error ? "—" : aud(past ? past.expenses : total)}</p>
            )}
            {!loading && !error && !past && difference !== 0 && (
              <p className="hp-change m-0" data-tone={less ? "good" : "bad"}>
                {less ? <TrendingDown aria-hidden /> : <TrendingUp aria-hidden />}
                {/* Copy that quotes an amount drops it in privacy mode (DESIGN.md section 8). */}
                {privacy
                  ? versus.charAt(0).toUpperCase() + versus.slice(1)
                  : `${aud(Math.abs(difference))} ${versus}`}
              </p>
            )}
          </div>
          {error ? (
            <p className="hp-muted hp-small" style={{ marginTop: 12 }}>Transactions couldn’t load right now.</p>
          ) : loading ? <div className="mh-skel" style={{ height: 212, marginTop: 32 }} /> : (
            <MonthBars label="Spent by month" format={aud} selected={shown} onSelect={setPicked} height={260}
              bars={months.map((r) => ({ key: r.key, value: r.expenses, label: monthBarLabel(r.year, r.month), name: monthBarName(r.year, r.month) }))} />
          )}
        </>
      )}
    </HomeCard>
  );
}
