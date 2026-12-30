import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, HeartPulse } from "lucide-react";
import { listRecommendationActions, refreshRecommendationActions, type RecommendationAction } from "@/lib/recommendation-actions.functions";
import { openSteps } from "../health/api";
import { maskMoney } from "../health/ui";
import { HomeCard } from "./HomeCard";
import { usePrivacy } from "./prefs";

/** Simple view's Home: the first of the steps on Financial health. */
export function NextStepCard() {
  const privacy = usePrivacy();
  const [steps, setSteps] = useState<RecommendationAction[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    // Build the steps once if there are none yet, as Home's Ask tab does.
    listRecommendationActions()
      .then((list) => (list.length ? list : refreshRecommendationActions()))
      .then((list) => { if (live) setSteps(list); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const step = steps ? openSteps(steps)[0] : undefined;
  return (
    <HomeCard label="Next step" icon={HeartPulse} labelId="hp-next-label"
      fold={{ id: "home-next", short: "Next step", open: true }}>
      {failed ? <p className="hp-small hp-muted m-0">Couldn’t load right now.</p>
        : !steps ? <div className="mh-skel" style={{ height: 40 }} />
        : step ? (
          <Link to="/app/financial-health" search={{ step: step.id }} className="hp-list-row hp-next">
            {privacy ? maskMoney(step.title) : step.title}<ChevronRight aria-hidden />
          </Link>
        ) : <p className="hp-small hp-muted m-0">You’re all caught up.</p>}
    </HomeCard>
  );
}
