// checkout/offer.ts — price, payment status and the Join pop-up's timing for the
// membership screens (Figma page 34 "Onboarding & checkout", 501:370).
// The numbers come from the server (GET /billing/offer → routes/billing.js
// offerSummary(), which reads lib/membership.js), so the copy can't drift from
// what Stripe charges. FALLBACK_OFFER is only used if that call fails and
// mirrors lib/membership.js (covered by test/subscribe-flow.test.js).

import { useEffect, useState } from "react";
import type { Usage } from "@/lib/usage.functions";
import { joinOfferDue, joinOfferStage, type JoinOfferSeen } from "../../../../../shared/join-offer.mjs";

export type Interval = "month" | "year";

export type Offer = {
  currency: "AUD";
  gstInclusive: boolean;
  monthCents: number;
  yearCents: number;
  month: string; // "$14.99"
  year: string; // "$149.90"
  monthGstCents: number;
  yearGstCents: number;
  yearlySavingCents: number; // 2998: 12 monthly payments minus the yearly price
  yearlyFreeMonths: number; // 2
  defaultInterval: Interval;
  trialDays: number; // 14
  termsUrl?: "/terms";
};

export const FALLBACK_OFFER: Offer = {
  currency: "AUD",
  gstInclusive: true,
  monthCents: 1499,
  yearCents: 14990,
  month: "$14.99",
  year: "$149.90",
  monthGstCents: 136,
  yearGstCents: 1363,
  yearlySavingCents: 2998,
  yearlyFreeMonths: 2,
  defaultInterval: "year",
  trialDays: 14,
};

/** The price and its period for a billing interval, e.g. { amount: "A$14.99", per: "a month" }. */
export function priceFor(offer: Offer, interval: Interval) {
  return interval === "month"
    ? { amount: aud(offer.month), per: "a month", gstCents: offer.monthGstCents }
    : { amount: aud(offer.year), per: "a year", gstCents: offer.yearGstCents };
}

/** "A$14.99 a month, or A$149.90 a year (2 months free)." */
export function bothPrices(offer: Offer) {
  return `${aud(offer.month)} a month, or ${aud(offer.year)} a year (${offer.yearlyFreeMonths} months free)`;
}

/** Figma prints prices as "A$X.XX": Australian dollars, said once in the figure. */
export const aud = (price: string) => (price.startsWith("$") ? `A${price}` : price);

// The Join pop-up shows once with 3 days of the trial left and once more with 1
// (shared/join-offer.mjs). This browser remembers which of the two it has shown
// for this trial. "Not now" on /subscribe counts as shown.
const OFFER_SEEN_KEY = "maal.joinOffer.seen";
type Trial = Usage["trial"] | undefined;

export function markJoinOfferSeen(trial: Trial): void {
  const stage = trial?.active ? joinOfferStage(trial.daysLeft) : null;
  if (!trial || !stage) return;
  try { localStorage.setItem(OFFER_SEEN_KEY, JSON.stringify({ endsAt: trial.endsAt, stage })); } catch { /* ignore */ }
}

export function isJoinOfferDue(trial: Trial): boolean {
  let seen: JoinOfferSeen | null = null;
  try { seen = JSON.parse(localStorage.getItem(OFFER_SEEN_KEY) || "null") as JoinOfferSeen | null; } catch { /* ignore */ }
  return joinOfferDue(trial, seen);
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
