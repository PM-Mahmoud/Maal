import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { Bell, BellOff, CalendarDays, ChevronLeft, EllipsisVertical, Lock, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { daysUntil, EARLIEST_ZAKAT_DATE, nextZakatDate, zakatDateError } from "../../../../../shared/zakat.mjs";
import { deleteRecord, listRecords, updateRecord, type ZakatRecord } from "./api";
import { aud, niceDate, pct, todayIso } from "./format";
import { EmailOffText, lineNote, noteShowsMoney, Row, useEmailOff, ZkDialog } from "./parts";
import "./zakat.css";

const cents = (v: string | number | null) => (v === null ? 0 : Number(v));
const basis = (r: ZakatRecord) => `${r.nisab_metal === "silver" ? "Silver" : "Gold"} · ${r.year_basis === "lunar" ? "lunar" : "Gregorian"}`;

export function ZakatPastYears() {
  const [records, setRecords] = useState<ZakatRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listRecords().then((d) => setRecords(d.records)).catch((e: Error) => setError(e.message)); }, []);

  const [viewing, setViewing] = useState<ZakatRecord | null>(null);
  const [moving, setMoving] = useState<ZakatRecord | null>(null);
  const latest = records?.[0] || null;
  // Once the next date has gone by there is nothing to remind about.
  const passed = !!latest?.next_zakat_date && (daysUntil(latest.next_zakat_date, todayIso()) ?? 0) < 0;
  const paidTotal = useMemo(() => (records || []).filter((r) => r.paid_at).reduce((a, r) => a + cents(r.due_cents), 0), [records]);
  const emailOff = useEmailOff();
  const paidYears = (records || []).filter((r) => r.paid_at).length;

  const patch = async (r: ZakatRecord, body: { paid?: boolean; reminder?: boolean }) => {
    try {
      const { record } = await updateRecord(r.id, body);
      setRecords((list) => (list || []).map((x) => (x.id === record.id ? record : x)));
      toast.success(body.paid !== undefined ? (body.paid ? "Marked as paid." : "Marked as not paid yet.") : body.reminder ? "Reminder on." : "Reminder off.");
    } catch (e) { toast.error((e as Error).message); }
  };
  const remove = async (r: ZakatRecord) => {
    if (!window.confirm(`Delete your saved zakat for ${niceDate(r.zakat_date)}? This can’t be undone.`)) return;
    try { await deleteRecord(r.id); setRecords((list) => (list || []).filter((x) => x.id !== r.id)); toast.success("Deleted."); }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="mp zk">
      <PageHeader title="Zakat" />
      <div className="mp-body zk-body">
        <h1 className="zk-page-title">Zakat</h1>
        <div className="zk-lede-row">
          <p className="mp-lede">Your saved zakat, year by year. Each record keeps the values, nisab and rate you used that year.</p>
          <Link to="/app/services/zakat" className="mh-btn-outline zk-btn zk-btn--outline"><ChevronLeft aria-hidden />Back to calculator</Link>
        </div>

        {error && <p className="zk-error" role="alert">{error}</p>}
        {!records && !error && <div className="mp-card"><p className="zk-sum-text">Loading your saved years…</p></div>}

        {records && records.length === 0 && (
          <div className="mp-card zk-empty">
            <span className="zk-tile"><CalendarDays aria-hidden /></span>
            <h2 className="zk-h2">No saved years yet</h2>
            <p className="zk-sum-text">Work out your zakat, then choose Save for this year. It will show up here with a reminder for next year if you want one.</p>
            <Link to="/app/services/zakat" className="mh-btn-ink zk-btn zk-btn--primary zk-btn--auto">Open the calculator</Link>
          </div>
        )}

        {records && records.length > 0 && latest && (
          <div className="zk-grid">
            <div className="zk-main">
              <div className="mp-card zk-next">
                <div>
                  <p className="zk-eyebrow">{passed ? "Zakat date passed" : "Next zakat date"}</p>
                  <p className="zk-date-big">{niceDate(latest.next_zakat_date)}</p>
                  <p className="zk-sum-text">One {latest.year_basis === "lunar" ? "lunar" : "Gregorian"} year after {niceDate(latest.zakat_date)}.{passed ? " Save this year’s zakat to set your next date." : !latest.reminder_on ? "" : emailOff ? <> <EmailOffText /></> : " We’ll email you 7 days before."}</p>
                  {!passed && <button type="button" className="zk-textlink" onClick={() => patch(latest, { reminder: !latest.reminder_on })} aria-pressed={latest.reminder_on}>
                    {latest.reminder_on ? <><Bell aria-hidden />Reminder on</> : <><BellOff aria-hidden />Reminder off · turn on</>}
                  </button>}
                </div>
                {passed
                  ? <Link to="/app/services/zakat" className="mh-btn-outline zk-btn zk-btn--outline"><CalendarDays aria-hidden />Work out this year</Link>
                  : <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={() => setMoving(latest)}><CalendarDays aria-hidden />Change date</button>}
              </div>

              <div className="mp-card zk-chart-card">
                <p className="zk-eyebrow zk-eyebrow--muted">Zakat by year</p>
                <YearChart records={records} />
              </div>

              <div className="mp-card zk-table-card">
                <p className="zk-eyebrow zk-eyebrow--muted">Saved records</p>
                <table className="zk-table">
                  <thead><tr><th>Zakat date</th><th>Zakatable wealth</th><th>Nisab and year</th><th>Zakat</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {records.map((r) => (
                      <tr key={r.id}>
                        <td data-label="Zakat date"><button type="button" className="zk-datebtn" aria-label={`See how ${niceDate(r.zakat_date)} was worked out`} onClick={() => setViewing(r)}>{niceDate(r.zakat_date)}</button></td>
                        <td data-label="Zakatable wealth" className="mh-amount">{aud(cents(r.zakatable_cents))}</td>
                        <td data-label="Nisab and year">{basis(r)}</td>
                        <td data-label="Zakat"><strong className="mh-amount">{aud(cents(r.due_cents))}</strong></td>
                        <td data-label="Status"><span className={`zk-badge${r.paid_at ? "" : " zk-badge--quiet"}`}>{r.paid_at ? "Paid" : cents(r.due_cents) === 0 ? "Not due" : "Not paid yet"}</span></td>
                        <td className="zk-td-menu">
                          <DropdownMenu.Root>
                            <DropdownMenu.Trigger className="zk-iconbtn" aria-label={`Options for ${niceDate(r.zakat_date)}`}><EllipsisVertical aria-hidden /></DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content className="mh zk zk-menu" align="end" sideOffset={6}>
                                <DropdownMenu.Item className="zk-menu-item" onSelect={() => setViewing(r)}>View details</DropdownMenu.Item>
                                <DropdownMenu.Item className="zk-menu-item" onSelect={() => patch(r, { paid: !r.paid_at })}>{r.paid_at ? "Mark as not paid" : "Mark as paid"}</DropdownMenu.Item>
                                {r === latest && !passed && <DropdownMenu.Item className="zk-menu-item" onSelect={() => patch(r, { reminder: !r.reminder_on })}>{r.reminder_on ? "Turn reminder off" : "Turn reminder on"}</DropdownMenu.Item>}
                                <DropdownMenu.Item className="zk-menu-item zk-menu-item--bad" onSelect={() => remove(r)}>Delete</DropdownMenu.Item>
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <aside className="zk-side">
              <div className="mp-card zk-paid">
                <p className="zk-eyebrow">Marked as paid</p>
                <p className="zk-big mh-amount">{aud(paidTotal)}</p>
                <p className="zk-sum-text">Across {paidYears} year{paidYears === 1 ? "" : "s"}. Mark a year as paid once you’ve given it.</p>
                <p className="zk-lock"><Lock aria-hidden />Only you can see these records.</p>
              </div>
              <div className="mp-card zk-ask">
                <p className="zk-ask-title"><Sparkles aria-hidden />Not sure what counts?</p>
                <p className="zk-sum-text">Ask HelloMaal AI about zakat on your super, shares or gold.</p>
                <button type="button" className="mh-btn-outline zk-btn zk-btn--outline" onClick={() => openAdvisorPopup({ question: "How does zakat work on super, shares and gold in Australia?" })}><Sparkles aria-hidden />Ask about zakat</button>
              </div>
            </aside>
          </div>
        )}
        <p className="zk-fine">Zakat estimates use the values you confirm and the metal prices on the day. They are general information only and not a religious ruling (fatwa). Scholars differ on some assets, so ask a qualified scholar about your situation.</p>
      </div>
      {viewing && <RecordDialog r={viewing} onClose={() => setViewing(null)} />}
      {moving && <ChangeDateDialog r={moving} onClose={() => setMoving(null)} onSaved={(rec) => {
        setRecords((list) => (list || []).map((x) => (x.id === rec.id ? rec : x)).sort((a, b) => b.zakat_date.localeCompare(a.zakat_date)));
        setMoving(null);
        toast.success("Zakat date changed.");
      }} />}
    </div>
  );
}

/** A saved year with the values, nisab, prices and rate it used. */
function RecordDialog({ r, onClose }: { r: ZakatRecord; onClose: () => void }) {
  const z = r.result;
  const price = r.nisab_metal === "silver" ? r.input.silverPrice : r.input.goldPrice;
  return (
    <ZkDialog open onOpenChange={(o) => { if (!o) onClose(); }} icon={CalendarDays} title={`Zakat for ${niceDate(r.zakat_date)}`}
      footer={<button type="button" className="mh-btn-ink zk-btn zk-btn--primary" onClick={onClose}>Close</button>}>
      <dl className="zk-breakdown">
        {(z.lines || []).filter((l) => l.entered).map((l, i) => (
          <Row key={l.key} sign={i === 0 ? undefined : "+"} label={l.label} note={lineNote(l)} noteMoney={noteShowsMoney(l)}
            value={l.cents === null || (l.key === "super" && l.method === "leave_out") ? "—" : aud(l.cents)} />
        ))}
        <Row sign="−" label="Debts due now" value={aud(z.debtsCents)} />
        <Row sign="=" label="Zakatable wealth" value={aud(cents(r.zakatable_cents))} strong />
        <Row label={r.nisab_metal === "silver" ? "Silver nisab" : "Gold nisab"} note={price != null ? `${z.nisabGrams} g × A$${price}` : null} value={aud(cents(r.nisab_cents))} plain />
        <Row sign="×" label="Zakat rate" note={r.year_basis === "lunar" ? "Lunar year" : "Gregorian year"} value={pct(z.ratePercent)} plain />
        <Row sign="=" label="Zakat due" note={cents(r.due_cents) === 0 ? "Below nisab, not due" : null} value={aud(cents(r.due_cents))} strong />
      </dl>
    </ZkDialog>
  );
}

/** Move the latest saved year to another date; its values stay as saved. */
function ChangeDateDialog({ r, onClose, onSaved }: { r: ZakatRecord; onClose: () => void; onSaved: (r: ZakatRecord) => void }) {
  const [date, setDate] = useState(r.zakat_date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = zakatDateError(date, todayIso());
  const next = problem ? null : nextZakatDate(date, r.year_basis);
  const save = async () => {
    setBusy(true); setError(null);
    try { onSaved((await updateRecord(r.id, { zakatDate: date })).record); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <ZkDialog open onOpenChange={(o) => { if (!o) onClose(); }} icon={CalendarDays} title="Change your zakat date"
      description="This moves your latest saved year to another date. The amounts stay as you saved them."
      footer={<>
        <button type="button" className="zk-btn zk-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="mh-btn-ink zk-btn zk-btn--primary" onClick={save} disabled={busy || !!problem || date === r.zakat_date}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      <div className="zk-field">
        <label htmlFor="zk-move-date" className="zk-label">Zakat date</label>
        <div className="zk-input zk-input--date">
          <CalendarDays aria-hidden className="zk-affix-icon" />
          <input id="zk-move-date" type="date" min={EARLIEST_ZAKAT_DATE} max={todayIso()} value={date} onChange={(e) => { setDate(e.target.value); setError(null); }}
            aria-describedby="zk-move-hint" />
        </div>
        {(problem || error) && <p className="zk-field-err" role="alert">{error || problem}</p>}
        <p id="zk-move-hint" className="zk-hint">{next ? `Your next zakat date will be ${niceDate(next)}.` : "Your next zakat date follows from this one."}</p>
      </div>
    </ZkDialog>
  );
}

function YearChart({ records }: { records: ZakatRecord[] }) {
  const rows = [...records].slice(0, 8).reverse();
  const max = Math.max(1, ...rows.map((r) => cents(r.due_cents)));
  const summary = rows.map((r) => `${niceDate(r.zakat_date)}: ${aud(cents(r.due_cents))}${r.paid_at ? ", paid" : ""}`).join("; ");
  return (
    <>
      <div className="zk-chart" role="img" aria-label={`Zakat by year. ${summary}`}>
        {rows.map((r) => (
          <div key={r.id} className="zk-col" aria-hidden>
            <span className="zk-col-val mh-amount">{aud(cents(r.due_cents))}</span>
            <span className="zk-col-bar" data-paid={r.paid_at ? "" : undefined} style={{ height: `${Math.max(4, Math.round((cents(r.due_cents) / max) * 140))}px` }} />
            <span className="zk-col-label">{niceDate(r.zakat_date)}</span>
          </div>
        ))}
      </div>
      <p className="zk-legend" aria-hidden><span data-paid="" />Marked as paid<span />Not marked as paid yet</p>
    </>
  );
}
