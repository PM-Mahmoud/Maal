import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToday } from "@/lib/use-today";
import { PanelLayout, PanelSection } from "@/components/maal/app/SidePanel";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Ban, CalendarDays, Check, ChevronLeft, ChevronRight, Filter, Info, List, MoreVertical, Pencil, Plus, Sparkles, Trash2, TriangleAlert, XCircle, CreditCard, Scale } from "lucide-react";
import {
  FREQUENCY_LABELS, cancelKey, creditCardPayments, hasHappened, incomeToCome, isoDay, monthNet, monthOccurrences, parseDay, rollForward, uncountedScheduled,
  type Occurrence, type RecurringKind,
} from "../../../../../../shared/recurring.mjs";
import { aud, audCents } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { LockedState, SpendingPage, SummaryTile, useAskHelloMaal } from "../ui";
import { BankPayments } from "./BankPayments";
import { AddRecurringDialog, type DialogMode } from "./AddRecurringDialog";
import { CancelGuideDialog, cancelGuideFor, type CancelGuideEntry } from "./CancelGuideDialog";
import {
  createRecurringItem, decideDetected, deleteRecurringItem, manualRowId, markCancelled, undoCancelled, undoDecision,
  type CancelledItem, type RecurringItem, type ScheduledPayment,
} from "./api";
import { KindBadge } from "./KindIcon";
import { useRecurringData, type RecurringTxn } from "./useRecurringData";
import { Notice } from "@/components/maal/app/Notice";
import "../settings/spending-settings.css";
import "./recurring.css";

