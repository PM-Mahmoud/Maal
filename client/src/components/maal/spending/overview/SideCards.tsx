import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Banknote, CircleDollarSign, Pencil } from "lucide-react";
import { budgetRows, budgetUsage, categoryBreakdown, isIncome, isoDay, projectRecurring, txnDay } from "../../../../../../shared/spending-overview.mjs";
import { AskMenu, HomeCard } from "@/components/maal/home/HomeCard";
import { aud, shortDate, signedCents } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import type { Budget } from "../settings/api";
import { iconForGroup } from "./categoryIcons";
import { catColour, catVars, useCustomColours } from "../categoryColour";
import { NO_PICK, SpendMap, type MapPick } from "./SpendMap";
import type { Recurring, SpendTxn } from "./useSpendingData";

type Tab = "map" | "expenses" | "budget";
const TABS: { key: Tab; label: string }[] = [{ key: "expenses", label: "List" }, { key: "map", label: "Map" }, { key: "budget", label: "Budget" }];

/** This month by category: a list, a map to press into, and the budget. `children` are the transactions of the block open on the map. */
export function CategoryBreakdownCard({ transactions, excluded, budgets, upcoming, includeUpcoming, loading, error, budgetError, today, pick, onPick, children }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  budgets: Budget[];
  upcoming: number;
  includeUpcoming: boolean;
  loading: boolean;
  error?: boolean;
  budgetError?: boolean;
  today: Date;
  pick: MapPick;
  onPick: (p: MapPick) => void;
  children?: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>("expenses");
  const [more, setMore] = useState(false);
  const privacy = usePrivacy();
  const custom = useCustomColours();
  const breakdown = useMemo(
    () => categoryBreakdown(transactions, today.getFullYear(), today.getMonth(), excluded) as Array<{ group: string; amount: number; pct: number }>,
    [transactions, excluded, today],
  );
  const spent = breakdown.reduce((a, r) => a + r.amount, 0);
  const total = budgets.find((b) => !b.category_group)?.monthly_amount
    ?? budgets.reduce((a, b) => a + Number(b.monthly_amount || 0), 0);
  const usage = budgetUsage({ spent, budget: total, upcoming, includeUpcoming });
  const rows = useMemo(() => budgetRows(breakdown, budgets) as Array<{ group: string; spent: number; budget: number; pct: number; rest?: boolean }>, [breakdown, budgets]);

  const tabs = (
    <div className="sp-seg so-cat-seg" role="tablist" aria-label="Category breakdown view">
      {TABS.map(({ key: t, label }) => (
        <button key={t} type="button" role="tab" id={`so-cb-${t}`} aria-selected={tab === t} aria-controls="so-cb-panel"
          onClick={() => { setTab(t); setMore(false); if (t !== "map") onPick(NO_PICK); }}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <HomeCard label="Categories" to="/app/spending/breakdown" labelId="so-cat-label" className="so-cat" bodyClassName="mh-card-body so-cat-body"
      actions={<><AskMenu about="your categories" question="Which spending categories are biggest for me this month, and where could I realistically cut back?" />{tabs}</>}>
      <div id="breakdown" className="so-anchor" />
      <div id="so-cb-panel" role="tabpanel" aria-labelledby={`so-cb-${tab}`} className="so-cat-panel">
        {loading ? <div className="mh-skel" style={{ height: 260 }} /> : error ? (
          <p className="mh-muted mh-small m-0">Your spending couldn’t load right now.</p>
        ) : tab !== "budget" ? (
          breakdown.length === 0 ? (
            <div className="mh-empty">
              <p className="m-0">No spending yet this month.</p>
            </div>
          ) : tab === "map" ? (
            <SpendMap transactions={transactions} excluded={excluded} today={today} pick={pick} onPick={onPick} />
          ) : (
            <div className="so-cat-cols">
              <Donut rows={breakdown} total={spent} privacy={privacy} custom={custom} />
              <div>
              <ul className="so-cat-list">
                {(more ? breakdown : breakdown.slice(0, 5)).map((r) => {
                  const Icon = iconForGroup(r.group);
                  return (
                    <li key={r.group} className="so-cat-row" style={catVars(r.group, custom)}>
                      <span className="so-cat-icon cat-chip" aria-hidden><Icon /></span>
                      <span className="min-w-0 flex-1">
                        <span className="so-cat-name">
                          <i className="so-swatch cat-dot" aria-hidden />{r.group}
                        </span>
                        <span className="so-cat-sub">{r.pct.toFixed(1)}% of spending</span>
                      </span>
                      <span className="so-cat-amt mh-amount">{aud(r.amount)}</span>
                    </li>
                  );
                })}
              </ul>
              {breakdown.length > 5 && (
                <button type="button" className="mh-btn-outline mh-btn-wide so-more" onClick={() => setMore((m) => !m)}>
                  {more ? "See less" : "See more"}
                </button>
              )}
              </div>
            </div>
          )
        ) : budgetError ? (
          <p className="mh-muted mh-small m-0">Your budget couldn’t load right now.</p>
        ) : !usage ? (
          <div className="so-budget-empty">
                        <Gauge pct={0} />
            <Link to="/app/spending/budget" className="sp-btn sp-btn--primary so-create">
              <Pencil aria-hidden size={16} /> Create budget
            </Link>
          </div>
        ) : (
          <>
            <div className="so-gauge-wrap">
              <Gauge pct={usage.pct} />
              <div className="so-gauge-text">
                <span className="so-gauge-pct">{usage.pct.toFixed(usage.pct < 10 ? 1 : 0)}%</span>
                <span className="so-gauge-amt mh-amount">{aud(usage.used)}</span>
                <span className="so-gauge-sub mh-amount">{aud(usage.budget)} budget</span>
              </div>
            </div>
            {includeUpcoming && upcoming > 0 && (
              <p className="mh-muted mh-small so-center m-0">Includes <span className="mh-amount">{aud(upcoming)}</span> of upcoming bills</p>
            )}
            <p className="so-center m-0 mt-2">
              <Link to="/app/spending/budget" search={{ setup: 1 }} className="sp-link so-edit">
                Edit budget <Pencil aria-hidden size={14} />
              </Link>
            </p>
            {rows.length > 0 && (
              <ul className="so-cat-list mt-4">
                {(more ? rows : rows.slice(0, 4)).map((r) => {
                  const Icon = r.rest ? CircleDollarSign : iconForGroup(r.group);
                  return (
                    <li key={r.group} className="so-cat-row so-brow" style={r.rest ? undefined : catVars(r.group, custom)}>
                      <span className={r.rest ? "so-cat-icon" : "so-cat-icon cat-chip"} aria-hidden><Icon /></span>
                      <span className="min-w-0 flex-1">
                        <span className="so-brow-top">
                          <span className="so-cat-name">{r.group}</span>
                          <span className="so-cat-amt mh-amount">{aud(r.spent)} <span className="mh-muted">of {aud(r.budget)}</span></span>
                        </span>
                        <span className="so-brow-bar">
                          <span className={r.rest ? "mh-bar flex-1" : "mh-bar flex-1 cat-bar"}><i style={{ width: `${Math.min(100, r.pct)}%` }} data-over={r.pct > 100} /></span>
                          <span className="so-cat-sub">{r.pct.toFixed(r.pct < 10 ? 1 : 0)}%</span>
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {rows.length > 4 && (
              <button type="button" className="mh-btn-outline mh-btn-wide so-more" onClick={() => setMore((m) => !m)}>
                {more ? "See less" : "See more"}
              </button>
            )}
          </>
        )}
        {tab === "map" && children}
      </div>
    </HomeCard>
  );
}

function Donut({ rows, total, privacy, custom }: { rows: Array<{ group: string; amount: number }>; total: number; privacy: boolean; custom: ReturnType<typeof useCustomColours> }) {
  const r = 70;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="so-donut">
      <svg viewBox="0 0 180 180" role="img" aria-label={privacy ? "Spending by category" : `Spending by category: ${rows.map((x) => `${x.group} ${aud(x.amount)}`).join(", ")}`}>
        <circle cx="90" cy="90" r={r} className="so-donut-track" />
        {rows.map((row) => {
          const len = total > 0 ? (row.amount / total) * c : 0;
          const gap = rows.length > 1 ? Math.min(2, len / 2) : 0;
          const el = (
            <circle key={row.group} cx="90" cy="90" r={r} className="so-donut-seg"
              style={{ stroke: catColour(row.group, custom) }}
              strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={-offset} transform="rotate(-90 90 90)" />
          );
          offset += len;
          return el;
        })}
      </svg>
    </div>
  );
}

/** Semicircle-ish gauge (240° arc), monochrome; red once over budget. */
function Gauge({ pct }: { pct: number }) {
  const r = 80;
  const arc = (240 / 360) * 2 * Math.PI * r;
  const full = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(100, pct)) / 100 * arc;
  return (
    <svg className="so-gauge" viewBox="0 0 200 170" aria-hidden>
      <circle cx="100" cy="100" r={r} className="so-gauge-track" strokeDasharray={`${arc} ${full}`} transform="rotate(150 100 100)" />
      {filled > 0 && (
        <circle cx="100" cy="100" r={r} className="so-gauge-fill" data-over={pct > 100}
          strokeDasharray={`${filled} ${full}`} transform="rotate(150 100 100)" />
      )}
    </svg>
  );
}

/** Income this month: received so far + the next expected regular income. */
export function IncomeCard({ transactions, latest, recurring, loading, error, today }: {
  transactions: SpendTxn[];
  /** The newest transactions, to tell today's payments apart. */
  latest: SpendTxn[];
  recurring: Recurring[];
  loading: boolean;
  error?: boolean;
  today: Date;
}) {
  const ym = isoDay(today).slice(0, 7);
  const received = useMemo(
    () => Math.round(transactions.filter((t) => txnDay(t)?.startsWith(ym) && isIncome(t))
      .reduce((a, t) => a + Number(t.amount) * 100, 0)) / 100,
    [transactions, ym],
  );
  const next = useMemo(() => {
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 45);
    const list = projectRecurring(recurring, isoDay(today), isoDay(end), ["income"]) as Array<{ date: string; merchant: string; amount: number }>;
    // Already in today: the next one is the one after.
    const inToday = [...latest, ...transactions].filter((t) => txnDay(t) === isoDay(today) && isIncome(t));
    return list.find((x) => x.date !== isoDay(today) || !inToday.some((t) => Math.abs(Number(t.amount) - x.amount) <= x.amount * 0.1)) || null;
  }, [recurring, today, latest, transactions]);

  return (
    <HomeCard label="Income" icon={Banknote} to="/app/spending/reports" search={{ tab: "income" }} labelId="so-income-label" className="so-income"
      fold={{ id: "spend-income", short: "Income", figure: loading || error ? undefined : aud(received), figureNote: "this month", open: true }}
      actions={<AskMenu about="your income" question="How does my income this month compare with my spending, and how much could I put aside?" />}>
      {loading ? <div className="mh-skel" style={{ height: 80 }} /> : error ? (
        <p className="mh-muted mh-small m-0">Your income couldn’t load right now.</p>
      ) : (
        <>
          <p className="so-kicker">Next income</p>
          {next ? (
            <div className="so-income-row">
              <span className="sp-tile" aria-hidden><Banknote /></span>
              <span className="min-w-0 flex-1">
                <span className="so-cat-name">{next.merchant}</span>
                <span className="so-cat-sub">{shortDate(next.date)}</span>
              </span>
              <span className="so-income-amt mh-amount">{signedCents(next.amount)}</span>
            </div>
          ) : (
            <p className="mh-muted mh-small m-0">No regular income spotted yet.</p>
          )}
        </>
      )}
    </HomeCard>
  );
}
