import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { loginHref, supabase } from "@/integrations/api";
import { loadUsageOnce } from "@/components/maal/checkout/useMembership";
import { AppShell } from "@/components/maal/app/AppShell";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Asked alongside sign-in and awaited below, so a page behind the paywall
    // is locked from its first paint instead of showing and then locking.
    const membership = loadUsageOnce();
    const { data } = await supabase.auth.getUser();
    // /login is server-rendered (EJS), not a client route — use href.
    if (!data.user) throw redirect({ href: loginHref(location.pathname + location.searchStr) });
    await membership;
    return { user: data.user };
  },
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});
