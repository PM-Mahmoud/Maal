import { createFileRoute } from "@tanstack/react-router";
import { ComingSoonPage } from "@/components/maal/coming-soon/ComingSoonPage";

// Coming soon (HEL-196): Zakat sits under Services until it is ready to relaunch.
// The server-side zakat code is unchanged.
export const Route = createFileRoute("/_authenticated/app/services/zakat")({ component: Zakat });

function Zakat() {
  return <ComingSoonPage feature="zakat" />;
}
