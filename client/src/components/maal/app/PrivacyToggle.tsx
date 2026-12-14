import { Eye, EyeOff } from "lucide-react";
import { setPrivacy, usePrivacy } from "@/components/maal/home/prefs";

/**
 * Header switch for privacy mode. Blurs every `.mh-amount` on every signed-in
 * page (see home.css) and persists in `maal-privacy`; index.html applies the
 * attribute before first paint so a reload never flashes real amounts.
 * The default matches the shell top bar buttons (Figma App / Privacy button
 * 763:11196: Off = eye on bg/card, On = eye-off on bg/muted).
 */
export function PrivacyToggle({ variant = "shell" }: { variant?: "shell" | "home" }) {
  const on = usePrivacy();
  // Fixed name + aria-pressed is the toggle-button pattern; the tooltip says what a click does.
  const tip = on ? "Show amounts" : "Hide amounts";
  const Icon = on ? EyeOff : Eye;
  const className = variant === "home" ? "mh-iconbtn" : "as-btn";
  return (
    <button type="button" onClick={() => setPrivacy(!on)} aria-label="Hide amounts" aria-pressed={on} title={tip} className={className}>
      <Icon aria-hidden />
    </button>
  );
}
