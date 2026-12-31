import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AskMenu, HomeCard } from "@/components/maal/home/HomeCard";
import { briefKeys, getMarketBrief } from "@/components/maal/briefs/api";
import { MarketBriefStory } from "@/components/maal/briefs/MarketBriefStory";
import { Sparkles } from "lucide-react";
import { ago } from "./api";
import { Skel } from "./parts";

/**
 * The market brief on Market watch (Figma 172:12501 / 180:895). Renders today's daily
 * market brief (services/market-brief via /api/v1/briefs/market-brief, shared
 * React Query cache with Home). Content comes only from that pipeline: the
 * fact-checked AI brief or its data-only fallback, labelled as such.
 */
export function MarketRecapCard() {
  const q = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 10 * 60 * 1000 });
  const b = q.data;
  const [reading, setReading] = useState(false);

  return (
    <HomeCard label="Market brief" labelId="iv-recap-label" className="iv-recap"
      actions={<AskMenu about="today’s market" question="What moved the Australian and US share markets today, and how might it relate to my holdings?" />}>
      {q.isLoading ? (
        <div style={{ display: "grid", gap: 8 }} aria-busy="true"><Skel h={18} w="40%" /><Skel h={14} /><Skel h={14} /><Skel h={14} w="70%" /></div>
      ) : q.isError || !b ? (
        <p className="iv-muted">Today’s market brief couldn’t be loaded. Try again a little later.</p>
      ) : (
        <>
          <article className="iv-recap-box" aria-labelledby="iv-recap-label">
            <div className="iv-recap-head">
              <span className="iv-recap-kicker"><Sparkles aria-hidden />{b.ai ? "Summary by HelloMaal AI" : "Today’s market data"}</span>
              {b.generatedAt && <span className="iv-recap-updated">Updated {ago(b.generatedAt)}</span>}
            </div>
            <section>
              <h3>{b.headline}</h3>
              {b.story.map((p, i) => <p key={i}>{p}</p>)}
            </section>
            {b.outlook && (
              <section>
                <h3>What markets are watching</h3>
                <p>{b.outlook}</p>
              </section>
            )}
            {b.lookingAhead.map((e, i) => (
              <section key={i}>
                <h3>{e.title}</h3>
                <p>{e.date && <span className="iv-recap-date">{e.date} · </span>}{e.body}</p>
              </section>
            ))}
          </article>
          {b.available && <button type="button" className="hp-btn iv-recap-open" aria-haspopup="dialog" onClick={() => setReading(true)}>Read the full brief</button>}
          <p className="iv-note">
            {b.ai ? "Written by HelloMaal AI from market data and news, then fact-checked against those sources. " : "A summary of today’s market data. "}
            General information only, not a recommendation to buy or sell.
          </p>
        </>
      )}
      {reading && <MarketBriefStory onClose={() => setReading(false)} />}
    </HomeCard>
  );
}
