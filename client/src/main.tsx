import "@fontsource-variable/geist";
import "./globals.css";
import "./theme-dark.css";
import "./print.css";
import { initTheme } from "./lib/theme";
import { installPrintTheme } from "./lib/print-theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";
import { routeTree } from "./routeTree.gen";

initTheme();
installPrintTheme();

const queryClient = new QueryClient();

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
});
router.subscribe("onResolved", () => initTheme());

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
);
