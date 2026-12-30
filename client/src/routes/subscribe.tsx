import { createFileRoute, redirect } from "@tanstack/react-router";
import { searchSchema as makeSearchSchema, optEnum, optString } from "@/lib/search-params";
import { loginHref, supabase } from "@/integrations/api";
import { CheckoutPage } from "@/components/maal/checkout/CheckoutPage";
import { markJoinOfferSeen } from "@/components/maal/checkout/offer";
import { useMembership } from "@/components/maal/checkout/useMembership";

// /subscribe — membership checkout (Figma page 34), and the page Stripe
// Checkout returns to (routes/billing.js, return_to=subscribe):
//   /subscribe                                   → plan + Continue to secure checkout
//   /subscribe?status=processing&session_id=…    → Confirming → Success / Still confirming
//   /subscribe?status=processing&demo=1          → dev/test demo (no Stripe key)
//   /subscribe?status=cancel | error&reason=…    → back on the plan with a note
//   from=onboarding|dashboard|billing            → where "Not now" goes back to

const searchSchema = makeSearchSchema({
  status: optEnum(["processing", "cancel", "error"]),
  session_id: optString(255),
  reason: optString(40),
  from: optEnum(["onboarding", "dashboard", "billing"]),
});

export const Route = createFileRoute("/subscribe")({
  ssr: false,
  validateSearch: searchSchema,
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ href: loginHref(location.pathname + location.searchStr) });
  },
  component: SubscribePage,
});

function SubscribePage() {
  const search = Route.useSearch();
  const usage = useMembership();

  // "Not now" counts as declining the offer: it counts as the pop-up shown, so
  // Home doesn't ask again straight away.
  const leave = () => {
    markJoinOfferSeen(usage?.trial);
    window.location.assign(search.from === "billing" ? "/app/settings/membership" : "/app");
  };

  return (
    <CheckoutPage
      status={search.status ?? null}
      sessionId={search.session_id ?? null}
      errorReason={search.reason ?? null}
      onLeave={leave}
      onDone={() => window.location.assign("/app")}
    />
  );
}
