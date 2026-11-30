import { createFileRoute } from "@tanstack/react-router";
import { TaxPage } from "@/components/maal/services/tax/TaxPage";

export const Route = createFileRoute("/_authenticated/app/services/tax")({ component: TaxPage });
