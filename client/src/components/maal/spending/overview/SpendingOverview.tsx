import { useMemo, useState } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { groupOf, monthSpend, upcomingThisMonth } from "../../../../../../shared/spending-overview.mjs";
import { effectiveTransactions } from "../../../../../../shared/transaction-splits.mjs";
import { TransactionDetailMount } from "../transaction-detail/TransactionDetailMount";
import { LockedState, SpendingPage } from "../ui";
import { SpendThisMonthCard } from "./SpendThisMonthCard";
import { LatestTransactionsCard, UpcomingCard } from "./TransactionsCards";
import { CategoryBreakdownCard, IncomeCard } from "./SideCards";
import { NO_PICK, pickLabel, type MapPick } from "./SpendMap";
import { ReportsCard } from "./ReportsCard";
import { useSpendingData } from "./useSpendingData";
import "../recurring/recurring.css";
import "./overview.css";

/**
 * Spending › Overview (/app/spending, Figma 137:31, mobile 554:73157).
 * Left: spend this month, categories (map / list / budget) beside the latest
 * transactions, reports. Right: income this month, upcoming transactions.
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
  // A category open on the map also filters the list beside it.
  const [pick, setPick] = useState<MapPick>(NO_PICK);
  const picked = useMemo(() => (pick.groups.length === 0 ? null
    : (monthSpend(counted, today.getFullYear(), today.getMonth(), excluded) as typeof counted)
      .filter((t) => pick.groups.includes(groupOf(t)) && (!pick.subs || pick.subs.includes(t.category || null)))),
  [counted, today, excluded, pick]);
  const locked = !data.loading && !data.errors.transactions && data.transactions.length === 0;

  return (
    <SpendingPage title="Spending overview" className="so">
      {locked ? <LockedState tab="overview" /> : (
        <>
          <PanelLayout className="so-page" label="Income and upcoming" panel={
            <>
              <IncomeCard transactions={counted} recurring={data.recurring}
                loading={data.loading} error={data.errors.transactions} today={today} />
              <UpcomingCard recurring={data.recurring} loading={data.loading} error={data.errors.recurring} today={today} />
            </>
          }>
            <SpendThisMonthCard transactions={counted} excluded={excluded} budget={budgetTotal}
              loading={data.loading} error={data.errors.transactions} today={today} />
            <div className="sp-pair">
              <CategoryBreakdownCard transactions={counted} excluded={excluded} budgets={data.budgets}
                upcoming={upcoming} includeUpcoming={includeUpcoming} loading={data.loading}
                error={data.errors.transactions} budgetError={data.errors.budgets} today={today}
                pick={pick} onPick={setPick} />
              <LatestTransactionsCard transactions={picked ?? data.transactions} excluded={excluded}
                loading={data.loading} error={data.errors.transactions}
                filter={picked ? { label: pickLabel(pick), clear: () => setPick(NO_PICK) } : undefined} />
            </div>
            <ReportsCard transactions={counted} excluded={excluded}
              loading={data.loading} error={data.errors.transactions} today={today} />
          </PanelLayout>
        </>
      )}
      <TransactionDetailMount onChanged={reload} />
    </SpendingPage>
  );
}
