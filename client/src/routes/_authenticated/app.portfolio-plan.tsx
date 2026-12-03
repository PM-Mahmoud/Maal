import "@/components/maal/page/page.css";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { fetchProfile } from "@/lib/profile";
import { buildPlan, type PlanInput } from "@/lib/portfolio-plan";

export const Route = createFileRoute("/_authenticated/app/portfolio-plan")({ component: PortfolioPlanPage });

const DEFAULT_INPUT: PlanInput = { age: 35, risk: "balanced" };

// The onboarding wizard persists risk as "conservative" | "balanced" | "growth" |
// "high_growth" (see app.onboarding.tsx), while PlanInput uses the hyphenated
// "high-growth". Only an explicit known value maps through — anything unknown or
// invalid normalizes to "balanced", so a bad stored value can never fall through
// to buildPlan's else branch (the riskiest high-growth allocation).
function normalizeRisk(v: unknown): PlanInput["risk"] {
  if (v === "conservative" || v === "balanced" || v === "growth" || v === "high-growth") return v;
  if (v === "high_growth") return "high-growth";
  return "balanced";
}

// /api/v1/profile returns a server-derived numeric age (from age_band). Guard
// against missing/implausible values before feeding the glide path.
function normalizeAge(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 120 ? Math.round(n) : DEFAULT_INPUT.age;
}

function PortfolioPlanPage() {
  const [input, setInput] = useState<PlanInput>(DEFAULT_INPUT);
  // Set once the user touches age/risk — a late-resolving profile load must not
  // clobber their edits.
  const dirty = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const prof = await fetchProfile();
        // Apply the profile only while the inputs are still pristine; on any
        // failure (or a missing profile) keep the default state.
        if (!prof || dirty.current) return;
        setInput({ age: normalizeAge(prof.age), risk: normalizeRisk(prof.risk) });
      } catch {
        /* profile load failed — defaults already in place */
      }
    })();
  }, []);

  const plan = buildPlan({
    age: Number.isFinite(input.age) ? input.age : DEFAULT_INPUT.age,
    risk: normalizeRisk(input.risk),
  });

  return (
    <div className="mp"><div className="mp-body">
      <h1 className="mh-greeting">A starting allocation</h1>

      <div className="mp-form-grid" style={{ maxWidth: 720 }}>
        <label className="mp-field">
          <span className="mp-field-label">Age</span>
          <input type="number" value={input.age} onChange={(e) => { dirty.current = true; setInput({ ...input, age: Number(e.target.value) }); }}
            className="mp-input mp-num" />
        </label>
        <label className="mp-field">
          <span className="mp-field-label">Risk</span>
          <select value={input.risk} onChange={(e) => { dirty.current = true; setInput({ ...input, risk: normalizeRisk(e.target.value) }); }}
            className="mp-input">
            <option value="conservative">Conservative</option>
            <option value="balanced">Balanced</option>
            <option value="growth">Growth</option>
            <option value="high-growth">High Growth</option>
          </select>
        </label>
      </div>

      <div className="mp-card mp-card--flush" style={{ overflowX: "auto" }}>
        <table className="mp-table">
          <thead>
            <tr>
              <th scope="col">Asset class</th>
              <th scope="col">Allocation</th>
              <th scope="col">Suggested ETF</th>
              <th scope="col">Ticker</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((a) => (
              <tr key={a.class}>
                <td className="mp-ap-strong">{a.class}</td>
                <td className="mp-num">{a.pct}%</td>
                <td>{a.etf}</td>
                <td className="mp-num">{a.ticker}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div></div>
  );
}