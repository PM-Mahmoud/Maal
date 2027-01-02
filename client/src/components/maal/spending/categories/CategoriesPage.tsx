import { useRef, useState } from "react";
import { useToday } from "@/lib/use-today";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { Link } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { monthKey } from "../../../../../../shared/spending-breakdown.mjs";
import { TransactionDetailMount } from "../transaction-detail/TransactionDetailMount";
import { CategoryDetailDrawer } from "../breakdown/CategoryDetailDrawer";
import { ManageCategoriesDrawer } from "../breakdown/ManageCategoriesDrawer";
import { NewCategoryDrawer } from "../breakdown/NewCategoryDrawer";
import { PeriodCard } from "../breakdown/PeriodCard";
import { CashFlowCard, FrequentCard, LargestCard } from "../breakdown/SideCards";
import { Toast, monthLabel } from "../breakdown/parts";
import { useBreakdownData } from "../breakdown/useBreakdownData";
import { monthDays, useCountedRows } from "@/lib/spending-data";
import { LockedState, SpendingPage } from "../ui";
import { CategoryCard } from "./CategoryCard";
import { CategorySettings } from "./CategorySettings";
import "../overview/overview.css";
import "../breakdown/breakdown.css";
import "./categories.css";
import "../settings/spending-settings.css";

export type CategoriesSearch = {
  view?: "settings";
  rule?: 1;
  month?: string;
  cat?: string;
  panel?: "manage";
};

/**
 * Spending › Categories (/app/spending/categories, Figma 137:639): time
 * period strip, category breakdown (donut + table), cash flow, largest and
 * most frequent expenses for the chosen month. ?view=settings shows Settings &
 * rules (146:5848). Maths: shared/spending-breakdown.mjs
 * (test/spending-breakdown.test.js).
 */
export function CategoriesPage({ search, setSearch }: { search: CategoriesSearch; setSearch: (patch: Partial<CategoriesSearch>) => void }) {
  const data = useBreakdownData();
  const today = useToday();
  const curKey = monthKey(today.getFullYear(), today.getMonth());
  const key = search.month && search.month <= curKey ? search.month : curKey;
  const [year, m1] = key.split("-").map(Number);
  const month = m1 - 1;
  const excluded = data.settings?.excluded_groups;
  const [newCat, setNewCat] = useState<null | "expense" | "income">(null);
  const [toast, setToast] = useState<{ title: string; text?: string } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  // Largest and most frequent name the payments themselves.
  const payments = useCountedRows(search.view === "settings" ? null : monthDays(key));
  const common = { transactions: data.totals, excluded, year, month, loading: data.loading, error: data.errors.transactions };
  const listed = { transactions: payments.rows, loading: data.loading || payments.loading, error: payments.error };
  const locked = !data.loading && !data.errors.transactions && !data.any;

  if (search.view === "settings") {
    return (
      <SpendingPage title="Category settings and rules">
        <CategorySettings transactions={data.totals} custom={data.custom}
          ruleOpen={search.rule === 1} onRule={(open) => setSearch({ rule: open ? 1 : undefined })}
          onSettingsChanged={() => void data.reload()} />
      </SpendingPage>
    );
  }

  return (
    <SpendingPage title="Categories" className="ct">
      {locked ? <LockedState tab="categories" /> : (
        <PanelLayout label="Month summary" panel={(
          <>
            <CashFlowCard {...common} />
            <LargestCard {...common} {...listed} custom={data.custom} />
            <FrequentCard {...common} {...listed} custom={data.custom} />
          </>
        )}>
          <div className="sp-head">
            <p className="sp-month">{monthLabel(year, month)}</p>
            <Link to="/app/spending/categories" search={{ view: "settings" }} className="sp-iconbtn sp-iconbtn--lg"
              aria-label="Category settings and rules" title="Settings and rules"><Settings aria-hidden /></Link>
          </div>
          <div>
            <PeriodCard {...common} today={today}
              onPick={(y, mo) => setSearch({ month: monthKey(y, mo) === curKey ? undefined : monthKey(y, mo) })} />
          </div>
          <CategoryCard {...common} custom={data.custom} current={key === curKey}
            onOpenCategory={(name, el) => { trigger.current = el; setSearch({ cat: name }); }}
            onManage={() => setSearch({ panel: "manage" })} />
        </PanelLayout>
      )}

      {toast && <Toast title={toast.title} text={toast.text} onClose={() => setToast(null)} />}
      {search.cat && (
        <CategoryDetailDrawer name={search.cat} transactions={data.totals} excluded={excluded} budgets={data.budgets}
          custom={data.custom} today={today} onClose={() => setSearch({ cat: undefined })} onBudgetChanged={() => data.reloadBudgets()}
          onCloseAutoFocus={(event) => {
            const el = trigger.current;
            trigger.current = null;
            if (el?.isConnected) { event.preventDefault(); el.focus(); }
          }} />
      )}
      {search.panel === "manage" && (
        <ManageCategoriesDrawer custom={data.custom} groups={data.groups} onClose={() => setSearch({ panel: undefined })}
          onChanged={data.reload} onNewCategory={(k) => setNewCat(k)} />
      )}
      {newCat && (
        <NewCategoryDrawer groups={data.groups} defaultKind={newCat} onClose={() => setNewCat(null)}
          onCreated={async (c) => {
            setNewCat(null);
            await data.reloadCategories();
            setToast({ title: "Category created", text: `“${c.name}” was added to your categories.` });
          }} />
      )}
      <TransactionDetailMount onChanged={() => void data.reload()} />
    </SpendingPage>
  );
}
