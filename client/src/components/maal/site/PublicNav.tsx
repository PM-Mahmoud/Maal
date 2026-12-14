import { useEffect, useRef, useState } from "react";
import { ChevronRight, Menu, X } from "lucide-react";
import { MaalLogo } from "../MaalLogo";
import { useWaitlistGated } from "@/lib/waitlist";
import "./site.css";

// Public floating nav (Figma Nav / Floating 14:241) and the mobile menu sheet
// (Figma page 12, Menu sheet 59:611). Glass over the Forest hero at the top,
// deep ink green once the page scrolls. The sheet hides the link to the page
// you are on (Figma 59:1000). Pages without the Forest hero pass solid.

export type PublicPage = "home" | "score" | "pricing" | "about" | "security" | "contact" | "other";

const LINKS: { href: string; label: string; page: PublicPage; mobileOnly?: boolean }[] = [
  { href: "/#how", label: "How it works", page: "other" },
  { href: "/score", label: "HelloMaal Score", page: "score" },
  { href: "/pricing", label: "Pricing", page: "pricing" },
  { href: "/about", label: "About", page: "about", mobileOnly: true },
  { href: "/security", label: "Security", page: "security", mobileOnly: true },
  { href: "/contact", label: "Contact", page: "contact", mobileOnly: true },
];

// While sign-ups are invite-only the trial buttons lead to the waitlist.
export function trialLink(gated: boolean, long = false) {
  if (gated) return { href: "/waitlist", label: "Join waitlist" };
  return { href: "/signup", label: long ? "Start your free trial" : "Start free trial" };
}

export function PublicNav({ current = "home", solid = false }: { current?: PublicPage; solid?: boolean }) {
  const trial = trialLink(useWaitlistGated());
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);

  const close = () => { setOpen(false); menuBtn.current?.focus(); };
  const links = LINKS.filter((l) => l.page === "other" || l.page !== current);

  return (
    <>
      <div className="hs-nav-wrap">
        <nav className={`hs-nav${solid ? " is-solid" : ""}${scrolled ? " is-scrolled" : ""}`} aria-label="Main">
          <div className="hs-nav-left">
            <a href="/" className="hs-brand" aria-label="HelloMaal home">
              <MaalLogo height={32} title="HelloMaal" />
            </a>
            <div className="hs-links">
              {links.filter((l) => !l.mobileOnly).map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
            </div>
          </div>
          <div className="hs-nav-right">
            <a href="/login" className="hs-login">Log in</a>
            <a href={trial.href} className="hs-btn hs-btn-md hs-btn-glass hs-nav-trial">{trial.label}</a>
            {current !== "score" && (
              <a href="/score" className="hs-btn hs-btn-md hs-btn-light">
                <span className="hs-score-long">Get your free score</span>
                <span className="hs-score-short">Free score</span>
              </a>
            )}
            <button
              ref={menuBtn}
              type="button"
              className="hs-menu-btn"
              aria-label="Open menu"
              aria-expanded={open}
              aria-controls="hs-menu"
              onClick={() => setOpen(true)}
            >
              <Menu size={22} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </nav>
      </div>

      {open && (
        <>
          <div className="hs-scrim" onClick={close} aria-hidden />
          <div id="hs-menu" className="hs-sheet" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="hs-sheet-head">
              <a href="/" className="hs-brand" aria-label="HelloMaal home"><MaalLogo height={32} /></a>
              <button ref={closeBtn} type="button" className="hs-sheet-close" aria-label="Close menu" onClick={close}>
                <X size={22} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <div className="hs-sheet-links">
              {links.map((l) => (
                <a key={l.href} href={l.href} onClick={() => setOpen(false)}>
                  {l.label}
                  <ChevronRight size={20} strokeWidth={1.75} aria-hidden style={{ opacity: 0.7 }} />
                </a>
              ))}
            </div>
            <div className="hs-sheet-actions">
              {current !== "score" && <a href="/score" className="hs-btn hs-btn-md hs-btn-light">Get your free score</a>}
              <a href={trial.href} className="hs-btn hs-btn-md hs-btn-glass">{trial.label}</a>
              <a href="/login" className="hs-sheet-login">Log in</a>
            </div>
          </div>
        </>
      )}
    </>
  );
}
