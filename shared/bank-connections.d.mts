import type { HomeAccount } from "./home-accounts.mjs";

export type ConnectionNotice = { kind: "ended" | "ending"; title: string; text: string; action: string; /** The bank to renew. */ bank?: string };
export function nameList(names: string[]): string;
export function sharingDate(iso: string | null | undefined): string;
export function connectionNotice(
  connection: {
    state: string; updated_at: string | null;
    banks: { name: string; expires_at: string | null }[];
    ended: { name: string; ended_at: string }[];
  } | null,
  now?: Date,
): ConnectionNotice | null;
export function possibleDuplicates(
  accounts: HomeAccount[], bankKey: (name: string | null) => string,
): { manual: HomeAccount; connected: HomeAccount[] }[];
export function homeLoansTwice(accounts: HomeAccount[]): { debt: HomeAccount; properties: HomeAccount[] }[];
export function homeLoanNote(kind: "property" | "debt", accounts: HomeAccount[]): string | null;