type Toast = { msg: string; undo?: () => Promise<void> };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayMonth = (iso: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => {
  const d = parseDay(iso);
  return d ? d.toLocaleDateString("en-AU", opts) : "";
};
const money = (kind: RecurringKind, n: number) => (kind === "income" ? `+${audCents(n)}` : audCents(n));
/** Calendar cells are narrow: whole dollars from $100 up, cents below. */
const cellMoney = (kind: RecurringKind, n: number) => {
  const s = n >= 100 ? aud(n) : audCents(n);
  return kind === "income" ? `+${s}` : s;
};

/** Narrow calendars: "$3.7k" from $1,000 up, whole dollars below. */
const shortMoney = (kind: RecurringKind, n: number) => {
  const s = n >= 1000 ? `$${(Math.round(n / 100) / 10).toLocaleString("en-AU")}k` : aud(n);
  return kind === "income" ? `+${s}` : s;
};

/**
 * Spending › Recurring (/app/spending/recurring, redesign session 2,
 * HEL-104 + HEL-105; Stage 3 Figma 172:10797 / 172:11539). Bills,
 * subscriptions and income on a month calendar or as a month table; add /
 * edit / remove manual items, and confirm or dismiss ones HelloMaal detected.
 * "Mark as cancelled" (HEL-191) takes an item out of the totals, lists it
 * under Cancelled, and warns if a charge comes back after the cancel day.
 * Maths: shared/recurring.mjs (tested in test/recurring-items.test.js).
 */
export function RecurringPage({ openAdd, onAddClosed }: { openAdd?: boolean; onAddClosed?: () => void }) {
  const data = useRecurringData();
  const ask = useAskHelloMaal();
  const today = useToday();
  const [dialog, setDialog] = useState<DialogMode | null>(openAdd ? { mode: "add" } : null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [guideFor, setGuideFor] = useState<{ item: RecurringItem; entry: CancelGuideEntry } | null>(null);
  const [month, setMonth] = useState(() => ({ year: today.getFullYear(), month: today.getMonth() }));
  // A new month started while the page was open: follow it, unless the member is looking at another month.
  const opened = useRef(today);
  useEffect(() => {
    const was = opened.current;
    opened.current = today;
    setMonth((m) => (m.year === was.getFullYear() && m.month === was.getMonth() ? { year: today.getFullYear(), month: today.getMonth() } : m));
  }, [today]);

  useEffect(() => { if (openAdd) setDialog((d) => d ?? { mode: "add" }); }, [openAdd]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  function closeDialog() {
    setDialog(null);
    onAddClosed?.();
  }

  async function act(fn: () => Promise<void>, msg: string, undo?: () => Promise<void>) {
    try {
      await fn();
      setToast({ msg, undo });
      await data.reload();
    } catch (e) {
      setToast({ msg: (e as Error).message });
    }
  }

  const handlers: RowHandlers = {
    edit: (item) => setDialog({ mode: "edit", item }),
    remove: (item) => {
      const rowId = manualRowId(item);
      if (!rowId) return;
      void act(() => deleteRecurringItem(rowId), `${item.merchant} removed.`, async () => {
        await createRecurringItem({
          name: item.merchant, amount: item.averageAmount, frequency: item.cadence, kind: item.kind,
          next_date: item.savedDate ?? item.nextEstimate, category_group: item.category_group ?? null, source_key: item.merchant_key ?? null,
          transaction_id: item.transaction_id ?? null,
        });
      });
    },
    confirm: (item) => {
      if (!item.merchant_key) return;
      const key = item.merchant_key;
      void act(() => decideDetected(key, "confirmed"), `${item.merchant} marked as recurring.`, () => undoDecision(key));
    },
    dismiss: (item) => {
      if (!item.merchant_key) return;
      const key = item.merchant_key;
      void act(() => decideDetected(key, "dismissed"), `${item.merchant} hidden from recurring.`, () => undoDecision(key));
    },
    cancel: (item) => {
      const key = cancelKey(item);
      if (!key) return;
      void act(() => markCancelled(key, item, isoDay(new Date())), `${item.merchant} marked as cancelled. It no longer counts in your bills.`, () => undoCancelled(key));
    },
    // A merchant in the checked guide (HEL-312) gets its own steps and link;
    // anything else falls back to Ask HelloMaal (HEL-191).
    howToCancel: (item) => {
      const entry = cancelGuideFor(item.merchant);
      if (entry) setGuideFor({ item, entry });
      else askHowToCancel(item);
    },
  };

  function askHowToCancel(item: RecurringItem) {
    void ask(`How do I cancel ${item.merchant}? Give me the official steps for Australia.`);
  }

  const uncancel = (key: string, merchant: string) => void act(() => undoCancelled(key), `${merchant} counts in your bills again.`);

  return (
    <SpendingPage title="Recurring bills, subscriptions and income" className="rc">
      {!data.loading && !data.errors.transactions && data.transactions.length === 0 && data.items.length === 0
        && !data.bankPayments.scheduled.length && !data.bankPayments.direct_debits.length ? (
        <LockedState tab="recurring" />
      ) : (
        <>
          <CameBack items={data.items} handlers={handlers} onStillPaying={uncancel} />
          <RecurringCard items={data.items} transactions={data.transactions} loading={data.loading} error={data.errors.recurring}
            scheduled={data.bankPayments.scheduled} manualError={data.errors.manual} txnError={data.errors.transactions} today={today} month={month} setMonth={setMonth}
            onAdd={() => setDialog({ mode: "add" })} handlers={handlers}>
            <BankPayments data={data.bankPayments} error={data.errors.bankPayments} />
            <CancelledList items={data.cancelled} onUndo={uncancel} />
          </RecurringCard>
        </>
      )}

      {dialog && (
        <AddRecurringDialog state={dialog} items={data.items} transactions={data.transactions} transactionsError={data.errors.transactions}
          today={today} onClose={closeDialog}
          onSaved={(msg, item) => {
            closeDialog();
            // Show the window holding the saved item's next date (the design's "View" jump).
            const next = parseDay(rollForward(item.nextEstimate, item.cadence, today));
            if (next) setMonth({ year: next.getFullYear(), month: next.getMonth() });
            setToast({ msg });
            void data.reload();
          }} />
      )}

      {guideFor && (
        <CancelGuideDialog merchant={guideFor.item.merchant} entry={guideFor.entry} onClose={() => setGuideFor(null)}
          onAsk={() => { const item = guideFor.item; setGuideFor(null); askHowToCancel(item); }}
          onMarkCancelled={guideFor.item.cameBackOn || !cancelKey(guideFor.item) ? undefined
            : () => { const item = guideFor.item; setGuideFor(null); handlers.cancel(item); }} />
      )}

      {toast && (
        <Notice title={toast.msg} onClose={() => setToast(null)} action={toast.undo && {
          label: "Undo",
          onClick: () => {
            const undo = toast.undo!;
            setToast(null);
            void act(undo, "Change undone.");
          },
        }} />
      )}
    </SpendingPage>
  );
}

type RowHandlers = {
  edit: (item: RecurringItem) => void;
  remove: (item: RecurringItem) => void;
  confirm: (item: RecurringItem) => void;
  dismiss: (item: RecurringItem) => void;
  cancel: (item: RecurringItem) => void;
  howToCancel: (item: RecurringItem) => void;
};

/** Items the member cancelled that charged again after the cancel day (HEL-191). */
function CameBack({ items, handlers, onStillPaying }: {
  items: RecurringItem[]; handlers: RowHandlers; onStillPaying: (key: string, merchant: string) => void;
}) {
  const back = items.filter((i) => i.cameBackOn && i.cancelledOn);
  if (!back.length) return null;
  return (
    <section className="mh-card rc-back" aria-labelledby="rc-back-h">
      <h2 id="rc-back-h" className="rc-back-h"><TriangleAlert aria-hidden />{back.length === 1 ? "A cancelled payment came back" : `${back.length} cancelled payments came back`}</h2>
      <ul className="rc-back-list">
        {back.map((i) => (
          <li key={i.id}>
            <p className="m-0">
              <strong>{i.merchant}</strong> charged you on {dayMonth(i.cameBackOn!, { day: "numeric", month: "long" })}, after you marked it cancelled on {dayMonth(i.cancelledOn!, { day: "numeric", month: "long" })}. Check your account with them.
            </p>
            <span className="rc-back-actions">
              <button type="button" className="sp-btn sp-btn--sm" onClick={() => handlers.howToCancel(i)}><Sparkles aria-hidden />How do I cancel this?</button>
              <button type="button" className="sp-link" onClick={() => { const key = cancelKey(i); if (key) onStillPaying(key, i.merchant); }}>I’m still paying for it</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Items marked cancelled: no longer counted; Undo puts one back. */
function CancelledList({ items, onUndo }: { items: CancelledItem[]; onUndo: (key: string, merchant: string) => void }) {
  if (!items.length) return null;
  return (
    <section className="mh-card rc-cancelled" aria-labelledby="rc-cancelled-h">
      <div className="mh-card-head"><h2 id="rc-cancelled-h" className="mh-card-label">Cancelled</h2></div>
      <div className="mh-card-body">
        <p className="sp-muted sp-small rc-cancelled-lede">These no longer count in your bills. If one charges you again, we’ll show it at the top of this page.</p>
        <ul className="rc-mini">
          {items.map((c) => (
            <li key={c.key}>
              <KindBadge kind={c.kind} merchant={c.merchant} tone="plain" />
              <span className="rc-mini-main"><span className="rc-mini-name">{c.merchant}</span>
                <span className="rc-mini-sub">Cancelled {dayMonth(c.cancelledOn, { day: "numeric", month: "short", year: "numeric" })}{c.cadence ? ` · was ${FREQUENCY_LABELS[c.cadence].toLowerCase()}` : ""}</span></span>
              {c.averageAmount > 0 && <span className="rc-mini-amt mh-amount rc-cancelled-amt">{audCents(c.averageAmount)}</span>}
              <button type="button" className="sp-link rc-cancelled-undo" onClick={() => onUndo(c.key, c.merchant)} aria-label={`Undo cancel for ${c.merchant}`}>Undo</button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const KIND_FILTER: Record<"all" | RecurringKind, string> = { all: "All recurring", bill: "Bills", subscription: "Subscriptions", income: "Income" };

/**
 * The one "Recurring transactions" card (Figma 172:10797 calendar, 172:11539
 * list): month calendar or month table, + Add, kind filter on the list; on
 * wide screens the calendar has "Upcoming this month" and "Credit card bills"
 * beside it.
 */
function RecurringCard({ items, scheduled, transactions, loading, error, manualError, txnError, today, month, setMonth, onAdd, handlers, children }: {
  items: RecurringItem[];
  /** Payments set up at the member's bank. */
  scheduled: ScheduledPayment[];
  transactions: RecurringTxn[];
  loading: boolean;
  error?: boolean;
  manualError?: boolean;
  txnError?: boolean;
  today: Date;
  month: { year: number; month: number };
  setMonth: (m: { year: number; month: number }) => void;
  onAdd: () => void;
  handlers: RowHandlers;
  /** Sections under this one. */
  children?: ReactNode;
}) {
  const privacy = usePrivacy();
  const ask = useAskHelloMaal();
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [kind, setKind] = useState<"all" | RecurringKind>("all");
  const todayIso = isoDay(today);
  const occ = useMemo(() => monthOccurrences(items, month.year, month.month), [items, month.year, month.month]);
  const net = useMemo(() => monthNet(occ, todayIso), [occ, todayIso]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const isThisMonth = month.year === today.getFullYear() && month.month === today.getMonth();
  const label = new Date(month.year, month.month, 1).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  const shift = (n: number) => { const d = new Date(month.year, month.month + n, 1); setMonth({ year: d.getFullYear(), month: d.getMonth() }); };
  const upcoming = occ.filter((o) => !hasHappened(o, todayIso));

  const atBank = useMemo(() => uncountedScheduled(scheduled, items, month.year, month.month, todayIso), [scheduled, items, month.year, month.month, todayIso]);

  const summary = (() => {
    const total = audCents(round2(atBank.reduce((sum, p) => sum + p.amount, 0)));
    const bank = !atBank.length ? null
      : `Your bank also has ${atBank.length === 1 ? `a payment of ${total}` : `${atBank.length} payments totalling ${total}`} scheduled ${isThisMonth ? "for this month" : `for ${label}`}, not counted here.`;
    if (!occ.length) return bank;
    const out = occ.filter((o) => o.kind !== "income");
    const paidOut = out.filter((o) => hasHappened(o, todayIso));
    const late = occ.filter((o) => o.date < todayIso && o.unseen);
    const toCome = round2(out.filter((o) => !hasHappened(o, todayIso)).reduce((a, o) => a + o.amount, 0));
    const biggestPaid = [...paidOut].sort((a, b) => b.amount - a.amount)[0];
    const parts = [`You have ${occ.length} recurring payment${occ.length === 1 ? "" : "s"} ${isThisMonth ? "this month" : `in ${label}`}.`];
    if (isThisMonth) {
      if (late.length === 1) parts.push(`${late[0].merchant} was due on ${dayMonth(late[0].date, { day: "numeric", month: "long" })} and hasn’t shown up yet.`);
      else if (late.length) parts.push(`${late.length} payments are past their date and haven’t shown up yet.`);
      if (biggestPaid) parts.push(`${biggestPaid.merchant} is already paid, ${audCents(toCome)} of bills and subscriptions ${toCome > 0 ? "are" : "is"} still to come`);
      else parts.push(`${audCents(toCome)} of bills and subscriptions are still to come`);
      const income = incomeToCome(occ, todayIso, audCents, (day) => dayMonth(day, { day: "numeric", month: "long" }));
      parts[parts.length - 1] += income ? `, and ${income}.` : ".";
    } else {
      parts.push(`${audCents(net.expenses.expected)} going out and ${audCents(net.income.expected)} coming in.`);
    }
    if (bank) parts.push(bank);
    return parts.join(" ");
  })();

  const listRows = kind === "all" ? occ : occ.filter((o) => o.kind === kind);
  const later = items.filter((i) => !occ.some((o) => o.id === i.id) && (kind === "all" || i.kind === kind));

  const side = loading || error ? null : (
    <>
      <PanelSection id="recurring.upcoming" title="Upcoming" note={isThisMonth ? undefined : label} short="To come" icon={CalendarDays} open
        actions={occ.length > 0 && view !== "list" ? <button type="button" className="pn-more" onClick={() => setView("list")}>See all<ChevronRight aria-hidden /></button> : undefined}>
        {upcoming.length === 0 ? <p className="sp-muted sp-small rc-panel-empty">Nothing else due {isThisMonth ? "this month" : `in ${label}`}.</p> : (
          <ul className="rc-mini">
            {upcoming.slice(0, 4).map((o, i) => (
              <li key={`${o.id}-${o.date}-${i}`}>
                <KindBadge kind={o.kind} merchant={o.merchant} tone="plain" />
                <span className="rc-mini-main"><span className="rc-mini-name">{o.merchant}</span><span className="rc-mini-sub">{FREQUENCY_LABELS[o.cadence]} · {dayMonth(o.date)}{o.date < todayIso && " · Not seen yet"}</span></span>
                <span className="rc-mini-amt mh-amount" data-in={o.kind === "income"}>{money(o.kind, o.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>
      {occ.length > 0 && <NetRecurring net={net} />}
      <CardBills transactions={transactions} error={txnError} today={today} />
    </>
  );

  return (
    <PanelLayout panel={side} label="This month">
    <section className="mh-card rc-card" aria-labelledby="rc-card-label">
      <div className="mh-card-head">
        <h2 id="rc-card-label" className="mh-card-label">Recurring transactions</h2>
        <div className="mh-card-actions">
          {view === "list" && (
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger className="sp-iconbtn" aria-label={`Filter: ${KIND_FILTER[kind]}`} data-on={kind !== "all"}><Filter aria-hidden /></DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="mh mh-shell mh-menu hp-menu" align="end" sideOffset={6}>
                  <DropdownMenu.RadioGroup value={kind} onValueChange={(v) => setKind(v as "all" | RecurringKind)}>
                    {(Object.keys(KIND_FILTER) as Array<"all" | RecurringKind>).map((k) => (
                      <DropdownMenu.RadioItem key={k} value={k} className="mh-menu-item">
                        {KIND_FILTER[k]}<DropdownMenu.ItemIndicator className="rc-check"><Check aria-hidden /></DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
          <div className="sp-seg sp-seg--icons" role="group" aria-label="View">
            <button type="button" aria-pressed={view === "calendar"} onClick={() => setView("calendar")} aria-label="Calendar view" title="Calendar view"><CalendarDays aria-hidden /></button>
            <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} aria-label="List view" title="List view"><List aria-hidden /></button>
          </div>
          <button type="button" className="sp-btn sp-btn--sm" onClick={onAdd}><Plus aria-hidden />Add</button>
        </div>
      </div>
      <div className="mh-card-body rc-body" data-view={view}>
        {manualError && <p className="rc-warn" role="alert">Your own recurring items couldn’t load right now, so only ones HelloMaal detected are shown.</p>}
        {loading ? <div className="mh-skel" style={{ height: 320 }} /> : error ? (
          <p className="sp-muted" role="alert">Recurring payments couldn’t load right now. Try again shortly.</p>
        ) : view === "calendar" ? (
          <div className="rc-main">
              <div className="rc-monthbar">
                <p className="rc-month" aria-live="polite">{label}</p>
                <div className="rc-monthnav">
                  <button type="button" className="sp-iconbtn" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft aria-hidden /></button>
                  <button type="button" className="sp-iconbtn" onClick={() => shift(1)} aria-label="Next month"><ChevronRight aria-hidden /></button>
                </div>
              </div>
              <MonthCalendar year={month.year} month={month.month} occ={occ} today={today} />
              {occ.length === 0 && (
                <p className="sp-muted rc-none">No recurring payments in {label}. <button type="button" className="sp-link" onClick={onAdd}>Add recurring</button></p>
              )}
              {summary && (
                <SummaryTile onClick={() => void ask("Look at my recurring bills, subscriptions and income. Is there anything I could cancel, switch or plan around this month?")}>
                  {privacy ? "Your summary is hidden while amounts are hidden." : summary}
                </SummaryTile>
              )}
          </div>
        ) : (
          <>
            <div className="rc-monthbar">
              <p className="rc-month">{label}</p>
              <div className="rc-monthnav">
                <button type="button" className="sp-iconbtn" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft aria-hidden /></button>
                <button type="button" className="sp-iconbtn" onClick={() => shift(1)} aria-label="Next month"><ChevronRight aria-hidden /></button>
              </div>
            </div>
            {items.length === 0 ? (
              <div className="rc-list-empty">
                <p className="m-0">No recurring bills, subscriptions or income yet.</p>
                <button type="button" className="sp-btn mt-4" onClick={onAdd}><Plus aria-hidden /> Add recurring</button>
              </div>
            ) : (
              <div className="sp-table-wrap rc-table-wrap">
                <table className="sp-table rc-table">
                  <caption className="sr-only">Recurring transactions in {label}</caption>
                  <thead><tr><th scope="col">Name</th><th scope="col">Frequency</th><th scope="col">Next date</th><th scope="col">Status</th><th scope="col" className="sp-r">Amount</th><th scope="col"><span className="sr-only">Options</span></th></tr></thead>
                  <tbody>
                    {listRows.map((o, i) => {
                      const item = o.id ? byId.get(o.id) : undefined;
                      const paid = hasHappened(o, todayIso);
                      return (
                        <tr key={`${o.id}-${o.date}-${i}`}>
                          <th scope="row"><span className="rc-tname"><KindBadge kind={o.kind} merchant={o.merchant} tone="plain" size="sm" /><span>{o.merchant}</span>
                            {item?.source === "detected" && !item.confirmed && <span className="rc-chip" title="HelloMaal spotted this in your transactions">Detected</span>}</span></th>
                          <td>{FREQUENCY_LABELS[o.cadence]}</td>
                          <td>{dayMonth(o.date)}</td>
                          <td><span className="sp-status" data-tone={paid ? "done" : undefined}>{paid ? (o.kind === "income" ? "Received" : "Paid") : o.date < todayIso ? "Not seen yet" : "Upcoming"}</span></td>
                          <td className="sp-r"><span className="mh-amount rc-tamt" data-in={o.kind === "income"}>{money(o.kind, o.amount)}</span></td>
                          <td className="rc-tmenu">{item && <RowMenu item={item} handlers={handlers} />}</td>
                        </tr>
                      );
                    })}
                    {later.map((item) => (
                      <tr key={item.id} data-later>
                        <th scope="row"><span className="rc-tname"><KindBadge kind={item.kind} merchant={item.merchant} tone="plain" size="sm" /><span>{item.merchant}</span></span></th>
                        <td>{FREQUENCY_LABELS[item.cadence]}</td>
                        <td>{dayMonth(rollForward(item.nextEstimate, item.cadence, today) || item.nextEstimate, { day: "numeric", month: "short", year: "numeric" })}</td>
                        <td><span className="sp-status">Not this month</span></td>
                        <td className="sp-r"><span className="mh-amount rc-tamt" data-in={item.kind === "income"}>{money(item.kind, item.averageAmount)}</span></td>
                        <td className="rc-tmenu"><RowMenu item={item} handlers={handlers} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {occ.length > 0 && (
              <p className="rc-netline"><span>Net recurring {isThisMonth ? "this month" : `in ${label}`}</span>
                <span className="mh-amount" data-tone={net.net < 0 ? "bad" : "good"}>{net.net < 0 ? "−" : "+"}{audCents(Math.abs(net.net))}</span></p>
            )}
          </>
        )}
      </div>
    </section>
    {children}
    </PanelLayout>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Net recurring box: expected income and expenses, with how much has gone through so far. */
function NetRecurring({ net }: { net: ReturnType<typeof monthNet> }) {
  const bar = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);
  return (
    <PanelSection id="recurring.net" title="Net recurring" short="Balance" icon={Scale} open>
      <p className="rc-net-head">
        <span>Expected this month <span className="rc-tip" title="Expected recurring income minus expected recurring bills and subscriptions this month"><Info aria-hidden /><span className="sr-only">Expected recurring income minus expected recurring bills and subscriptions this month.</span></span></span>
        <span className="mh-amount" data-tone={net.net < 0 ? "bad" : "good"}>{net.net < 0 ? "−" : "+"}{audCents(Math.abs(net.net))}</span>
      </p>
      {([["Income", net.income], ["Expenses", net.expenses]] as const).map(([name, v]) => (
        <div key={name} className="rc-net-row">
          <p><span>{name}</span><span><span className="mh-amount rc-net-a">{audCents(v.soFar)}</span> <span className="sp-muted">of <span className="mh-amount">{audCents(v.expected)}</span></span></span></p>
          <span className="sp-bar"><i style={{ width: `${bar(v.soFar, v.expected)}%`, background: "var(--mh-accent)" }} /></span>
        </div>
      ))}
    </PanelSection>
  );
}

/** Sunday-first month grid with a badge + amount on each due day (Figma 172:10797). */
function MonthCalendar({ year, month, occ, today }: { year: number; month: number; occ: Occurrence[]; today: Date }) {
  const privacy = usePrivacy();
  const todayIso = isoDay(today);
  const byDay = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const o of occ) m.set(o.date, [...(m.get(o.date) || []), o]);
    return m;
  }, [occ]);
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells: Array<Date | null> = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => new Date(year, month, i + 1))];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  return (
    <div className="rc-cal" role="table" aria-label="Recurring transactions this month">
      <div role="row" className="rc-cal-row rc-cal-head">
        {WEEKDAYS.map((d) => <span key={d} role="columnheader">{d}</span>)}
      </div>
      {weeks.map((wk, w) => (
        <div role="row" className="rc-cal-row" key={w}>
          {wk.map((d, i) => {
            if (!d) return <div role="cell" key={`b${i}`} className="rc-cal-cell" data-blank />;
            const iso = isoDay(d);
            const due = byDay.get(iso) || [];
            return (
              <div role="cell" key={iso} className="rc-cal-cell" data-today={iso === todayIso || undefined} data-past={iso < todayIso || undefined}>
                <time dateTime={iso} className="rc-cal-num">
                  <span aria-hidden>{d.getDate()}</span>
                  <span className="sr-only">{d.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" })}</span>
                </time>
                {due.slice(0, 2).map((x, k) => (
                  <span key={k} className="rc-due" title={privacy ? x.merchant : `${x.merchant} · ${money(x.kind, x.amount)}`}>
                    <KindBadge kind={x.kind} merchant={x.merchant} size="sm" tone="plain" />
                    <span className="sr-only">{x.merchant}</span>
                    <span className="rc-due-amt mh-amount" data-in={x.kind === "income"}><span className="rc-due-full">{cellMoney(x.kind, x.amount)}</span><span className="rc-due-short" aria-hidden>{shortMoney(x.kind, x.amount)}</span></span>
                  </span>
                ))}
                {due.length > 2 && <span className="rc-due-more">+{due.length - 2} more</span>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function RowMenu({ item, handlers }: { item: RecurringItem; handlers: RowHandlers }) {
  const detected = item.source === "detected";
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="mh-dots" aria-label={`Options for ${item.merchant}`}>
        <MoreVertical aria-hidden size={18} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh-shell mh-menu rc-menu" align="end" sideOffset={6}>
          {detected && !item.confirmed && item.merchant_key && (
            <DropdownMenu.Item className="mh-menu-item" onSelect={() => handlers.confirm(item)}><Check aria-hidden /> Yes, it’s recurring</DropdownMenu.Item>
          )}
          <DropdownMenu.Item className="mh-menu-item" onSelect={() => handlers.edit(item)}><Pencil aria-hidden /> Edit</DropdownMenu.Item>
          {item.kind !== "income" && !item.cameBackOn && (
            <DropdownMenu.Item className="mh-menu-item" onSelect={() => handlers.cancel(item)}><Ban aria-hidden /> Mark as cancelled</DropdownMenu.Item>
          )}
          {item.kind !== "income" && (
            <DropdownMenu.Item className="mh-menu-item" onSelect={() => handlers.howToCancel(item)}><Sparkles aria-hidden /> How do I cancel this?</DropdownMenu.Item>
          )}
          {detected ? (
            item.merchant_key && (
              <DropdownMenu.Item className="mh-menu-item" onSelect={() => handlers.dismiss(item)}><XCircle aria-hidden /> Not recurring</DropdownMenu.Item>
            )
          ) : (
            <DropdownMenu.Item className="mh-menu-item rc-menu-danger" onSelect={() => handlers.remove(item)}><Trash2 aria-hidden /> Remove</DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Credit card repayments found in your transactions (what was paid, never a guessed balance). */
function CardBills({ transactions, error, today }: { transactions: RecurringTxn[]; error?: boolean; today: Date }) {
  const cards = useMemo(() => creditCardPayments(transactions, today), [transactions, today]);
  return (
    <PanelSection id="recurring.cards" title="Credit card bills" short="Cards" icon={CreditCard} open>
      {error ? <p className="sp-muted sp-small rc-panel-empty">Credit card repayments couldn’t load right now.</p> : cards.length === 0 ? (
        <p className="sp-muted sp-small rc-panel-empty">No credit card repayments found in your transactions yet.</p>
      ) : (
        <ul className="rc-mini">
          {cards.map((c) => (
            <li key={c.key}>
              <InstitutionLogo name={c.institution || c.name} size={30} />
              <span className="rc-mini-main"><span className="rc-mini-name">{c.name}</span>
                <span className="rc-mini-sub">Last paid {dayMonth(c.lastDate)}{c.count > 1 ? ` · ${c.count} repayments` : ""}</span></span>
              <span className="rc-mini-amt mh-amount">{audCents(c.lastAmount)}</span>
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}
