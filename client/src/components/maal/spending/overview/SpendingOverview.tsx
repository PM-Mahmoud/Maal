import { useMemo } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { upcomingThisMonth } from "../../../../../../shared/spending-overview.mjs";
import { effectiveTransactions } from "../../../../../../shared/transaction-splits.mjs";
import { TransactionDetailMount } from "../transaction-detail/TransactionDetailMount";
import { LockedState, SpendingPage } from "../ui";
import { SpendThisMonthCard } from "./SpendThisMonthCard";
import { LatestTransactionsCard, UpcomingCard } from "./TransactionsCards";
import { CategoryBreakdownCard, IncomeCard } from "./SideCards";
import { ReportsCard } from "./ReportsCard";
import { useSpendingData } from "./useSpendingData";
import "../recurring/recurring.css";
import "./overview.css";

/**
 * Spending › Overview (/app/spending, Figma 137:31, mobile 554:73157).
 * Left: spend this month, latest + upcoming transactions, reports.
 * Right: category breakdown (expenses / budget), income this month.
 * One column below 860px of content, in the same order (mobile frame).
 * No transactions yet → the locked hero (Figma 144:2923).
 * Maths: shared/spending-overview.mjs (test/spending-overview.test.js).
 */
export function SpendingOverview() {
  const data = useSpendingData();
  const { reload } = data;
  // One "today" per render pass keeps every card on the same day boundary.
  const today = useMemo(() => new Date(), []);
  // Excluded groups from Categories › Settings; undefined → server defaults.
  const excluded = data.settings?.excluded_groups;
  const includeUpcoming = data.settings?.include_upcoming ?? true;
  const budgetTotal = useMemo(() => {
    const overall = data.budgets.find((b) => !b.category_group);
    if (overall) return Number(overall.monthly_amount) || 0;
    return data.budgets.reduce((a, b) => a + (Number(b.monthly_amount) || 0), 0);
  }, [data.budgets]);
  const upcoming = useMemo(() => upcomingThisMonth(data.recurring, today), [data.recurring, today]);
  // Totals ignore hidden transactions and count split parts by their own
  // category (Transaction detail, HEL-100/101). The latest list keeps raw rows.
  const counted = useMemo(() => effectiveTransactions(data.transactions), [data.transactions]);
  const locked = !data.loading && !data.errors.transactions && data.transactions.length === 0;

  return (
    <SpendingPage title="Spending overview" className="so">
      {locked ? <LockedState tab="overview" /> : (
        <>
          <PanelLayout className="so-page" label="Categories, income and upcoming" panel={
            <>
              <CategoryBreakdownCard transactions={counted} excluded={excluded} budgets={data.budgets}
                upcoming={upcoming} includeUpcoming={includeUpcoming} loading={data.loading}
                error={data.errors.transactions} budgetError={data.errors.budgets} today={today} />
              <IncomeCard transactions={counted} recurring={data.recurring}
                loading={data.loading} error={data.errors.transactions} today={today} />
              <UpcomingCard recurring={data.recurring} loading={data.loading} error={data.errors.recurring} today={today} />
            </>
          }>
            <SpendThisMonthCard transactions={counted} excluded={excluded} budget={budgetTotal}
              loading={data.loading} error={data.errors.transactions} today={today} />
            <div className="sp-pair">
              <LatestTransactionsCard transactions={data.transactions} excluded={excluded}
                loading={data.loading} error={data.errors.transactions} />
              <ReportsCard transactions={counted} excluded={excluded}
                loading={data.loading} error={data.errors.transactions} today={today} />
            </div>
          </PanelLayout>
        </>
      )}
      <TransactionDetailMount onChanged={reload} />
    </SpendingPage>
  );
}
