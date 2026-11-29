import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Grip, X } from "lucide-react";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { day, getEarnings, getEarningsDay, mwKeys, type EarningsDay } from "./api";
import { Skel, SymbolLogo } from "./parts";
import "@/components/maal/spending/settings/spending-settings.css";

const HEAD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shift = (isoDate: string, days: number) => {
  const d = day(isoDate);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const short = (isoDate: string) => day(isoDate).toLocaleDateString("en-AU", { day: "numeric", month: "short" });

/**
 * Upcoming earnings (HEL-149): a Mon–Sun fortnight. Each day shows up to two
 * logos (your holdings and watchlist first, then the largest companies) and a
 * "+N more" button that opens the day's full list.
 */
export function EarningsCard() {
  const [start, setStart] = useState<string>("");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const q = useQuery({ queryKey: mwKeys.earnings(start || "current"), queryFn: () => getEarnings(start || undefined), staleTime: 30 * 60 * 1000, placeholderData: keepPreviousData });
  const data = q.data;
  const weeks: EarningsDay[][] = data ? [data.days.slice(0, 7), data.days.slice(7, 14)] : [];
  const thisWeek = !start;

  return (
    <HomeCard label="Upcoming earnings" labelId="mw-earn-label">
      {data && (
        <div className="mw-cal-toolbar">
          <button type="button" className="ss-iconbtn" onClick={() => setStart(shift(data.start, -14))} aria-label="Previous fortnight" disabled={thisWeek}><ChevronLeft aria-hidden /></button>
          <button type="button" className="ss-iconbtn" onClick={() => setStart(shift(data.start, 14))} aria-label="Next fortnight"><ChevronRight aria-hidden /></button>
          <p className="mw-cal-range" aria-live="polite">{short(data.start)} – {short(data.end)}</p>
          {!thisWeek && <button type="button" className="mh-link-btn" style={{ fontSize: 13, marginLeft: 10 }} onClick={() => setStart("")}>This fortnight</button>}
        </div>
      )}
      {data?.season && <p className="mw-season"><strong>{data.season.label}.</strong> {data.season.body}</p>}
      {q.isLoading ? (
        <Skel h={260} />
      ) : q.isError || !data ? (
        <p className="mw-err">Upcoming earnings couldn’t be loaded.</p>
      ) : !data.available ? (
        <p className="mw-err">The earnings calendar isn’t available right now.</p>
      ) : (
        <div role="table" aria-label="Upcoming earnings calendar">
          <div className="mw-cal-head" role="row">{HEAD.map((h) => <span key={h} role="columnheader">{h}</span>)}</div>
          <div className="mw-cal">
            {weeks.map((week, wi) => (
              <div className="mw-cal-week" role="row" key={wi}>
                {week.map((d) => {
                  const more = d.total - d.items.length;
                  const label = day(d.date).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
                  return (
                    <div key={d.date} role="cell" className="mw-cal-cell" data-today={d.date === data.today} data-past={d.date < data.today}
                      data-weekend={d.weekday === "Sat" || d.weekday === "Sun"} aria-label={`${label}: ${d.total ? `${d.total} companies reporting` : "no earnings"}`}>
                      <span className="mw-cal-num">{day(d.date).getDate()}</span>
                      {d.total > 0 && (
                        <>
                          <span className="mw-cal-logos">
                            {d.items.map((i) => <SymbolLogo key={i.symbol} symbol={i.symbol} logo={i.logo} mine={i.mine} />)}
                          </span>
                          <button type="button" className="mw-cal-more" onClick={() => setOpenDay(d.date)} aria-haspopup="dialog"
                            aria-label={`See all ${d.total} companies reporting on ${label}`}>
                            <Grip aria-hidden />{more > 0 ? <><span className="mw-more-plus">+</span>{more}<span className="mw-more-word"> more</span></> : "View"}
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="mw-note">Mostly US-listed companies. Ringed logos are in your holdings or watchlist.</p>
        </div>
      )}
      {openDay && <EarningsDayModal date={openDay} onClose={() => setOpenDay(null)} />}
    </HomeCard>
  );
}

const HOUR: Record<string, string> = { bmo: "Before open", amc: "After close", dmh: "During trading" };

/** Day modal (HEL-149 screen 2): logo, ticker and company for that date. */
export function EarningsDayModal({ date, onClose }: { date: string; onClose: () => void }) {
  const q = useQuery({ queryKey: mwKeys.earningsDay(date), queryFn: () => getEarningsDay(date), staleTime: 30 * 60 * 1000 });
  const d = day(date);
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ss-scrim" />
        <DialogPrimitive.Content className="mh-shell mw mw-modal" aria-describedby={undefined}>
          <header className="ss-head">
            <DialogPrimitive.Title className="ss-eyebrow">Upcoming earnings</DialogPrimitive.Title>
            <DialogPrimitive.Close className="ss-iconbtn ss-close" aria-label="Close upcoming earnings"><X aria-hidden /></DialogPrimitive.Close>
          </header>
          <div className="mw-modal-body">
            <p className="mw-modal-date">{d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" })}</p>
            <p className="mw-modal-weekday">{d.toLocaleDateString("en-AU", { weekday: "long" })}{q.data ? ` · ${q.data.total} ${q.data.total === 1 ? "company" : "companies"}` : ""}</p>
            {q.isLoading ? (
              <div style={{ display: "grid", gap: 14 }}>{Array.from({ length: 6 }, (_, i) => <Skel key={i} h={26} />)}</div>
            ) : q.isError || !q.data ? (
              <p className="mw-err">This day’s list couldn’t be loaded.</p>
            ) : (
              <>
                <ul className="mw-list">
                  {q.data.items.map((i) => (
                    <li key={i.symbol} className="mw-list-row">
                      <Link to="/app/invest/holding/$symbol" params={{ symbol: i.symbol }} onClick={onClose}>
                        <SymbolLogo symbol={i.symbol} logo={i.logo} size="sm" />
                        <span className="mw-row-sym">{i.symbol}</span>
                        {i.name && <><span className="mw-row-dot" aria-hidden>•</span><span className="mw-row-name">{i.name}</span></>}
                      </Link>
                      {i.mine ? <span className="mw-tag">Yours</span> : i.hour && HOUR[i.hour] ? <span className="mw-hour">{HOUR[i.hour]}</span> : null}
                    </li>
                  ))}
                </ul>
                {q.data.total > q.data.items.length && <p className="mw-note">Showing the {q.data.items.length} largest of {q.data.total} companies.</p>}
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
