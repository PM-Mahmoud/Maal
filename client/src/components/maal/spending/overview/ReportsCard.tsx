import { useMemo, useState } from "react";
import { monthlyCashFlow } from "../../../../../../shared/spending-overview.mjs";
import { firstDataKey } from "../../../../../../shared/spending-breakdown.mjs";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { aud } from "@/components/maal/home/format";
import { MonthBars, monthBarLabel, monthBarName } from "@/components/maal/home/MonthBars";
import { Stats } from "../ui";
import type { SpendTxn } from "./useSpendingData";

type Row = { key: string; year: number; month: number; income: number; expenses: number; net: number };
type View = "expenses" | "income" | "net";
const VIEWS: { key: View; label: string }[] = [{ key: "expenses", label: "Spent" }, { key: "income", label: "Income" }, { key: "net", label: "Net" }];
const MONTHS = 6;
const signedAud = (n: number) => (n < 0 ? `-${aud(Math.abs(n))}` : aud(n));

/**
 * By month: the last six months as bars of spending, income or what was left.
 * The figures underneath are the green bar's month: this one, or the one pressed.
 */
export function ReportsCard({ transactions, excluded, loading, error, today }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  loading: boolean;
  error?: boolean;
  today: Date;
}) {
  const [view, setView] = useState<View>("expenses");
  const [picked, setPicked] = useState<string | null>(null);
  const rows = useMemo(
    () => monthlyCashFlow(transactions, today.getFullYear(), today.getMonth(), MONTHS, excluded) as Row[],
    [transactions, excluded, today],
  );
  const firstKey = firstDataKey(transactions);
  const shown = rows.find((r) => r.key === picked) ?? rows[rows.length - 1];
  const shownName = monthBarName(shown.year, shown.month);
  // The average leaves out this month, which isn't finished, and months before the first record.
  const full = rows.slice(0, -1).filter((r) => !firstKey || r.key >= firstKey);
  const average = full.length > 1 ? full.reduce((a, r) => a + r[view], 0) / full.length : null;
  const empty = !loading && !error && rows.every((r) => r.income === 0 && r.expenses === 0);

  return (
    <HomeCard label="By month" to="/app/spending/reports" labelId="so-reports-label" className="so-reports"
      actions={
        <div className="sp-seg" role="group" aria-label="Show by month">
          {VIEWS.map((v) => <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}>{v.label}</button>)}
        </div>
      }>
      {loading ? <div className="mh-skel mt-4" style={{ height: 200 }} /> : error ? (
        <p className="sp-muted sp-small mt-4 mb-0">Your transactions couldn’t load right now.</p>
      ) : empty ? (
        <p className="sp-muted sp-small mt-4 mb-0">Appears after a few weeks of transactions.</p>
      ) : (
        <>
          <MonthBars label={`${VIEWS.find((v) => v.key === view)!.label} by month`} format={signedAud} average={average}
            selected={shown.key} onSelect={setPicked}
            bars={rows.map((r) => ({ key: r.key, value: r[view], label: monthBarLabel(r.year, r.month), name: monthBarName(r.year, r.month) }))} />
          <div className="so-month-sum" aria-live="polite">
            <p>{shownName}</p>
            <Stats label={shownName} items={[
              { label: "Income", value: aud(shown.income) },
              { label: "Spent", value: aud(shown.expenses) },
              { label: "Net", value: signedAud(shown.net) },
            ]} />
          </div>
        </>
      )}
    </HomeCard>
  );
}
