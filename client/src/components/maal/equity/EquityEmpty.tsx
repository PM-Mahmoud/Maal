import { CalendarClock, ChartColumn, Calculator } from "lucide-react";
import { Example, ExampleFigure, ExampleRows, Intro } from "@/components/maal/app/Intro";
import { COST_STYLE, TAX_STYLE } from "./format";

const BENEFITS = [
  { icon: ChartColumn, title: "Track every grant", text: "Options, rights and shares from every employer, at the latest share price." },
  { icon: CalendarClock, title: "Know what’s yours and when", text: "What has vested, what vests next, and the rest of your schedule." },
  { icon: Calculator, title: "See the cost of exercising", text: "With an indicative tax figure under Australia’s employee share scheme rules." },
];

/** Both Equity tabs before a company is added. */
export function EquityEmpty({ onAdd }: { onAdd: () => void }) {
  return (
    <Intro id="eq-intro" title="Understand your equity" text="See what has vested, what comes next and what it’s worth."
      actions={<button type="button" className="it-btn" onClick={onAdd}>Add my equity</button>}
      note="Your details stay private to you. Estimates are educational, not tax advice."
      example={(
        <Example title="Exercising options">
          <ExampleFigure value="$27,872" note="total exercise cost" />
          <div className="eq-ex-split" aria-hidden><i style={{ ...COST_STYLE, flexGrow: 18000 }} /><i style={{ ...TAX_STYLE, flexGrow: 9872 }} /></div>
          <ExampleRows rows={[
            { label: "Cost of exercise", value: "$18,000" },
            { label: "Tax from exercise", value: "$9,872" },
            { label: "Vested", value: "$60,000" },
            { label: "Unvested", value: "$40,000" },
          ]} />
        </Example>
      )}
      benefits={BENEFITS} />
  );
}
