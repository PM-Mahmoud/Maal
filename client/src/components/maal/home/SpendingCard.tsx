import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { TrendingDown, TrendingUp } from "lucide-react";
import { AskMenu, HomeCard } from "./HomeCard";
import { MonthBars, monthBarLabel, monthBarName } from "./MonthBars";
import type { HomeSpending } from "./useHomeData";
import { aud } from "./format";
import { usePrivacy } from "./prefs";

const monthLong = (m: number, y: number) => new Date(y, m, 1).toLocaleDateString("en-AU", { month: "long" });

/**
 * "Spent in <month>" (Figma 109:31): month-to-date total, the change against
 * a usual month by today, and the last six months as bars. Pressing a bar shows
 * that month. The day by day calendar is on Spending.
 */
export function SpendingCard({ spending, loading, error }: {
  spending: HomeSpending | null;
  loading: boolean;
  error?: boolean;
}) {
  const privacy = usePrivacy();
  const now = new Date();
  const total = spending?.total ?? 0;
  const months = spending?.months ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const thisKey = months.at(-1)?.key;
  const shown = picked ?? thisKey;
  const past = shown === thisKey ? null : months.find((r) => r.key === shown) ?? null;
  const shownName = past ? monthLong(past.month, past.year) : monthLong(now.getMonth(), now.getFullYear());
  const empty = !loading && !error && !spending?.any;
  // Against the member's usual month; last month until there is a full month to average.
  const usual = spending?.usual ?? null;
  const cmp = spending?.comparison;
  const prevName = cmp ? monthLong(cmp.previousMonth, cmp.previousYear) : "";
  const difference = usual ?? (cmp?.hasPrevious ? cmp.difference : 0);
  const less = difference < 0;
  const versus = usual !== null ? `${less ? "under" : "over"} usual` : `${less ? "less" : "more"} than this time in ${prevName}`;

  return (
    <HomeCard label={`Spent in ${shownName}`} to="/app/spending" labelId="hp-spend-label"
      actions={<AskMenu about="your spending" question={`Where did my money go in ${shownName}? Anything unusual?`}
        context={!loading && !error && spending?.any ? {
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
            <MonthBars label="Spent by month" format={aud} selected={shown ?? null} onSelect={setPicked} height={260}
              bars={months.map((r) => ({ key: r.key, value: r.expenses, label: monthBarLabel(r.year, r.month), name: monthBarName(r.year, r.month) }))} />
          )}
        </>
      )}
    </HomeCard>
  );
}
