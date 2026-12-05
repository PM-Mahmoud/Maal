import { createFileRoute } from "@tanstack/react-router";

import { useEffect, useMemo, useState } from "react";
import { fetchPortfolio, type Portfolio } from "@/lib/portfolio";
import { projectRetirement, ASFA_SINGLE_TARGET, ASFA_COUPLE_TARGET, RETIREMENT_AGE } from "@/lib/retirement";
import { formatAUD } from "@/lib/score";
import "@/components/maal/page/page.css";

export const Route = createFileRoute("/_authenticated/app/retirement")({
  component: RetirementPage,
});

function RetirementPage() {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [contrib, setContrib] = useState(11.5);
  const [ret, setRet] = useState(7);
  const [household, setHousehold] = useState<"single" | "couple">("single");

  useEffect(() => {
    fetchPortfolio().then(setPortfolio);
  }, []);

  const projection = useMemo(() => {
    if (!portfolio) return null;
    return projectRetirement({
      age: portfolio.age,
      superBalance: portfolio.superBalance,
      annualIncome: portfolio.income,
      contributionRatePct: contrib,
      expectedReturnPct: ret,
      target: household === "single" ? ASFA_SINGLE_TARGET : ASFA_COUPLE_TARGET,
      iterations: 400,
    });
  }, [portfolio, contrib, ret, household]);

  if (!portfolio || !projection) {
    return <div className="p-10 text-muted-foreground text-sm">Loading projection…</div>;
  }

  const yearsToRetire = RETIREMENT_AGE - portfolio.age;
  const prob = Math.round(projection.probOfHittingTarget * 100);
  const shortfall = projection.shortfallReal;
  const onTrack = shortfall >= 0;
  // ASFA target is in today's (real) dollars but the trajectories are nominal.
  // Inflate the target so the chart compares like-for-like. Mirrors the
  // projection's default inflationPct (2.5) — this page doesn't override it.
  const INFLATION_PCT = 2.5;
  const targetNominal = projection.targetReal * Math.pow(1 + INFLATION_PCT / 100, yearsToRetire);

  // Chart geometry
  const W = 720, H = 240, pad = 32;
  const all = [...projection.p90, targetNominal];
  const maxY = Math.max(...all) * 1.05;
  const xs = (i: number) => pad + (i / (projection.years.length - 1)) * (W - pad * 2);
  const ys = (v: number) => H - pad - (v / maxY) * (H - pad * 2);
  const band = projection.years
    .map((_, i) => `${i === 0 ? "M" : "L"}${xs(i)},${ys(projection.p90[i])}`)
    .concat(projection.years.map((_, i) => `L${xs(projection.years.length - 1 - i)},${ys(projection.p10[projection.years.length - 1 - i])}`))
    .join(" ") + " Z";
  const medianPath = projection.median.map((v, i) => `${i === 0 ? "M" : "L"}${xs(i)},${ys(v)}`).join(" ");
  const targetY = ys(targetNominal);

  return (
    <div className="mp"><div className="mp-body">
      <div>
        <h1 className="mh-greeting">Will your super get you there?</h1>
        <p className="mp-lede" style={{ marginTop: 6 }}>
          Monte Carlo projection of your super balance to age {RETIREMENT_AGE}, compared with the ASFA Comfortable target.
        </p>
      </div>

      <div className="mp-grid mp-grid--3">
        <Stat label="Years to retirement" value={`${yearsToRetire}`} />
        <Stat label={`ASFA ${household} target`} value={formatAUD(projection.targetReal)} />
        <Stat label="Probability of hitting target" value={`${prob}%`} tone={prob >= 70 ? "good" : prob >= 40 ? "default" : "bad"} />
      </div>

      <div className="mp-card mp-section">
        <div className="mp-goal-top" style={{ flexWrap: "wrap" }}>
          <h2 className="mp-label">Balance trajectory (nominal AUD)</h2>
          <p className="mp-small" style={{ margin: 0, fontWeight: 500, color: onTrack ? "var(--mh-good)" : "var(--mh-bad)" }}>
            {onTrack ? <>On track — surplus <span className="mh-amount">{formatAUD(shortfall)}</span> (today's $)</> : <>Shortfall <span className="mh-amount">{formatAUD(Math.abs(shortfall))}</span> (today's $)</>}
          </p>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Projected super balance range to retirement">
          <path d={band} fill="var(--mh-chart-fill)" />
          <path d={medianPath} stroke="var(--mh-chart)" strokeWidth={2} fill="none" />
          <line x1={pad} x2={W - pad} y1={targetY} y2={targetY} stroke="var(--mh-ink)" strokeDasharray="4 4" />
          <text x={W - pad} y={targetY - 6} textAnchor="end" fontSize="10" fill="var(--mh-ink)" fontWeight="500">ASFA target</text>
          <text x={pad} y={H - 8} fontSize="10" fill="var(--mh-faint)">Age {portfolio.age}</text>
          <text x={W - pad} y={H - 8} textAnchor="end" fontSize="10" fill="var(--mh-faint)">Age {RETIREMENT_AGE}</text>
        </svg>
      </div>

      <div className="mp-card mp-grid mp-grid--3" style={{ gap: 20 }}>
        <Slider label="Total contribution %" value={contrib} min={9.5} max={25} step={0.5} onChange={setContrib} suffix="%" />
        <Slider label="Expected return" value={ret} min={3} max={10} step={0.25} onChange={setRet} suffix="%" />
        <div className="mp-field">
          <span className="mp-field-label">Household</span>
          <div className="mp-seg" role="group" aria-label="Household">
            {(["single", "couple"] as const).map((h) => (
              <button key={h} type="button" onClick={() => setHousehold(h)} aria-pressed={household === h}>
                {h.charAt(0).toUpperCase() + h.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="mp-hint">
        You can compare scenarios here by adjusting the sliders. Saving scenarios is currently unavailable.
      </p>
    </div></div>
  );
}

function Stat({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "good" | "bad" }) {
  const color = tone === "good" ? "var(--mh-good)" : tone === "bad" ? "var(--mh-bad)" : undefined;
  return (
    <div className="mp-card mp-section" style={{ gap: 6 }}>
      <p className="mp-small" style={{ margin: 0 }}>{label}</p>
      <p className="mp-big" style={{ color }}>{value}</p>
    </div>
  );
}

function Slider({
  label, value, min, max, step, onChange, suffix,
}: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void; suffix?: string }) {
  return (
    <div className="mp-field">
      <div className="mp-usage-line" style={{ marginBottom: 0 }}>
        <span className="mp-field-label">{label}</span>
        <span className="mp-small mp-num">{value}{suffix}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mp-range"
      />
    </div>
  );
}
