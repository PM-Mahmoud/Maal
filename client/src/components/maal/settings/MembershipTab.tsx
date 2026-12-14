// Settings → Membership (Figma 124:1005 desktop + ⋯ menu, 554:159450 mobile,
// 554:160273 more-menu sheet). Plan details come from GET /billing/membership
// (Stripe, read-only) and trial state from GET /api/v1/usage. Cancelling uses
// the existing POST /billing/downgrade (cancels at period end), now behind a
// confirm step. The full membership states and cancel flow are page 33.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { CreditCard, EllipsisVertical, Headphones, X } from "lucide-react";
import { OPEN_SUPPORT_EVENT } from "@/components/maal/app/SettingsMenu";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { getMembership, type MembershipSummary } from "./api";
import { Card, ConfirmDialog, Drawer, LoadError } from "./ui";

function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767.98px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767.98px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

export function MembershipTab() {
  const [m, setM] = useState<MembershipSummary | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const phone = useIsPhone();

  async function load() {
    setError(null);
    try {
      const [summary, u] = await Promise.all([getMembership(), getUsage()]);
      setM(summary);
      setUsage(u);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your membership.");
    }
  }
  useEffect(() => { void load(); }, []);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!m) return <div className="st-skel" style={{ minHeight: 132 }} aria-busy="true" aria-label="Loading your membership" />;

  const trial = usage?.trial;
  const rows: { label: string; value: string }[] = m.paid
    ? [
      { label: "Plan", value: m.plan ?? "HelloMaal Membership" },
      ...(m.memberSince ? [{ label: "Member since", value: m.memberSince }] : []),
      ...(m.renewsOn ? [{ label: "Renews on", value: m.renewsOn }] : []),
      ...(m.endsOn ? [{ label: "Ends on", value: m.endsOn }] : []),
      ...(m.paymentMethod ? [{ label: "Payment method", value: m.paymentMethod }] : []),
    ]
    : [
      { label: "Plan", value: trial?.active ? "Free trial" : "No membership" },
      ...(trial?.active ? [{ label: "Trial ends in", value: `${trial.daysLeft} day${trial.daysLeft === 1 ? "" : "s"}` }] : []),
    ];

  const openSupport = () => { setMenuOpen(false); window.dispatchEvent(new Event(OPEN_SUPPORT_EVENT)); };
  const items = (close: () => void, inMenu: boolean) => (
    <>
      <MenuItem inMenu={inMenu} to="/app/billing" icon={<CreditCard aria-hidden />} label="Manage billing" onSelect={close} />
      <MenuItem inMenu={inMenu} icon={<Headphones aria-hidden />} label="Get support" onSelect={openSupport} />
      {m.paid && !m.endsOn && (
        <MenuItem inMenu={inMenu} danger icon={<X aria-hidden />} label="Cancel membership" onSelect={() => { close(); setCancelOpen(true); }} />
      )}
    </>
  );

  const more = phone ? (
    <button type="button" className="st-iconbtn" aria-label="Membership options" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
      <EllipsisVertical aria-hidden />
    </button>
  ) : (
    <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="st-iconbtn" aria-label="Membership options"><EllipsisVertical aria-hidden /></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} collisionPadding={16} className="mh st-menu">
          {items(() => setMenuOpen(false), true)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );

  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      <Card label="Your membership" labelId="st-membership" aside={more}>
        <dl className="st-details" style={{ margin: 0 }}>
          {rows.map((r) => (
            <div key={r.label} className="st-detail"><dt><span>{r.label}</span></dt><dd style={{ margin: 0 }}><b>{r.value}</b></dd></div>
          ))}
        </dl>
        {!m.paid && (
          <div style={{ marginTop: 20 }}>
            <Link to="/subscribe" className="st-btn">{trial?.active ? "Become a member" : "Join HelloMaal"}</Link>
          </div>
        )}
      </Card>

      {phone && (
        <Drawer open={menuOpen} onOpenChange={setMenuOpen} title="Membership options" variant="menu">
          {items(() => setMenuOpen(false), false)}
        </Drawer>
      )}

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel your membership?"
        description={`You keep full access until ${m.renewsOn ?? "the end of the period you’ve paid for"}. After that your membership ends and you won’t be charged again.`}
        actions={(
          <form method="post" action="/billing/downgrade" style={{ display: "contents" }}>
            <button type="button" className="st-btn st-btn--secondary" onClick={() => setCancelOpen(false)}>Keep membership</button>
            <button type="submit" className="st-btn st-btn--danger-solid">Cancel membership</button>
          </form>
        )}
      />
    </div>
  );
}

function MenuItem({ icon, label, onSelect, danger, to, inMenu }: {
  icon: React.ReactNode; label: string; onSelect: () => void; danger?: boolean; to?: string; inMenu: boolean;
}) {
  const cls = `st-menu-item${danger ? " st-menu-item--danger" : ""}`;
  const inner = <>{icon}<span>{label}</span></>;
  const el = to
    ? <Link to={to} className={cls} onClick={onSelect}>{inner}</Link>
    : <button type="button" className={cls} onClick={onSelect}>{inner}</button>;
  // In the desktop dropdown each row is a Radix menu item (arrow keys, typeahead).
  return inMenu ? <DropdownMenu.Item asChild onSelect={to ? undefined : (e) => { e.preventDefault(); onSelect(); }}>{el}</DropdownMenu.Item> : el;
}
