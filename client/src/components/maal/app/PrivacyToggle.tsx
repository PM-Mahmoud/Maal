import { setPrivacy, usePrivacy } from "@/components/maal/home/prefs";

/**
 * Header switch for privacy mode. Blurs every `.mh-amount` on every signed-in
 * page (see home.css) and persists in `maal-privacy`; index.html applies the
 * attribute before first paint so a reload never flashes real amounts.
 * The default matches the shell top bar buttons (Figma App / Privacy button
 * 763:11196: Off = eye on bg/card, On = bg/muted). The eye closes as the
 * amounts blur (Mahmoud, 22 Dec 2026; replaces the crossed-out eye).
 */
export function PrivacyToggle({ variant = "shell" }: { variant?: "shell" | "home" }) {
  const on = usePrivacy();
  // Fixed name + aria-pressed is the toggle-button pattern; the tooltip says what a click does.
  const tip = on ? "Show amounts" : "Hide amounts";
  const className = variant === "home" ? "mh-iconbtn" : "as-btn";
  return (
    <button type="button" onClick={() => setPrivacy(!on)} aria-label="Hide amounts" aria-pressed={on} title={tip} className={className}>
      <svg className="as-eye" data-shut={on || undefined} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <g className="as-eye-open">
          <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /><circle cx="12" cy="12" r="3" />
        </g>
        <path className="as-eye-shut" d="M2 8a10.645 10.645 0 0 0 20 0M15 18l-.722-3.25M20 15l-1.726-2.05M4 15l1.726-2.05M9 18l.722-3.25" />
      </svg>
    </button>
  );
}
