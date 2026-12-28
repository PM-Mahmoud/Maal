import { createFileRoute, redirect } from "@tanstack/react-router";

// Plan & usage now lives in Settings → Membership (Figma page 33). Old links
// and bookmarks (including ?billing= banners) land there.
const BANNERS = ["success", "already", "demo", "downgraded", "cancel_scheduled", "cancel", "error", "error_config", "error_stripe"] as const;
type Banner = (typeof BANNERS)[number];

export const Route = createFileRoute("/_authenticated/app/billing")({
  beforeLoad: ({ search }) => {
    const b = (search as Record<string, unknown>).billing;
    const billing = (BANNERS as readonly string[]).includes(b as string) ? (b as Banner) : undefined;
    throw redirect({ to: "/app/settings/membership", search: billing ? { billing } : {}, replace: true });
  },
});
