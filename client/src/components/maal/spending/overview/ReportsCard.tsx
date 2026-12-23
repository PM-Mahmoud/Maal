import { useMemo, useState } from "react";
import { cashFlowSummary, monthlyCashFlow } from "../../../../../../shared/spending-overview.mjs";
import { firstDataKey } from "../../../../../../shared/spending-breakdown.mjs";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { aud } from "@/components/maal/home/format";
import { Stats } from "../ui";
import { usePrivacy } from "@/components/maal/home/prefs";
import type { SpendTxn } from "./useSpendingData";
import { dataColour } from "../categoryColour";

type Row = { key: string; year: number; month: number; income: number; expenses: number; net: number };
const MONTHS = 6;

const shortMonth = (r: Row, withYear: boolean) =>
  new Date(r.year, r.month, 1).toLocaleDateString("en-AU", withYear ? { month: "short", year: "2-digit" } : { month: "short" });
const longMonth = (r: Row) => new Date(r.year, r.month, 1).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
const signedAud = (n: number) => (n < 0 ? `-${aud(Math.abs(n))}` : aud(n));

/** Reports (overview): the last six months of net cash flow as bars, plus the summary strip (Figma 137:31). */
export function ReportsCard({ transactions, excluded, loading, error, today }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  loading: boolean;
  error?: boolean;
  today: Date;
}) {
  const privacy = usePrivacy();
  const rows = useMemo(
    () => monthlyCashFlow(transactions, today.getFullYear(), today.getMonth(), MONTHS, excluded) as Row[],
    [transactions, excluded, today],
  );
  const sum = cashFlowSummary(rows, firstDataKey(transactions));
  const first = rows[0];
  const rangeText = first
    ? `${new Date(first.year, first.month, 1).toLocaleDateString("en-AU", { day: "numeric", month: "long" })} – ${today.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" })}`
    : "";
  const empty = !loading && !error && rows.every((r) => r.income === 0 && r.expenses === 0);

  return (
    <HomeCard label="Reports" labelId="so-reports-label" className="so-reports"
      actions={<AskSparkButton label="Ask HelloMaal about your cash flow" question="Looking at my last six months of income and spending, how is my cash flow trending and what's driving it?" />}>
      <p className="sp-title">Last 6 months</p>
      <p className="sp-muted sp-small m-0">{rangeText}</p>
      {loading ? <div className="mh-skel mt-4" style={{ height: 200 }} /> : error ? (
        <p className="sp-muted sp-small mt-4 mb-0">Your transactions couldn’t load right now.</p>
      ) : empty ? (
        <p className="sp-muted sp-small mt-4 mb-0">Reports appear once HelloMaal has a few weeks of your transactions.</p>
      ) : (
        <>
          <Bars rows={rows} view="net" privacy={privacy} />
          <Stats label="Six-month summary" items={[
            { label: "Total income", value: aud(sum.income) },
            { label: "Total expenses", value: aud(sum.expenses) },
            { label: "Net cash flow", value: signedAud(sum.net) },
            { label: "Average cash flow / month", value: signedAud(sum.avgPerMonth) },
          ]} />
        </>
      )}
    </HomeCard>
  );
}

const BW = 600;
const BH = 220;

function Bars({ rows, view, privacy }: { rows: Row[]; view: "net" | "split"; privacy: boolean }) {
  const geo = useMemo(() => {
    const vals = view === "net" ? rows.map((r) => r.net) : rows.flatMap((r) => [r.income, r.expenses]);
    const hi = Math.max(0, ...vals);
    const lo = Math.min(0, ...vals);
    // Round gridlines: a 1/2/2.5/5 × 10^n step giving about four intervals.
    const raw = (hi - lo || 1) / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
    const min = Math.floor(lo / step) * step;
    const max = Math.max(min + step, Math.ceil(hi / step) * step);
    const y = (v: number) => 8 + (1 - (v - min) / (max - min)) * (BH - 16);
    const ticks: number[] = [];
    for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v));
    return { y, zero: y(0), ticks, span: max - min };
  }, [rows, view]);
  const slot = BW / rows.length;
  const crossYear = rows.length > 0 && rows[0].year !== rows[rows.length - 1].year;
  const label = view === "net" ? "Net cash flow by month" : "Income and expenses by month";
  const summary = privacy ? `${label}: amounts hidden`
    : `${label}: ${rows.map((r) => `${longMonth(r)} ${view === "net" ? signedAud(r.net) : `income ${aud(r.income)}, expenses ${aud(r.expenses)}`}`).join("; ")}`;

  return (
    <figure className="so-bars">
      <div className="so-bars-plot">
        <svg viewBox={`0 0 ${BW} ${BH}`} preserveAspectRatio="none" role="img" aria-label={summary}>
          <line x1="0" x2={BW} y1={geo.zero} y2={geo.zero} className="so-zero" vectorEffect="non-scaling-stroke" />
          {rows.map((r, i) => {
            const cx = slot * i + slot / 2;
            if (view === "net") {
              const y = geo.y(r.net);
              return <rect key={r.key} x={cx - slot * 0.2} width={slot * 0.4} y={Math.min(y, geo.zero)} height={Math.max(1, Math.abs(geo.zero - y))} rx="3" className="so-bar" data-neg={r.net < 0} style={{ fill: dataColour(r.net < 0 ? "negative" : "positive") }} />;
            }
            const yi = geo.y(r.income);
            const ye = geo.y(r.expenses);
            return (
              <g key={r.key}>
                <rect x={cx - 24} width={22} y={yi} height={Math.max(r.income ? 1 : 0, geo.zero - yi)} rx="2" className="so-bar" style={{ fill: dataColour("income") }} />
                <rect x={cx + 2} width={22} y={ye} height={Math.max(r.expenses ? 1 : 0, geo.zero - ye)} rx="2" className="so-bar so-bar--alt" style={{ fill: dataColour("expense") }} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="so-bars-x" aria-hidden>
        {rows.map((r) => <span key={r.key}>{shortMonth(r, crossYear && r.month === 0 || r === rows[0] && crossYear)}</span>)}
      </div>
      {view === "split" && (
        <p className="so-bars-legend" aria-hidden><i className="so-key" style={{ background: dataColour("income") }} /> Income <i className="so-key so-key--alt" style={{ background: dataColour("expense") }} /> Expenses</p>
      )}
    </figure>
  );
}

