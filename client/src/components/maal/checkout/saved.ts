import { listActiveGoals } from "@/components/maal/goals/api";
import { loadAccounts } from "@/components/maal/home/useHomeData";
import { getWhose } from "@/components/maal/home/prefs";
import { accountsFor, filteredTotals } from "../../../../../shared/home-accounts.mjs";

/** What a locked-out member has saved: net worth over the same people
 *  as Home ("Yours" or "Both"), and active goals.
 *  A part that didn't load is null, so it is left out rather than shown wrong. */
export async function loadSaved(): Promise<{ netWorth: number | null; goals: number | null }> {
  const [accounts, goals] = await Promise.all([
    loadAccounts().then((d) => (d.failed || !d.accounts.length ? null : filteredTotals(accountsFor(d.accounts, getWhose())).netWorth)).catch(() => null),
    listActiveGoals().then((g) => g.length).catch(() => null),
  ]);
  return { netWorth: accounts, goals };
}
