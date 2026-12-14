// checkout/offer.ts — price, payment status and the Join pop-up snooze for the
// membership screens (Figma page 34 "Onboarding & checkout", 501:370).
// The numbers come from the server (GET /billing/offer → routes/billing.js
// offerSummary(), which reads lib/membership.js), so the copy can't drift from
// what Stripe charges. FALLBACK_OFFER is only used if that call fails and
// mirrors lib/membership.js (covered by test/subscribe-flow.test.js).

import { useEffect, useState } from "react";

export type Offer = {
  currency: "AUD";
  gstInclusive: boolean;
  firstYearCents: number;
  renewalCents: number;
  firstYear: string; // "$4.99"
  renewal: string; // "$49.99"
  firstYearGstCents: number;
  renewalGstCents: number;
  discountPercent: number; // 90
  trialDays: number; // 14
  termsUrl?: "/terms";
  /** False for someone re-joining after cancelling: they pay the yearly price. */
  firstYearApplies?: boolean;
};

export const FALLBACK_OFFER: Offer = {
  currency: "AUD",
  gstInclusive: true,
  firstYearCents: 499,
  renewalCents: 4999,
  firstYear: "$4.99",
  renewal: "$49.99",
  firstYearGstCents: 45,
  renewalGstCents: 454,
  discountPercent: 90,
  trialDays: 14,
};

/** Figma prints prices as "A$X.XX": Australian dollars, said once in the figure. */
export const aud = (price: string) => (price.startsWith("$") ? `A${price}` : price);

// Join pop-up snooze (per browser). "Maybe later" on the pop-up sets it, and
// so does "Not now" on /subscribe, so Home doesn't ask again straight away.
export const OFFER_SNOOZE_KEY = "maal_offer_snoozed_until";
export const OFFER_SNOOZE_DAYS = 3;

export function snoozeJoinOffer(days = OFFER_SNOOZE_DAYS): void {
  try { localStorage.setItem(OFFER_SNOOZE_KEY, String(Date.now() + days * 86400000)); } catch { /* ignore */ }
}

export function isJoinOfferSnoozed(): boolean {
  try { return Number(localStorage.getItem(OFFER_SNOOZE_KEY) || 0) > Date.now(); } catch { return false; }
}

export async function fetchOffer(): Promise<Offer> {
  try {
    const r = await fetch("/billing/offer", { credentials: "include" });
    if (!r.ok) return FALLBACK_OFFER;
    return { ...FALLBACK_OFFER, ...((await r.json()) as Partial<Offer>) };
  } catch {
    return FALLBACK_OFFER;
  }
}

export function useOffer(): Offer {
  const [offer, setOffer] = useState<Offer>(FALLBACK_OFFER);
  useEffect(() => { void fetchOffer().then(setOffer); }, []);
  return offer;
}

export type PaymentState = "active" | "pending" | "failed";
export type PaymentStatus = { state: PaymentState; paidToday: string | null };

// GET /billing/status — the Confirming screen polls this until the plan is
// active. Network errors count as "pending" so polling continues. paidToday is
// the amount Stripe charged on this Checkout session, when there is one.
export async function fetchPaymentStatus(sessionId?: string | null): Promise<PaymentStatus> {
  try {
    const q = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
    const r = await fetch(`/billing/status${q}`, { credentials: "include" });
    if (!r.ok) return { state: "pending", paidToday: null };
    const j = (await r.json()) as { state?: PaymentState; paidToday?: string | null };
    const state = j.state === "active" || j.state === "failed" ? j.state : "pending";
    return { state, paidToday: typeof j.paidToday === "string" ? j.paidToday : null };
  } catch {
    return { state: "pending", paidToday: null };
  }
}

export type PollPhase = "confirming" | "success" | "failed" | "timeout";

/** Polls GET /billing/status until the plan is active, fails, or `maxTries`
 *  runs out ("timeout": the webhook may still land, so "Check again" restarts). */
export function usePaymentPolling({ sessionId, enabled, intervalMs = 2000, maxTries = 20 }: {
  sessionId?: string | null;
  enabled: boolean;
  intervalMs?: number;
  maxTries?: number;
}) {
  const [phase, setPhase] = useState<PollPhase>("confirming");
  const [paidToday, setPaidToday] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    setPhase("confirming");
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const poll = async () => {
      tries += 1;
      const s = await fetchPaymentStatus(sessionId);
      if (cancelled) return;
      if (s.state === "active") { setPaidToday(s.paidToday); setPhase("success"); return; }
      if (s.state === "failed") { setPhase("failed"); return; }
      if (tries >= maxTries) { setPhase("timeout"); return; }
      timer = setTimeout(poll, intervalMs);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [enabled, sessionId, intervalMs, maxTries, attempt]);

  return { phase, paidToday, retry: () => setAttempt((a) => a + 1) };
}
