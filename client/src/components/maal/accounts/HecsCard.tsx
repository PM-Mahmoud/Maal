// HECS-HELP tracker (HEL-209). Shown on a study loan's account page
// (Accounts › account detail; it lived on the old Debts page). Education only:
// the member's own balance and income against the FY rules in
// shared/au-constants.json. The maths lives in shared/hecs-tracker.mjs.
import { useEffect, useMemo, useState } from "react";
import { fetchProfile } from "@/lib/profile";
import { getConstants, computeHecsRepayment, standardDeduction } from "@/lib/au-constants";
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

export function HecsCard({ balance }: { balance: number }) {
  const [profile, setProfile] = useState<{ hecs: number; income: number } | null>(null);

  useEffect(() => {
    let live = true;
    fetchProfile().then((p) => {
      // Repayments go by taxable income, so the standard deduction comes off first, as on Home.
      const income = Number(p?.annual_income) || 0;
      if (live) setProfile({ hecs: balance, income: income - standardDeduction(income) });
    });
    return () => { live = false; };
  }, [balance]);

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
    <section className="mh-card ac-card" aria-labelledby="ac-hecs-title">
      <div className="ac-card-head">
        <h2 id="ac-hecs-title" className="ac-eyebrow">HECS-HELP estimate</h2>
      </div>
      <div className="ac-card-body">
        <div className="ac-hecs-grid">
          {stats.map((s) => (
            <div key={s.label} className="ac-hecs-stat">
              <p className="ac-muted">{s.label}</p>
              <p className={s.amount ? "ac-hecs-num mh-amount" : "ac-hecs-num"}>{s.value}</p>
              <p className="ac-muted">{s.note}</p>
            </div>
          ))}
        </div>
        <p className="ac-muted" style={{ marginTop: 16 }}>
          Assumptions: income and the FY{t.fy} thresholds held flat, indexation at {pct(t.payoff.indexationRate)} each 1 June,
          and repayments credited at the end of each financial year. Your actual balance and repayments are on your ATO account.
        </p>
        <p className="ac-muted ac-links">
          <span>ATO:</span>
          {ATO_LINKS.map((l) => (
            <a key={l.href} className="ac-link" href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
          ))}
        </p>
      </div>
    </section>
  );
}
