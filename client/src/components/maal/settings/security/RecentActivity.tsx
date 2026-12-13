// Settings → Security: the member's own recent security events (HEL-284).
// Rows come ready-worded from GET /api/v1/security/events.
import { useEffect, useState } from "react";
import { AlertTriangle, Download, KeyRound, Landmark, LogIn, LogOut, ShieldCheck } from "lucide-react";
import { SettingsCard } from "../risk/ui";
import { fetchSecurityEvents, type SecurityEvent } from "./api";
import "./two-factor.css";

const ICONS: Record<string, typeof LogIn> = {
  sign_in: LogIn, sign_out: LogOut, password_reset: KeyRound, data_export: Download,
  two_factor_enabled: ShieldCheck, two_factor_disabled: ShieldCheck,
  bank_connection_added: Landmark, bank_connection_removed: Landmark,
};

const WHEN = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : WHEN.format(d);
}

function describe(e: SecurityEvent) {
  return [when(e.at), e.device, e.network ? `network ${e.network}` : null].filter(Boolean).join(" · ");
}

export function RecentActivity() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetchSecurityEvents()
      .then((r) => { if (live) { setEvents(r.events); setDays(r.retentionDays); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  return (
    <div className="mst mst-page mst-activity">
      <SettingsCard kicker="Recent activity">
        <p className="mst-lede">
          Sign-ins and security changes on your account. If something here wasn't you, reset your password and turn on
          two-step sign-in.
        </p>
        {failed && <p className="mst-alert" role="alert">Couldn't load your recent activity right now.</p>}
        {!failed && events === null && <p className="mst-privacy-status">Loading…</p>}
        {events && events.length === 0 && <p className="mst-result">Nothing recorded yet. New sign-ins will appear here.</p>}
        {events && events.length > 0 && (
          <ul className="mst-methods mst-activity-list">
            {events.map((e) => {
              const failure = e.outcome === "failure";
              const Icon = failure ? AlertTriangle : ICONS[e.type] ?? ShieldCheck;
              return (
                <li key={e.id} className={`mst-method${failure ? " is-failure" : ""}`}>
                  <span className="mst-method-icon"><Icon aria-hidden /></span>
                  <div className="mst-method-text">
                    <strong>{e.label}{e.detail ? ` (${e.detail})` : ""}</strong>
                    <span>{describe(e)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {days !== null && <p className="mst-disclaimer">Activity is kept for {days} days. Maal stores a shortened network label, not your full IP address.</p>}
      </SettingsCard>
    </div>
  );
}
