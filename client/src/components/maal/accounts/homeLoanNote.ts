import { useEffect, useState } from "react";
import { loadAccounts } from "@/components/maal/home/useHomeData";
import { homeLoanNote } from "../../../../../shared/bank-connections.mjs";
import type { HomeAccount } from "../../../../../shared/home-accounts.mjs";

/**
 * The hint for the loan box in the Add and Edit forms, when the same home loan
 * may already count somewhere else. Pass null when the form isn't about a home
 * loan. Nothing shows if the accounts can't be read.
 */
export function useHomeLoanNote(kind: "property" | "debt" | null): string | undefined {
  const [accounts, setAccounts] = useState<HomeAccount[] | null>(null);
  const on = kind !== null;
  useEffect(() => {
    if (!on) return;
    let live = true;
    loadAccounts().then((a) => { if (live) setAccounts(a.accounts); }).catch(() => {});
    return () => { live = false; };
  }, [on]);
  return (kind && homeLoanNote(kind, accounts ?? [])) || undefined;
}
