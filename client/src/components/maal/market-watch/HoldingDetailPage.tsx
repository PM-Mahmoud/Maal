import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { AreaChart } from "@/components/maal/AreaChart";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { aud, signedCents } from "@/components/maal/home/format";
import { RANGES, ago, currencyPrefix, day, getHistory, getHolding, isCoin, mwKeys, pct, price, tone, type Range } from "./api";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { displaySymbol } from "@/components/maal/invest/format";
import { Skel, StarButton } from "./parts";
import { useWatchlist } from "./useWatchlist";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "@/components/maal/invest/investments.css";
import "./market-watch.css";

const COUNTRY: Record<string, string> = { AU: "Australia", US: "United States", GB: "United Kingdom", NZ: "New Zealand", CA: "Canada", JP: "Japan", CN: "China", DE: "Germany", NL: "Netherlands" };
const RANGE_LABEL: Record<Range, string> = { "1W": "past week", "1M": "past month", "3M": "past 3 months", "6M": "past 6 months", YTD: "year to date", "1Y": "past year" };

function marketCap(millions: number | null | undefined, currency: string) {
  if (millions == null || !Number.isFinite(millions)) return "—";
  const unit = currencyPrefix(currency);
  if (millions >= 1_000_000) return `${unit}${(millions / 1_000_000).toFixed(2)}T`;
  if (millions >= 1_000) return `${unit}${(millions / 1_000).toFixed(1)}B`;
  return `${unit}${Math.round(millions)}M`;
}
const num = (n: number | null | undefined, digits = 2) => (n == null || !Number.isFinite(n) ? "—" : n.toFixed(digits));

/**
 * Holding detail (/app/invest/holding/$symbol, HEL-147): price, chart with
 * ranges, key stats, about, the user's position (from their investments) and
 * company news. Education only: no ratings, targets or recommendations.
 */
