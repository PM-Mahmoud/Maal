import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { loginHref, supabase } from "@/integrations/api";
import { AppShell } from "@/components/maal/app/AppShell";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getUser();
    // /login is server-rendered (EJS), not a client route — use href.
    if (!data.user) throw redirect({ href: loginHref(location.pathname + location.searchStr) });
    return { user: data.user };
  },
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});
