import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BriefCard } from "@/components/maal/home/SideCards";
import { MarketRecapCard } from "@/components/maal/market-watch/MarketRecapCard";
import { AddHoldingDialog } from "./AddHoldingDialog";
import { AllocationCard, TopMoversCard } from "./OverviewCards";
import { PortfolioCard } from "./PortfolioCard";
import { InvestPage, LockedState, MarketNote } from "./ui";
import { useOverview } from "./useOverview";

/**
 * Investments › Overview (/app/invest, Figma 172:12501, mobile 554:151548,
 * locked 180:3738). Portfolio and Holdings span the page; below, Allocation &
 * risk sits beside the briefs and HelloMaal's market recap. All figures come
 * from /api/v1/invest/* (maths in lib/invest-returns.js, tested).
 */
export function InvestOverview() {
  const o = useOverview();
  const [adding, setAdding] = useState(false);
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
        <div className="iv-stack iv-top">
          <PortfolioCard data={o.data} loading={o.loading} range={o.range} onRange={o.setRange}
            live={o.live} onLive={o.setLive} onAdd={() => setAdding(true)} />
          {o.data && <TopMoversCard data={o.data} />}
          {o.data && (
            <div className="iv-grid">
              <div className="iv-col"><AllocationCard data={o.data} /></div>
              <div className="iv-col">
                <BriefCard only="market" />
                <BriefCard only="recap" />
                <MarketRecapCard />
              </div>
            </div>
          )}
        </div>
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
