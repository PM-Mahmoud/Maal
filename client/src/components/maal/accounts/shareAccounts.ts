import { useCallback, useEffect, useState } from "react";
import { accountGuard } from "@/lib/account";
import { ACCOUNTS_CHANGED_EVENT } from "./api";

// Share trading accounts through SnapTrade (routes/share-accounts.js).
// `available` is false for everyone who can't connect one yet.

/** `featured`: listed first, because Australians use it. `caution`: its terms forbid sharing the login it needs. */
export type Broker = { id: string; name: string; featured: boolean; caution: boolean };
export type ConnectedBroker = { id: string | null; name: string; accounts: number; stopped: boolean };
export type SharesConnection = { state: "importing" | "connected" | "delayed"; updated_at: string | null; brokers: ConnectedBroker[]; left_out: number; other_accounts: number };
/** A holding added by hand with the same ticker as a connected one. */
export type SharesDuplicate = { id: string; name: string; symbol: string; value: number; broker: string };
export type ShareAccounts = { available: boolean; brokers: Broker[]; connection: SharesConnection | null; duplicates: SharesDuplicate[] };

/** How the trip to the broker ended (?shares= on the way back). */
export type SharesOutcome = "connected" | "cancelled" | "unavailable" | "limit" | "error";
const OUTCOMES: readonly string[] = ["connected", "cancelled", "unavailable", "limit"];
export function readSharesOutcome(value: string | null): SharesOutcome | null {
  if (!value) return null;
  return OUTCOMES.includes(value) ? (value as SharesOutcome) : "error";
}

export async function getShareAccounts(): Promise<ShareAccounts> {
  const r = await fetch("/api/v1/share-accounts", { credentials: "include" });
  if (!r.ok) throw new Error("We couldn’t load your share accounts.");
  return r.json() as Promise<ShareAccounts>;
}

/** Null until loaded, and when it can't be: the screens then act as if no broker can be connected. */
export function useShareAccounts(active = true) {
  const [shares, setShares] = useState<ShareAccounts | null>(null);
  const load = useCallback(() => getShareAccounts().then(setShares).catch(() => {}), []);
  useEffect(() => {
    if (!active) return;
    void load();
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(ACCOUNTS_CHANGED_EVENT, load);
  }, [active, load]);
  return shares;
}

/** Leaves the app for SnapTrade's page, where the member signs in to their broker. Mends a connection that has stopped. `understood`: they have read the warning a caution broker needs. */
export function goToBroker(broker: string, understood = false) {
  const query = new URLSearchParams({ broker, ...(understood ? { understood: "1" } : {}) });
  // A page address can't carry the header that names this tab's member (lib/account-switch.js).
  const member = accountGuard.member();
  if (member) query.set("hm_member", member);
  window.location.assign(`/share-accounts/connect?${query}`);
}

export async function disconnectShares() {
  const r = await fetch("/api/v1/share-accounts/disconnect", { method: "POST", credentials: "include" });
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new Error(j?.error || "We couldn’t disconnect your share accounts. Please try again.");
  }
}
