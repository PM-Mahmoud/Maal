import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bitcoin, Building2, ChartPie, ChevronRight, Gauge, Landmark, Layers, Shapes, type LucideIcon } from "lucide-react";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { PctPill } from "./ui";
import { aud, audCents, auDate, displaySymbol, holdingSymbol, signedCents, tone, unitPrice } from "./format";
import type { Holding, Overview, SlimHolding } from "./api";

function NameCell({ h }: { h: SlimHolding }) {
  const sym = displaySymbol(h.symbol);
  return (
    <span className="iv-hname">
      <AssetLogo symbol={h.symbol} kind={h.kind} size={26} />
      {h.symbol ? (
        <Link to="/app/invest/holding/$symbol" params={{ symbol: holdingSymbol(h) }} className="iv-sym">{sym}</Link>
      ) : <span className="iv-sym">{h.name}</span>}
    </span>
  );
}

/**
 * Holdings card (Figma 172:12501): today's top movers with share price,
 * per-share move, balance and balance change. Share prices and moves are
 * public data and stay visible in privacy mode; balances blur.
 */
export function TopMoversCard({ data }: { data: Overview }) {
  const movers = data.top_movers.length > 0;
  const rows = movers ? data.top_movers : data.largest;
  return (
    <HomeCard label="Holdings" to="/app/invest/holdings" labelId="iv-holdings-label" className="iv-movers"
      actions={<AskSparkButton label="Ask HelloMaal about your holdings" question="Which of my holdings moved the most today, and what might explain it?" />}>
      <div className="iv-scroll">
        <table className="iv-table iv-table--movers">
          <thead>
            <tr>
              <th scope="col">{movers ? "Top movers" : "Largest"}</th>
              <th scope="col" className="iv-c-name">Name</th>
              <th scope="col" className="iv-r">Share price</th>
              <th scope="col" className="iv-r">Price change</th>
              <th scope="col" className="iv-r iv-c-wide">Total balance</th>
              <th scope="col" className="iv-r iv-c-wide">Balance change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.id}>
                <th scope="row"><NameCell h={h} /></th>
                <td className="iv-c-name iv-muted-cell"><span className="iv-clip">{h.name}</span></td>
                <td className="iv-r">{unitPrice(h.price)}</td>
                <td className="iv-r">
                  <span className="iv-move">
                    {h.day_price_change !== null && <span data-tone={tone(h.day_price_change)}>{signedCents(h.day_price_change)}</span>}
                    <PctPill value={h.day_change_pct} suffix="today" />
                  </span>
                </td>
                <td className="iv-r iv-c-wide"><span className="mh-amount">{audCents(h.value)}</span></td>
                <td className="iv-r iv-c-wide">
                  {h.day_change === null ? "–" : <span className="mh-amount" data-tone={tone(h.day_change)}>{signedCents(h.day_change)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!movers && <p className="iv-note">Turn on the live estimate for today’s moves.</p>}
    </HomeCard>
  );
}

const CLASS_ICON: Record<Holding["kind"], LucideIcon> = {
  etf: Layers, crypto: Bitcoin, stock: Building2, managed_fund: Landmark, other: Shapes,
};

/** The whole portfolio as one bar, split by class. The list under it has the figures. */
function SplitBar({ items }: { items: Overview["allocation"] }) {
  if (!items.length) return null;
  return <div className="iv-split" aria-hidden>{items.map((a) => <i key={a.key} data-kind={a.key} style={{ flexGrow: Math.max(1, a.pct) }} />)}</div>;
}

const BANDS = ["conservative", "balanced", "growth", "high-growth"];
const BAND_LABELS = ["Conservative", "Balanced", "Growth", "High growth"];

/** Allocation & risk card (Figma 172:12501): one split bar + class list, or the saved risk profile. */
export function AllocationCard({ data }: { data: Overview }) {
  const [tab, setTab] = useState<"allocation" | "risk">("allocation");
  return (
    <HomeCard label="Allocation & risk" labelId="iv-alloc-label" className="iv-alloc"
      actions={<>
        <div className="iv-seg" role="group" aria-label="Allocation or risk">
          <button type="button" aria-pressed={tab === "allocation"} onClick={() => setTab("allocation")} aria-label="Asset allocation" title="Asset allocation"><ChartPie aria-hidden /></button>
          <button type="button" aria-pressed={tab === "risk"} onClick={() => setTab("risk")} aria-label="Risk profile" title="Risk profile"><Gauge aria-hidden /></button>
        </div>
        <AskSparkButton label="Ask HelloMaal about your allocation" question="How is my investment portfolio split across asset classes, and how does that compare with my risk profile?" />
      </>}>
      {tab === "allocation" ? (
        <>
          <SplitBar items={data.allocation} />
          <ul className="iv-classes">
            {data.allocation.map((a) => {
              const Icon = CLASS_ICON[a.key as Holding["kind"]] || Shapes;
              return (
                <li key={a.key}>
                  <Link to="/app/invest/holdings" search={{ type: a.key as Holding["kind"] }} className="iv-class-row">
                    <span className="iv-tile iv-tile--sm iv-kind" data-kind={a.key} aria-hidden><Icon aria-hidden /></span>
                    <span className="iv-class-name">{a.label}</span>
                    <span className="mh-amount iv-class-amt">{aud(a.value)}</span>
                    <span className="iv-class-pct">{a.pct.toFixed(1)}%</span>
                    <ChevronRight className="iv-chev" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <div className="iv-risk">
          {data.risk ? (
            <>
              <p className="iv-risk-band">{data.risk.label || data.risk.profile}</p>
              {data.risk.summary && <p className="iv-muted">{data.risk.summary}</p>}
              <ol className="iv-scale" aria-label="Risk bands">
                {BAND_LABELS.map((l, i) => (
                  <li key={l} data-on={BANDS[i] === data.risk!.profile ? "true" : undefined} aria-current={BANDS[i] === data.risk!.profile ? "true" : undefined}>{l}</li>
                ))}
              </ol>
              <p className="iv-note">
                This describes your answers to the risk questions{data.risk.taken_at ? ` on ${auDate(data.risk.taken_at)}` : ""}. It is not a recommendation.
              </p>
              <Link to="/app/financial-health" search={{ view: "profile", edit: "risk" }} className="hp-btn">Retake the questions</Link>
            </>
          ) : (
            <>
              <p className="iv-muted">How comfortable you are with ups and downs.</p>
              <Link to="/app/financial-health" search={{ view: "profile", edit: "risk" }} className="hp-btn hp-btn--ink">Answer the risk questions</Link>
            </>
          )}
        </div>
      )}
    </HomeCard>
  );
}
