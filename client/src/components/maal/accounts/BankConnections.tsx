import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Copy, Unplug } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { aud, updatedLabel } from "@/components/maal/home/format";
import { dismissCard, useCardDismissed } from "@/components/maal/home/prefs";
import { ConfirmDialog } from "@/components/maal/settings/ui";
import { resolveInstitution } from "@/lib/institutions";
import { connectionNotice, possibleDuplicates, sharingDate } from "../../../../../shared/bank-connections.mjs";
import { parseAccountParam, accountParam } from "../../../../../shared/account-detail.mjs";
import type { HomeAccount } from "../../../../../shared/home-accounts.mjs";
import { ACCOUNTS_CHANGED_EVENT, setPreference } from "./api";
import { disconnectBanks, goToBank, type BankFeeds } from "./bankFeeds";

const bankKey = (name: string | null) => resolveInstitution(name)?.slug ?? (name || "").trim().toLowerCase();
const changed = () => window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));

/** Above the accounts: sharing that has ended or is about to, and accounts that may count twice. */
export function BankNotices({ feeds, accounts }: { feeds: BankFeeds | null; accounts: HomeAccount[] }) {
  const notice = connectionNotice(feeds?.connection ?? null);
  const duplicates = feeds?.connection ? possibleDuplicates(accounts, bankKey) : [];
  return (
    <>
      {notice && (
        <section className="mh-card ac-notice" aria-label={notice.title}>
          <span className="ac-tile" aria-hidden>{notice.kind === "ending" ? <CalendarClock /> : <Unplug />}</span>
          <span className="ac-option-text"><strong>{notice.title}</strong><span>{notice.text}</span></span>
          {feeds?.available && feeds.provider && (
            <span className="ac-notice-actions">
              <button type="button" className="ac-btn" onClick={() => goToBank(feeds.provider as string)}>{notice.action}</button>
            </span>
          )}
        </section>
      )}
      {duplicates.map(({ manual, connected }) => <DuplicateNotice key={manual.id} manual={manual} connected={connected} />)}
    </>
  );
}

function DuplicateNotice({ manual, connected }: { manual: HomeAccount; connected: HomeAccount[] }) {
  const key = `duplicate.${manual.id}`;
  const dismissed = useCardDismissed(key);
  const [busy, setBusy] = useState(false);
  if (dismissed) return null;
  const hide = async () => {
    setBusy(true);
    try {
      const row = parseAccountParam(accountParam(manual.id));
      if (!row) throw new Error("We couldn’t update this account.");
      await setPreference(row.table, row.rowId, { include_in_net_worth: false });
      changed();
      toast.success(`${manual.name} no longer counts in your net worth`, { description: "It’s under Hidden from net worth if you want it back." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t update this account.");
      setBusy(false);
    }
  };
  return (
    <section className="mh-card ac-notice" aria-label={`${manual.name} may count twice`}>
      <span className="ac-tile" aria-hidden><Copy /></span>
      <span className="ac-option-text">
        <strong>Is {manual.name} counted twice?</strong>
        <span>
          You added it by hand with <span className="mh-amount">{aud(Math.abs(manual.balance))}</span>, and {manual.institution} now shares {connected.length === 1
            ? <>{connected[0].name} with <span className="mh-amount">{aud(Math.abs(connected[0].balance))}</span></>
            : `${connected.length} accounts`}.
        </span>
      </span>
      <span className="ac-notice-actions">
        <button type="button" className="ac-btn ac-btn--secondary" onClick={() => dismissCard(key)}>No, keep both</button>
        <button type="button" className="ac-btn" disabled={busy} onClick={() => void hide()}>{busy ? "Hiding…" : "Yes, hide mine"}</button>
      </span>
    </section>
  );
}

const STATE_TEXT = { importing: "Bringing in your latest accounts", delayed: "The last update didn’t work. We’ll try again.", reconnect: "Sharing has ended" } as const;

/** Beside the accounts: which banks are connected, until when, and how to add or stop. */
export function BankConnectionsCard({ feeds }: { feeds: BankFeeds | null }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const connection = feeds?.connection;
  if (!feeds || !connection || !feeds.provider) return null;
  const provider = feeds.provider;
  const names = connection.banks.map((b) => b.name);
  const disconnect = async () => {
    setBusy(true);
    try {
      await disconnectBanks(provider);
      setConfirm(false);
      changed();
      toast.success("Disconnected", { description: "We’ve deleted the accounts and transactions your bank shared." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t disconnect your bank. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <HomeCard label="Connected banks" labelId="ac-banks-label">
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
        {connection.state === "connected" ? (connection.updated_at ? updatedLabel(connection.updated_at) : "Up to date") : STATE_TEXT[connection.state]}
      </p>
      <div className="ac-bank-actions">
        {feeds.available && <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => goToBank(provider)}>Connect another bank</button>}
        <button type="button" className="ac-btn ac-btn--danger ac-btn--block" onClick={() => setConfirm(true)}>Disconnect</button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={names.length > 1 ? "Disconnect all your banks?" : `Disconnect ${names[0] || "your bank"}?`}
        description={`HelloMaal stops collecting from ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "your bank"}, and deletes the accounts and transactions shared so far, with any categories and notes you added to them. Your past net worth totals stay. You can’t undo this.`}
        actions={<>
          <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="st-btn st-btn--danger-solid" disabled={busy} onClick={() => void disconnect()}>{busy ? "Disconnecting…" : "Disconnect"}</button>
        </>} />
    </HomeCard>
  );
}
