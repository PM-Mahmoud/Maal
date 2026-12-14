// One GET /api/v1/usage per page load, shared by the app-wide paywall, Home's
// trial banner and the Join pop-up (they all need the same trial state).
import { useEffect, useState } from "react";
import { getUsage, type Usage } from "@/lib/usage.functions";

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

/** "9 days" / "1 day". */
export const dayCount = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