export function HoldingDetailPage({ symbol }: { symbol: string }) {
  const sym = symbol.toUpperCase();
  const coin = isCoin(sym);
  const ticker = coin ? displaySymbol(sym) : sym;
  const [range, setRange] = useState<Range>("1M");
  const h = useQuery({ queryKey: mwKeys.holding(sym), queryFn: () => getHolding(sym), staleTime: 60 * 1000 });
  const hist = useQuery({ queryKey: mwKeys.history(sym, range), queryFn: () => getHistory(sym, range), staleTime: 10 * 60 * 1000, placeholderData: keepPreviousData });
  const w = useWatchlist();
  const d = h.data;
  const currency = d?.profile?.currency || "USD";
  const on = w.data ? w.starred.has(sym) : !!d?.watchlisted;
  const points = hist.data?.points ?? [];

  return (
    <div className="mh hp iv mw">
      <div className="mh-page">
        <Link to="/app/invest/market-watch" className="mw-back"><ArrowLeft aria-hidden />Market watch</Link>
        <div className="mw-hd-head">
          <AssetLogo symbol={ticker} kind={coin ? "crypto" : "stock"} size={48} />
          <div style={{ minWidth: 0 }}>
            <h1 className="mw-hd-title">{d?.profile?.name || ticker}</h1>
            <p className="mw-hd-sub">{ticker}{coin ? " · Crypto" : d?.profile?.exchange ? ` · ${d.profile.exchange}` : ""}</p>
          </div>
          <span className="mw-hd-star"><StarButton symbol={sym} on={on} busy={w.pending === sym} onToggle={() => w.set(sym, !on, d?.profile?.name)} /></span>
        </div>
        {w.error && <p className="mw-err" role="alert" style={{ marginTop: 12 }}>{w.error}</p>}

        {h.isError ? (
          <p className="mw-err" style={{ marginTop: 18 }}>This holding couldn’t be loaded. Try again a little later.</p>
        ) : (
          <div className="iv-grid iv-grid--side iv-top">
            <div className="iv-col">
              <HomeCard label="Price" labelId="mw-price-label"
                actions={<AskSparkButton label={`Ask HelloMaal about ${ticker}`} question={`${coin ? `Explain what ${d?.profile?.name || ticker} (${ticker}), the cryptocurrency, is and what usually moves its price.` : `Explain what ${d?.profile?.name || sym} (${sym}) does and what usually moves its share price.`} General information only, from an Australian investor's point of view.`} />}>
                {h.isLoading ? <Skel h={40} w="40%" /> : d?.quote ? (
                  <>
                    <p className="mw-hd-price">{price(d.quote.price, currency)}</p>
                    <p className="mw-hd-delta" data-tone={tone(d.quote.change)}>
                      {d.quote.change > 0 ? "+" : d.quote.change < 0 ? "−" : ""}{price(Math.abs(d.quote.change), currency)} ({pct(d.quote.percent)}) <span className="mh-muted">today</span>
                    </p>
                  </>
                ) : <p className="mw-err">A live price isn’t available for {ticker}.{coin ? "" : " ASX-listed prices need a data plan HelloMaal doesn’t have yet."}</p>}

                {coin ? <p className="mw-note">Price history isn’t available for crypto yet.</p> : <div className="mh-chart" style={{ height: 240 }}>
                  {hist.isLoading ? <Skel h={240} /> : points.length >= 2 ? (
                    <AreaChart data={points.map((p) => p.close)} labels={points.map((p) => day(p.date).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "2-digit" }))}
                      height={240} sensitive={false} positive={(hist.data?.change ?? 0) >= 0} formatY={(v) => price(v, currency)} ariaLabel={`${sym} closing prices, ${RANGE_LABEL[range]}`} />
                  ) : <div className="mh-chart-empty" style={{ height: 240, display: "grid", placeItems: "center" }}>Price history isn’t available for this range.</div>}
                </div>}
                {hist.data?.changePercent != null && (
                  <p className="mw-note" style={{ textAlign: "center" }}>
                    <span data-tone={tone(hist.data.changePercent)}>{pct(hist.data.changePercent)}</span> over the {RANGE_LABEL[range]} (daily closes)
                  </p>
                )}
                {!coin && <div className="iv-ranges" role="group" aria-label="Chart range">
                  {RANGES.map((r) => (
                    <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)}>{r}</button>
                  ))}
                </div>}
              </HomeCard>

              <HomeCard label="Key stats" labelId="mw-stats-label">
                {h.isLoading ? <Skel h={120} /> : (
                  <dl className="mw-stats">
                    <div><dt>Previous close</dt><dd>{price(d?.quote?.prevClose, currency)}</dd></div>
                    <div><dt>Day range</dt><dd>{d?.quote?.low != null && d.quote.high != null ? `${price(d.quote.low, currency)} – ${price(d.quote.high, currency)}` : "—"}</dd></div>
                    {!coin && <>
                    <div><dt>52-week low</dt><dd>{price(d?.metrics?.low52, currency)}</dd></div>
                    <div><dt>52-week high</dt><dd>{price(d?.metrics?.high52, currency)}</dd></div>
                    <div><dt>Market cap</dt><dd>{marketCap(d?.profile?.marketCap, currency)}</dd></div>
                    <div><dt>P/E ratio</dt><dd>{num(d?.metrics?.peTTM, 1)}</dd></div>
                    <div><dt>Dividend yield</dt><dd>{d?.metrics?.dividendYield != null ? `${num(d.metrics.dividendYield)}%` : "—"}</dd></div>
                    <div><dt>Beta</dt><dd>{num(d?.metrics?.beta)}</dd></div>
                    </>}
                  </dl>
                )}
              </HomeCard>

              {!coin && <HomeCard label="News" labelId="mw-news-label">
                {h.isLoading ? <Skel h={80} /> : d?.news.length ? (
                  <ul className="mw-news">
                    {d.news.map((n) => (
                      <li key={n.url}>
                        <a href={n.url} target="_blank" rel="noopener noreferrer">{n.headline}</a>
                        <span className="mw-news-meta">{[n.source, ago(n.datetime)].filter(Boolean).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mh-empty">No company news in the past week.</p>}
              </HomeCard>}
            </div>

            <aside className="iv-col" aria-label={`Your position and about ${ticker}`}>
              <HomeCard label="Your position" labelId="mw-pos-label">
                {h.isLoading ? <Skel h={60} /> : d?.position ? (
                  <>
                    <p className="mw-position-big mh-amount">{aud(d.position.value)}</p>
                    {d.position.gain != null && (
                      <p className="mw-hd-delta" data-tone={tone(d.position.gain)}><span className="mh-amount">{signedCents(d.position.gain)}</span> ({pct(d.position.gainPercent)}) <span className="mh-muted">since you bought</span></p>
                    )}
                    <dl className="mw-stats" style={{ gridTemplateColumns: "minmax(0,1fr)", marginTop: 12 }}>
                      <div style={{ borderTop: "1px solid var(--mh-line)", paddingLeft: 0, paddingRight: 0, borderLeft: 0 }}><dt>Units</dt><dd className="mh-amount">{d.position.units.toLocaleString("en-AU", { maximumFractionDigits: 8 })}</dd></div>
                      <div style={{ borderTop: "1px solid var(--mh-line)", paddingLeft: 0, paddingRight: 0, borderLeft: 0 }}><dt>Cost base</dt><dd className="mh-amount">{d.position.costBasis != null ? aud(d.position.costBasis) : "Not recorded"}</dd></div>
                    </dl>
                    <p className="mw-note">From your investments in HelloMaal{d.position.accounts > 1 ? `, across ${d.position.accounts} accounts` : ""}. Values in AUD as last recorded.</p>
                  </>
                ) : <p className="mh-empty" style={{ textAlign: "left", padding: 0 }}>You don’t hold {ticker} in the investments you’ve added to HelloMaal.</p>}
              </HomeCard>

              {!coin && <HomeCard label="About" labelId="mw-about-label">
                {h.isLoading ? <Skel h={100} /> : d?.profile ? (
                  <dl className="mw-stats" style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
                    {[
                      ["Industry", d.profile.industry],
                      ["Country", d.profile.country ? COUNTRY[d.profile.country] || d.profile.country : null],
                      ["Exchange", d.profile.exchange],
                      ["Listed", d.profile.ipo ? day(d.profile.ipo).toLocaleDateString("en-AU") : null],
                      ["Trading currency", d.profile.currency],
                    ].filter(([, v]) => v).map(([k, v], i) => (
                      <div key={k as string} style={{ borderTop: i ? "1px solid var(--mh-line)" : 0, paddingLeft: 0, paddingRight: 0, borderLeft: 0 }}><dt>{k}</dt><dd>{v}</dd></div>
                    ))}
                    {d.profile.weburl && (
                      <div style={{ borderTop: "1px solid var(--mh-line)", paddingLeft: 0, paddingRight: 0, borderLeft: 0 }}>
                        <dt>Website</dt><dd><a href={d.profile.weburl} target="_blank" rel="noopener noreferrer" className="mw-recap-link">{d.profile.weburl.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</a></dd>
                      </div>
                    )}
                  </dl>
                ) : <p className="mh-empty" style={{ textAlign: "left", padding: 0 }}>Company details aren’t available for {sym}.</p>}
              </HomeCard>}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
