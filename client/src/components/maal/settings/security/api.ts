// Data layer for Settings → Security (routes/account-security.js).
import { handleUnauthenticated } from "@/integrations/api";

export interface TwoFactorStatus {
  enabled: boolean;
  method: "email";
  email: string; // masked, e.g. "ma•••••@example.com"
  hasPassword: boolean;
  google: boolean; // Google is linked
  pending: "enable" | "disable" | null;
}

export class SecurityError extends Error {
  code: string | null;
  status: number;
  constructor(message: string, code: string | null, status: number) { super(message); this.code = code; this.status = status; }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/v1/security/2fa${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "include",
    headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401) handleUnauthenticated();
  let j: Record<string, unknown> = {};
  try { j = await r.json(); } catch { /* non-JSON (e.g. proxy error) */ }
  if (!r.ok) {
    const msg = typeof j.error === "string" ? j.error : r.status === 429 ? "Too many attempts. Please wait a few minutes." : "Something went wrong. Please try again.";
    throw new SecurityError(msg, typeof j.code === "string" ? j.code : null, r.status);
  }
  return j as T;
}

export async function fetchTwoFactor(): Promise<TwoFactorStatus> {
  const s = await call<TwoFactorStatus>("");
  if (!s || typeof s.enabled !== "boolean") throw new SecurityError("Could not load your security settings.", null, 500);
  return s;
}
export const startTwoFactor = (purpose: "enable" | "disable") => call<{ ok: true; sentTo: string; expiresInSeconds: number }>("/start", { purpose });
export const confirmTwoFactor = (code: string) => call<{ ok: true; enabled: boolean }>("/confirm", { code });
export const disableTwoFactorWithPassword = (password: string) => call<{ ok: true; enabled: false }>("/disable", { password });

// Recent security events (HEL-284). Worded on the server; newest first.
export interface SecurityEvent {
  id: string;
  type: string;
  label: string;
  detail: string | null;
  outcome: "success" | "failure";
  network: string | null;
  device: string | null;
  at: string;
}

export async function fetchSecurityEvents(): Promise<{ events: SecurityEvent[]; retentionDays: number }> {
  const r = await fetch("/api/v1/security/events", { credentials: "include", headers: { Accept: "application/json" } });
  if (r.status === 401) handleUnauthenticated();
  if (!r.ok) throw new SecurityError("Could not load your recent activity.", null, r.status);
  const j = await r.json();
  return { events: Array.isArray(j.events) ? j.events : [], retentionDays: Number(j.retentionDays) || 0 };
}

// iPhones signed in to the app (routes/app-sign-in-api.js). `enabled` is false
// while the app's log-in is switched off, and the card stays hidden.
export interface AppSignIn { id: string; name: string; signedInAt: string; lastUsedAt: string; current: boolean }

export async function fetchAppSignIns(): Promise<{ enabled: boolean; devices: AppSignIn[] }> {
  const r = await fetch("/api/v1/app-sign-ins", { credentials: "include", headers: { Accept: "application/json" } });
  if (r.status === 401) handleUnauthenticated();
  if (!r.ok) throw new SecurityError("Could not load your signed-in iPhones.", null, r.status);
  const j = await r.json();
  return { enabled: j.enabled === true, devices: Array.isArray(j.devices) ? j.devices : [] };
}

/** An iPhone that is already signed out counts as done. */
export async function signOutIphone(id: string): Promise<void> {
  const r = await fetch(`/api/v1/app-sign-ins/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include", headers: { Accept: "application/json" } });
  if (r.status === 401) handleUnauthenticated();
  if (!r.ok && r.status !== 404) throw new SecurityError("Couldn’t sign that iPhone out. Please try again.", null, r.status);
}
