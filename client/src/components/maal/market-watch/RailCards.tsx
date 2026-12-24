import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { PctPill } from "@/components/maal/invest/ui";
import { displaySymbol } from "@/components/maal/invest/format";
import { audPrice, getCrypto, getSectors, isCoin, mwKeys, pct, price, type QuoteRow } from "./api";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { Skel, StarButton } from "./parts";
import { useWatchlist } from "./useWatchlist";
import { WatchlistDrawer } from "./WatchlistDrawer";

const Today = () => <span className="mw-period">Today</span>;

/** Watchlist (Figma 180:895): starred rows show price + today's move; suggestions show an empty star. */
export function WatchlistCard({ onAdd, order }: { onAdd: () => void; order?: number }) {
  const w = useWatchlist();
  const [drawer, setDrawer] = useState(false);
  const rows: QuoteRow[] = w.data ? [...w.data.items, ...w.data.suggestions] : [];

  return (
    <>
      <section className="mh-card mw-card" aria-labelledby="mw-watch-label" style={order ? { ["--o" as string]: order } : undefined}>
        <div className="mh-card-head">
          <button type="button" className="mh-card-label mw-label-btn" id="mw-watch-label" onClick={() => setDrawer(true)} aria-haspopup="dialog">
            Watchlist<ChevronRight aria-hidden />
          </button>
          <Today />
        </div>
        <div className="mh-card-body">
          {w.isLoading ? (
            <div style={{ display: "grid", gap: 14 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={36} />)}</div>
          ) : w.isError ? (
            <p className="iv-muted">Your watchlist couldn’t be loaded.</p>
          ) : (
            <ul className="mw-rows">
              {rows.map((r) => (
                <li key={r.symbol} className="mw-row">
                  <Link to="/app/invest/holding/$symbol" params={{ symbol: r.symbol }} className="mw-row-link">
                    <AssetLogo symbol={displaySymbol(r.symbol)} kind={isCoin(r.symbol) ? "crypto" : "stock"} size={30} />
                    <span className="mw-row-text"><b>{displaySymbol(r.symbol)}</b><span>{r.name}</span></span>
                  </Link>
                  <span className="mw-row-fig">
                    <span className="mw-row-price">{price(r.price, r.currency)}</span>
                    {r.changePercent != null && <PctPill value={r.changePercent} suffix="today" />}
                  </span>
                  <StarButton symbol={r.symbol} on={r.starred} busy={w.pending === r.symbol} onToggle={() => w.toggle(r.symbol, r.name)} />
                </li>
              ))}
            </ul>
          )}
          {w.error && <p className="st-err" role="alert">{w.error}</p>}
        </div>
      </section>
      {drawer && <WatchlistDrawer onClose={() => setDrawer(false)} onAdd={() => { setDrawer(false); onAdd(); }} />}
    </>
  );
}

/** Sectors at a glance (Figma 180:895): diverging bars from lib/market-watch sectorBars. */
export function SectorsCard({ order }: { order?: number }) {
  const q = useQuery({ queryKey: mwKeys.sectors, queryFn: getSectors, staleTime: 5 * 60 * 1000 });
  return (
    <HomeCard label="Sectors at a glance" labelId="mw-sectors-label" order={order} actions={<Today />}>
      {q.isLoading ? (
        <div style={{ display: "grid", gap: 12 }}>{Array.from({ length: 6 }, (_, i) => <Skel key={i} h={16} />)}</div>
      ) : !q.data?.available ? (
        <p className="iv-muted">Sector moves aren’t available right now.</p>
      ) : (
        <>
          <ul className="mw-sectors">
            {q.data.sectors.map((s) => (
              <li key={s.name} className="mw-sector">
                <span className="mw-sector-name">{s.name}</span>
                <span className="mw-sector-track" aria-hidden>
                  <span className="mw-sector-half" data-side="neg">{s.direction === "down" && <span className="mw-sector-bar" style={{ width: `${Math.max(4, s.barPct)}%` }} />}</span>
                  <span className="mw-sector-half" data-side="pos">{s.direction === "up" && <span className="mw-sector-bar" style={{ width: `${Math.max(4, s.barPct)}%` }} />}</span>
                </span>
                <span className="mw-sector-pct" data-tone={s.direction === "none" ? "flat" : s.direction}>{pct(s.changePercent)}</span>
              </li>
            ))}
          </ul>
          <p className="iv-note">S&amp;P 500 sectors (GICS), tracked through US-listed sector ETFs. Today’s move.</p>
        </>
      )}
    </HomeCard>
  );
}

/** Cryptocurrencies (Figma 180:895): AUD price from the USD quote and the AUD/USD reference rate. */
export function CryptoCard({ order }: { order?: number }) {
  const q = useQuery({ queryKey: mwKeys.crypto, queryFn: getCrypto, staleTime: 60 * 1000 });
  return (
    <HomeCard label="Cryptocurrencies" labelId="mw-crypto-label" order={order} actions={<Today />}>
      {q.isLoading ? (
        <div style={{ display: "grid", gap: 14 }}>{[0, 1, 2].map((i) => <Skel key={i} h={36} />)}</div>
      ) : !q.data?.available ? (
        <p className="iv-muted">Crypto prices aren’t available right now.</p>
      ) : (
        <ul className="mw-rows">
          {q.data.coins.map((c) => (
            <li key={c.symbol} className="mw-row">
              <span className="mw-row-link">
                <AssetLogo symbol={c.symbol} kind="crypto" size={30} />
                <span className="mw-row-text"><b>{c.symbol}</b><span>{c.name}</span></span>
              </span>
              <span className="mw-row-fig">
                <span className="mw-row-price">{audPrice(c.priceAud).replace(/^\$/, "A$")}</span>
                {c.changePercent != null && <PctPill value={c.changePercent} suffix="today" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}
