// Settings › Family (HEL-406): invite a partner, answer an invite, choose which
// accounts they see, and stop. Who sees what is always on this page.
import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { ApiError, getSettingsProfile } from "../settings/api";
import { Card, ConfirmDialog, LoadError, SelectField, TextField } from "../settings/ui";
import {
  answer, firstNameOf, getHousehold, getIncoming, getOwnAccounts, getWealth, invite, leave, remove, share, withdraw,
  type Household, type IncomingInvite, type OwnAccount, type Wealth,
} from "./api";
import { SharedRow } from "./SharedRow";
import "./family.css";

type Data = { household: Household | null; incoming: IncomingInvite[]; accounts: OwnAccount[]; wealth: Wealth | null; partnerEmail: string };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

async function load(): Promise<Data> {
  const [household, incoming] = await Promise.all([getHousehold(), getIncoming()]);
  if (household && household.members.length > 1) {
    const [accounts, wealth] = await Promise.all([getOwnAccounts(household.id), getWealth(household.id)]);
    return { household, incoming: [], accounts, wealth, partnerEmail: "" };
  }
  // Their email may already be in Profile: no need to type it twice.
  const partnerEmail = await getSettingsProfile().then((p) => p.partner?.email ?? "").catch(() => "");
  return { household, incoming, accounts: [], wealth: null, partnerEmail };
}

export function FamilyTab() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try { setData(await load()); } catch (e) { setError(messageOf(e)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <div className="st-skel" style={{ minHeight: 160 }} aria-busy="true" aria-label="Loading" />;

  const { household, incoming } = data;
  if (household && household.members.length > 1 && data.wealth) {
    return <Sharing household={household} accounts={data.accounts} wealth={data.wealth} reload={reload} />;
  }
  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      {incoming.map((i) => <Incoming key={i.id} invite={i} reload={reload} />)}
      {/* One thing to answer at a time: inviting comes back once theirs is answered. */}
      {(incoming.length === 0 || !!household?.invites.length) && <InviteCard household={household} suggested={data.partnerEmail} reload={reload} />}
    </div>
  );
}

