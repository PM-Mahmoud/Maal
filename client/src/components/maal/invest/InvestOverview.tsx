import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { BriefCard } from "@/components/maal/home/SideCards";
import { useView } from "@/components/maal/home/prefs";
import { AddHoldingDialog } from "./AddHoldingDialog";
import { AllocationCard, TopMoversCard } from "./OverviewCards";
import { AccountsCard, PortfolioCard } from "./PortfolioCard";
import { InvestPage, LockedState, MarketNote } from "./ui";
import { useOverview } from "./useOverview";

/**
 * Investments › Overview (/app/invest, Figma 172:12501, mobile 554:151548,
 * locked 180:3738). Portfolio, Holdings and Allocation & risk down the page;
 * accounts in the page panel. All figures come
 * from /api/v1/invest/* (maths in lib/invest-returns.js, tested).
 */
export function InvestOverview() {
  const o = useOverview();
  const [adding, setAdding] = useState(false);
  const simple = useView() === "simple";
  const manualAccounts = useMemo(() => (o.data?.accounts || []).filter((a) => a.manual).map((a) => a.name), [o.data]);
  const empty = !!o.data && !o.data.connected;

  return (
    <InvestPage title="Investments overview">
      {o.error && !o.data ? (
        <div className="mh-card mh-card-body iv-top">
          <p className="iv-muted">Your investments could not be loaded. <button type="button" className="hp-link" onClick={o.reload}>Try again</button></p>
        </div>
      ) : empty ? (
        <div className="iv-top"><LockedState onAdd={() => setAdding(true)} /></div>
      ) : (
        <PanelLayout className="iv-top" panel={
          <>
            <AccountsCard data={o.data} loading={o.loading} onAdd={() => setAdding(true)} />
            {/* Markets are on Market watch. The weekly recap is on Home, which Simple view keeps for one next step. */}
            {simple && <BriefCard only="recap" />}
          </>
        }>
          <PortfolioCard data={o.data} loading={o.loading} range={o.range} onRange={o.setRange} live={o.live} onLive={o.setLive} />
          {o.data && <TopMoversCard data={o.data} />}
          {o.data && <AllocationCard data={o.data} />}
        </PanelLayout>
      )}
      <MarketNote />
      <AddHoldingDialog open={adding} accounts={manualAccounts} onClose={() => setAdding(false)}
        onSaved={(msg) => {
          setAdding(false);
          toast.success(msg, { action: { label: "Add another", onClick: () => setAdding(true) } });
          o.reload();
        }} />
    </InvestPage>
  );
}
