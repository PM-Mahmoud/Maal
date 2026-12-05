// HECS-HELP tracker (HEL-209). Shown on the Liabilities page when the profile
// has a HECS-HELP balance. Education only: the user's own figures against the
// FY rules in shared/au-constants.json. The maths lives in the pure
// shared/hecs-tracker.mjs module.
import { useEffect, useMemo, useState } from "react";
import { fetchProfile } from "@/lib/profile";
import { getConstants, computeHecsRepayment } from "@/lib/au-constants";
import { computeHecsTracker, type HecsBand } from "../../../../../shared/hecs-tracker.mjs";

const ATO_LINKS = [
  { label: "Indexation rates", href: "https://www.ato.gov.au/tax-rates-and-codes/study-and-training-loan-indexation-rates" },
  { label: "Repayment thresholds and rates", href: "https://www.ato.gov.au/tax-rates-and-codes/study-and-training-loan-minimum-repayment-income-and-rates" },
  { label: "Repayment calculator", href: "https://www.ato.gov.au/calculators-and-tools/study-and-training-loan-repayment-calculator" },
];

function localIsoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function longDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
}

// Whole dollars: thresholds such as $67,000 must not round to "$67k".
const AUD = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const formatAUD = (n: number) => AUD.format(n);
const pct = (r: number) => `${(r * 100).toFixed(1).replace(/\.0$/, "")}%`;
const cents = (r: number) => `${Math.round(r * 100)}c`;

function bandText(band: HecsBand, r: { minThreshold: number; band1To: number; band1Rate: number; band2Rate: number; tenPercentAbove: number; topRate: number }) {
  switch (band) {
    case "below": return `Below the ${formatAUD(r.minThreshold)} repayment threshold, so no compulsory repayment.`;
    case "band1": return `${cents(r.band1Rate)} for each $1 over ${formatAUD(r.minThreshold)}.`;
    case "band2": return `${cents(r.band1Rate)} for each $1 from ${formatAUD(r.minThreshold)} to ${formatAUD(r.band1To)}, then ${cents(r.band2Rate)} for each $1 over ${formatAUD(r.band1To)}.`;
    case "tenPercent": return `Above ${formatAUD(r.tenPercentAbove)}, the repayment is ${pct(r.topRate)} of total repayment income.`;
  }
}

export function HecsTrackerCard() {
  const [profile, setProfile] = useState<{ hecs: number; income: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetchProfile().then((p) => {
      if (live && p) setProfile({ hecs: Number(p.hecs_balance) || 0, income: Number(p.annual_income) || 0 });
    });
    return () => { live = false; };
  }, []);

  const t = useMemo(() => {
    if (!profile || profile.hecs <= 0) return null;
    return computeHecsTracker({
      balance: profile.hecs,
      income: profile.income,
      asOf: localIsoDate(new Date()),
      getConstants,
      computeHecsRepayment,
    });
  }, [profile]);

  if (!t) return null;

  const stats = [
    {
      label: `Estimated indexation on ${longDate(t.indexation.date)}`,
      value: formatAUD(t.indexation.amount),
      amount: true,
      note: <>{pct(t.indexation.rate)} (the FY{t.fy} rate) on <span className="mh-amount">{formatAUD(t.balance)}</span>. Estimate only: the ATO indexes only debt unpaid for more than 11 months, at the lower of CPI and WPI.</>,
    },
    {
      label: `Compulsory repayment, FY${t.fy}`,
      value: formatAUD(t.repayment.amount),
      amount: true,
      note: <>At a repayment income of <span className="mh-amount">{formatAUD(t.repayment.income)}</span>. {bandText(t.repayment.band, t.repayment)}</>,
    },
    {
      label: "Estimated payoff",
      amount: false,
      value: t.payoff.fy ? `FY${t.payoff.fy}` : `Not within ${t.payoff.horizonYears} years`,
      note: t.payoff.fy
        ? `About ${t.payoff.years} ${t.payoff.years === 1 ? "year" : "years"} of compulsory repayments.`
        : "At this income, the compulsory repayment does not outpace indexation.",
    },
  ];

  return (
    <section className="mp-card" aria-labelledby="hecs-tracker-title">
      <p className="mp-label">HECS-HELP</p>
      <h2 id="hecs-tracker-title" className="mp-h2" style={{ marginTop: 6 }}>Your HECS-HELP balance</h2>
      <p className="mp-big mh-amount" style={{ marginTop: 8 }}>{formatAUD(t.balance)}</p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4" style={{ marginTop: 16 }}>
        {stats.map((s) => (
          <div key={s.label} style={{ borderTop: "1px solid var(--mh-line)", paddingTop: 12 }}>
            <p className="mp-small" style={{ margin: 0 }}>{s.label}</p>
            <p className={s.amount ? "mp-num mh-amount" : "mp-num"} style={{ margin: "4px 0 0", fontSize: 20, lineHeight: 1.3 }}>{s.value}</p>
            <p className="mp-small" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>{s.note}</p>
          </div>
        ))}
      </div>

      <p className="mp-small" style={{ marginTop: 16, lineHeight: 1.5 }}>
        Assumptions: income and the FY{t.fy} thresholds held flat, indexation at {pct(t.payoff.indexationRate)} each 1 June,
        and repayments credited at the end of each financial year. Your actual balance and repayments are on your ATO account.
      </p>

      <div className="mp-actions" style={{ marginTop: 12 }}>
        <span className="mp-small">ATO:</span>
        {ATO_LINKS.map((l) => (
          <a key={l.href} className="mp-link mp-small" href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
        ))}
      </div>
    </section>
  );
}
