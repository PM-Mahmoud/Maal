import { useCallback, useMemo, useState } from "react";
import { MarketRecapCard } from "@/components/maal/market-watch/MarketRecapCard";
import { AddHoldingDialog } from "./AddHoldingDialog";
import { EmptyHero } from "./EmptyHero";
import { AllocationCard, HoldingsSummaryCard } from "./OverviewCards";
import { PortfolioCard } from "./PortfolioCard";
import { Toast } from "./Toast";
import { useOverview } from "./useOverview";
import "@/components/maal/home/home.css";
import "./invest.css";

/**
 * Invest overview (/app/invest, redesign session 3, HEL-142).
 * Empty: photo hero with connect CTA. Connected: Portfolio, Holdings,
 * Allocation & risk and Market recap (part B) cards. All figures come from
 * /api/v1/invest/* (maths in lib/invest-returns.js, tested).
 */
export function InvestOverview() {
  const o = useOverview();
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const manualAccounts = useMemo(() => (o.data?.accounts || []).filter((a) => a.manual).map((a) => a.name), [o.data]);
  const closeToast = useCallback(() => setToast(null), []);
  const empty = !!o.data && !o.data.connected;

  return (
    <div className="mh iv">
      <div className="mh-page iv-page">
        <h1 className="sr-only">Investments overview</h1>
        {o.error && !o.data ? (
          <div className="mh-card mh-card-body">
            <p className="mh-empty">Your investments could not be loaded. <button type="button" className="mh-link-btn" onClick={o.reload}>Try again</button></p>
          </div>
        ) : empty ? (
          <EmptyHero onAdd={() => setAdding(true)} />
        ) : (
          <div className="iv-stack-col">
            <PortfolioCard data={o.data} loading={o.loading} range={o.range} onRange={o.setRange}
              live={o.live} onLive={o.setLive} onAdd={() => setAdding(true)} />
            {o.data && (
              <>
                <HoldingsSummaryCard data={o.data} onAdd={() => setAdding(true)} />
                <div className="iv-duo">
                  <AllocationCard data={o.data} />
                  <MarketRecapCard />
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <AddHoldingDialog open={adding} accounts={manualAccounts} onClose={() => setAdding(false)}
        onSaved={(msg) => { setAdding(false); setToast(msg); o.reload(); }} />
      <Toast message={toast} onClose={closeToast} action={{ label: "Add another", onClick: () => { setToast(null); setAdding(true); } }} />
    </div>
  );
}
