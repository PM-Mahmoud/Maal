import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { briefKeys, getMarketBrief } from "@/components/maal/briefs/api";
import { ago } from "./api";
import { Skel } from "./parts";
import "@/components/maal/home/home.css";
import "./market-watch.css";

/**
 * Market recap (HEL-146). Self-fetching, no props: renders today's daily
 * market brief (services/market-brief via /api/v1/briefs/market-brief, shared
 * React Query cache with Home). Content comes only from that pipeline: the
 * verified model brief or its deterministic data-only fallback.
 * Imported by the Invest overview as well as Market watch.
 */
export function MarketRecapCard({ className = "" }: { className?: string } = {}) {
  const q = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 10 * 60 * 1000 });
  const b = q.data;

  return (
    <div className={`mw ${className}`}>
      <HomeCard label="Market recap" labelId="mw-recap-label">
        {q.isLoading ? (
          <div style={{ display: "grid", gap: 10 }} aria-busy="true"><Skel h={18} w="40%" /><Skel h={14} /><Skel h={14} /><Skel h={14} w="70%" /></div>
        ) : q.isError || !b ? (
          <p className="mw-err">Today’s market recap couldn’t be loaded. Try again a little later.</p>
        ) : (
          <article className="mw-recap" aria-labelledby="mw-recap-label">
            <div className="mw-recap-head">
              <span className="mw-recap-kicker"><Sparkles aria-hidden />Summary</span>
              {b.generatedAt && <span className="mw-recap-updated">Updated {ago(b.generatedAt)}</span>}
            </div>
            <section className="mw-recap-block">
              <h3>{b.headline}</h3>
              {b.story.map((p, i) => <p key={i}>{p}</p>)}
            </section>
            {b.outlook && (
              <section className="mw-recap-block">
                <h3>What markets are watching</h3>
                <p>{b.outlook}</p>
              </section>
            )}
            {b.lookingAhead.map((e, i) => (
              <section className="mw-recap-block" key={i}>
                <h3>{e.title}</h3>
                <p>{e.date && <span className="mw-recap-date">{e.date} ·</span>}{e.body}</p>
              </section>
            ))}
            <p className="mw-recap-foot">
              {b.ai ? "Written from today’s market data and news, then fact-checked against those sources. " : "A summary of today’s market data. "}
              General information only, not advice. <Link to="/app/market-brief" className="mw-recap-link">Read the daily brief</Link>
            </p>
          </article>
        )}
      </HomeCard>
    </div>
  );
}
