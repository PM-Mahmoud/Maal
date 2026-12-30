import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Example, ExampleFigure, ExampleLine, ExampleRows, Intro } from "@/components/maal/app/Intro";
import { HowThisWorks } from "./HowThisWorks";

/** /app/forecast before the first scenario. */
export function EmptyState() {
  const [howOpen, setHowOpen] = useState(false);
  return (
    <div className="fc-body">
      <Intro id="fc-intro" title="Forecast your financial future" text="See where your money is heading."
        actions={(
          <>
            <Link to="/app/forecast/new" className="it-btn">Start forecasting</Link>
            <button type="button" className="it-btn it-btn--quiet" onClick={() => setHowOpen(true)}>How this works</button>
          </>
        )}
        example={(
          <Example title="Net worth">
            <ExampleFigure value="$1,240,000" note="median at 92" />
            <ExampleLine points={[8, 12, 15, 21, 26, 33, 41, 47, 52, 55, 54, 50, 46, 41]} axis={["Today", "Age 67", "Age 92"]} />
            <ExampleRows rows={[{ label: "Chance of success", value: "86%" }]} />
          </Example>
        )} />
      <HowThisWorks open={howOpen} onOpenChange={setHowOpen} />
    </div>
  );
}
