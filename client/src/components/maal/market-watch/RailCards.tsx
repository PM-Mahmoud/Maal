import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { audPrice, getCrypto, getSectors, mwKeys, pct, price, type QuoteRow } from "./api";
import { PctChip, Skel, StarButton, SymbolLogo } from "./parts";
import { useWatchlist } from "./useWatchlist";
import { WatchlistDrawer } from "./WatchlistDrawer";

/** Watchlist rail (HEL-148): starred rows show price + % change; suggestions an empty star. */
export function WatchlistCard({ onAdd }: { onAdd: () => void }) {
  const w = useWatchlist();
  const [drawer, setDrawer] = useState(false);
  const rows: QuoteRow[] = w.data ? [...w.data.items, ...w.data.suggestions] : [];

  return (
    <>
      <section className="mh-card" aria-labelledby="mw-watch-label">
        <div className="mh-card-head">
          <button type="button" className="mh-card-label" id="mw-watch-label" onClick={() => setDrawer(true)} aria-haspopup="dialog"
            style={{ background: "none", border: 0, padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
            Watchlist<span aria-hidden>›</span>
          </button>
        </div>
        {w.isLoading ? (
          <div className="mh-card-body" style={{ display: "grid", gap: 14 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} h={30} />)}</div>
        ) : w.isError ? (
          <div className="mh-card-body"><p className="mw-err">Your watchlist couldn’t be loaded.</p></div>
        ) : (
          <ul className="mw-rows">
            {rows.map((r) => (
              <li key={r.symbol} className="mw-row">
                <Link to="/app/invest/holding/$symbol" params={{ symbol: r.symbol }} className="mw-row-link">
                  <SymbolLogo symbol={r.symbol} logo={r.logo} />
                  <span className="mw-row-sym">{r.symbol}</span>
                  {r.starred && <span className="mw-row-price">{price(r.price, r.currency)}</span>}
                </Link>
                {r.starred && <PctChip value={r.changePercent} text={pct(r.changePercent, false)} />}
                <StarButton symbol={r.symbol} on={r.starred} busy={w.pending === r.symbol} onToggle={() => w.toggle(r.symbol, r.name)} />
              </li>
            ))}
          </ul>
        )}
        {w.error && <p className="mw-err" role="alert" style={{ margin: "0 20px 16px" }}>{w.error}</p>}
      </section>
      {drawer && <WatchlistDrawer onClose={() => setDrawer(false)} onAdd={() => { setDrawer(false); onAdd(); }} />}
    </>
  );
}

/** Sectors at a glance (HEL-146): diverging bars from lib/market-watch sectorBars. */
export function SectorsCard() {
  const q = useQuery({ queryKey: mwKeys.sectors, queryFn: getSectors, staleTime: 5 * 60 * 1000 });
  return (
    <HomeCard label="Sectors at a glance" labelId="mw-sectors-label">
      {q.isLoading ? (
        <div style={{ display: "grid", gap: 12 }}>{Array.from({ length: 6 }, (_, i) => <Skel key={i} h={16} />)}</div>
      ) : !q.data?.available ? (
        <p className="mw-err">Sector moves aren’t available right now.</p>
      ) : (
        <>
          <ul className="mw-sectors">
            {q.data.sectors.map((s) => (
              <li key={s.name} className="mw-sector">
                <span className="mw-sector-name">{s.name}</span>
                <span className="mw-sector-track" aria-hidden>
                  <span className="mw-sector-half" data-side="neg">{s.direction === "down" && <span className="mw-sector-bar" style={{ width: `${s.barPct}%` }} />}</span>
                  <span className="mw-sector-half" data-side="pos">{s.direction === "up" && <span className="mw-sector-bar" style={{ width: `${s.barPct}%` }} />}</span>
                </span>
                <span className="mw-sector-pct" data-tone={s.direction === "none" ? "flat" : s.direction}>{pct(s.changePercent)}</span>
              </li>
            ))}
          </ul>
          <p className="mw-note">GICS sectors of the S&amp;P 500, tracked through US-listed sector ETFs. Today’s move.</p>
        </>
      )}
    </HomeCard>
  );
}

/** Popular cryptocurrencies (HEL-146): AUD price from the USD quote and the AUD/USD reference rate. */
export function CryptoCard() {
  const q = useQuery({ queryKey: mwKeys.crypto, queryFn: getCrypto, staleTime: 60 * 1000 });
  return (
    <HomeCard label="Popular cryptocurrencies" labelId="mw-crypto-label" bodyClassName="mw-card-flush mw-crypto">
      {q.isLoading ? (
        <div className="mh-card-body" style={{ display: "grid", gap: 14 }}>{[0, 1, 2].map((i) => <Skel key={i} h={30} />)}</div>
      ) : !q.data?.available ? (
        <div className="mh-card-body"><p className="mw-err">Crypto prices aren’t available right now.</p></div>
      ) : (
        <ul className="mw-rows">
          {q.data.coins.map((c) => (
            <li key={c.symbol} className="mw-row">
              <span className="mw-logo mw-coin" data-coin={c.symbol} aria-hidden>{c.symbol.slice(0, 1)}</span>
              <span className="mw-row-sym">{c.symbol}</span>
              <span className="mw-row-dot" aria-hidden>•</span>
              <span className="mw-row-name">{c.name}</span>
              <span className="mw-row-price">{audPrice(c.priceAud)}</span>
              <PctChip value={c.changePercent} text={pct(c.changePercent, false)} />
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}
