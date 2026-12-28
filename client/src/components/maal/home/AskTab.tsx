import { useEffect, useMemo, useState } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import {
  CalendarDays, ChartPie, Check, ChevronRight, HandCoins, Info, ListChecks, MoreVertical, PiggyBank, Sparkles,
  Sprout, TrendingUp, Umbrella, X, LayoutList } from "lucide-react";
import type { MaalScore } from "@/lib/maalScore";
import {
  listRecommendationActions, refreshRecommendationActions, updateRecommendationAction, type RecommendationAction,
} from "@/lib/recommendation-actions.functions";
import type { HomeAccount } from "../../../../../shared/home-accounts.mjs";
import { HomeCard } from "./HomeCard";

const ARC = 2 * Math.PI * 80 * 0.75; // 270° gauge (Figma Gauge 112:1977)

/** Plain-English summary from the pillar scores (no model, no made-up facts). */
export function scoreSummary(score: MaalScore): string {
  const pillars = score.pillars.filter((p) => p.score !== null && Number.isFinite(Number(p.score)));
  if (!pillars.length) return "";
  pillars.sort((a, b) => Number(b.score) - Number(a.score));
  const best = pillars[0];
  const start = `Your strongest area is ${best.label.toLowerCase()}, at ${Math.round(Number(best.score))} out of 100.`;
  if (score.capped) return `${start} Your score is held at ${Math.round(score.score)} until you have two weeks of expenses within reach.`;
  // The parts worth the most points, not just the lowest ones.
  const low = pillars.filter((p) => p.key !== best.key && p.lift).sort((a, b) => Number(b.lift) - Number(a.lift)).slice(0, 2);
  const lows = low.map((p) => p.label.toLowerCase());
  const tail = lows.length === 2 ? `${lows[0]} and ${lows[1]}` : lows[0];
  return `${start}${tail ? ` Improving ${tail} would lift your score the most.` : ""}`;
}

function ScoreCard({ score, error }: { score: MaalScore | null; error?: boolean }) {
  const value = score?.hasData ? Math.max(0, Math.min(100, Math.round(score.score))) : 0;
  return (
    <HomeCard label="HelloMaal Score" to="/app/financial-health" labelId="hp-score-label" className="hp-score"
      actions={
        <Popover.Root>
          <Popover.Trigger asChild>
            <button type="button" className="hp-iconbtn" aria-label="About the HelloMaal Score"><Info aria-hidden /></button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={8} className="mh mh-menu hp-info">
              <p>One score out of 100 across five parts: liquidity 30%, debt-to-income 20%, super adequacy 20%, wealth accumulation 15% and risk protection 15%.</p>
              <p>A part with missing details is left out, not guessed. It’s for education only.</p>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      }>
      {error ? (
        <p className="hp-muted m-0">Your score couldn’t load right now.</p>
      ) : !score ? (
        <div className="mh-skel" style={{ height: 200 }} />
      ) : !score.hasData ? (
        <div className="hp-empty">
          <p className="hp-title">Get your HelloMaal Score</p>
          <p>It needs your cash, monthly expenses, income and what you owe, plus one of super, wealth or protection.</p>
          <Link to="/app/financial-health" className="hp-btn hp-btn--ink">See what’s missing</Link>
        </div>
      ) : (
        <div className="hp-stack hp-gap16">
          <div className="hp-gauge-row">
            <div className="hp-gauge" role="img" aria-label={`HelloMaal Score ${value} out of 100`}>
              <svg viewBox="0 0 180 180" width="180" height="180" aria-hidden>
                <circle cx="90" cy="90" r="80" fill="none" className="hp-gauge-track" strokeWidth="14"
                  strokeDasharray={`${ARC} 999`} transform="rotate(135 90 90)" />
                <circle cx="90" cy="90" r="80" fill="none" stroke="currentColor" strokeWidth="14"
                  strokeDasharray={`${(ARC * value) / 100} 999`} transform="rotate(135 90 90)" />
              </svg>
              <span className="hp-num-xl" aria-hidden>{value}</span>
              <span className="hp-gauge-sub" aria-hidden>out of 100</span>
            </div>
            <ul className="hp-pillars">
              {score.pillars.slice(0, 5).map((p) => {
                if (p.score === null) {
                  return (
                    <li key={p.key}>
                      <span className="hp-row"><span>{p.label}</span><span className="hp-spacer" /><span className="hp-muted">Not included yet</span></span>
                      <span className="hp-bar hp-bar--6" aria-hidden><i style={{ width: 0 }} /></span>
                    </li>
                  );
                }
                const v = Math.max(0, Math.min(100, Math.round(Number(p.score) || 0)));
                return (
                  <li key={p.key ?? p.label}>
                    <span className="hp-row"><span>{p.label}</span><span className="hp-spacer" /><span className="hp-muted" style={{ fontVariantNumeric: "tabular-nums" }}>{v}</span></span>
                    <span className="hp-bar hp-bar--6" aria-hidden><i style={{ width: `${v}%` }} /></span>
                  </li>
                );
              })}
            </ul>
          </div>
          {scoreSummary(score) && (
            <div className="hp-summary">
              <strong><Sparkles aria-hidden />Summary</strong>
              <p>{scoreSummary(score)}</p>
            </div>
          )}
          <Link to="/app/financial-health" className="hp-btn hp-btn--block">See score factors</Link>
        </div>
      )}
    </HomeCard>
  );
}

