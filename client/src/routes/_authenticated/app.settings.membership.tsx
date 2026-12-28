import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { MembershipTab, type BillingBanner } from "@/components/maal/settings/MembershipTab";

const BANNERS: BillingBanner[] = ["success", "already", "demo", "downgraded", "cancel_scheduled", "cancel", "error", "error_config", "error_stripe"];

// Settings → Membership (Figma page 33). ?billing= comes back from Stripe
// checkout and the billing routes (routes/billing.js) and shows one banner.
export const Route = createFileRoute("/_authenticated/app/settings/membership")({
  head: () => ({ meta: [{ title: "Membership · Settings · HelloMaal" }] }),
  validateSearch: (search: Record<string, unknown>): { billing?: BillingBanner } => ({
    billing: BANNERS.includes(search.billing as BillingBanner) ? (search.billing as BillingBanner) : undefined,
  }),
  component: MembershipPage,
});

function MembershipPage() {
  const { billing } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <MembershipTab
      banner={billing}
      onBannerShown={() => { void navigate({ to: "/app/settings/membership", search: {}, replace: true }); }}
    />
  );
}
