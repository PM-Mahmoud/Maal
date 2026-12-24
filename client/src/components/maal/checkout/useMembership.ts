// One GET /api/v1/usage per page load, shared by the app-wide paywall, Home's
// trial banner and the Join pop-up (they all need the same trial state).
import { useEffect, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { getMembership } from "@/components/maal/settings/api";

let pending: Promise<Usage | null> | null = null;
let loaded: Usage | null | undefined;

export function loadUsageOnce(): Promise<Usage | null> {
  if (!pending) pending = getUsage().catch(() => null).then((u) => (loaded = u));
  return pending;
}

/** undefined while loading, null if it couldn't load. The signed-in routes wait
 *  for loadUsageOnce before drawing, so app pages know from their first render. */
export function useMembership(): Usage | null | undefined {
  const [usage, setUsage] = useState<Usage | null | undefined>(loaded);
  useEffect(() => {
    let live = true;
    void loadUsageOnce().then((u) => { if (live) setUsage(u); });
    return () => { live = false; };
  }, []);
  return usage;
}

/** Is this page behind the paywall? Settings stays open after the trial:
 *  Membership, delete account, support. */
export function usePaywallLock(): boolean {
  const usage = useMembership();
  const { pathname } = useLocation();
  return !!usage?.paywalled && !pathname.startsWith("/app/settings");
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
