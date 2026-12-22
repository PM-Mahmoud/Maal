import { MaalLogo } from "../MaalLogo";
import { MANDATORY_DISCLAIMER } from "../Disclaimer";
import { COMPANY_NUMBERS } from "@/lib/company";
import { useWaitlistGated } from "@/lib/waitlist";
import { trialLink } from "./PublicNav";
import "./site.css";

// Public site footer (Figma Footer / Site · Desktop 31:343, · Mobile 31:344).
// The social icon row in Figma waits for the social pages (HEL-217); it is
// left out until those accounts exist, so no link goes nowhere.
// Terms and Privacy are linked unless PUBLIC_TERMS_LINKS=0: the server adds
// <meta name="hm-terms" content="approved"> to the shell (lib/seo.js).
function termsAreApproved() {
  return typeof document !== "undefined" && !!document.querySelector('meta[name="hm-terms"][content="approved"]');
}

export function PublicFooter() {
  const trial = trialLink(useWaitlistGated());
  const termsApproved = termsAreApproved();
  return (
    <footer className="hs-footer">
      <div className="hs-footer-inner">
        <div className="hs-footer-cols">
          <div className="hs-footer-brand">
            <a href="/" aria-label="HelloMaal home" style={{ display: "inline-flex", width: "fit-content" }}>
              <MaalLogo height={32} />
            </a>
            <p>One place to make sense of your money.</p>
          </div>
          <nav className="hs-footer-col" aria-labelledby="hs-f-product">
            <h2 id="hs-f-product">Product</h2>
            <a href="/score">Free HelloMaal Score</a>
            <a href="/pricing">Pricing</a>
          </nav>
          <nav className="hs-footer-col" aria-labelledby="hs-f-company">
            <h2 id="hs-f-company">Company</h2>
            <a href="/about">About</a>
            <a href="/security">Security</a>
            <a href="https://help.hellomaal.com/">Help centre</a>
            <a href="/contact">Contact</a>
          </nav>
          <nav className="hs-footer-col" aria-labelledby="hs-f-account">
            <h2 id="hs-f-account">Account</h2>
            <a href="/login">Log in</a>
            <a href={trial.href}>{trial.label}</a>
          </nav>
        </div>
        <div className="hs-footer-rule" />
        <div className="hs-legal">
          <p>
            HelloMaal Pty Ltd ({COMPANY_NUMBERS}) is working towards becoming a CDR representative under the Australian
            Government’s Open Banking rules (the Consumer Data Right). Bank connections aren’t live yet. When they launch,
            they’ll be read-only and provided by accredited data recipients.
          </p>
          <p>{MANDATORY_DISCLAIMER}</p>
          <p>
            HelloMaal is not a registered tax agent, a financial adviser or an Australian Financial Services Licensee. Any
            information provided is general in nature and doesn’t consider your personal objectives, financial situation or
            needs. Think about whether it suits your circumstances, and speak with a tax professional or financial adviser
            before making a decision.
          </p>
          <div className="hs-legal-bottom">
            <span>© {new Date().getFullYear()} HelloMaal Pty Ltd. All rights reserved.</span>
            {termsApproved && (
              <span className="hs-legal-links">
                <a href="/terms">Terms of Service</a>
                <a href="/privacy">Privacy Policy</a>
              </span>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
