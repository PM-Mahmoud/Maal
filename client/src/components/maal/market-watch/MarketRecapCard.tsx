import { useQuery } from "@tanstack/react-query";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { briefKeys, getMarketBrief } from "@/components/maal/briefs/api";
import { Sparkles } from "lucide-react";
import { ago } from "./api";
import { Skel } from "./parts";

/**
 * HelloMaal's market recap (Figma 172:12501 / 180:895). Renders today's daily
 * market brief (services/market-brief via /api/v1/briefs/market-brief, shared
 * React Query cache with Home). Content comes only from that pipeline: the
 * fact-checked AI brief or its data-only fallback, labelled as such.
 */
export function MarketRecapCard() {
  const q = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 10 * 60 * 1000 });
  const b = q.data;

  return (
    <HomeCard label="Market recap" icon={Sparkles} labelId="iv-recap-label" className="iv-recap" fold={{ id: "market-recap", short: "Recap" }}
      actions={<AskSparkButton label="Ask HelloMaal about today’s market" question="What moved the Australian share market today, and how might it relate to my holdings?" />}>
      {q.isLoading ? (
        <div style={{ display: "grid", gap: 10 }} aria-busy="true"><Skel h={18} w="40%" /><Skel h={14} /><Skel h={14} /><Skel h={14} w="70%" /></div>
      ) : q.isError || !b ? (
        <p className="iv-muted">Today’s market recap couldn’t be loaded. Try again a little later.</p>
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
          <p className="iv-note">
            {b.ai ? "Written by HelloMaal AI from market data and news, then fact-checked against those sources. " : "A summary of today’s market data. "}
            General information only, not a recommendation to buy or sell.
          </p>
        </>
      )}
    </HomeCard>
  );
}
