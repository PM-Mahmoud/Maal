import { createFileRoute } from "@tanstack/react-router";
import { ZakatPage } from "@/components/maal/zakat/ZakatPage";

// Services → Zakat calculator (Figma page "32 Calculators · Zakat", signed off
// 9 Dec 2026). Beta: the rules wait for a qualified scholar's review.
export const Route = createFileRoute("/_authenticated/app/services/zakat")({ component: ZakatPage });
