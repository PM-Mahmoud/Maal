import { createFileRoute } from "@tanstack/react-router";
import { ZakatPastYears } from "@/components/maal/zakat/ZakatPastYears";

// Services → Zakat → Past years: saved zakat by year, paid status, reminder.
export const Route = createFileRoute("/_authenticated/app/services/zakat_/past-years")({ component: ZakatPastYears });
