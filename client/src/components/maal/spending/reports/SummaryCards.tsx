import { useMemo } from "react";
import { ArrowLeftRight, Maximize2 } from "lucide-react";
import {
  breakdown, cashFlowByPeriod, cashFlowTotals, stackedByPeriod, totalsOf,
} from "../../../../../../shared/spending-reports.mjs";
import type { Interval, ReportTab } from "../../../../../../shared/spending-reports.mjs";
import { aud } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { iconForGroup } from "../overview/categoryIcons";
import { catColour, dataColour, incomeColour, incomeVars, useCustomColours } from "../categoryColour";
import { Stats } from "../ui";
import { PeriodBars } from "./charts";
import { PER } from "./labels";

type Common = {
  txns: Array<Record<string, any>>;
  from: string;
  to: string;
  interval: Interval;
  excluded: string[] | undefined;
  /** Periods to average over: those since the member's first transaction. */
  averageOver: number;
  labels: string[];
  rangeText: string;
  onOpen: (tab: ReportTab) => void;
};

const TITLE: Record<ReportTab, string> = { cashflow: "Cash flow", expenses: "Expenses", income: "Income", transfers: "Transfers" };

function Head({ tab, onOpen }: { tab: ReportTab; onOpen: (tab: ReportTab) => void }) {
  return (
    <div className="mh-card-head">
      <h2 className="mh-card-label" id={`rp-sum-${tab}`}>{TITLE[tab]}</h2>
      <div className="mh-card-actions">
        <button type="button" className="sp-iconbtn" onClick={() => onOpen(tab)} aria-label={`Open the full ${TITLE[tab].toLowerCase()} report`} title="Open full report">
          <Maximize2 aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * The smaller report cards under the main one (Figma 140:1689): every report
 * type that isn't open shows a compact chart and its key figures; the corner
 * button makes it the main report (with its table and chart options).
 */
export function SummaryCard({ tab, ...c }: Common & { tab: ReportTab }) {
  if (tab === "cashflow") return <CashSummary {...c} />;
  if (tab === "transfers") return <TransfersSummary {...c} />;
  return <KindSummary kind={tab === "income" ? "income" : "expense"} {...c} />;
}

function CashSummary({ txns, from, to, interval, excluded, labels, rangeText, onOpen }: Common) {
  const privacy = usePrivacy();
  const rows = useMemo(() => cashFlowByPeriod(txns, from, to, interval, excluded), [txns, from, to, interval, excluded]);
  const s = cashFlowTotals(rows);
  const signed = (n: number) => (n < 0 ? `−${aud(Math.abs(n))}` : aud(n));
  return (
    <section className="mh-card rp-sum" aria-labelledby="rp-sum-cashflow">
      <Head tab="cashflow" onOpen={onOpen} />
      <div className="mh-card-body">
        <PeriodBars data={{ mode: "net", values: rows.map((r) => r.net) }} labels={labels}
          summary={privacy ? `Net cash flow, ${rangeText}: amounts hidden` : `Net cash flow, ${rangeText}: ${rows.map((r, i) => `${labels[i]} ${signed(r.net)}`).join("; ")}`} />
        <Stats label="Cash flow totals" items={[
          { label: "Total income", value: aud(s.income) },
          { label: "Total expenses", value: aud(s.expenses) },
          { label: "Net cash flow", value: signed(s.net), tone: s.net < 0 ? "bad" : undefined },
        ]} />
      </div>
    </section>
  );
}

function KindSummary({ kind, txns, from, to, interval, excluded, averageOver, labels, rangeText, onOpen }: Common & { kind: "expense" | "income" }) {
  const privacy = usePrivacy();
  const custom = useCustomColours();
  const tab: ReportTab = kind === "income" ? "income" : "expenses";
  const stacked = useMemo(() => stackedByPeriod(txns, kind, from, to, interval, "category", excluded, 5), [txns, kind, from, to, interval, excluded]);
  const share = useMemo(() => breakdown(txns, kind, kind === "income" ? "merchant" : "category", excluded, 4), [txns, kind, excluded]);
  const colour = (l: string) => (l === "Everything else" ? dataColour("neutral") : kind === "income" ? incomeColour(l, custom) : catColour(l, custom));
  const t = totalsOf(stacked.rows.map((r) => r.total), averageOver);
  const noun = kind === "income" ? "income" : "expenses";
  if (t.total === 0) {
    return (
      <section className="mh-card rp-sum" aria-labelledby={`rp-sum-${tab}`}>
        <Head tab={tab} onOpen={onOpen} />
        <div className="mh-card-body"><p className="sp-muted sp-small m-0">No {noun} in this date range.</p></div>
      </section>
    );
  }
  return (
    <section className="mh-card rp-sum" aria-labelledby={`rp-sum-${tab}`}>
      <Head tab={tab} onOpen={onOpen} />
      <div className="mh-card-body">
        <PeriodBars data={{ mode: "stack", stacks: stacked.rows.map((r) => r.segments), legend: stacked.labels, colours: stacked.labels.map(colour) }}
          labels={labels} summary={privacy ? `${noun} by period: amounts hidden` : `${noun}, ${rangeText}: ${stacked.rows.map((r, i) => `${labels[i]} ${aud(r.total)}`).join("; ")}`} />
        {kind === "expense" ? (
          <Stats label="Expense totals" items={[
            { label: "Total expenses", value: aud(t.total) },
            { label: `Average / ${PER[interval]}`, value: aud(t.avgPerPeriod) },
            { label: "Largest category", value: share.rows[0]?.label ?? "—", amount: false },
          ]} />
        ) : (
          <ul className="rp-sources">
            {share.rows.map((r) => {
              const Icon = iconForGroup(r.group || "Income");
              return (
                <li key={r.label}>
                  <span className="rp-cat-icon cat-chip" style={incomeVars(r.label, custom)} aria-hidden><Icon /></span>
                  <span className="rp-src-main"><span className="rp-src-name">{r.label}</span><span className="rp-src-sub">{r.count} payment{r.count === 1 ? "" : "s"}</span></span>
                  <span className="mh-amount rp-src-amt">{aud(r.amount)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function TransfersSummary({ txns, excluded, onOpen }: Common) {
  const rows = useMemo(() => breakdown(txns, "transfer", "merchant", excluded, 4).rows, [txns, excluded]);
  return (
    <section className="mh-card rp-sum" aria-labelledby="rp-sum-transfers">
      <Head tab="transfers" onOpen={onOpen} />
      <div className="mh-card-body">
        <p className="sp-muted sp-small rp-sum-note">Money moved between your own accounts. Transfers don’t count as spending or income.</p>
        {rows.length === 0 ? <p className="sp-muted sp-small m-0">No transfers in this date range.</p> : (
          <ul className="rp-sources">
            {rows.map((r) => (
              <li key={r.label}>
                <span className="sp-tile" aria-hidden><ArrowLeftRight aria-hidden /></span>
                <span className="rp-src-main"><span className="rp-src-name">{r.label}</span><span className="rp-src-sub">{r.count} transfer{r.count === 1 ? "" : "s"}</span></span>
                <span className="mh-amount rp-src-amt">{aud(r.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
