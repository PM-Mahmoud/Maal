// "How this works": one panel for how the forecast is worked out, its
// assumptions and the common questions. Opens from under the chart, from the
// chart's menu and from the page before the first forecast.
import { ArrowUpRight } from "lucide-react";
import type { Projection } from "./api";
import { FcDialog } from "./ui";

const FAQS = [
  { q: "A guide to the forecast", a: "The forecast starts from your linked and manual accounts, then steps forward one year at a time: income after tax, your spending, super contributions, investment growth, your events and, from age 67, any Age Pension you'd qualify for. Change anything with Add events or customise." },
  { q: "How market scenarios work", a: "Markets don't return the same amount every year. The success % runs your plan through 500 market scenarios with different yearly returns and counts how often your savings last to your planning age and meet any net worth target. The line on the chart assumes steady growth every year, so the median can be different." },
  { q: "Is the forecast AI-generated?", a: "No. Every number comes from HelloMaal's forecast calculator using published Australian rules. HelloMaal built it; speaking with a financial planner is coming soon. HelloMaal AI can explain your forecast using the calculator's numbers." },
  { q: "What assumptions does it use?", a: "By default, long-run returns of 3% for cash, 7% for investments and super and 4.5% for property, 2.5% inflation, current income tax (including the $1,000 standard deduction from 2026-27), Medicare, HECS-HELP, super and Age Pension rules (including the Work Bonus), and stamp duty from current state rates. Once you retire, at least the age-based minimum is drawn from super each year, and only up to the transfer balance cap moves into the tax-free retirement phase." },
];

const p = (n: number | undefined) => `${Math.round((n ?? 0) * 1000) / 10}%`;

/** The figures come from the member's own projection, so there are none before the first forecast. */
function methodOf(projection?: Projection) {
  if (!projection) return [];
  const r = projection.assumptions.nominalReturns;
  const runs = projection.assumptions.monteCarloRuns ?? projection.success?.runs ?? 500;
  return [
    { h: `Cash · ${p(r.cash)} a year`, t: "Bank and savings balances earn this before inflation. Spare cash flow each year adds to cash, then to investments once you hold six months of expenses." },
    { h: `Investments · ${p(r.investments)} a year`, t: "A long-run return for a diversified mix of shares and other assets, before inflation and treated as after tax. Tax on your own investments could make your actual result lower. You can change it in Customise data. Real markets go up and down, which the success % tests, and higher growth usually comes with more ups and downs." },
    { h: "Super", t: `Your employer pays the Super Guarantee (${p(projection.assumptions.sgRate)}) plus any salary sacrifice or personal deductible contributions, taxed at 15% in the fund and capped at the ${projection.fy} concessional cap. Super grows like investments and opens once you retire after your preservation age (${projection.assumptions.preservationAge}).` },
    { h: `Property · ${p(r.property)} a year`, t: "Homes grow at this rate before inflation. Planned purchases include stamp duty estimated from current state rates, and selling costs come off sale proceeds." },
    { h: "Retirement", t: "From your retirement age you spend the lifestyle you choose. Spending comes from cash and investments first, then super. In pension phase we draw at least the legal minimum each year." },
    { h: "Age Pension", t: `From age ${projection.assumptions.agePensionAge} we apply the Services Australia assets and income tests, including deeming, every year. Your home isn't counted in the assets test. With a partner we use couple Age Pension rates, couple retirement standards and family thresholds for the Medicare levy surcharge.` },
    { h: "Liabilities", t: "Your debts are repaid at the rate and minimum in Accounts, or a typical one if you haven't set them. Those repayments are part of your expenses until each debt is cleared. HECS-HELP is indexed each June and repaid through the tax system from your income. Loans you add with a home purchase show their full interest cost." },
    { h: "Success %", t: `We run your plan through ${runs} market scenarios with different yearly returns. Success is the share of scenarios where your savings last to your planning age and meet any net worth target.` },
  ];
}

export function HowThisWorks({ open, onOpenChange, projection }: { open: boolean; onOpenChange: (o: boolean) => void; projection?: Projection }) {
  const method = methodOf(projection);
  return (
    <FcDialog open={open} onOpenChange={onOpenChange} label="How this works" size="side">
      {projection && <p className="fc-lead">Every figure is in {projection.realDollars ? "today's dollars" : "future dollars"}, using {p(projection.assumptions.inflation)} inflation and the {projection.fy} tax, super and Age Pension rules.</p>}
      <div className="fc-how">
        {FAQS.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
        {method.length > 0 && <h3>Assumptions</h3>}
        {method.map((s) => <details key={s.h}><summary>{s.h}</summary><p>{s.t}</p></details>)}
      </div>
      <div className="fc-method-foot">
        <span>Built on Australian rules</span>
        <a href="/security" target="_blank" rel="noopener noreferrer">How HelloMaal uses data and AI<ArrowUpRight aria-hidden className="fc-ext" /></a>
      </div>
    </FcDialog>
  );
}
