import "./globals.css";
import "./theme-dark.css";
import "./glass.css";
import "./components/maal/app/tap-areas.css";
import "./print.css";
import { initTheme } from "./lib/theme";
import { installPrintTheme } from "./lib/print-theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";
import { routeTree } from "./routeTree.gen";
import { appUrlRewrite } from "./lib/app-url";
import { initMonitoring, reportError } from "./lib/monitoring";
import { accountGuard } from "./lib/account";

initMonitoring();
accountGuard.install();
initTheme();
installPrintTheme();

const queryClient = new QueryClient();

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  rewrite: appUrlRewrite,
});
router.subscribe("onResolved", () => initTheme());

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}

createRoot(document.getElementById("root")!, {
  // Errors React catches never reach window.onerror, so hand them to error
  // monitoring (a no-op unless it is on) and still log them as React would.
  onCaughtError: (error, info) => {
    console.error(error);
    reportError(error, info.componentStack);
  },
  onUncaughtError: (error, info) => {
    console.error(error);
    reportError(error, info.componentStack);
  },
}).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
);
