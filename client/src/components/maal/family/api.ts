// Sharing with a partner (HEL-406): typed calls. Server: services/collaboration.js.
import { call } from "../settings/api";

export type Kind = "cash" | "investment" | "property" | "debt" | "super" | "other";
export type Household = {
  id: string; role: "owner" | "member";
  members: { user_id: string; name: string | null; email: string; role: "owner" | "member" }[];
  /** Only the person who sent them gets these. */
  invites: { id: string; invitee_email: string }[];
  /** The first person's membership covers the other one: a free trial doesn't. */
  covers: boolean;
};
export type IncomingInvite = { id: string; invited_by_name: string | null };
/** One of the member's own accounts, and what the other person sees of it. */
export type OwnAccount = {
  table: string; id: string; kind: Kind; name: string; canShare: boolean;
  /** Left out of net worth, so nobody else sees it either. */
  hidden: boolean;
  level: "private" | "balance"; shareId: string | null; sameAs: string | null;
};
export type SharedAccount = {
  shareId: string; kind: Kind; name: string; institution: string | null; balance: number;
  people: { userId: string; name: string | null; you: boolean }[];
};
export type Wealth = { accounts: SharedAccount[]; totals: { assets: number; debts: number; netWorth: number } };

const BASE = "/api/v1/collaboration";
const home = (id: string) => `${BASE}/households/${id}`;

/** First name, or a word that fits in its place. */
export const firstNameOf = (name: string | null | undefined, fallback = "your partner") => (name || "").trim().split(/\s+/)[0] || fallback;

/** The household the member shares in (the one with someone else in it first), or null. */
export async function getHousehold(): Promise<Household | null> {
  const [first] = await call<{ id: string }[]>(`${BASE}/households`);
  return first ? call<Household>(home(String(first.id))) : null;
}
export const getIncoming = () => call<IncomingInvite[]>(`${BASE}/household-invites`);
export const getWealth = (id: string) => call<Wealth>(`${home(id)}/wealth`);
export const getOwnAccounts = async (id: string) => (await call<{ accounts: OwnAccount[] }>(`${home(id)}/shares`)).accounts;

/** Invites one address, starting the household the first time. `emailed` is false when no email went. */
export async function invite(household: Household | null, email: string): Promise<{ emailed: boolean }> {
  const id = household?.id ?? (await call<{ id: string }>(`${BASE}/households`, "POST", { name: "Family" })).id;
  return call(`${home(String(id))}/members`, "POST", { email });
}
export const withdraw = (id: string, inviteId: string) => call(`${home(id)}/invites/${inviteId}`, "DELETE");
export const answer = (inviteId: string, yes: boolean) => call(`${BASE}/household-invites/${inviteId}/${yes ? "accept" : "decline"}`, "POST", {});
export const leave = (id: string) => call(`${home(id)}/leave`, "POST", {});
export const remove = (id: string, userId: string) => call(`${home(id)}/members/${userId}`, "DELETE");
export const share = (id: string, a: Pick<OwnAccount, "table" | "id">, on: boolean, sameAs: string | null = null) =>
  call(`${home(id)}/shares/${a.table}/${a.id}`, "PUT", { level: on ? "balance" : "private", sameAs });
