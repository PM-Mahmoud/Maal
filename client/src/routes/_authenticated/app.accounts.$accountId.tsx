import { createFileRoute } from "@tanstack/react-router";
import { AccountDetailPage } from "@/components/maal/accounts/AccountDetailPage";

// Accounts › one account (Figma 152:888). $accountId is "<kind>-<id>",
// e.g. cash-12 (shared/account-detail.mjs parseAccountParam).
export const Route = createFileRoute("/_authenticated/app/accounts/$accountId")({
  component: AccountRoute,
});

function AccountRoute() {
  const { accountId } = Route.useParams();
  return <AccountDetailPage key={accountId} param={accountId} />;
}
