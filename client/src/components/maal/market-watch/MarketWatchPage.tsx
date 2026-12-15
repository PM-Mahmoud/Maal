import { useRef } from "react";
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
 * Upcoming reporting dates. Side: briefs, Watchlist, Sectors, Crypto.
 * On phones the side cards follow the main ones (Figma order via --o).
 * Maths: lib/market-watch.js (tested in test/market-watch.test.js).
 */
export function MarketWatchPage() {
  const search = useRef<SearchHandle>(null);
  return (
    <InvestPage title="Market watch" className="mw">
      <div className="iv-grid iv-grid--side iv-top">
        <div className="iv-col">
          <div style={{ ["--o" as string]: 1 }}><SearchBox ref={search} /></div>
          <MarketsGlance order={2} />
          <MarketRecapCard order={3} />
          <EarningsCard order={4} />
        </div>
        <aside className="iv-col" aria-label="Briefs, watchlist, sectors and crypto">
          <BriefCard only="market" order={5} />
          <BriefCard only="recap" order={6} />
          <WatchlistCard order={7} onAdd={() => { window.scrollTo({ top: 0 }); search.current?.focus(); }} />
          <SectorsCard order={8} />
          <CryptoCard order={9} />
        </aside>
      </div>
      <MarketNote />
    </InvestPage>
  );
}
