import { useMemo, useState } from "react";
import { AssetLogo } from "@/components/maal/AssetLogo";
import type { LogoAssetKind } from "@/lib/logo-url.mjs";
import { Link } from "@tanstack/react-router";
import { TrendingDown, TrendingUp } from "lucide-react";
import type { Snapshot } from "@/lib/snapshots";
import { holdingReturn, seriesChange, sliceSeries, type HomeRange } from "../../../../../shared/home-accounts.mjs";
import { AreaChart } from "./AreaChart";
import { AskSparkButton, HomeCard } from "./HomeCard";
import { aud, audCents, rangePhrase } from "./format";

const INV_RANGES: HomeRange[] = ["1W", "1M", "3M", "YTD", "1Y"];

/**
 * Investments (Figma 109:31): live total, its change over the chosen range,
 * the history chart and the largest holdings. HelloMaal has no daily price
 * moves per holding yet, so the table shows each holding's return since
 * purchase (value against cost), not a day's move.
 */
const LOGO_KINDS = new Set<LogoAssetKind>(["stock", "etf", "managed_fund", "crypto", "other"]);
/** investments.kind → AssetLogo kind; unknown kinds use the generic tile. */
function logoKind(kind: unknown): LogoAssetKind {
  const k = String(kind || "").toLowerCase() as LogoAssetKind;
  return LOGO_KINDS.has(k) ? k : "other";
}

export function InvestmentsCard({
  total, snapshots, rows, loading, order,
}: {
  total: number;
  snapshots: Snapshot[];
  rows: Array<Record<string, any>>;
  loading: boolean;
  order?: number;
}) {
  const [range, setRange] = useState<HomeRange>("1M");
  const points = useMemo(() => {
    const s = sliceSeries(snapshots.map((x) => ({ date: x.date, value: Number(x.investments) || 0 })), range);
    if (s.length) s[s.length - 1] = { ...s[s.length - 1], value: total };
    return s;
  }, [snapshots, range, total]);
  const { change, pct } = seriesChange(points);
  const Trend = change < 0 ? TrendingDown : TrendingUp;
  const holdings = useMemo(
    () => [...rows].sort((a, b) => Number(b.value) - Number(a.value)).slice(0, 3),
    [rows],
  );
  const empty = !loading && rows.length === 0;

  return (
    <HomeCard label="Investments" to="/app/invest" labelId="hp-inv-label" order={order}
      actions={<AskSparkButton label="Ask HelloMaal about your investments" question="How are my investments tracking, and is my mix sensible for my age?" />}>
      {empty ? (
        <div className="hp-empty">
          <p className="hp-title">Track your investments</p>
          <p>Add your ETFs, shares or crypto to see how they’re tracking.</p>
          <Link to="/app/invest" className="hp-btn">Add investments</Link>
        </div>
      ) : (
        <>
          <div className="hp-spend-top">
            {loading ? <div className="mh-skel" style={{ width: 120, height: 36 }} /> : (
              <p className="hp-num-l mh-amount">{aud(total)}</p>
            )}
            {points.length > 1 && pct !== null && (
              <p className="hp-change m-0" data-tone={change < 0 ? "down" : change > 0 ? "up" : "flat"}>
                <Trend aria-hidden />
                <span className="mh-amount">{change >= 0 ? "+" : "−"}{Math.abs(pct).toFixed(1)}%</span>
                <span>{rangePhrase(range)}</span>
              </p>
            )}
          </div>
          <AreaChart axis={false} grid={false} height={170} label="Investments value" points={points}
            emptyMessage="Your investment history fills in as HelloMaal records daily balances." />
          <div className="hp-ranges" role="group" aria-label="Investments chart range">
            {INV_RANGES.map((r) => (
              <button key={r} type="button" className="hp-range" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>
            ))}
          </div>
          {holdings.length > 0 && (
            <table className="hp-table">
              <caption className="sr-only">Largest holdings</caption>
              <thead>
                <tr>
                  <th scope="col">Largest</th>
                  <th scope="col">Name</th>
                  <th scope="col" className="num wide">Price</th>
                  <th scope="col" className="num">Return</th>
                  <th scope="col" className="num wide">Your balance</th>
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => {
                  const r = holdingReturn(h.value, h.cost_basis);
                  const units = Number(h.units) || 0;
                  const price = units > 0 ? (Number(h.value) || 0) / units : null;
                  const up = (r.pct ?? 0) >= 0;
                  return (
                    <tr key={h.id}>
                      <td>
                        <span className="hp-sym">
                          <AssetLogo kind={logoKind(h.kind)} symbol={h.ticker ? String(h.ticker).toUpperCase() : null} size={24} />
                          {h.ticker ? String(h.ticker).toUpperCase() : "—"}
                        </span>
                      </td>
                      <td>{h.name}</td>
                      {/* Price per unit is public; what you hold and your return are yours, so they blur. */}
                      <td className="num wide">{price === null ? "—" : audCents(price)}</td>
                      <td className="num">
                        {r.pct === null ? "—" : (
                          <span className="hp-change mh-amount" data-tone={up ? "up" : "down"}>
                            {up ? <TrendingUp aria-hidden /> : <TrendingDown aria-hidden />}{up ? "+" : "−"}{Math.abs(r.pct).toFixed(2)}%
                          </span>
                        )}
                      </td>
                      <td className="num wide"><span className="mh-amount">{audCents(Number(h.value) || 0)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </HomeCard>
  );
}
