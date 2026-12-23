import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { documentTitleFor, pageTitleOverrideFor, subscribePageTitle } from "@/components/maal/nav/sections";

/** Names the browser tab after the page. Drawn before the page, so one that sets its own title (page not found) wins. */
export function TabTitle() {
  const { pathname } = useLocation();
  const override = useSyncExternalStore(subscribePageTitle, () => pageTitleOverrideFor(pathname), () => null);
  useEffect(() => { document.title = documentTitleFor(pathname, override); }, [pathname, override]);
  return null;
}
