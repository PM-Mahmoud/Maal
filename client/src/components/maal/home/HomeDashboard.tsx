import { useMemo } from "react";
import { JoinPopup, TrialBanner } from "@/components/maal/checkout/MembershipPrompts";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { SavedWidgets } from "@/components/maal/dashboard/SavedWidgets";
import { accountsFor, filteredTotals, hasPartnerAccounts } from "../../../../../shared/home-accounts.mjs";
import { AccountsTab } from "./AccountsTab";
import { AskTab } from "./AskTab";
import { HomeHeader } from "./HomeHeader";
import { HomeInsights } from "./HomeInsights";
import { InvestmentsCard } from "./InvestmentsCard";
import { NetWorthCard } from "./NetWorthCard";
import {
  BriefCard, BudgetCard, CreditScoreCard, FinancialHealthCard, GoalsCard, MarketWatchCard, SetupCard,
} from "./SideCards";
import { SpendingCard } from "./SpendingCard";
import { useWhose } from "./prefs";
import { useHomeData } from "./useHomeData";
import "./home.css";
import "./home-page.css";

export type HomeTab = "overview" | "accounts" | "ask";

/**
 * Home (Figma page 19). Three tabs: Overview (109:31), Accounts (112:392) and
 * Ask (112:1296). Overview has a main column (net worth, spending,
 * investments, markets) and the page panel with the supporting figures.
 */
export function HomeDashboard({ tab = "overview" }: { tab?: HomeTab }) {
  const data = useHomeData();
  const totals = useMemo(() => filteredTotals(data.accounts, null), [data.accounts]);
  // Yours or both: only when an account is the partner's own.
  const whose = useWhose();
  const couple = hasPartnerAccounts(data.accounts) || hasPartnerAccounts(data.hiddenAccounts);
  const who = couple ? whose : undefined;
  const accounts = useMemo(() => accountsFor(data.accounts, who), [data.accounts, who]);
  const hiddenAccounts = useMemo(() => accountsFor(data.hiddenAccounts, who), [data.hiddenAccounts, who]);

  return (
    <div className="mh hp">
      {/* Join pop-up (Figma 505:3790): trial only, never with the paywall. */}
      <JoinPopup />
      <div className="mh-page">
        <HomeHeader name={data.name} tab={tab} />
        <TrialBanner />
        {tab === "accounts" ? (
          <AccountsTab accounts={accounts} hiddenAccounts={hiddenAccounts} who={who} snapshots={data.snapshots}
            loading={data.loading} error={data.errors.accounts} onRefresh={() => void data.reload()} />
        ) : tab === "ask" ? (
          <AskTab score={data.score} scoreError={data.errors.score} accounts={data.accounts} name={data.name} />
        ) : (
          <>
            <PanelLayout className="hp-over" panel={
              <>
                <BriefCard />
                <BudgetCard budget={data.budget} loading={data.loading} error={data.errors.budget} />
                <FinancialHealthCard score={data.score} error={data.errors.score} />
                <GoalsCard goals={data.loading ? null : data.goals} error={data.errors.goals} />
                <SetupCard hasAccounts={data.loading ? true : data.hasAssetOrLiabilityRows}
                  hasBudget={!!data.budget} goals={data.loading ? null : (data.goals?.length ?? 0)} />
                <CreditScoreCard />
              </>
            }>
              <NetWorthCard
                accounts={accounts}
                who={who}
                snapshots={data.snapshots}
                loading={data.loading}
                error={data.errors.accounts}
                onRefresh={() => void data.reload()}
              />
              <div className="hp-secs">
                <SpendingCard transactions={data.transactions} excluded={data.excluded} loading={data.loading} error={data.errors.transactions} />
                <InvestmentsCard total={totals.investments} snapshots={data.snapshots} rows={data.investmentRows} loading={data.loading} />
              </div>
              <MarketWatchCard />
              <HomeInsights estimates={data.estimates} loading={data.loading} error={data.errors.estimates} />
            </PanelLayout>
            <SavedWidgets ready={!data.loading} />
          </>
        )}
      </div>
    </div>
  );
}
