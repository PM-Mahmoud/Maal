import { createFileRoute, Outlet } from "@tanstack/react-router";
import "@/components/maal/settings/settings-page.css";

// Settings, Stage 3 (Figma page 20, signed off 6 Dec): five tabs. The
// title and the tabs sit in the floating header (app/PageTop.tsx).
export const Route = createFileRoute("/_authenticated/app/settings")({
  component: SettingsLayout,
});

function SettingsLayout() {
  return (
    <div className="mh st mh-page">
      <h1 className="sr-only">Settings</h1>
      <div className="st-body">
        <Outlet />
      </div>
    </div>
  );
}
