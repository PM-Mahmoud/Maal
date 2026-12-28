import {
  Banknote, Droplet, Dumbbell, Home, Music, Receipt, Repeat, ShieldCheck, Smartphone, Tv, Wifi, Zap, type LucideIcon,
} from "lucide-react";
import type { RecurringKind } from "../../../../../../shared/recurring.mjs";
import { catVars } from "../categoryColour";
import { AssetLogo } from "@/components/maal/AssetLogo";

const ICONS = { bill: Receipt, subscription: Repeat, income: Banknote } as const;

// A meaningful icon per kind of payment (Figma 172:10797: TV for streaming,
// bolt for energy, music, home for rent, banknote for pay, phone for mobile).
// Keyword match on the merchant name only; falls back to the kind's icon.
const MERCHANT_ICONS: Array<[RegExp, LucideIcon]> = [
  [/netflix|stan\b|binge|disney|kayo|foxtel|paramount|youtube|prime video|apple tv/i, Tv],
  [/spotify|apple music|music|audible|tidal/i, Music],
  [/energy|agl|origin|electric|power|gas\b|alinta|red energy|ausgrid/i, Zap],
  [/water/i, Droplet],
  [/rent|ray white|strata|mortgage|real estate|lj hooker|mcgrath/i, Home],
  [/telstra|optus|vodafone|mobile|phone|amaysim|boost/i, Smartphone],
  [/internet|nbn|aussie broadband|tpg|iinet|superloop/i, Wifi],
  [/gym|fitness|anytime|f45|crossfit/i, Dumbbell],
  [/insurance|nib|bupa|medibank|hcf|aami|nrma|allianz|youi/i, ShieldCheck],
  [/salary|wage|pay\b|payroll|pty ltd|studio/i, Banknote],
];

export function iconForRecurring(kind: RecurringKind, merchant?: string | null): LucideIcon {
  if (merchant) for (const [re, icon] of MERCHANT_ICONS) if (re.test(merchant)) return kind === "income" ? Banknote : icon;
  return ICONS[kind] || Receipt;
}

/** Icon per recurring kind (bill / subscription / income), refined by merchant. */
export function KindIcon({ kind, merchant, className }: { kind: RecurringKind; merchant?: string | null; className?: string }) {
  const Icon = iconForRecurring(kind, merchant);
  return <Icon className={className} aria-hidden />;
}

/** Each kind wears its category's colour from the shared palette, so a bill
 *  here matches Bills & Utilities on the overview, breakdown and reports. */
export const KIND_GROUP: Record<RecurringKind, string> = {
  bill: "Bills & Utilities", subscription: "Recurring & Subscriptions", income: "Income",
};

/** Square badge used on the calendars and in rows, tinted by kind. */
export function KindBadge({ kind, merchant, size = "md", tone = "colour" }: {
  kind: RecurringKind; merchant?: string | null; size?: "sm" | "md"; tone?: "colour" | "plain";
}) {
  const icon = <KindIcon kind={kind} merchant={merchant} />;
  return (
    <span className={tone === "colour" ? "rc-badge cat-chip" : "rc-badge"} data-kind={kind} data-size={size} data-tone={tone}
      style={tone === "colour" ? catVars(KIND_GROUP[kind] || "Bills & Utilities") : undefined} aria-hidden>
      {/* HEL-323: the merchant's logo when one exists, else the kind icon.
          Income keeps its icon: a payer's logo would read as a bill. */}
      {kind === "income" || !merchant ? icon
        : <AssetLogo kind="merchant" symbol={merchant} className="mh-alogo-fill" fallback={icon} />}
    </span>
  );
}
