import { createFileRoute } from "@tanstack/react-router";
import { BundleDetail } from "@/components/maal/services/brokerage/BundleDetail";

// Brokerage › bundle detail (HEL-158) at /app/services/brokerage/bundles/$slug.
// `brokerage_` opts out of nesting under /app/services/brokerage, so the
// detail page stands on its own instead of rendering inside the tabs page.
export const Route = createFileRoute("/_authenticated/app/services/brokerage_/bundles/$slug")({
  component: BundleRoute,
});

function BundleRoute() {
  const { slug } = Route.useParams();
  return <BundleDetail slug={slug} />;
}
