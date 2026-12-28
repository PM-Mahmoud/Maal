import { Receipt, Umbrella } from "lucide-react";
import { AskSparkButton, HomeCard } from "./HomeCard";
import { aud } from "./format";
import type { HomeEstimates } from "./useHomeData";

const monthsFormat = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 1 });

/**
 * Cash runway and Tax impact (Figma 109:31): side by side when there's room,
 * stacked otherwise. The tax figure is HelloMaal's indicative estimate of tax
 * for the year (income tax, Medicare levy and any HELP repayment), not a
 * refund: HelloMaal doesn't know what has been withheld.
 */
export function HomeInsights({ estimates, loading, error }: {
  estimates: HomeEstimates | null;
  loading: boolean;
  error?: boolean;
}) {
  const runway = estimates?.cashRunwayMonths;
  const tax = estimates?.taxImpact;
  const fy = tax?.fiscalYear ? tax.fiscalYear.replace("-", "–") : "";

  return (
    <div className="hp-pair">
      <div className="hp-pair-in">
        <HomeCard label="Cash runway" icon={Umbrella} to="/app/forecast" labelId="hp-runway-label"
          actions={<AskSparkButton label="Ask HelloMaal about your cash runway" question="How long would my cash last if my income stopped, and how could I stretch it?" />}>
          {error ? (
            <p className="hp-muted m-0">Cash runway couldn’t load.</p>
          ) : loading ? (
            <div className="mh-skel" style={{ height: 48 }} aria-label="Loading cash runway" />
          ) : runway == null ? (
            <p className="hp-muted hp-small m-0">Needs a cash balance and some spending</p>
          ) : (
            <>
              <p className="hp-num-l mh-amount">{monthsFormat.format(runway)} {runway === 1 ? "month" : "months"}</p>
              <p className="hp-small hp-muted" style={{ margin: "6px 0 0" }}>At your usual spending</p>
            </>
          )}
        </HomeCard>
        <HomeCard label="Tax estimate" icon={Receipt} labelId="hp-tax-label"
          actions={<AskSparkButton label="Ask HelloMaal about your tax" question="Explain my estimated tax for this financial year and what affects it." />}>
          {error ? (
            <p className="hp-muted m-0">Tax impact couldn’t load.</p>
          ) : loading ? (
            <div className="mh-skel" style={{ height: 48 }} aria-label="Loading tax impact" />
          ) : tax?.total == null ? (
            <p className="hp-muted hp-small m-0">Needs your annual income</p>
          ) : (
            <>
              <p className="hp-num-l"><span className="mh-amount">{aud(tax.total)}</span></p>
              <p className="hp-small hp-muted" style={{ margin: "6px 0 0" }}>{fy}, with Medicare levy and any HELP repayment</p>
              {tax.standardDeduction ? (
                <p className="hp-small hp-muted" style={{ margin: "6px 0 0" }}>
                  Assumes the {aud(tax.standardDeduction)} standard deduction and only work income
                </p>
              ) : null}
            </>
          )}
        </HomeCard>
      </div>
    </div>
  );
}
