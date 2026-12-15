// Notification preferences (Settings › Notifications, Figma page 33).
// Server: GET/POST/PUT /api/v1/notification-prefs (routes/extensibility.js,
// keys and defaults in lib/notification-prefs.js).
export type NotificationPrefs = {
  email_enabled: boolean;
  daily_digest: boolean;
  renewal_reminder: boolean;
};

const DEFAULTS: NotificationPrefs = { email_enabled: true, daily_digest: false, renewal_reminder: false };

function read(j: unknown): NotificationPrefs {
  const o = (j && typeof j === "object" ? j : {}) as Partial<Record<keyof NotificationPrefs, unknown>>;
  return {
    email_enabled: typeof o.email_enabled === "boolean" ? o.email_enabled : DEFAULTS.email_enabled,
    daily_digest: o.daily_digest === true,
    renewal_reminder: o.renewal_reminder === true,
  };
}

export async function getNotificationPrefs(): Promise<NotificationPrefs> {
  const r = await fetch("/api/v1/notification-prefs", { credentials: "include" });
  if (!r.ok) throw new Error("Could not load your notification settings.");
  return read(await r.json());
}

export async function setNotificationPref(key: keyof NotificationPrefs | "radar_email", value: boolean): Promise<boolean> {
  const r = await fetch("/api/v1/notification-prefs", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, value }),
  });
  return r.ok;
}

/** Save several at once (the drawer's Save button). Returns the saved state. */
export async function saveNotificationPrefs(prefs: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
  const r = await fetch("/api/v1/notification-prefs", {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefs }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && typeof j.error === "string" && j.error) || "Couldn’t save your notification settings. Please try again.");
  return read(j);
}
