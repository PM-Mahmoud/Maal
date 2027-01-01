import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ALargeSmall, Award, Bell, ChevronDown, ChevronRight, CircleDollarSign, Gift, Headphones, Landmark,
  Lock, LogOut, MessageSquare, Monitor, Moon, ScanFace, Settings, SlidersHorizontal, Sun, User, Users, type LucideIcon,
} from "lucide-react";
import { MaalMark } from "@/components/maal/MaalMark";
import { setView, useView } from "@/components/maal/home/prefs";
import { useTheme, type ThemePref } from "@/lib/theme";
import { useUnread } from "@/components/maal/notifications/useUnread";

/** Shell-wide events so any menu row can open the feedback / support dialogs. */
export const OPEN_SUPPORT_EVENT = "maal:open-support";
export const OPEN_FEEDBACK_EVENT = "maal:open-feedback";
/** Notifications drawer (detail: { tab: "inbox" | "settings" }) and the Log out confirm (Figma page 33). */
export const OPEN_NOTIFICATIONS_EVENT = "maal:open-notifications";
export const OPEN_LOGOUT_EVENT = "maal:open-logout";

const countText = (n: number) => (n > 9 ? "9+" : String(n));

type Row = { label: string; icon: LucideIcon; to?: string; hash?: string; search?: Record<string, string>; event?: string };

const ACCOUNT: Row[] = [
  { label: "Profile", icon: User, to: "/app/settings/profile" },
  { label: "Family", icon: Users, to: "/app/settings/family" },
  { label: "Notifications", icon: Bell, event: OPEN_NOTIFICATIONS_EVENT },
  { label: "Membership", icon: Award, to: "/app/settings/membership" },
  { label: "Privacy & Security", icon: Lock, to: "/app/settings/security" },
  { label: "Accounts", icon: Landmark, to: "/app/accounts" },
  { label: "Financial profile", icon: ScanFace, to: "/app/financial-health", search: { view: "profile" } },
];
const RESOURCES: Row[] = [
  { label: "Support", icon: Headphones, event: OPEN_SUPPORT_EVENT },
  { label: "Share feedback", icon: MessageSquare, event: OPEN_FEEDBACK_EVENT },
];

const THEMES: { pref: ThemePref; label: string; icon: LucideIcon }[] = [
  { pref: "light", label: "Light", icon: Sun },
  { pref: "dark", label: "Dark", icon: Moon },
  { pref: "system", label: "Device", icon: Monitor },
];

function MenuRow({ row, close, unread = 0 }: { row: Row; close: () => void; unread?: number }) {
  const Icon = row.icon;
  const inner = (
    <>
      <Icon aria-hidden /><span>{row.label}</span>
      {unread > 0 && <span className="as-count">{countText(unread)}<span className="sr-only"> unread</span></span>}
      <ChevronRight className="as-chev" aria-hidden />
    </>
  );
  if (row.event) {
    return (
      <button type="button" className="as-mrow" onClick={() => { close(); window.dispatchEvent(new Event(row.event!)); }}>
        {inner}
      </button>
    );
  }
  return (
    <Link to={row.to!} hash={row.hash} search={row.search as never} className="as-mrow" onClick={close}>
      {inner}
    </Link>
  );
}