function OverviewCard({ accountCount, name, profileComplete }: { accountCount: number; name: string; profileComplete: boolean | null }) {
  return (
    <HomeCard label="Financial overview" labelId="hp-fo-label" icon={LayoutList}
      fold={{ id: "ask.overview", short: "Overview", figure: accountCount, privateFigure: false, open: true }}>
      <div className="hp-overview">
        <Link to="/app" search={{ tab: "accounts" }}>
          <span className="hp-stack"><span>Accounts</span><span className="hp-small hp-muted">{accountCount} added</span></span>
          <ChevronRight aria-hidden />
        </Link>
        <Link to="/app/financial-health" search={{ view: "profile" }}>
          <span className="hp-stack"><span>Financial profile</span><span className="hp-small hp-muted">{profileComplete === null ? "—" : profileComplete ? "Complete" : "In progress"}</span></span>
          <ChevronRight aria-hidden />
        </Link>
        <Link to="/app/settings/profile">
          <span className="hp-stack"><span>Personal details</span><span className="hp-small hp-muted">{name || "Add your name"}</span></span>
          <ChevronRight aria-hidden />
        </Link>
      </div>
    </HomeCard>
  );
}

/** Up to five weekly points, oldest first: the last score recorded in each week. */
export function weeklyHistory(history: Array<{ value: number; at: string }>) {
  const byWeek = new Map<number, { value: number; at: string }>();
  for (const h of history) {
    const t = new Date(h.at).getTime();
    if (!Number.isFinite(t)) continue;
    byWeek.set(Math.floor(t / (7 * 86400000)), h);
  }
  return [...byWeek.entries()].sort((a, b) => a[0] - b[0]).slice(-5).map(([, h]) => h);
}

