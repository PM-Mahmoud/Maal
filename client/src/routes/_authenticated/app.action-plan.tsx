import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CheckCircle2, RefreshCw, Target } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { listRecommendationActions, measureRecommendationOutcome, refreshRecommendationActions, updateRecommendationAction, type RecommendationAction } from "@/lib/recommendation-actions.functions";

export const Route = createFileRoute("/_authenticated/app/action-plan")({ component: ActionPlanPage });

function ActionPlanPage() {
  const [actions, setActions] = useState<RecommendationAction[]>([]);
  const [loading, setLoading] = useState(true);
  async function load(refresh = false) {
    setLoading(true);
    try { setActions(await (refresh ? refreshRecommendationActions() : listRecommendationActions())); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not load actions"); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  async function transition(action: RecommendationAction, status: RecommendationAction["status"]) {
    try { await updateRecommendationAction(action.id, status); await load(); toast.success(status === "completed" ? "Action completed and outcome measured" : "Action updated"); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not update action"); }
  }
  async function checkIn(action: RecommendationAction) {
    try { await measureRecommendationOutcome(action.id); await load(); toast.success("Outcome check-in recorded"); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not measure outcome"); }
  }
  const scores: [string, keyof RecommendationAction][] = [["Impact", "impact_score"], ["Urgency", "urgency_score"], ["Confidence", "confidence_score"], ["Effort", "effort_score"]];
  return <div className="mp">
    <PageHeader
      title="Action plan"
      actions={actions.length > 0 && <button type="button" className="mh-btn-outline mp-btn-sm" onClick={() => load(true)} disabled={loading}><RefreshCw aria-hidden />Refresh from my score</button>}
    />
    <div className="mp-body">
      <p className="mp-lede">Actions ranked by expected impact, urgency, evidence confidence and effort. Complete an action to capture its measured financial-health outcome.</p>
      {loading && !actions.length ? <p className="mp-small" aria-busy="true">Loading your action plan…</p> : !actions.length ? <div className="mp-card mp-empty">
        <span className="mp-empty-icon"><Target aria-hidden /></span>
        <h2 className="mp-h2">No ranked actions yet</h2>
        <p className="mp-text">Refresh from your HelloMaal Score to create an evidence-based plan.</p>
        <button type="button" className="mh-btn-ink" onClick={() => load(true)} disabled={loading}>Refresh from my score</button>
      </div> : <ol className="mp-list mp-ap-list">{actions.map((action, index) => <li key={action.id} className="mp-card mp-ap">
        <div className="mp-ap-top">
          <div className="mp-ap-title">
            <span className="mp-ap-rank" aria-label={`Rank ${index + 1}`}>{index + 1}</span>
            <div className="min-w-0">
              <div className="mp-ap-heading"><h2 className="mp-h3">{action.title}</h2><Status status={action.status} /></div>
              <p className="mp-text mp-ap-desc">{action.description}</p>
            </div>
          </div>
          <p className="mp-ap-score"><span className="mp-big">{Number(action.rank_score)}</span><span className="mp-small">ranking score</span></p>
        </div>
        <dl className="mp-ap-scores">{scores.map(([label, key]) => <div key={label}><dt>{label}</dt><dd className="mp-num">{String(action[key])}/5</dd></div>)}</dl>
        <details className="mp-details"><summary>Why this rank?</summary><p className="mp-small mp-ap-formula">{action.ranking.formula}</p>{action.target && <p className="mp-small">Baseline: {action.baseline.value ?? "unavailable"} {action.baseline.unit} · Target {action.target.operator} {action.target.value} {action.target.unit}</p>}</details>
        <div className="mp-actions">
          {action.status === "pending" && <button type="button" className="mh-btn-ink mp-btn-sm" onClick={() => transition(action, "in_progress")}>Start action</button>}
          {["pending", "in_progress"].includes(action.status) && <button type="button" className="mh-btn-outline mp-btn-sm" onClick={() => transition(action, "completed")}><CheckCircle2 aria-hidden />Complete</button>}
          {action.status === "in_progress" && <button type="button" className="mp-link" onClick={() => transition(action, "pending")}>Pause</button>}
          {action.status !== "completed" && action.status !== "dismissed" && <button type="button" className="mp-link mp-link--muted" onClick={() => transition(action, "dismissed")}>Dismiss</button>}
          {action.status === "dismissed" && <button type="button" className="mh-btn-outline mp-btn-sm" onClick={() => transition(action, "pending")}>Restore</button>}
          {action.status === "completed" && <button type="button" className="mh-btn-outline mp-btn-sm" onClick={() => checkIn(action)}>Measure again</button>}
        </div>
        {action.outcomes.length > 0 && <div className="mp-ap-outcomes"><h3 className="mp-label">Measured outcomes</h3>{action.outcomes.map(outcome => <p key={outcome.id} className="mp-small mp-num"><span className="mp-ap-strong">{Number(outcome.value)} {outcome.unit}</span>{outcome.delta != null && <span data-tone={Number(outcome.delta) >= 0 ? "good" : "bad"}> · {Number(outcome.delta) >= 0 ? "+" : ""}{Number(outcome.delta)} improvement</span>}<span data-tone={outcome.target_met ? "good" : undefined}> · {outcome.target_met ? "Target met" : "Target not yet met"}</span><span> · {new Date(outcome.measured_at).toLocaleDateString("en-AU")}</span></p>)}</div>}
      </li>)}</ol>}
    </div>
  </div>;
}
function Status({ status }: { status: RecommendationAction["status"] }) { return <span className={`mp-badge${status === "completed" ? " mp-badge--good" : status === "in_progress" ? "" : " mp-badge--quiet"}`}>{status.replace("_", " ").replace(/^./, (c) => c.toUpperCase())}</span>; }
