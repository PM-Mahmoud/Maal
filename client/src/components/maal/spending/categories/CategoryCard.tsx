import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, SquarePen } from "lucide-react";
import { shiftMonth } from "../../../../../../shared/spending-overview.mjs";
import { breakdownTable } from "../../../../../../shared/spending-breakdown.mjs";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { aud } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import type { SpendTxn } from "../overview/useSpendingData";
import type { CustomCategory } from "../breakdown/api";
import { CatIcon, ChangeBadge, Donut, expenseCategories, monthLabel } from "../breakdown/parts";
import { catColour } from "../categoryColour";

const SHOWN = 5;

/**
 * Category breakdown (Figma 137:639): donut of the month's spending, then a
 * table of Category · Amount spent (sortable) · % of expenses · Change vs the
 * month before. "Show all N categories" lists every expense category, $0 too.
 * A row opens that category's detail drawer.
 */
export function CategoryCard({ transactions, excluded, custom, year, month, current, loading, error, onOpenCategory, onManage }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  custom: CustomCategory[];
  year: number;
  month: number;
  current: boolean;
  loading: boolean;
  error?: boolean;
  onOpenCategory: (name: string, trigger: HTMLButtonElement) => void;
  onManage: () => void;
}) {
  const privacy = usePrivacy();
  const [all, setAll] = useState(false);
  const [dir, setDir] = useState<"desc" | "asc">("desc");
  const names = useMemo(() => expenseCategories(custom, excluded), [custom, excluded]);
  const rows = useMemo(
    () => breakdownTable(transactions, year, month, excluded, all ? names : []) as Array<{ group: string; amount: number; pct: number; change: number | null }>,
    [transactions, year, month, excluded, all, names],
  );
  const spendRows = rows.filter((r) => r.amount > 0);
  const spent = spendRows.reduce((a, r) => a + r.amount, 0);
  const sorted = [...(all ? rows : spendRows.slice(0, SHOWN))].sort((a, b) => (dir === "desc" ? b.amount - a.amount : a.amount - b.amount));
  const prev = shiftMonth(year, month, 1);
  const prevName = new Date(prev.year, prev.month, 1).toLocaleDateString("en-AU", { month: "short" });
  const when = current ? "this month" : `in ${monthLabel(year, month)}`;
  const SortIcon = dir === "desc" ? ArrowDown : ArrowUp;

  return (
    <HomeCard label="Category breakdown" labelId="ct-cat-label" className="ct-cat"
      actions={<>
        <AskSparkButton label="Ask HelloMaal about this breakdown" question={`Looking at my spending by category ${when}, which categories stand out and where could I realistically spend less?`} />
        <button type="button" className="sp-iconbtn" onClick={onManage} aria-label="Manage categories" title="Manage categories"><SquarePen aria-hidden /></button>
      </>}>
      {loading ? <div className="mh-skel" style={{ height: 320 }} /> : error ? (
        <p className="sp-muted sp-small m-0">Your spending couldn’t load right now.</p>
      ) : spendRows.length === 0 && !all ? (
        <p className="sp-muted sp-small m-0">No spending {when}. Categories appear here as transactions come in.</p>
      ) : (
        <>
          <Donut rows={spendRows} total={spent} label={current ? "Spent this month" : "Spent"} privacy={privacy}
            colourOf={(n) => catColour(n, custom)} />
          <div className="sp-table-wrap">
            <table className="sp-table ct-table">
              <caption className="sr-only">Spending by category {when}. Select a category to see its transactions.</caption>
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col" className="sp-r" aria-sort={dir === "desc" ? "descending" : "ascending"}>
                    <button type="button" className="sp-sort" onClick={() => setDir((d) => (d === "desc" ? "asc" : "desc"))}>
                      Amount spent {sorted.length > 1 ? <SortIcon aria-hidden /> : <ArrowUpDown aria-hidden />}
                    </button>
                  </th>
                  <th scope="col" className="sp-r ct-col-pct">% of expenses</th>
                  <th scope="col" className="sp-r ct-col-chg">Change vs {prevName}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.group} data-click="true" onClick={(e) => onOpenCategory(r.group, e.currentTarget.querySelector("button") as HTMLButtonElement)}>
                    <td>
                      <button type="button" className="ct-name" onClick={(e) => { e.stopPropagation(); onOpenCategory(r.group, e.currentTarget); }}>
                        <CatIcon name={r.group} custom={custom} />
                        <span className="ct-trunc">{r.group}</span>
                      </button>
                    </td>
                    <td className="sp-r"><span className="mh-amount sp-num-cell">{aud(r.amount)}</span></td>
                    <td className="sp-r sp-muted ct-col-pct">{spent > 0 ? `${r.pct.toFixed(1)}%` : "–"}</td>
                    <td className="sp-r ct-col-chg">{r.amount > 0 ? <ChangeBadge change={r.change} /> : <span className="sp-muted">–</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(all || spendRows.length > SHOWN || rows.length < names.length) && (
            <button type="button" className="sp-btn sp-btn--block ct-all" onClick={() => setAll((a) => !a)}>
              {all ? "Show fewer categories" : `Show all ${names.length} categories`}
            </button>
          )}
        </>
      )}
    </HomeCard>
  );
}
