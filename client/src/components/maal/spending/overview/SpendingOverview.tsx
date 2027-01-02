import { useMemo, useState } from "react";
import { useToday } from "@/lib/use-today";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { groupOf, isoDay, monthSpend, upcomingThisMonth } from "../../../../../../shared/spending-overview.mjs";
import { monthDays, useCountedRows } from "@/lib/spending-data";
import { TransactionDetailMount } from "../transaction-detail/TransactionDetailMount";
import { LockedState, SpendingPage } from "../ui";
import { SpendThisMonthCard } from "./SpendThisMonthCard";
import { LatestTransactionsCard, TxnRows, UpcomingCard } from "./TransactionsCards";
import { CategoryBreakdownCard, IncomeCard } from "./SideCards";
import { NO_PICK, type MapPick } from "./SpendMap";
import { ReportsCard } from "./ReportsCard";
import { useSpendingData } from "./useSpendingData";
import "../recurring/recurring.css";
import "./overview.css";

/**
 * Spending › Overview (/app/spending, Figma 137:31, mobile 554:73157).
 * Main column: spend this month, the last six months as bars, categories
 * (list / map / budget). Page panel: latest transactions, income, upcoming.
 * No transactions yet → the shared Intro.
 * Maths: shared/spending-overview.mjs (test/spending-overview.test.js).
 */
export function SpendingOverview() {
  const data = useSpendingData();
  const { reload } = data;
  // One "today" for the page keeps every card on the same day boundary.
  const today = useToday();
  // Excluded groups from Categories › Settings; undefined → server defaults.
  const excluded = data.settings?.excluded_groups;
  const includeUpcoming = data.settings?.include_upcoming ?? true;
  const budgetTotal = useMemo(() => {
    const overall = data.budgets.find((b) => !b.category_group);
    if (overall) return Number(overall.monthly_amount) || 0;
    return data.budgets.reduce((a, b) => a + (Number(b.monthly_amount) || 0), 0);
  }, [data.budgets]);
  const upcoming = useMemo(() => upcomingThisMonth(data.recurring, today), [data.recurring, today]);
  // A category open on the map lists its transactions under it.
  const [pick, setPick] = useState<MapPick>(NO_PICK);
  const month = useCountedRows(pick.groups.length ? monthDays(isoDay(today).slice(0, 7)) : null);
  const picked = useMemo(() => (pick.groups.length === 0 || month.loading ? null
    : (monthSpend(month.rows, today.getFullYear(), today.getMonth(), excluded) as typeof month.rows)
      .filter((t) => pick.groups.includes(groupOf(t)) && (!pick.subs || pick.subs.includes(t.category || null)))),
  [month.rows, month.loading, today, excluded, pick]);
  const locked = !data.loading && !data.errors.transactions && !data.any;

  return (
    <SpendingPage title="Spending overview" className="so">
      {locked ? <LockedState tab="overview" /> : (
        <>
          <PanelLayout className="so-page" label="Latest, income and upcoming" panel={
            <>
              <LatestTransactionsCard transactions={data.latest} excluded={excluded}
                loading={data.loading} error={data.errors.latest} />
              <IncomeCard transactions={data.totals} latest={data.latest} recurring={data.recurring}
                loading={data.loading} error={data.errors.transactions} today={today} />
              <UpcomingCard recurring={data.recurring} loading={data.loading} error={data.errors.recurring} today={today} />
            </>
          }>
            <SpendThisMonthCard transactions={data.totals} excluded={excluded} budget={budgetTotal}
              loading={data.loading} error={data.errors.transactions} today={today} />
            <ReportsCard transactions={data.totals} excluded={excluded}
              loading={data.loading} error={data.errors.transactions} today={today} />
            <CategoryBreakdownCard transactions={data.totals} excluded={excluded} budgets={data.budgets}
              upcoming={upcoming} includeUpcoming={includeUpcoming} loading={data.loading}
              error={data.errors.transactions} budgetError={data.errors.budgets} today={today}
              pick={pick} onPick={setPick}>
              {picked && <TxnRows transactions={picked} excluded={excluded} limit={8} />}
            </CategoryBreakdownCard>
          </PanelLayout>
        </>
      )}
      <TransactionDetailMount onChanged={reload} />
    </SpendingPage>
  );
}
