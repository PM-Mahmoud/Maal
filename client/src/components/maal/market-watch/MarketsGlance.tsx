import { useQuery } from "@tanstack/react-query";
import { HomeCard, AskSparkButton } from "@/components/maal/home/HomeCard";
import { briefKeys, getMarketBrief } from "@/components/maal/briefs/api";
import { MarketPill, PctPill } from "@/components/maal/invest/ui";
import { getStatus, mwKeys } from "./api";
import { MiniArea, Skel } from "./parts";

type Tile = { key: string; name: string; sub: string; value: string; changePercent: number | null; series: number[] };

/**
 * Markets at a glance (Figma 180:895): four tiles from the daily market brief.
 * The free data tier cannot quote ASX indices, so the share-market tiles are
 * US-listed ETF proxies and each names its proxy; AUD/USD is the reference
 * rate in US cents.
 */
export function MarketsGlance({ order }: { order?: number }) {
  const q = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 10 * 60 * 1000 });
  const status = useQuery({ queryKey: mwKeys.status, queryFn: getStatus, staleTime: 60 * 1000, refetchInterval: 5 * 60 * 1000 });
  const b = q.data;
  const tiles: Tile[] = b ? [
    ...b.indices.map((i) => ({
      key: i.symbol, name: i.label.match(/\((.*)\)/)?.[1] ?? i.label,
      sub: `${i.symbol} ETF proxy`, value: i.price == null ? "—" : `US$${i.price.toFixed(2)}`, changePercent: i.changePercent, series: i.series || [],
    })),
    ...(b.aud ? [{ key: "AUDUSD", name: "AUD/USD", sub: "Reference rate", value: `${(b.aud.rate * 100).toFixed(2)} US¢`, changePercent: b.aud.changePercent, series: b.aud.series || [] }] : []),
  ] : [];

  return (
    <HomeCard label="Markets at a glance" labelId="mw-glance-label" order={order} className="mw-glance-card"
      actions={<AskSparkButton label="Ask HelloMaal about the markets today" question="How did share markets and the Australian dollar move today, and what was behind it?" />}>
      <div className="mw-glance-top">
        <span>Today</span>
        {status.data && <MarketPill label={status.data.label} open={status.data.open} />}
      </div>
      {q.isLoading ? (
        <div className="mw-glance" aria-busy="true">{[0, 1, 2, 3].map((i) => <div className="mw-tile" key={i}><Skel h={64} /><Skel h={14} /></div>)}</div>
      ) : !tiles.length ? (
        <p className="iv-muted">Market prices couldn’t be loaded right now.</p>
      ) : (
        <>
          <div className="mw-glance">
            {tiles.map((t) => (
              <div className="mw-tile" key={t.key}>
                <div className="mw-tile-spark"><MiniArea data={t.series} label={`${t.name}, recent trend`} /></div>
                <p className="mw-tile-row"><span className="mw-tile-name">{t.name}</span><span className="mw-tile-value">{t.value}</span></p>
                <p className="mw-tile-row"><span className="mw-tile-sub">{t.sub}</span><PctPill value={t.changePercent} signed suffix="today" /></p>
              </div>
            ))}
          </div>
          <p className="iv-note">Share markets are tracked through US-listed ETFs priced in US dollars, as ASX index data isn’t available to HelloMaal yet. Charts show recent daily closes.</p>
        </>
      )}
    </HomeCard>
  );
}