function Incoming({ invite: i, reload }: { invite: IncomingInvite; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  async function reply(yes: boolean) {
    setBusy(true);
    try {
      await answer(i.id, yes);
      // Their membership may cover this person from now on, so the whole app reads it again.
      if (yes) window.location.reload();
      else await reload();
    } catch (e) { toast.error(messageOf(e)); setBusy(false); }
  }
  return (
    <Card label={`${firstNameOf(i.invited_by_name, "Someone")} invited you`} labelId={`fm-in-${i.id}`}>
      <p className="st-lede">You choose what to share. Nothing is shared until you do.</p>
      <div className="fm-actions">
        <button type="button" className="st-btn" disabled={busy} onClick={() => void reply(true)}>Accept</button>
        <button type="button" className="st-btn st-btn--secondary" disabled={busy} onClick={() => void reply(false)}>Decline</button>
      </div>
    </Card>
  );
}

function InviteCard({ household, suggested, reload }: { household: Household | null; suggested: string; reload: () => Promise<void> }) {
  const [email, setEmail] = useState(suggested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; join: boolean } | null>(null);
  const waiting = household?.invites[0];

  async function send(to: string) {
    setBusy(true); setError(null);
    try {
      const { emailed } = await invite(household, to);
      if (emailed) toast.success("Invite sent.");
      else toast("No email went this time. Ask them to sign up with that address, and the invite will be there.");
      await reload();
    } catch (e) {
      setError({ text: messageOf(e), join: e instanceof ApiError && e.code === "membership_needed" });
    } finally { setBusy(false); }
  }
  async function stop() {
    if (!household || !waiting) return;
    setBusy(true);
    try { await withdraw(household.id, waiting.id); await reload(); } catch (e) { toast.error(messageOf(e)); } finally { setBusy(false); }
  }

  const problem = error && (
    <p className="st-err" role="alert">{error.text} {error.join && <Link to="/app/settings/membership" className="fm-link">Open Membership</Link>}</p>
  );
  if (waiting) {
    return (
      <Card label="Invite sent" labelId="fm-invite">
        <p className="fm-waiting">{waiting.invitee_email}</p>
        <div className="fm-actions">
          <button type="button" className="st-btn st-btn--secondary" disabled={busy} onClick={() => void send(waiting.invitee_email)}>Send again</button>
          <button type="button" className="st-btn st-btn--secondary" disabled={busy} onClick={() => void stop()}>Withdraw</button>
        </div>
        {problem}
      </Card>
    );
  }
  return (
    <Card label="Share with your partner" labelId="fm-invite">
      <p className="st-lede">They have their own login. You each choose what the other sees.</p>
      <form className="fm-form" noValidate onSubmit={(e) => { e.preventDefault(); if (email.trim()) void send(email.trim()); }}>
        <TextField label="Their email" type="email" inputMode="email" autoComplete="off" value={email} onChange={(v) => { setEmail(v); setError(null); }} />
        <button type="submit" className="st-btn st-btn--lg" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Send invite"}</button>
      </form>
      {problem}
    </Card>
  );
}

function Sharing({ household, accounts, wealth, reload }: {
  household: Household; accounts: OwnAccount[]; wealth: Wealth; reload: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const runs = household.role === "owner";
  // Two people, and only the one who pays is the owner.
  const other = household.members.find((m) => m.role !== household.role) ?? household.members[1];
  const name = firstNameOf(other.name, "Your partner");
  const theirs = wealth.accounts.filter((a) => a.people.some((p) => !p.you));

  async function save(a: OwnAccount, on: boolean, sameAs: string | null = null) {
    setBusy(a.table + a.id);
    try { await share(household.id, a, on, sameAs); await reload(); } catch (e) { toast.error(messageOf(e)); } finally { setBusy(null); }
  }
  async function end() {
    setBusy("end");
    try {
      await (runs ? remove(household.id, String(other.user_id)) : leave(household.id));
      window.location.reload();
    } catch (e) { toast.error(messageOf(e)); setBusy(null); }
  }

  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      <Card label={`${name} can see`} labelId="fm-mine">
        <p className="st-lede">The name, bank and balance of what you turn on, and a home’s mortgage. Never your transactions.</p>
        {accounts.length === 0 && <p className="st-note">Add an account and it shows here. <Link to="/app/accounts/connect" className="fm-link">Add account</Link></p>}
        <ul className="fm-list">
          {accounts.map((a) => {
            const on = a.level !== "private";
            const shown = wealth.accounts.find((w) => w.shareId === (a.sameAs ?? a.shareId));
            const joint = !!shown && shown.people.length > 1;
            const matches = wealth.accounts.filter((w) => w.kind === a.kind && w.people.length === 1 && !w.people[0].you);
            const id = `fm-${a.table}-${a.id}`;
            return (
              <li key={id}>
                <div className="fm-row">
                  <span className="fm-name" id={id}>
                    <span>{a.name}</span>
                    {!a.canShare ? <small>Connected accounts can’t be shared yet</small>
                      : a.hidden && <small>Hidden from net worth, so it isn’t shown</small>}
                    {joint && !a.sameAs && <small>Joint, counted once</small>}
                  </span>
                  <button type="button" role="switch" className="st-switch" aria-checked={on} aria-labelledby={id}
                    disabled={!a.canShare || (a.hidden && !on) || busy === a.table + a.id} onClick={() => void save(a, !on)} />
                </div>
                {on && (a.sameAs || (!joint && matches.length > 0)) && (
                  <SelectField className="fm-joint" label="Joint account?" value={a.sameAs ?? ""} placeholder="No"
                    options={[
                      ...(a.sameAs && shown ? [{ value: a.sameAs, label: `Same as ${name}’s ${shown.name}` }] : []),
                      ...matches.map((w) => ({ value: w.shareId, label: `Same as ${name}’s ${w.name}` })),
                    ]}
                    onChange={(v) => void save(a, true, v || null)} />
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card label={`${name} shares`} labelId="fm-theirs">
        {theirs.length === 0 ? <p className="st-note">Nothing yet.</p>
          : <ul className="fm-list">{theirs.map((a) => <li key={a.shareId}><SharedRow account={a} /></li>)}</ul>}
      </Card>

      <div>
        <button type="button" className="st-link-danger" onClick={() => setConfirm(true)}>Stop sharing with {name}</button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Stop sharing with ${name}?`}
        description={`You stop seeing each other’s accounts straight away.${!household.covers ? "" : runs ? ` Your membership no longer covers ${name}.` : ` ${name}’s membership no longer covers you.`}`}
        actions={(
          <>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirm(false)}>Keep sharing</button>
            <button type="button" className="st-btn st-btn--danger-solid" disabled={busy === "end"} onClick={() => void end()}>Stop sharing</button>
          </>
        )} />
    </div>
  );
}
