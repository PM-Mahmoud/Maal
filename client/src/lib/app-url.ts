// Clean addresses on app.hellomaal.com: /goals in the address bar, /app/goals
// inside the code. The server lists the sections in <meta
// name="hm-app-sections"> on the app host only (lib/app-urls.js); without it
// nothing is rewritten, so every other host keeps /app.
import type { LocationRewrite } from "@tanstack/react-router";

let cached: Set<string> | null = null;
function sections(): Set<string> {
  if (!cached) {
    const raw = document.querySelector('meta[name="hm-app-sections"]')?.getAttribute("content") ?? "";
    cached = new Set(raw.split(" ").filter(Boolean));
  }
  return cached;
}

const firstSegment = (path: string) => path.split("/")[1]?.toLowerCase() ?? "";

/** The internal path for an address-bar path: "/goals" → "/app/goals". */
export function internalPath(path: string): string {
  const known = sections();
  if (!known.size) return path;
  if (path === "/") return "/app";
  return known.has(firstSegment(path)) ? `/app${path}` : path;
}

/** The address-bar path for an internal path: "/app/goals" → "/goals". */
export function publicPath(path: string): string {
  const known = sections();
  if (!known.size) return path;
  if (path === "/app" || path === "/app/") return "/";
  if (!path.startsWith("/app/")) return path;
  const bare = path.slice(4);
  return known.has(firstSegment(bare)) ? bare : path;
}

/** The current page's internal path, for code that reads window.location. */
export const currentAppPath = () => internalPath(window.location.pathname);

export const appUrlRewrite: LocationRewrite = {
  input: ({ url }) => { url.pathname = internalPath(url.pathname); return url; },
  output: ({ url }) => { url.pathname = publicPath(url.pathname); return url; },
};
