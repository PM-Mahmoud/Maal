import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Copy, Unplug, Landmark } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { aud, updatedLabel } from "@/components/maal/home/format";
import { dismissCard, useCardDismissed } from "@/components/maal/home/prefs";
import { ConfirmDialog } from "@/components/maal/settings/ui";
import { resolveInstitution } from "@/lib/institutions";
import { connectionNotice, homeLoansTwice, nameList, possibleDuplicates, sharingDate } from "../../../../../shared/bank-connections.mjs";
import { parseAccountParam, accountParam } from "../../../../../shared/account-detail.mjs";
import type { HomeAccount } from "../../../../../shared/home-accounts.mjs";
import { ACCOUNTS_CHANGED_EVENT, setPreference, updateAccountRow } from "./api";
import { disconnectBanks, goToBank, type BankFeeds } from "./bankFeeds";

const bankKey = (name: string | null) => resolveInstitution(name)?.slug ?? (name || "").trim().toLowerCase();
const changed = () => window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));

/** Above net worth: sharing that has ended or is about to, because the figures below depend on it. */
export function BankNotice({ feeds }: { feeds: BankFeeds | null }) {
  const notice = connectionNotice(feeds?.connection ?? null);
  if (!notice) return null;
  return (
    <section className="mh-card ac-notice" aria-label={notice.title}>
      <span className="ac-tile" aria-hidden>{notice.kind === "ending" ? <CalendarClock /> : <Unplug />}</span>
      <span className="ac-option-text"><strong>{notice.title}</strong><span>{notice.text}</span></span>
      {feeds?.available && feeds.provider && (
        <span className="ac-notice-actions">
          <button type="button" className="ac-btn" onClick={() => goToBank(feeds.provider as string, notice.bank)}>{notice.action}</button>
        </span>
      )}
    </section>
  );
}

/** Above the accounts: what may count twice, because the bank now shares it or because a home loan was typed in two places. */
export function DuplicateNotices({ feeds, accounts }: { feeds: BankFeeds | null; accounts: HomeAccount[] }) {
  return (
    <>
      {feeds?.connection && possibleDuplicates(accounts, bankKey).map((pair) => <DuplicateNotice key={pair.manual.id} {...pair} />)}
      {homeLoansTwice(accounts).map((pair) => <HomeLoanNotice key={pair.debt.id} {...pair} />)}
    </>
  );
}

