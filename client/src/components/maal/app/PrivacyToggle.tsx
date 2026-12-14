import { Eye, EyeOff } from "lucide-react";
import { setPrivacy, usePrivacy } from "@/components/maal/home/prefs";

/**
 * Header switch for privacy mode. Blurs every `.mh-amount` on every signed-in
 * page (see home.css) and persists in `maal-privacy`; index.html applies the
 * attribute before first paint so a reload never flashes real amounts.
 * `variant="home"` matches Home's round action buttons; the default matches
 * the notification bell in the shared top bar.
 */
export function PrivacyToggle({ variant = "topbar" }: { variant?: "topbar" | "home" }) {
  const on = usePrivacy();
  // Fixed name + aria-pressed is the toggle-button pattern; the tooltip says what a click does.
  const tip = on ? "Show amounts" : "Hide amounts";
  const Icon = on ? EyeOff : Eye;
  const className = variant === "home"
    ? "mh-iconbtn"
    : "w-9 h-9 rounded-[10px] hover:bg-[var(--secondary)] flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors";
  return (
    <button type="button" onClick={() => setPrivacy(!on)} aria-label="Hide amounts" aria-pressed={on} title={tip} className={className}>
      <Icon className={variant === "home" ? undefined : "w-4 h-4"} aria-hidden />
    </button>
  );
}
