import { accountGuard } from "@/lib/account";
import { useCallback, useEffect, useState } from "react";
import { ACCOUNTS_CHANGED_EVENT } from "./api";

// Bank connections (routes/bank-feeds.js). `available` is false for everyone
// who can't connect a bank yet, and the screens then say "coming soon".

export type ConnectedBank = { name: string; accounts: number; expires_at: string | null };
export type BankConnection = {
  state: "importing" | "connected" | "delayed" | "reconnect";
  connected_at: string | null;
  updated_at: string | null;
  banks: ConnectedBank[];
  ended: { name: string; ended_at: string }[];
};
export type BankFeeds = { available: boolean; provider: string | null; connection: BankConnection | null };

/** How the trip to the bank ended (?bankfeed= on the way back). */
export type ConnectOutcome = "connected" | "cancelled" | "no_consent" | "error";
export function readOutcome(value: string | null): ConnectOutcome | null {
  if (!value) return null;
  return value === "connected" || value === "cancelled" || value === "no_consent" ? value : "error";
}

export async function getBankFeeds(): Promise<BankFeeds> {
  const r = await fetch("/api/v1/bank-feeds", { credentials: "include" });
  if (!r.ok) throw new Error("We couldn’t load your bank connections.");
  return r.json() as Promise<BankFeeds>;
}

/** Null until loaded, and when it can't be loaded: the screens then act as if no bank can be connected. */
export function useBankFeeds(active = true) {
  const [feeds, setFeeds] = useState<BankFeeds | null>(null);
  const load = useCallback(() => getBankFeeds().then(setFeeds).catch(() => {}), []);
  useEffect(() => {
    if (!active) return;
    void load();
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(ACCOUNTS_CHANGED_EVENT, load);
  }, [active, load]);
  return feeds;
}

/** Leaves the app for the provider's page, where the member picks a bank and approves sharing, or renews the one named. */
export function goToBank(provider: string, renew?: string) {
  const query = new URLSearchParams();
  if (renew) query.set("renew", renew);
  // A page address can't carry the header that names this tab's member (lib/account-switch.js).
  const member = accountGuard.member();
  if (member) query.set("hm_member", member);
  window.location.assign(`/bank-feeds/${encodeURIComponent(provider)}/connect?${query}`);
}

export async function disconnectBanks(provider: string) {
  const r = await fetch(`/api/v1/bank-feeds/${encodeURIComponent(provider)}/disconnect`, { method: "POST", credentials: "include" });
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new Error(j?.error || "We couldn’t disconnect your bank. Please try again.");
  }
}
