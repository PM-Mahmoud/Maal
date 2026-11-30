import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { briefKeys, getMarketBrief } from "@/components/maal/briefs/api";
import { pct, tone } from "./api";
import { MiniArea, Skel } from "./parts";

type Tile = { key: string; name: string; sub: string; value: string; changePercent: number | null; series: number[] };

/**
 * Markets at a glance (HEL-146): Australian shares, S&P 500, Nasdaq 100 and
 * AUD/USD from the daily market brief. The index rows are US-listed ETF
 * proxies, so each tile shows the % move and names its proxy; AUD/USD is the
 * ECB reference rate in US cents.
 */
export function MarketsGlance() {
  const q = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 10 * 60 * 1000 });
  const b = q.data;
  const tiles: Tile[] = b ? [
    ...b.indices.map((i) => ({
      key: i.symbol, name: i.label.match(/\((.*)\)/)?.[1] ?? i.label,
      sub: `${i.symbol} ETF proxy`, value: i.price == null ? "—" : `US$${i.price.toFixed(2)}`, changePercent: i.changePercent, series: i.series || [],
    })),
    ...(b.aud ? [{ key: "AUDUSD", name: "AUD/USD", sub: "Reference rate", value: `${(b.aud.rate * 100).toFixed(2)}c`, changePercent: b.aud.changePercent, series: b.aud.series || [] }] : []),
  ] : [];

  return (
    <HomeCard label="Markets at a glance" labelId="mw-glance-label">
      {q.isLoading ? (
        <div className="mw-glance" aria-busy="true">{[0, 1, 2, 3].map((i) => <div className="mw-tile" key={i}><Skel h={84} /><div style={{ height: 14 }} /><Skel h={14} /></div>)}</div>
      ) : !tiles.length ? (
        <p className="mw-err">Market prices couldn’t be loaded right now.</p>
      ) : (
        <>
          <div className="mw-glance">
            {tiles.map((t) => {
              const tn = tone(t.changePercent);
              return (
                <div className="mw-tile" key={t.key}>
                  <div className="mw-tile-spark"><MiniArea data={t.series} label={`${t.name}, recent trend`} /></div>
                  <p className="mw-tile-name" title={t.name}>{t.name}</p>
                  <p className="mw-tile-sub">{t.sub}</p>
                  <div className="mw-tile-row">
                    <span className="mw-tile-value">{t.value}</span>
                    <span className="mw-tile-pct" data-tone={tn}>{pct(t.changePercent, false)}{tn === "up" ? <ArrowUpRight aria-label="up" /> : tn === "down" ? <ArrowDownRight aria-label="down" /> : null}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mw-note">Share markets are tracked through US-listed ETFs, priced in US dollars. Charts show recent daily closes.</p>
        </>
      )}
    </HomeCard>
  );
}
