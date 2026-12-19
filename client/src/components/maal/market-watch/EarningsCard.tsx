import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { Drawer } from "@/components/maal/settings/ui";
import { day, getEarnings, getEarningsDay, mwKeys, type EarningsDay } from "./api";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { Skel } from "./parts";

const HEAD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shift = (isoDate: string, days: number) => {
  const d = day(isoDate);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const short = (isoDate: string) => day(isoDate).toLocaleDateString("en-AU", { day: "numeric", month: "short" });

/**
 * Upcoming reporting dates (Figma 180:895): a Monday-to-Sunday fortnight.
 * Each day shows up to two logos (your holdings and watchlist first, ringed)
 * and "N more", which opens the day's full list.
 */
export function EarningsCard({ order }: { order?: number }) {
  const [start, setStart] = useState<string>("");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const q = useQuery({ queryKey: mwKeys.earnings(start || "current"), queryFn: () => getEarnings(start || undefined), staleTime: 30 * 60 * 1000, placeholderData: keepPreviousData });
  const data = q.data;
  const weeks: EarningsDay[][] = data ? [data.days.slice(0, 7), data.days.slice(7, 14)] : [];
  const thisFortnight = !start;

  return (
    <HomeCard label="Upcoming reporting dates" labelId="mw-earn-label" order={order} className="mw-earn"
      actions={data && <>
        <button type="button" className="hp-iconbtn" onClick={() => setStart(shift(data.start, -14))} aria-label="Previous fortnight" disabled={thisFortnight}><ChevronLeft aria-hidden /></button>
        <button type="button" className="hp-iconbtn" onClick={() => setStart(shift(data.start, 14))} aria-label="Next fortnight"><ChevronRight aria-hidden /></button>
      </>}>
      {data && (
        <p className="mw-cal-range" aria-live="polite">
          {short(data.start)} – {short(data.end)}
          {!thisFortnight && <button type="button" className="hp-link" onClick={() => setStart("")}>This fortnight</button>}
        </p>
      )}
      {data?.season && <p className="iv-note"><strong>{data.season.label}.</strong> {data.season.body}</p>}
      {q.isLoading ? (
        <Skel h={220} />
      ) : q.isError || !data ? (
        <p className="iv-muted">Upcoming reporting dates couldn’t be loaded.</p>
      ) : !data.available ? (
        <p className="iv-muted">The reporting calendar isn’t available right now.</p>
      ) : (
        <div role="table" aria-label="Upcoming reporting dates">
          <div className="mw-cal-head" role="row">{HEAD.map((h) => <span key={h} role="columnheader">{h}</span>)}</div>
          {weeks.map((week, wi) => (
            <div className="mw-cal-week" role="row" key={wi}>
              {week.map((d) => {
                const more = d.total - d.items.length;
                const label = day(d.date).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
                return (
                  <div key={d.date} role="cell" className="mw-cal-cell" data-today={d.date === data.today} data-past={d.date < data.today}
                    data-empty={d.total === 0} aria-label={`${label}: ${d.total ? `${d.total} companies reporting` : "no reports"}`}>
                    <span className="mw-cal-num" aria-hidden>{day(d.date).getDate()}</span>
                    {d.total > 0 && (
                      <>
                        <span className="mw-cal-logos" aria-hidden>
                          {d.items.map((i) => <AssetLogo key={i.symbol} symbol={i.symbol} kind="stock" mine={i.mine} size={24} />)}
                        </span>
                        <button type="button" className="mw-cal-more" onClick={() => setOpenDay(d.date)} aria-haspopup="dialog"
                          aria-label={`See all ${d.total} companies reporting on ${label}`}>
                          {more > 0 ? <>{more}<span className="mw-more-word"> more</span></> : "View"}
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          <p className="iv-note">Mostly US-listed companies, as ASX reporting dates aren’t available to HelloMaal yet. Ringed logos are in your holdings or watchlist.</p>
        </div>
      )}
      {openDay && <EarningsDayDrawer date={openDay} onClose={() => setOpenDay(null)} />}
    </HomeCard>
  );
}

const HOUR: Record<string, string> = { bmo: "Before open", amc: "After close", dmh: "During trading" };

/** One day's full list, in the shared drawer. */
function EarningsDayDrawer({ date, onClose }: { date: string; onClose: () => void }) {
  const q = useQuery({ queryKey: mwKeys.earningsDay(date), queryFn: () => getEarningsDay(date), staleTime: 30 * 60 * 1000 });
  const d = day(date);
  const title = d.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
  return (
    <Drawer open onOpenChange={(o) => { if (!o) onClose(); }} title={title}
      description={q.data ? `${q.data.total} ${q.data.total === 1 ? "company" : "companies"} reporting` : "Companies reporting"}>
      <div className="iv mw">
        {q.isLoading ? (
          <div style={{ display: "grid", gap: 14 }}>{Array.from({ length: 6 }, (_, i) => <Skel key={i} h={30} />)}</div>
        ) : q.isError || !q.data ? (
          <p className="iv-muted">This day’s list couldn’t be loaded.</p>
        ) : (
          <>
            <ul className="mw-rows">
              {q.data.items.map((i) => (
                <li key={i.symbol} className="mw-row">
                  <Link to="/app/invest/holding/$symbol" params={{ symbol: i.symbol }} onClick={onClose} className="mw-row-link">
                    <AssetLogo symbol={i.symbol} kind="stock" mine={i.mine} size={24} />
                    <span className="mw-row-text"><b>{i.symbol}</b>{i.name && <span>{i.name}</span>}</span>
                  </Link>
                  {i.mine ? <span className="hp-badge">Yours</span> : i.hour && HOUR[i.hour] ? <span className="mw-period">{HOUR[i.hour]}</span> : null}
                </li>
              ))}
            </ul>
            {q.data.total > q.data.items.length && <p className="iv-note">Showing the {q.data.items.length} largest of {q.data.total} companies.</p>}
          </>
        )}
      </div>
    </Drawer>
  );
}
