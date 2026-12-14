import { Link } from "@tanstack/react-router";
import { TopBarActions } from "@/components/maal/app/TopBar";

function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

/** Greeting, Overview / Net worth tabs and the shell top bar actions. */
export function HomeHeader({ name }: { name: string }) {
  // display_name, or the email local part ("sam.lee") as a fallback.
  const first = name ? name.trim().split(/[\s._-]+/)[0] : "";
  const display = first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
  return (
    <header>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <h1 className="mh-greeting">{greeting()}{display ? `, ${display}` : ""}</h1>
        {/* Same actions as the shell top bar (Figma 93:207); phones use the mobile top bar. */}
        <div className="hidden md:flex"><TopBarActions /></div>
      </div>
      <nav className="mh-tabs" aria-label="Home views">
        <Link to="/app" className="mh-tab" data-active="true" aria-current="page">Overview</Link>
        <Link to="/app/assets" search={{ add: undefined }} className="mh-tab">Net worth</Link>
      </nav>
    </header>
  );
}
