import { useRef } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { BriefCard } from "@/components/maal/home/SideCards";
import { InvestPage, MarketNote } from "@/components/maal/invest/ui";
import { MarketRecapCard } from "./MarketRecapCard";
import { MarketsGlance } from "./MarketsGlance";
import { CryptoCard, SectorsCard, WatchlistCard } from "./RailCards";
import { EarningsCard } from "./EarningsCard";
import { SearchBox, type SearchHandle } from "./SearchBox";
import "./market-watch.css";

/**
 * Investments › Market watch (/app/invest/market-watch, Figma 180:895, mobile
 * 554:152867). Main: search, Markets at a glance, HelloMaal's market recap,
 * Upcoming reporting dates. Panel: Watchlist, briefs, Sectors, Crypto.
 * Maths: lib/market-watch.js (tested in test/market-watch.test.js).
 */
export function MarketWatchPage() {
  const search = useRef<SearchHandle>(null);
  return (
    <InvestPage title="Market watch" className="mw">
      <PanelLayout className="iv-top" label="Watchlist, briefs, sectors and crypto" panel={
        <>
          <WatchlistCard onAdd={() => { window.scrollTo({ top: 0 }); search.current?.focus(); }} />
          <BriefCard only="market" />
          <BriefCard only="recap" />
          <SectorsCard />
          <CryptoCard />
        </>
      }>
        <div><SearchBox ref={search} /></div>
        <MarketsGlance />
        <MarketRecapCard />
        <EarningsCard />
      </PanelLayout>
      <MarketNote />
    </InvestPage>
  );
}
