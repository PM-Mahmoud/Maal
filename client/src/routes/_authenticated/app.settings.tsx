import { createFileRoute, Link, Outlet, useLocation } from "@tanstack/react-router";
import "@/components/maal/settings/settings-page.css";

// Settings, Stage 3 (Figma page 20, signed off 6 Dec): five tabs. The desktop
// top bar carries the "Settings" title; phones show it above the tabs.
export const Route = createFileRoute("/_authenticated/app/settings")({
  component: SettingsLayout,
});

export const SETTINGS_TABS = [
  { to: "/app/settings/profile", label: "Profile" },
  { to: "/app/settings/refer", label: "Refer friends" },
  { to: "/app/settings/security", label: "Security" },
  { to: "/app/settings/membership", label: "Membership" },
  { to: "/app/settings/financial-profile", label: "Financial profile" },
] as const;

function SettingsLayout() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, "");
  return (
    <div className="mh st mh-page">
      <h1 className="st-mtitle">Settings</h1>
      <nav className="st-tabs" aria-label="Settings sections">
        {SETTINGS_TABS.map((t) => {
          const active = path === t.to;
          return (
            <Link key={t.to} to={t.to} className="st-tab" data-active={active} aria-current={active ? "page" : undefined}>
              {t.label}
            </Link>
          );
        })}
      </nav>
      <div className="st-body">
        <Outlet />
      </div>
    </div>
  );
}
