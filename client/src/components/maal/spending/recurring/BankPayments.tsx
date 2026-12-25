import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { audCents } from "@/components/maal/home/format";
import { parseDay } from "../../../../../../shared/recurring.mjs";
import type { BankPayments as Payments, DirectDebit, ScheduledPayment } from "./api";
import { KindBadge } from "./KindIcon";

const FIRST = 5;
const FREQUENCY: Record<string, string> = {
  once: "Once", weekly: "Weekly", fortnightly: "Fortnightly", monthly: "Monthly",
  quarterly: "Every 3 months", half_yearly: "Every 6 months", yearly: "Yearly", other: "Repeats",
};

const day = (iso: string | null) => {
  const d = iso ? parseDay(iso) : null;
  if (!d) return "";
  // The year only where the day and month alone could be read as another year.
  const far = Math.abs(d.getTime() - Date.now()) > 270 * 86400000;
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "short", ...(far && { year: "numeric" }) });
};
const money = (amount: number, currency: string) => (currency === "AUD" ? audCents(amount) : `${currency} ${amount.toFixed(2)}`);

function scheduledSub(p: ScheduledPayment) {
  if (p.frequency === "once") return [`Once${p.next_date ? `, ${day(p.next_date)}` : ""}`];
  const when = p.skip_next ? "next one skipped" : p.next_date ? `next ${day(p.next_date)}` : "";
  return [[FREQUENCY[p.frequency] || FREQUENCY.other, when].filter(Boolean).join(", "), ...(p.final_date ? [`Ends ${day(p.final_date)}`] : [])];
}

const debitSub = (d: DirectDebit) => [d.last_date ? `Last taken ${day(d.last_date)}` : "No payments seen yet"];

/**
 * What the member's connected banks say is set up to leave their accounts.
 * Not added to the page's totals: most of these are also found in transactions.
 */
export function BankPayments({ data, error }: { data: Payments; error?: boolean }) {
  if (!error && !data.scheduled.length && !data.direct_debits.length) return null;
  return (
    <section className="mh-card rc-bank" aria-labelledby="rc-bank-h">
      <div className="mh-card-head"><h2 id="rc-bank-h" className="mh-card-label">Set up at your bank</h2></div>
      <div className="mh-card-body">
        {error ? <p className="sp-muted m-0" role="alert">Payments set up at your bank couldn’t load right now. Try again shortly.</p> : (
          <>
            <p className="sp-muted sp-small rc-bank-lede">Payments your bank has on file. We don’t add them to the totals above, though regular ones may already be counted there from your transactions.</p>
            {data.shortfalls.map((s) => (
              <p key={s.id} className="rc-bank-short" role="note"><TriangleAlert aria-hidden /><span>
                <strong>{s.account || "One of your accounts"}</strong> holds <span className="mh-amount">{audCents(s.balance)}</span>, and <span className="mh-amount">{audCents(s.due)}</span> is scheduled to leave it by {day(s.by)}. Check there will be enough in it.
              </span></p>
            ))}
            <div className="rc-bank-cols">
              <Group title="Scheduled payments" intro="Payments you set up to go out on a date." empty="You have no payments scheduled." note="To change one, use your banking app."
                rows={data.scheduled.map((p) => ({ ...p, sub: scheduledSub(p) }))} />
              <Group title="Direct debits" intro="Companies you’ve allowed to take money from your account." empty="No companies are set up to take direct debits." note="To stop one, tell your bank or the company."
                rows={data.direct_debits.map((d) => ({ ...d, sub: debitSub(d) }))} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

type Row = { id: string; name: string; account: string | null; amount: number | null; currency: string; sub: string[]; last_date?: string | null };

function Group({ title, intro, empty, note, rows }: { title: string; intro: string; empty: string; note: string; rows: Row[] }) {
  const [all, setAll] = useState(false);
  // One account for them all is said once, not on every row.
  const accounts = new Set(rows.map((r) => r.account));
  const only = accounts.size === 1 ? rows[0].account : null;
  return (
    <section className="sp-inset rc-panel">
      <div><h3 className="sp-eyebrow">{title}</h3>
        <p className="sp-muted sp-small rc-bank-intro">{intro}{only && ` All from ${only}.`}</p></div>
      {rows.length === 0 ? <p className="sp-muted sp-small rc-panel-empty">{empty}</p> : (
        <>
          <ul className="rc-mini">
            {(all ? rows : rows.slice(0, FIRST)).map((r) => (
              <li key={r.id}>
                <KindBadge kind="bill" merchant={r.name} tone="plain" />
                <span className="rc-mini-main"><span className="rc-mini-name" title={r.name}>{r.name}</span>
                  {r.sub.map((line) => <span key={line} className="rc-mini-sub">{line}</span>)}
                  {!only && r.account && <span className="rc-mini-sub">From {r.account}</span>}</span>
                {r.amount !== null ? (
                  <span className="rc-bank-amt"><span className="rc-mini-amt mh-amount">{money(r.amount, r.currency)}</span>
                    {r.last_date !== undefined && <span className="rc-mini-sub">Last amount</span>}</span>
                ) : r.last_date === undefined && <span className="rc-mini-sub">No set amount</span>}
              </li>
            ))}
          </ul>
          {rows.length > FIRST && (
            <button type="button" className="sp-btn sp-btn--block" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>
          )}
          <p className="sp-muted sp-small rc-panel-empty">{note}</p>
        </>
      )}
    </section>
  );
}
