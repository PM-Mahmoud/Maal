import { Link } from "@tanstack/react-router";
import { TopBarActions } from "@/components/maal/app/TopBar";
import type { HomeTab } from "./HomeDashboard";

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

const TABS: { id: HomeTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "accounts", label: "Accounts" },
  { id: "ask", label: "Ask" },
];

/** Greeting, Overview / Accounts / Ask tabs and the shell top bar actions. */
export function HomeHeader({ name, tab }: { name: string; tab: HomeTab }) {
  // display_name, or the email local part ("sam.lee") as a fallback.
  const first = name ? name.trim().split(/[\s._-]+/)[0] : "";
  const display = first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
  return (
    <header>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="mh-greeting">{greeting()}{display ? `, ${display}` : ""}</h1>
        {/* Same actions as the shell top bar (Figma 93:207); phones use the mobile top bar. */}
        <div className="hp-topbar"><TopBarActions /></div>
      </div>
      <nav className="mh-tabs" aria-label="Home views">
        {TABS.map((t) => (
          <Link key={t.id} to="/app" search={t.id === "overview" ? {} : { tab: t.id }} className="mh-tab"
            data-active={tab === t.id ? "true" : undefined} aria-current={tab === t.id ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