/** The gear menu content (Figma Settings menu 102:1119), shared by the desktop popover and the phone sheet. `invite` is for phones: on a computer the gift is in the header, beside the gear. */
function SettingsMenuBody({ close, unread, invite }: { close: () => void; unread: number; invite?: boolean }) {
  const { pref, setPref } = useTheme();
  const view = useView();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  return (
    <>
      <section className="as-mgroup" aria-labelledby="as-m-view">
        <h3 id="as-m-view" className="as-mlabel">View</h3>
        <div className="as-seg as-seg--view" role="group" aria-labelledby="as-m-view">
          {(["simple", "full"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === "simple" ? "Simple" : "Full"}</button>
          ))}
        </div>
      </section>
      {invite && <section className="as-mgroup" aria-labelledby="as-m-offer">
        <h3 id="as-m-offer" className="as-mlabel">Special offer</h3>
        <Link to="/app/settings/refer" className="as-offer" onClick={close}>
          <Gift aria-hidden /><span>Invite friends to HelloMaal</span><ChevronRight aria-hidden className="size-4" />
        </Link>
      </section>}
      <section className="as-mgroup" aria-labelledby="as-m-account">
        <h3 id="as-m-account" className="as-mlabel">Account</h3>
        <div className="as-mlist">{ACCOUNT.map((r) => <MenuRow key={r.label} row={r} close={close} unread={r.event === OPEN_NOTIFICATIONS_EVENT ? unread : 0} />)}</div>
      </section>
      <section className="as-mgroup" aria-labelledby="as-m-prefs">
        <h3 id="as-m-prefs" className="as-mlabel">Preferences</h3>
        <div className="as-mlist">
          <MenuRow row={{ label: "Spending settings", icon: CircleDollarSign, to: "/app/spending/categories", search: { view: "settings" } }} close={close} />
          <div>
            <button type="button" className="as-mrow" aria-expanded={appearanceOpen} aria-controls="as-appearance"
              onClick={() => setAppearanceOpen((o) => !o)}>
              <SlidersHorizontal aria-hidden /><span>Appearance</span><ChevronDown className="as-chev" aria-hidden />
            </button>
            {appearanceOpen && (
              <div id="as-appearance" className="as-seg" role="group" aria-label="Appearance">
                {THEMES.map((t) => (
                  <button key={t.pref} type="button" aria-pressed={pref === t.pref} onClick={() => setPref(t.pref)}>
                    <t.icon aria-hidden />{t.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="as-mrow" aria-disabled="true">
            <ALargeSmall aria-hidden /><span>Text size</span><span className="as-tag" style={{ flex: "none" }}>Soon</span>
          </div>
        </div>
      </section>
      <section className="as-mgroup" aria-labelledby="as-m-res">
        <h3 id="as-m-res" className="as-mlabel">Resources</h3>
        <div className="as-mlist">{RESOURCES.map((r) => <MenuRow key={r.label} row={r} close={close} />)}</div>
      </section>
      <button type="button" className="as-logout" aria-haspopup="dialog" onClick={() => { close(); window.dispatchEvent(new Event(OPEN_LOGOUT_EVENT)); }}>
        <LogOut aria-hidden /><span>Log out</span><ChevronRight aria-hidden className="size-4" />
      </button>
      <div className="as-version"><MaalMark size={28} /><span>App version 1.0</span></div>
    </>
  );
}

function GearButton({ unread, ...props }: React.ComponentPropsWithoutRef<"button"> & { unread: number }) {
  const label = unread ? `Settings, ${unread} unread notification${unread === 1 ? "" : "s"}` : "Settings";
  return (
    <button type="button" className="as-btn" aria-label={label} title="Settings" {...props}>
      <Settings aria-hidden />
      {unread > 0 && <span className="as-count as-count--on" aria-hidden>{countText(unread)}</span>}
    </button>
  );
}

/** Desktop: a glass-elevated popover under the gear. Phone: a bottom sheet. */
export function SettingsMenu({ variant }: { variant: "popover" | "sheet" }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const unread = useUnread();
  if (variant === "popover") {
    return (
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Trigger asChild><GearButton unread={unread} /></PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content align="end" sideOffset={12} collisionPadding={16} className="mh as-menu" aria-label="Settings menu">
            <SettingsMenuBody close={close} unread={unread} />
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    );
  }
  return (
    <Sheet open={open} onOpenChange={setOpen} title="Settings" trigger={<GearButton unread={unread} />}>
      <SettingsMenuBody close={close} unread={unread} invite />
    </Sheet>
  );
}

/** Bottom sheet (16px top corners, glass elevated) used by the phone menus. */
export function Sheet({ open, onOpenChange, title, trigger, children, hideTitle = false }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; trigger?: ReactNode; children: ReactNode; hideTitle?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content className="mh as-sheet" aria-describedby={undefined}>
          <span className="as-grabber" aria-hidden />
          <DialogPrimitive.Title className={hideTitle ? "sr-only" : "as-sheet-title"}>{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