function HistoryCard({ score }: { score: MaalScore | null }) {
  const points = useMemo(() => weeklyHistory(score?.history ?? []), [score]);
  return (
    <HomeCard label="Score history" labelId="hp-hist-label" icon={TrendingUp}
      fold={{ id: "ask.history", short: "History", figure: points.length ? Math.round(Number(points[points.length - 1].value) || 0) : undefined, privateFigure: false, open: true }}
      actions={<Link to="/app/financial-health" className="hp-iconbtn" aria-label="See your full score history" title="See your full score history"><CalendarDays aria-hidden /></Link>}>
      {!score ? <div className="mh-skel" style={{ height: 180 }} /> : points.length < 2 ? (
        <p className="hp-small hp-muted m-0">Your score history builds up week by week as HelloMaal records your score.</p>
      ) : (
        <ul className="hp-history list-none m-0 p-0" aria-label="HelloMaal Score by week">
          {points.map((p) => {
            const v = Math.max(0, Math.min(100, Math.round(Number(p.value) || 0)));
            const label = new Date(p.at).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
            return (
              <li key={p.at} className="hp-history-col">
                <span className="hp-history-bar" aria-hidden><i style={{ height: `${v}%` }} /></span>
                <span>{label}</span>
                <b aria-label={`${label}: ${v}`}>{v}</b>
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

function stepIcon(category: string) {
  const c = category.toLowerCase();
  if (c.includes("super") || c.includes("retire")) return Sprout;
  if (c.includes("invest")) return ChartPie;
  if (c.includes("protect") || c.includes("insur")) return Umbrella;
  if (c.includes("debt") || c.includes("hecs")) return HandCoins;
  if (c.includes("sav") || c.includes("cash") || c.includes("emergency")) return PiggyBank;
  if (c.includes("wealth")) return TrendingUp;
  return ListChecks;
}
const stepLabel = (c: string) => (c ? c.replace(/[_-]+/g, " ") : "Next step");

function NextStepsCard() {
  const [steps, setSteps] = useState<RecommendationAction[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Steps come from the Financial health rules; build them once if none exist yet.
    listRecommendationActions()
      .then((list) => (list.length ? list : refreshRecommendationActions()))
      .then(setSteps)
      .catch(() => setFailed(true));
  }, []);
  const open = useMemo(() => (steps ?? [])
    .filter((s) => s.status === "pending" || s.status === "in_progress")
    .sort((a, b) => Number(b.rank_score) - Number(a.rank_score)), [steps]);

  async function setStatus(id: string, status: RecommendationAction["status"]) {
    try {
      const updated = await updateRecommendationAction(id, status);
      setSteps((list) => (list ?? []).map((s) => (s.id === id ? { ...s, ...updated, status } : s)));
    } catch { /* leave the step as it was */ }
  }

  return (
    <HomeCard label="Next steps" labelId="hp-steps-label" actions={open.length ? <span className="hp-small hp-muted">Top {Math.min(3, open.length)} of {open.length}</span> : undefined}>
      {failed ? (
        <p className="hp-muted m-0">Your next steps couldn’t load right now.</p>
      ) : !steps ? (
        <div className="mh-skel" style={{ height: 240 }} />
      ) : open.length === 0 ? (
        <div className="hp-empty">
          <p>No steps right now. HelloMaal adds steps as it learns more about your money.</p>
          <Link to="/app/financial-health" className="hp-link">Go to Financial health <ChevronRight aria-hidden /></Link>
        </div>
      ) : (
        <>
          <ol className="hp-steps">
            {open.slice(0, 3).map((s, i) => {
              const Icon = stepIcon(s.category || "");
              return (
                <li key={s.id} className="hp-step">
                  <span className="hp-step-num" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
                  <div className="hp-step-card">
                    <div className="hp-step-head">
                      <Icon aria-hidden strokeWidth={1.75} />{stepLabel(s.category)}
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger asChild>
                          <button type="button" className="mh-dots" aria-label={`Options for ${s.title}`}><MoreVertical aria-hidden /></button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content align="end" sideOffset={6} className="mh mh-menu hp-menu">
                            <DropdownMenu.Item className="mh-menu-item" onSelect={() => void setStatus(s.id, "completed")}><Check aria-hidden /> Mark as done</DropdownMenu.Item>
                            <DropdownMenu.Item className="mh-menu-item" onSelect={() => void setStatus(s.id, "dismissed")}><X aria-hidden /> Dismiss</DropdownMenu.Item>
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    </div>
                    <div className="hp-step-body">
                      <h3>{s.title}</h3>
                      {s.description && <p>{s.description}</p>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          <Link to="/app/financial-health" search={{ view: "steps" }} className="hp-link" style={{ marginTop: 14, marginLeft: 30 }}>
            See all {open.length} {open.length === 1 ? "step" : "steps"} in Financial health <ChevronRight aria-hidden />
          </Link>
        </>
      )}
    </HomeCard>
  );
}

/** Home › Ask (Figma 112:1296): score, overview, history and the top next steps. */
export function AskTab({ score, scoreError, accounts, name }: {
  score: MaalScore | null;
  scoreError?: boolean;
  accounts: HomeAccount[];
  name: string;
}) {
  const profileComplete = score ? score.hasData && !score.rules.some((r) => r.status === "needs_data") : null;
  return (
    <PanelLayout className="hp-over" label="Overview and score history" panel={(
      <>
        <HistoryCard score={score} />
        <OverviewCard accountCount={accounts.length} name={name} profileComplete={profileComplete} />
      </>
    )}>
      <ScoreCard score={score} error={scoreError} />
      <NextStepsCard />
    </PanelLayout>
  );
}
