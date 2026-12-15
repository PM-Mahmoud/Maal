import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { OPEN_NOTIFICATIONS_EVENT } from "@/components/maal/app/SettingsMenu";

// Notifications is a drawer now (gear → Notifications, Figma page 33
// 491:1840). Old links open the drawer over Settings.
export const Route = createFileRoute("/_authenticated/app/settings/notifications")({
  component: OpenNotifications,
});

function OpenNotifications() {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({ to: "/app/settings/profile", replace: true }).then(() => {
      window.dispatchEvent(new CustomEvent(OPEN_NOTIFICATIONS_EVENT, { detail: { tab: "inbox" } }));
    });
  }, [navigate]);
  return null;
}
