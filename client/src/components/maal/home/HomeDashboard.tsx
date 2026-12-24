import { useMemo } from "react";
import { JoinPopup, TrialBanner } from "@/components/maal/checkout/MembershipPrompts";
import { SavedWidgets } from "@/components/maal/dashboard/SavedWidgets";
import { filteredTotals } from "../../../../../shared/home-accounts.mjs";
import { AccountsTab } from "./AccountsTab";
import { AskTab } from "./AskTab";
import { HomeHeader } from "./HomeHeader";
import { HomeInsights } from "./HomeInsights";
import { InvestmentsCard } from "./InvestmentsCard";
import { NetWorthCard } from "./NetWorthCard";
import {
  BriefCard, BudgetCard, CreditScoreCard, FinancialHealthCard, GoalsCard, MarketWatchCard, ScorePromoCard, SetupCard,
} from "./SideCards";
import { SpendingCard } from "./SpendingCard";
import { useHomeData } from "./useHomeData";
import "./home.css";
import "./home-page.css";

export type HomeTab = "overview" | "accounts" | "ask";

/**
 * Home (Figma page 19). Three tabs: Overview (109:31), Accounts (112:392) and
 * Ask (112:1296); mobile 114:949. On wide screens Overview has a main column
 * and an insights column; on narrow ones the two dissolve and the cards follow
 * the mobile order (the `order` numbers below).
 */
export function HomeDashboard({ tab = "overview" }: { tab?: HomeTab }) {
  const data = useHomeData();
  const totals = useMemo(() => filteredTotals(data.accounts, null), [data.accounts]);

  return (
    <div className="mh hp">
      {/* Join pop-up (Figma 505:3790): trial only, never with the paywall. */}
      <JoinPopup />
      <div className="mh-page">
        <HomeHeader name={data.name} tab={tab} />
        <TrialBanner />
        {tab === "accounts" ? (
          <AccountsTab accounts={data.accounts} hiddenAccounts={data.hiddenAccounts} snapshots={data.snapshots}
            loading={data.loading} error={data.errors.accounts} onRefresh={() => void data.reload()} />
        ) : tab === "ask" ? (
          <AskTab score={data.score} scoreError={data.errors.score} accounts={data.accounts} name={data.name} />
        ) : (
          <>
            <div className="hp-grid">
              <div className="hp-col">
                <NetWorthCard order={2}
                  accounts={data.accounts}
                  snapshots={data.snapshots}
                  loading={data.loading}
                  error={data.errors.accounts}
                  onRefresh={() => void data.reload()}
                />
                <SpendingCard order={4} transactions={data.transactions} excluded={data.excluded} loading={data.loading} error={data.errors.transactions} />
                <InvestmentsCard order={8} total={totals.investments} snapshots={data.snapshots} rows={data.investmentRows} loading={data.loading} />
                <MarketWatchCard order={9} />
                <HomeInsights order={12} estimates={data.estimates} loading={data.loading} error={data.errors.estimates} />
              </div>
              <aside className="hp-col" aria-label="Insights">
                <FinancialHealthCard order={3} score={data.score} error={data.errors.score} />
                <BriefCard order={1} />
                <ScorePromoCard order={10} />
                <SetupCard order={7} hasAccounts={data.loading ? true : data.hasAssetOrLiabilityRows}
                  hasBudget={!!data.budget} goals={data.loading ? null : (data.goals?.length ?? 0)} />
                <BudgetCard order={5} budget={data.budget} loading={data.loading} error={data.errors.budget} />
                <GoalsCard order={6} goals={data.loading ? null : data.goals} error={data.errors.goals} />
                <CreditScoreCard order={11} />
              </aside>
            </div>
            <SavedWidgets ready={!data.loading} />
          </>
        )}
      </div>
    </div>
  );
}
