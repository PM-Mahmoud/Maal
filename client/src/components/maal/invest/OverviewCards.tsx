import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDownRight, ArrowUpRight, ChevronRight, Plus } from "lucide-react";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { HoldingLogo } from "./HoldingLogo";
import { aud, audCents, displaySymbol, pct, tone, auDate } from "./format";
import type { Overview, SlimHolding } from "./api";

function PctPill({ value }: { value: number | null }) {
  const t = tone(value);
  return (
    <span className="iv-pill" data-tone={t}>
      {pct(value === null ? null : Math.abs(value))}
      {t === "up" && <ArrowUpRight aria-hidden />}{t === "down" && <ArrowDownRight aria-hidden />}
      <span className="sr-only">{t === "down" ? " down" : t === "up" ? " up" : ""} today</span>
    </span>
  );
}

function HoldingName({ h }: { h: SlimHolding }) {
  return (
    <span className="iv-hname">
      <HoldingLogo symbol={h.symbol} kind={h.kind} institution={h.institution} size={26} />
      <span className="iv-hname-text">
        <b>{displaySymbol(h.symbol) || h.name}</b>
        {h.symbol && <span className="mh-muted"> · {h.name}</span>}
      </span>
    </span>
  );
}

/** Mini sparkline from a day move only: flat then a step (no fabricated history). */
function MoveMark({ value }: { value: number | null }) {
  if (value === null) return null;
  const up = value >= 0;
  const d = up ? "M0,14 L44,14 L52,13 L56,4" : "M0,4 L44,4 L52,5 L56,14";
  return (
    <svg width="56" height="18" viewBox="0 0 56 18" aria-hidden className="iv-move">
      <path d={d} fill="none" stroke={up ? "var(--mh-good)" : "var(--mh-bad)"} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Holdings card (HEL-142): top movers today and largest holdings by value. */
export function HoldingsSummaryCard({ data, onAdd }: { data: Overview; onAdd: () => void }) {
  return (
    <HomeCard label="Holdings" to="/app/invest/holdings" labelId="iv-holdings-label"
      actions={<>
        <button type="button" className="iv-icon-btn iv-icon-btn--line" onClick={onAdd} aria-label="Add a holding" title="Add a holding"><Plus aria-hidden /></button>
        <AskSparkButton label="Ask HelloMaal about your holdings" question="Which of my holdings moved the most today, and what might explain it?" />
      </>}>
      <div className="iv-pair">
        <div className="iv-sub">
          <p className="iv-sub-head">Top movers today</p>
          {data.top_movers.length ? (
            <ul className="iv-list">
              {data.top_movers.map((h) => (
                <li key={h.id}>
                  <HoldingName h={h} />
                  <MoveMark value={h.day_change_pct} />
                  <PctPill value={h.day_change_pct} />
                </li>
              ))}
            </ul>
          ) : <p className="mh-empty">Daily moves appear for listed holdings with a live price.</p>}
        </div>
        <div className="iv-sub">
          <p className="iv-sub-head">Total value</p>
          <ul className="iv-list">
            {data.largest.map((h) => (
              <li key={h.id}>
                <HoldingName h={h} />
                <span className="iv-list-amt mh-amount">{audCents(h.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <Link to="/app/invest/holdings" className="iv-more">See all holdings <ChevronRight aria-hidden /></Link>
    </HomeCard>
  );
}

/** Allocation & risk card (HEL-142): asset class bar + tiles, and the saved risk profile. */
export function AllocationCard({ data }: { data: Overview }) {
  const [tab, setTab] = useState<"allocation" | "risk">("allocation");
  return (
    <HomeCard label="Allocation & risk" labelId="iv-alloc-label"
      actions={<AskSparkButton label="Ask HelloMaal about your allocation" question="How is my investment portfolio split across asset classes, and how does that compare with my risk profile?" />}>
      <div className="iv-tabs" role="tablist" aria-label="Allocation and risk">
        <button type="button" role="tab" id="iv-tab-alloc" aria-controls="iv-panel-alloc" aria-selected={tab === "allocation"} onClick={() => setTab("allocation")}>Asset allocation</button>
        <button type="button" role="tab" id="iv-tab-risk" aria-controls="iv-panel-risk" aria-selected={tab === "risk"} onClick={() => setTab("risk")}>Risk assessment</button>
      </div>
      {tab === "allocation" ? (
        <div role="tabpanel" id="iv-panel-alloc" aria-labelledby="iv-tab-alloc">
          <div className="iv-stack" aria-hidden>
            {data.allocation.map((a) => (
              <i key={a.key} style={{ width: `${a.pct}%`, background: `var(--iv-c-${a.key})` }} />
            ))}
          </div>
          <ul className="iv-tiles">
            {data.allocation.map((a) => (
              <li key={a.key} className="iv-tile">
                <span className="iv-tile-row">
                  <span><i className="iv-key" style={{ background: `var(--iv-c-${a.key})` }} aria-hidden />{a.label}</span>
                  <b className="mh-amount">{aud(a.value)}</b>
                </span>
                <span className="iv-tile-row mh-small">
                  <span className="mh-muted">{a.pct.toFixed(1)}%</span>
                  {a.return_pct !== null && <span data-tone={tone(a.return_pct)} className="iv-ret">{pct(a.return_pct, true)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div role="tabpanel" id="iv-panel-risk" aria-labelledby="iv-tab-risk" className="iv-risk">
          {data.risk ? (
            <>
              <p className="iv-risk-band">{data.risk.label || data.risk.profile}</p>
              {data.risk.summary && <p className="mh-muted">{data.risk.summary}</p>}
              <RiskScale profile={data.risk.profile} />
              <p className="mh-small mh-muted">
                This is how you described your comfort with ups and downs{data.risk.taken_at ? ` on ${auDate(data.risk.taken_at)}` : ""}. It is a description of your answers, not a recommendation.
              </p>
              <Link to="/app/settings/financial-profile" search={{ section: "risk" }} className="mh-btn-outline">Retake the assessment</Link>
            </>
          ) : (
            <>
              <p className="mh-muted">See how comfortable you are with investment ups and downs, described in plain language.</p>
              <Link to="/app/settings/financial-profile" search={{ section: "risk" }} className="mh-btn-ink">Take the risk assessment</Link>
            </>
          )}
        </div>
      )}
    </HomeCard>
  );
}

const BANDS = ["conservative", "balanced", "growth", "high-growth"];
const BAND_LABELS = ["Conservative", "Balanced", "Growth", "High growth"];
function RiskScale({ profile }: { profile: string }) {
  const at = BANDS.indexOf(profile);
  return (
    <ol className="iv-scale" aria-label="Risk bands">
      {BAND_LABELS.map((l, i) => (
        <li key={l} data-on={i === at ? "true" : undefined} aria-current={i === at ? "true" : undefined}>{l}</li>
      ))}
    </ol>
  );
}
