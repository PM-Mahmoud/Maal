import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Sparkles, Clock } from "lucide-react";
import { PageHeader } from "@/components/maal/page/PageHeader";
import { searchSchema as makeSearchSchema, optEnum, optString } from "@/lib/search-params";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { Link } from "@tanstack/react-router";

const searchSchema = makeSearchSchema({
  billing: optEnum([
    "success", "cancel", "demo", "downgraded", "cancel_scheduled",
    "error", "error_config", "error_stripe",
  ]),
  plan: optString(),
});

export const Route = createFileRoute("/_authenticated/app/billing")({
  component: BillingPage,
  validateSearch: searchSchema,
});

const FEATURE_LABELS: Record<string, string> = {
  advisor_messages: "Ask HelloMaal messages",
  research_runs: "Research reports",
  active_radars: "Active radars",
  ai_files: "AI file exports",
};

const BANNERS: Record<string, { tone: "good" | "bad"; text: string }> = {
  success: { tone: "good", text: "Payment received. Welcome to HelloMaal, your membership is active." },
  demo: { tone: "good", text: "Plan updated (demo mode, no payment was taken)." },
  downgraded: { tone: "good", text: "Your membership has ended." },
  cancel_scheduled: { tone: "good", text: "Your subscription will end when the current billing period finishes. You keep full access until then." },
  cancel: { tone: "bad", text: "Checkout was cancelled, so your plan hasn't changed." },
  error: { tone: "bad", text: "Something went wrong with checkout. Your plan hasn't changed, please try again." },
  // Distinct codes so a misconfigured deploy doesn't look like a user error.
  error_config: { tone: "bad", text: "Payments aren't fully configured yet, so checkout couldn't start. Nothing was charged. Please contact support." },
  error_stripe: { tone: "bad", text: "Stripe couldn't start the checkout session. Nothing was charged, please try again shortly." },
};

function BillingPage() {
  const search = useSearch({ from: "/_authenticated/app/billing" });
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getUsage()
      .then((u) => { setUsage(u); })
      .catch(() => { /* fall through to the "couldn't load" state */ })
      .finally(() => { setLoading(false); });
  }, []);

  const plan = usage?.plan ?? "free";
  const banner = search.billing ? BANNERS[search.billing] : null;

  return (
    <div className="mp">
      <PageHeader title="Plan & usage" />
      <div className="mp-body mp-billing">
        <p className="mp-lede">Your membership and usage. Monthly usage resets on the 1st of each month.</p>

        {banner && <p className="mp-alert" data-tone={banner.tone} role="status">{banner.text}</p>}

        {/* Usage */}
        <section className="mp-section" aria-labelledby="billing-usage">
          <h2 id="billing-usage" className="mp-h2">Your usage</h2>
          <div className="mp-card">
            {loading ? (
              <p className="mp-small" aria-busy="true">Loading usage…</p>
            ) : !usage ? (
              <p className="mp-small">Couldn't load usage right now.</p>
            ) : (
              <>
                <ul className="mp-list mp-usage">
                  {Object.entries(usage.features).map(([key, f]) => {
                    const label = FEATURE_LABELS[key] ?? key;
                    const concurrent = key === "active_radars";
                    // limit === null: the number is deliberately not shown (member chat cap).
                    const hidden = f.limit === null;
                    const lim = f.limit ?? 0;
                    const pct = lim > 0 ? Math.min(100, Math.round((f.used / lim) * 100)) : 0;
                    const tone = hidden || lim === 0 ? "quiet" : pct >= 90 ? "bad" : undefined;
                    return (
                      <li key={key}>
                        <div className="mp-usage-line">
                          <span className="mp-usage-label">
                            {label}
                            {concurrent && <span className="mp-small"> (currently active)</span>}
                          </span>
                          <span className="mp-small mp-num">
                            {hidden ? `${f.used} this month` : lim > 0 ? `${f.used} / ${lim}` : "Paused"}
                          </span>
                        </div>
                        <div className="mp-progress" data-tone={tone}>
                          <span style={{ width: hidden ? "100%" : lim > 0 ? `${pct}%` : "100%" }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="mp-hint" style={{ marginTop: 16 }}>
                  Usage resets on {usage.resetsOn}. Active radars counts radars running right now; pause or delete one to free a slot.
                </p>
              </>
            )}
          </div>
        </section>

        {/* Membership */}
        <section className="mp-section" aria-labelledby="billing-membership">
          <h2 id="billing-membership" className="mp-h2">Membership</h2>
          {usage && <MembershipCard usage={usage} />}
        </section>

        {/* Referrals moved to Settings → Refer friends (Figma page 20). */}
        <section className="mp-section" aria-labelledby="billing-invite">
          <h2 id="billing-invite" className="mp-h2">Invite friends</h2>
          <p className="mp-text">Share your invite link and track your reward in <Link to="/app/settings/refer">Settings → Refer friends</Link>.</p>
        </section>
      </div>
    </div>
  );
}

const MEMBER_FEATURES = [
  "Access to AI chat with Ask HelloMaal",
  "Your HelloMaal Score, plan and net worth in one place",
  "Tax and super tools and retirement projections",
  "Profit-based investment options from our partners (coming soon, general information only)",
];

function MembershipCard({ usage }: { usage: Usage }) {
  const { basePlan, paid, trial, offer } = usage;
  const legacy = basePlan === "pro" || basePlan === "max";

  const status = paid
    ? legacy
      ? `You're on the ${basePlan === "pro" ? "Pro" : "Max"} plan. It's no longer sold, and you keep it for as long as you stay subscribed.`
      : `You're a HelloMaal member. Your membership renews at ${offer.renewal}/year.`
    : trial?.active
      ? `Free trial: ${trial.daysLeft} day${trial.daysLeft === 1 ? "" : "s"} left. Join any time to keep everything when it ends.`
      : "Your free trial has ended. Join to keep using HelloMaal.";

  return (
    <div className={`mp-card mp-section${paid ? " mp-card--strong" : ""}`}>
      <div className="mp-goal-top">
        <h3 className="mp-h3">HelloMaal Membership</h3>
        <span className={`mp-badge${paid ? " mp-badge--good" : trial?.active ? "" : " mp-badge--quiet"}`}>
          {paid ? "Active" : trial?.active ? (<><Clock aria-hidden /> Trial</>) : "Trial ended"}
        </span>
      </div>
      <p className="mp-text" style={{ color: "var(--mh-ink)" }}>{status}</p>

      {!paid && (
        <div>
          <p className="mp-big">
            {offer.firstYear}
            <span className="mp-small"> AUD for your first year</span>
          </p>
          <p className="mp-hint">Then {offer.renewal}/year, renewing automatically. Cancel anytime.</p>
        </div>
      )}

      <ul className="mp-list mp-features">
        {MEMBER_FEATURES.map((f) => (
          <li key={f}><Check aria-hidden /> {f}</li>
        ))}
      </ul>

      <div>
        {paid ? (
          <form method="post" action="/billing/downgrade">
            <button type="submit" className="mh-btn-outline">Cancel at period end</button>
          </form>
        ) : (
          <form method="post" action="/billing/checkout">
            <input type="hidden" name="plan" value="member" />
            <button type="submit" className="mh-btn-ink"><Sparkles aria-hidden /> Join for {offer.firstYear}</button>
          </form>
        )}
      </div>
      <p className="mp-hint">
        Billed yearly in AUD via Stripe. {paid ? "Cancelling keeps your access until the end of the year you've paid for." : `${offer.line}`}
      </p>
    </div>
  );
}
