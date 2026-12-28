import { Link } from "@tanstack/react-router";
import { HeaderDock } from "@/components/maal/app/PageTop";
import { TabRow } from "@/components/maal/nav/SectionTabs";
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

/** Greeting, then the floating header with the Overview / Accounts / Ask tabs. */
export function HomeHeader({ name, tab }: { name: string; tab: HomeTab }) {
  // display_name, or the email local part ("sam.lee") as a fallback.
  const first = name ? name.trim().split(/[\s._-]+/)[0] : "";
  const display = first ? first.charAt(0).toUpperCase() + first.slice(1) : "";
  return (
    <>
      <h1 className="mh-greeting">{greeting()}{display ? `, ${display}` : ""}</h1>
      <HeaderDock tabs={
        <TabRow label="Home views" activeKey={tab}>
          {TABS.map((t) => (
            <Link key={t.id} to="/app" search={t.id === "overview" ? {} : { tab: t.id }} activeOptions={{ exact: true }} className="mn-tab"
              data-active={tab === t.id} aria-current={tab === t.id ? "page" : undefined}>
              {t.label}
            </Link>
          ))}
        </TabRow>
      } />
    </>
  );
}
