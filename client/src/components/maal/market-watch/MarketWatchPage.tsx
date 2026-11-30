import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getStatus, mwKeys } from "./api";
import { MarketRecapCard } from "./MarketRecapCard";
import { MarketsGlance } from "./MarketsGlance";
import { CryptoCard, SectorsCard, WatchlistCard } from "./RailCards";
import { EarningsCard } from "./EarningsCard";
import { SearchBox, type SearchHandle } from "./SearchBox";
import "@/components/maal/home/home.css";
import "./market-watch.css";

/**
 * Invest › Market watch (/app/invest/market-watch, redesign session 3,
 * HEL-146 pilot + HEL-148/149). Main: date + ASX status, search, Markets at a
 * glance, Market recap, Upcoming earnings. Rail: Watchlist, Sectors, Crypto.
 * Maths: lib/market-watch.js (tested in test/market-watch.test.js).
 */
export function MarketWatchPage() {
  const search = useRef<SearchHandle>(null);
  const status = useQuery({ queryKey: mwKeys.status, queryFn: getStatus, staleTime: 60 * 1000, refetchInterval: 5 * 60 * 1000 });
  const todayLabel = new Date().toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="mh mw">
      <div className="mh-page">
        <h1 className="sr-only">Market watch</h1>
        <div className="mw-head">
          <p className="mw-date">{todayLabel}</p>
          {status.data && (
            <span className="mw-status" data-open={status.data.open} title="ASX trading hours are 10am to 4pm Sydney time on weekdays, excluding public holidays">
              <span className="mw-status-dot" aria-hidden />{status.data.label}
            </span>
          )}
        </div>
        <SearchBox ref={search} />
        <div className="mh-grid">
          <div className="mh-col">
            <MarketsGlance />
            <MarketRecapCard />
            <EarningsCard />
          </div>
          <aside className="mh-col" aria-label="Watchlist, sectors and crypto">
            <WatchlistCard onAdd={() => { window.scrollTo({ top: 0, behavior: "smooth" }); search.current?.focus(); }} />
            <SectorsCard />
            <CryptoCard />
          </aside>
        </div>
      </div>
    </div>
  );
}
