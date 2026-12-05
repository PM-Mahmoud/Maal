/**
 * Print in light. Before printing, a dark theme is switched to light and
 * restored afterwards, so Cmd+P from any page gives dark-on-white output.
 */
export function installPrintTheme(): void {
  if (typeof window === "undefined") return;
  let restore: { dataTheme: string | null } | null = null;
  const root = document.documentElement;

  window.addEventListener("beforeprint", () => {
    if (restore || !root.classList.contains("dark")) return;
    restore = { dataTheme: root.getAttribute("data-theme") };
    root.classList.remove("dark");
    root.setAttribute("data-theme", "light");
  });

  window.addEventListener("afterprint", () => {
    if (!restore) return;
    root.classList.add("dark");
    if (restore.dataTheme === null) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", restore.dataTheme);
    restore = null;
  });
}
