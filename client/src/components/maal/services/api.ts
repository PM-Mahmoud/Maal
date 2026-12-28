import { useCallback, useEffect, useState } from "react";
import { handleUnauthenticated } from "@/integrations/api";
import type { RawHolding } from "../../../../../shared/income-fund.mjs";

export type WaitlistKey = "tax" | "financial-planner" | "credit-score";
export type IncomeFundData = { holding: RawHolding | null; applyUrl: string | null; pdsUrl: string | null };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  if (r.status === 401) { handleUnauthenticated(); throw new Error("Your session has expired. Please sign in again."); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || "Something went wrong. Please try again.");
  return body as T;
}

export const getIncomeFund = () => call<IncomeFundData>("/api/v1/services/income-fund");

/** Waitlist state for one Coming soon service, kept on the server (works across devices). */
export function useWaitlist(key: WaitlistKey) {
  const [joined, setJoined] = useState<boolean | undefined>(undefined);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    call<{ joined: string[]; email: string | null }>("/api/v1/services/waitlist")
      .then((r) => { if (live) { setJoined(r.joined.includes(key)); setEmail(r.email); } })
      .catch(() => { if (live) setJoined(false); });
    return () => { live = false; };
  }, [key]);
  const join = useCallback(async () => {
    setBusy(true);
    try {
      const r = await call<{ email: string | null }>("/api/v1/services/waitlist", {
        method: "POST", body: JSON.stringify({ service: key, page: window.location.pathname }),
      });
      setJoined(true);
      if (r.email) setEmail(r.email);
    } finally { setBusy(false); }
  }, [key]);
  return { joined, email, busy, join };
}