/** A home loan added as its own debt and typed on a property. "Count it once" hides the debt; the property keeps its loan. */
function HomeLoanNotice({ debt, properties }: { debt: HomeAccount; properties: HomeAccount[] }) {
  const key = `homeloan.${debt.id}.${properties.map((p) => p.id).join(".")}`;
  const dismissed = useCardDismissed(key);
  const [busy, setBusy] = useState(false);
  if (dismissed) return null;
  const count = async (include: boolean) => {
    const row = parseAccountParam(accountParam(debt.id));
    if (!row) throw new Error("We couldn’t update this account.");
    await setPreference(row.table, row.rowId, { include_in_net_worth: include });
    changed();
  };
  const undo = () => void count(true).catch(() => toast.error("We couldn’t put it back. Turn on Show in net worth on the loan."));
  const fix = async () => {
    setBusy(true);
    try {
      await count(false);
      toast.success(`${debt.name} no longer counts in your net worth`, {
        description: "The loan on your property still does.", action: { label: "Undo", onClick: undo },
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t update this account.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mh-card ac-notice" aria-label={`${debt.name} may count twice`}>
      <span className="ac-tile" aria-hidden><Copy /></span>
      <span className="ac-option-text">
        <strong>Is your home loan counted twice?</strong>
        <span>
          {`${debt.name} (`}<span className="mh-amount">{aud(debt.categories.debts)}</span>{") is a debt, and "}
          {properties.map((p, i) => (
            <span key={p.id}>{i > 0 && (i === properties.length - 1 ? " and " : ", ")}{`${p.name} has a loan of `}<span className="mh-amount">{aud(p.categories.debts)}</span></span>
          ))}
          {". If it’s the same loan, count it once."}
        </span>
      </span>
      <span className="ac-notice-actions">
        <button type="button" className="ac-btn ac-btn--secondary" onClick={() => dismissCard(key)}>Keep both</button>
        <button type="button" className="ac-btn ac-btn--secondary" disabled={busy} onClick={() => void fix()}>{busy ? "Saving…" : "Count it once"}</button>
      </span>
    </section>
  );
}

function DuplicateNotice({ manual, connected }: { manual: HomeAccount; connected: HomeAccount[] }) {
  const key = `duplicate.${manual.id}`;
  const dismissed = useCardDismissed(key);
  const [busy, setBusy] = useState(false);
  if (dismissed) return null;
  // A home loan typed on a property: only the loan comes off, the home's value stays.
  const property = manual.kind === "property";
  const typed = property ? manual.categories.debts : Math.abs(manual.balance);
  const fix = async () => {
    setBusy(true);
    try {
      const row = parseAccountParam(accountParam(manual.id));
      if (!row) throw new Error("We couldn’t update this account.");
      const setLoan = (amount: number) => updateAccountRow(row.table, row.rowId, { mortgage_balance: amount });
      const undo = () => void setLoan(typed).then(changed, () => toast.error("We couldn’t put the loan back. Type it in on the property."));
      if (property) await setLoan(0);
      else await setPreference(row.table, row.rowId, { include_in_net_worth: false });
      changed();
      toast.success(property ? `The loan you typed on ${manual.name} is removed` : `${manual.name} no longer counts in your net worth`,
        property
          ? { description: "Your bank’s home loan still counts. If you disconnect the bank, type the loan in again.", action: { label: "Undo", onClick: undo } }
          : { description: "It’s under Hidden from net worth if you want it back." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t update this account.");
      setBusy(false);
    }
  };
  const bank = connected[0].institution || "Your bank";
  return (
    <section className="mh-card ac-notice" aria-label={`${manual.name} may count twice`}>
      <span className="ac-tile" aria-hidden><Copy /></span>
      <span className="ac-option-text">
        <strong>{property ? "Is your home loan counted twice?" : `Is ${manual.name} counted twice?`}</strong>
        <span>
          {property ? `${manual.name} has a loan you typed in, ` : `You added ${manual.name} by hand with `}<span className="mh-amount">{aud(typed)}</span>
          {`. ${bank} now shares ${nameList(connected.map((c) => c.name))}. If ${connected.length > 1 ? "one of them is" : "it’s"} the same ${property ? "loan" : "account"}, it counts twice.`}
        </span>
      </span>
      <span className="ac-notice-actions">
        <button type="button" className="ac-btn ac-btn--secondary" onClick={() => dismissCard(key)}>Keep both</button>
        <button type="button" className="ac-btn ac-btn--secondary" disabled={busy} onClick={() => void fix()}>
          {busy ? "Saving…" : property ? "Remove typed loan" : "Don’t count mine"}
        </button>
      </span>
    </section>
  );
}

const STATE_TEXT = { connected: "", importing: "Bringing in your latest accounts", delayed: "The last update didn’t work. We’ll try again.", reconnect: "" } as const;

/** Beside the accounts: which banks are connected, until when, and how to add or stop. */
export function BankConnectionsCard({ feeds }: { feeds: BankFeeds | null }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const connection = feeds?.connection;
  if (!feeds || !connection || !feeds.provider) return null;
  const provider = feeds.provider;
  const names = connection.banks.map((b) => b.name);
  const ended = connection.state === "reconnect";
  // One permission holder covers every bank, so disconnecting is all or nothing.
  const action = ended ? "Delete bank data" : names.length > 1 ? "Disconnect all banks" : "Disconnect";
  const disconnect = async () => {
    setBusy(true);
    try {
      await disconnectBanks(provider);
      setConfirm(false);
      changed();
      toast.success(ended ? "Bank data deleted" : "Disconnected", { description: "The accounts and transactions your bank shared are gone." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t disconnect your bank. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <HomeCard label="Connected banks" labelId="ac-banks-label" icon={Landmark}
      fold={{ id: "accounts.banks", short: "Banks", open: true }}>
      <ul className="ac-banks">
        {connection.banks.map((b) => (
          <li key={b.name}>
            <InstitutionLogo name={b.name} size={32} />
            <span className="ac-option-text">
              <span className="ac-option-title">{b.name}</span>
              <span className="ac-option-sub">
                {connection.state === "reconnect" ? "Sharing has ended" : b.expires_at ? `Shares until ${sharingDate(b.expires_at)}` : `${b.accounts} ${b.accounts === 1 ? "account" : "accounts"}`}
              </span>
            </span>
          </li>
        ))}
        {connection.ended.map((b) => (
          <li key={`ended-${b.name}`} className="ac-bank-ended">
            <InstitutionLogo name={b.name} size={32} />
            <span className="ac-option-text">
              <span className="ac-option-title">{b.name}</span>
              <span className="ac-option-sub">Stopped sharing on {sharingDate(b.ended_at)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="ac-foot" role="status">
        {STATE_TEXT[connection.state] || updatedLabel(connection.updated_at)}
      </p>
      <div className="ac-bank-actions">
        {feeds.available && <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => goToBank(provider)}>{ended ? "Reconnect" : "Connect another bank"}</button>}
        <button type="button" className="ac-btn ac-btn--danger ac-btn--block" onClick={() => setConfirm(true)}>{action}</button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={ended ? "Delete your bank data?" : names.length > 1 ? "Disconnect all your banks?" : `Disconnect ${names[0] || "your bank"}?`}
        description={`${ended ? "HelloMaal deletes" : `HelloMaal stops collecting from ${nameList(names) || "your bank"} and deletes`} the accounts, transactions, scheduled payments and direct debits shared so far, with any categories and notes you added to them. Your past net worth totals and the accounts you added by hand stay, and any you hid stay hidden. You can’t undo this.`}
        actions={<>
          <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="st-btn st-btn--danger-solid" disabled={busy} onClick={() => void disconnect()}>{busy ? (ended ? "Deleting…" : "Disconnecting…") : action}</button>
        </>} />
    </HomeCard>
  );
}
