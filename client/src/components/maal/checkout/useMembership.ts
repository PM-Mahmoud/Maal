// One GET /api/v1/usage per page load, shared by the app-wide paywall, Home's
// trial banner and the Join pop-up (they all need the same trial state).
import { useEffect, useState } from "react";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { getMembership } from "@/components/maal/settings/api";

let pending: Promise<Usage | null> | null = null;

export function loadUsageOnce(): Promise<Usage | null> {
  if (!pending) pending = getUsage().catch(() => null);
  return pending;
}

/** undefined while loading, null if it couldn't load. */
export function useMembership(): Usage | null | undefined {
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadUsageOnce().then((u) => { if (live) setUsage(u); });
    return () => { live = false; };
  }, []);
  return usage;
}

/** What to say once someone unpaid is locked out: a past member's membership
 *  ended, not their trial. Neutral until Stripe has answered, or if it can't. */
export function useEndedLabel(locked: boolean): string {
  const [label, setLabel] = useState("Your access has ended");
  useEffect(() => {
    if (!locked) return;
    let live = true;
    getMembership()
      .then((m) => { if (live) setLabel(m.endedOn ? "Your membership has ended" : "Your free trial has ended"); })
      .catch(() => {});
    return () => { live = false; };
  }, [locked]);
  return label;
}

/** "9 days" / "1 day". */
export const dayCount = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
