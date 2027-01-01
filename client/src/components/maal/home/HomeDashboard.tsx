import { useMemo } from "react";
import { JoinPopup } from "@/components/maal/checkout/MembershipPrompts";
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
  BriefCard, BudgetCard, FinancialHealthCard, GoalsCard, MarketWatchCard, SetupCard,
} from "./SideCards";
import { SpendingCard } from "./SpendingCard";
import { NextStepCard } from "./NextStepCard";
import { InviteLine } from "../family/InviteLine";
import { TogetherCard } from "../family/Together";
import { setTogether, useTogether, useView, useWhose } from "./prefs";
import { useHomeData } from "./useHomeData";
import "./home.css";
import "./home-page.css";

export type HomeTab = "overview" | "accounts" | "ask";

/**
 * Home (Figma page 19). Three tabs: Overview (109:31), Accounts (112:392) and
 * Ask (112:1296). Overview has a main column (net worth, spending,
 * investments, markets) and the page panel with the supporting figures. Simple
 * view keeps net worth, spending, what is left to spend, the weekly recap and
 * one next step.
 */
export function HomeDashboard({ tab = "overview" }: { tab?: HomeTab }) {
  const data = useHomeData();
  const totals = useMemo(() => filteredTotals(data.accounts, null), [data.accounts]);
  // Someone they share with: Together is what both chose to share, and Mine is everything they added.
  const household = data.family?.household ?? null;
  const together = useTogether(household?.id);
  const onTogether = household ? (on: boolean) => setTogether(on ? household.id : null) : undefined;
  // Without that, Mine and Together split accounts they marked as the partner's own.
  const whose = useWhose();
  const simple = useView() === "simple";
  const couple = !household && (hasPartnerAccounts(data.accounts) || hasPartnerAccounts(data.hiddenAccounts));
  const who = couple ? whose : undefined;
  const accounts = useMemo(() => accountsFor(data.accounts, who), [data.accounts, who]);
  const hiddenAccounts = useMemo(() => accountsFor(data.hiddenAccounts, who), [data.hiddenAccounts, who]);

  return (
    <div className="mh hp">
      {/* Join pop-up (Figma 505:3790): trial only, never with the paywall. */}
      <JoinPopup />
      <div className="mh-page">
        <HomeHeader name={data.name} tab={tab} />
        {data.family?.invite && tab === "overview" && <InviteLine from={data.family.invite.from} />}
        {tab === "overview" && together && household && onTogether ? (
          // Spending, budget, score and goals are never shared, so they step aside here.
          <TogetherCard household={household} onChange={onTogether} />
        ) : tab === "accounts" ? (
          <AccountsTab accounts={accounts} hiddenAccounts={hiddenAccounts} who={who} snapshots={data.snapshots}
            loading={data.loading} error={data.errors.accounts} onRefresh={() => void data.reload()} />
        ) : tab === "ask" ? (
          <AskTab score={data.score} scoreError={data.errors.score} accounts={data.accounts} name={data.name} />
        ) : (
          <>
            <PanelLayout className="hp-over" panel={
              <>
                {simple ? <NextStepCard /> : <BriefCard />}
                <BudgetCard budget={data.budget} loading={data.loading} error={data.errors.budget} />
                {simple && <BriefCard only="recap" />}
                {!simple && (
                  <>
                    <FinancialHealthCard score={data.score} error={data.errors.score} />
                    <GoalsCard goals={data.loading ? null : data.goals} error={data.errors.goals} />
                  </>
                )}
                <SetupCard hasAccounts={data.loading ? true : data.hasAssetOrLiabilityRows}
                  hasBudget={!!data.budget} goals={data.loading ? null : (data.goals?.length ?? 0)} />
              </>
            }>
              <NetWorthCard
                accounts={accounts}
                who={who}
                onTogether={onTogether}
                snapshots={data.snapshots}
                loading={data.loading}
                error={data.errors.accounts}
                onRefresh={() => void data.reload()}
              />
              <div className="hp-secs">
                <SpendingCard transactions={data.transactions} excluded={data.excluded} loading={data.loading} error={data.errors.transactions} />
                {!simple && <InvestmentsCard total={totals.investments} snapshots={data.snapshots} rows={data.investmentRows} loading={data.loading} />}
              </div>
              {!simple && <MarketWatchCard />}
              {!simple && <HomeInsights estimates={data.estimates} loading={data.loading} error={data.errors.estimates} />}
            </PanelLayout>
            <SavedWidgets ready={!data.loading} />
          </>
        )}
      </div>
    </div>
  );
}
