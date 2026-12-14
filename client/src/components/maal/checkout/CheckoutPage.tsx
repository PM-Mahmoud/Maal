import { useEffect, useId, useState, type ReactNode } from "react";
import {
  ArrowLeft, CalendarDays, Check, CircleAlert, CircleCheck, Clock, Info, LoaderCircle, Lock, MessageCircle, ShieldCheck, Wallet,
} from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { aud, useOffer, usePaymentPolling, type Offer } from "./offer";
import "@/components/maal/site/site.css";
import "./checkout.css";

// /subscribe — membership checkout (Figma page 34, 501:370): Plan 503:402
// (mobile 503:538), Cancelled 504:138, Error 504:256, Confirming 504:820,
// Success 504:374, Still confirming 504:607. Full screen, no app sidebar.
//
// "Continue to secure checkout" posts to /billing/checkout (plan=member,
// return_to=subscribe), so card details are only ever typed on Stripe's own
// page. Stripe returns to /subscribe?status=processing&session_id=…, where
// this page polls GET /billing/status until the plan is active.

export type CheckoutStatus = "processing" | "cancel" | "error" | null;

type Props = {
  status: CheckoutStatus;
  sessionId: string | null;
  errorReason: string | null;
  /** "Back to HelloMaal" / "Not now". */
  onLeave: () => void;
  onDone: () => void;
};

type Me = { email?: string; name?: string };

const DISCLAIMER = "HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.";

const BENEFITS = [
  "Accounts, net worth, spending and goals in one place",
  "HelloMaal AI for questions about your own money",
  "Financial health score with an action plan",
  "Forecast to see where you’re heading",
  "Vault for your important documents",
];

export function CheckoutPage({ status, sessionId, errorReason, onLeave, onDone }: Props) {
  const offer = useOffer();
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [checkAgain, setCheckAgain] = useState(false);
  const [failedAfterReturn, setFailedAfterReturn] = useState(false);

  useEffect(() => {
    getUsage().then(setUsage).catch(() => setUsage(null));
    fetch("/api/me", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).then(setMe).catch(() => {});
  }, []);

  const polling = usePaymentPolling({ sessionId, enabled: status === "processing" && !failedAfterReturn });
  useEffect(() => { if (polling.phase === "failed") setFailedAfterReturn(true); }, [polling.phase]);

  const returned = status === "processing" && !failedAfterReturn;
  const phase = returned ? polling.phase : "offer";
  const firstName = (me?.name || "").trim().split(/\s+/)[0] || "";

  let card: ReactNode;
  if (phase === "success") {
    card = <SuccessCard offer={offer} paidToday={polling.paidToday} firstName={firstName} onDone={onDone} />;
  } else if (phase === "timeout" || (phase === "confirming" && checkAgain)) {
    card = (
      <StillConfirmingCard
        checking={phase === "confirming"}
        onCheck={() => { setCheckAgain(true); polling.retry(); }}
        onDone={onDone}
      />
    );
  } else {
    const note = failedAfterReturn ? "failed" : status === "cancel" ? "cancel" : status === "error" ? (errorReason === "config" ? "config" : "error") : null;
    card = <PlanCard offer={offer} usage={usage} note={note} onLeave={onLeave} />;
  }

  const showBack = phase === "offer" || phase === "confirming";

  return (
    <div className="hm-site co">
      <aside className="co-panel" aria-label="About HelloMaal membership">
        <div className="co-guilloche" aria-hidden="true" />
        <div className="co-panel-inner">
          <div className="co-panel-head">
            <a href="/app" className="co-brand" aria-label="HelloMaal home"><MaalLogo height={32} /></a>
            {phase === "offer" && <button type="button" className="co-mobile-link" onClick={onLeave}>Not now</button>}
          </div>
          <div className="co-pitch">
            <p className="co-eyebrow">HelloMaal membership</p>
            <h2 className="co-pitch-h">Keep your whole financial picture in one place.</h2>
            <ul className="co-features">
              <Feature icon={<Wallet size={20} strokeWidth={1.75} />} title="Everything in one view" body="Accounts, super, property and debts, side by side." />
              <Feature icon={<MessageCircle size={20} strokeWidth={1.75} />} title="HelloMaal AI" body="Ask questions about your own money, any time." />
              <Feature icon={<ShieldCheck size={20} strokeWidth={1.75} />} title="Read-only by design" body="HelloMaal can see your balances, but it can’t move your money." />
            </ul>
          </div>
          <p className="co-panel-copy">© {new Date().getFullYear()} HelloMaal Pty Ltd</p>
        </div>
      </aside>

      <main className="co-main">
        <div className="co-top">
          {showBack && (
            <button type="button" className="co-back" onClick={onLeave}>
              <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />Back to HelloMaal
            </button>
          )}
          {me?.email && <span className="co-who">Signed in as {me.email}</span>}
        </div>
        <div className="co-spacer" />
        {card}
        <div className="co-spacer" />
        <footer className="co-legal">
          <p>{DISCLAIMER}</p>
          <p>
            © {new Date().getFullYear()} HelloMaal Pty Ltd
            {offer.termsUrl && <> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></>}
            {" · "}<a href="/security">Security</a>
          </p>
        </footer>
      </main>

      {phase === "confirming" && !checkAgain && (
        <>
          <div className="co-scrim" aria-hidden="true" />
          <div className="co-confirm" role="status" aria-live="polite">
            <span className="co-spinner" aria-hidden="true"><LoaderCircle size={24} strokeWidth={1.75} /></span>
            <h2>Confirming your payment</h2>
            <p>This usually takes a few seconds. Please keep this page open.</p>
          </div>
        </>
      )}
    </div>
  );
}

function Feature({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <li className="co-feature">
      <span className="co-feature-tile" aria-hidden="true">{icon}</span>
      <div><strong>{title}</strong><span>{body}</span></div>
    </li>
  );
}

type Note = "cancel" | "error" | "config" | "failed" | null;

const NOTES: Record<Exclude<Note, null>, { tone: "info" | "error"; text: string }> = {
  cancel: { tone: "info", text: "Checkout was cancelled, so nothing was charged." },
  error: { tone: "error", text: "Something went wrong with checkout. Nothing was charged. Please try again." },
  config: { tone: "error", text: "Checkout isn’t available just now. Nothing was charged. Please try again later." },
  failed: { tone: "error", text: "We couldn’t confirm that payment, so nothing has changed on your account. Please try again." },
};

function PlanCard({ offer, usage, note, onLeave }: { offer: Offer; usage: Usage | null | undefined; note: Note; onLeave: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const termsId = useId();

  // Back-forward cache: Stripe's back button returns here with the old state.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => { if (e.persisted) setSubmitting(false); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  if (usage?.paid) {
    return (
      <section className="co-card" aria-labelledby="co-h">
        <div className="co-head">
          <span className="co-tile" aria-hidden="true"><CircleCheck size={22} strokeWidth={1.75} /></span>
          <h1 id="co-h" className="co-h1">You’re already a member</h1>
          <p className="co-sub">Your membership is active. You can see your plan, renewal date and invoices in Settings › Membership.</p>
        </div>
        <a href="/app/settings/membership" className="hs-btn hs-btn-primary hs-btn-block">Go to Membership</a>
        <button type="button" className="co-text-btn" onClick={onLeave}>Back to HelloMaal</button>
      </section>
    );
  }

  const trial = usage?.trial;
  const ended = !!usage?.paywalled;
  const pill = ended
    ? "Free trial ended"
    : trial?.active ? `Free trial · ${trial.daysLeft} day${trial.daysLeft === 1 ? "" : "s"} left` : null;
  // Someone re-joining after cancelling pays the normal yearly price (routes/billing.js).
  const firstYear = offer.firstYearApplies !== false;
  const n = note ? NOTES[note] : null;

  return (
    <section className="co-card" aria-labelledby="co-h">
      <div className="co-head">
        {pill && <span className="co-pill"><CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />{pill}</span>}
        <h1 id="co-h" className="co-h1">Join HelloMaal</h1>
        <p className="co-sub">
          {ended
            ? "Your accounts, goals and chats are saved. Join to pick up right where you left off."
            : "Keep everything you’ve set up when your free trial ends."}
        </p>
      </div>

      {n && (
        <p className={`co-note${n.tone === "error" ? " co-note-error" : ""}`} role={n.tone === "error" ? "alert" : "status"}>
          {n.tone === "error" ? <CircleAlert size={18} strokeWidth={1.75} aria-hidden="true" /> : <Info size={18} strokeWidth={1.75} aria-hidden="true" />}
          <span>{n.text}</span>
        </p>
      )}

      <div className="co-price">
        <div className="co-price-row">
          <span className="co-amount">{aud(firstYear ? offer.firstYear : offer.renewal)}</span>
          <span className="co-per">{firstYear ? "for your first year" : "a year"}</span>
        </div>
        <p className="co-then">{firstYear ? `Then ${aud(offer.renewal)} a year. Cancel anytime.` : "Cancel anytime."}</p>
      </div>

      <div>
        <p className="co-list-h">Everything in your membership</p>
        <ul className="co-list">
          {BENEFITS.map((b) => <li key={b}><Check size={16} strokeWidth={2} aria-hidden="true" />{b}</li>)}
        </ul>
      </div>

      <form method="post" action="/billing/checkout" onSubmit={() => setSubmitting(true)}>
        <input type="hidden" name="plan" value="member" />
        <input type="hidden" name="return_to" value="subscribe" />
        <button type="submit" className="hs-btn hs-btn-primary hs-btn-block" disabled={submitting}>
          {submitting ? "Opening secure checkout…" : "Continue to secure checkout"}
        </button>
      </form>

      <p className="co-secure"><Lock size={14} strokeWidth={1.75} aria-hidden="true" />Secure checkout by Stripe. HelloMaal never sees your card details.</p>
      <div className="co-fine">
        <p>
          Your membership renews each year at {aud(offer.renewal)} until you cancel. Cancel any time in Settings › Membership.{" "}
          <button type="button" className="co-linkbtn" aria-expanded={termsOpen} aria-controls={termsId} onClick={() => setTermsOpen((o) => !o)}>
            Membership terms apply.
          </button>
        </p>
        {termsOpen && <TermsNote id={termsId} offer={offer} firstYear={firstYear} />}
      </div>

      <button type="button" className="co-text-btn" onClick={onLeave}>Not now</button>
    </section>
  );
}

/** The auto-renewal terms next to the price (ACL): GST, renewal, how to cancel. */
function TermsNote({ id, offer, firstYear }: { id: string; offer: Offer; firstYear: boolean }) {
  const gst = (c: number) => "A$" + (c / 100).toFixed(2);
  return (
    <p id={id} className="co-terms">
      {firstYear
        ? <>The {aud(offer.firstYear)} first-year price (incl. {gst(offer.firstYearGstCents)} GST) is for new members. </>
        : null}
      Your membership renews automatically each year at {aud(offer.renewal)} (incl. {gst(offer.renewalGstCents)} GST) unless you cancel in
      Settings › Membership before the renewal date. All prices are in Australian dollars.
      {offer.termsUrl && <> <a href={offer.termsUrl}>Read the full terms</a>.</>}
    </p>
  );
}

type Summary = { plan: string | null; renewsOn: string | null };

function SuccessCard({ offer, paidToday, firstName, onDone }: { offer: Offer; paidToday: string | null; firstName: string; onDone: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    fetch("/billing/membership", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: Summary | null) => setSummary(s))
      .catch(() => {});
  }, []);
  const plan = (summary?.plan || "HelloMaal Membership").replace(/ ·.*$/, "");

  return (
    <section className="co-card" aria-labelledby="co-h" role="status">
      <div className="co-head">
        <span className="co-tile" aria-hidden="true"><CircleCheck size={22} strokeWidth={1.75} /></span>
        <h1 id="co-h" className="co-h1">Welcome to HelloMaal membership</h1>
        <p className="co-sub">Your membership is active. Thanks for joining{firstName ? `, ${firstName}` : ""}.</p>
      </div>
      <dl className="co-summary">
        <div><dt>Plan</dt><dd>{plan}</dd></div>
        {paidToday && <div><dt>Paid today</dt><dd>{aud(paidToday)}</dd></div>}
        {summary?.renewsOn && <div><dt>Renews</dt><dd>{summary.renewsOn} at {aud(offer.renewal)}</dd></div>}
        <div><dt>Invoices</dt><dd><a href="/app/settings/membership">Settings › Membership</a></dd></div>
      </dl>
      <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={onDone}>Go to my dashboard</button>
    </section>
  );
}

function StillConfirmingCard({ checking, onCheck, onDone }: { checking: boolean; onCheck: () => void; onDone: () => void }) {
  return (
    <section className="co-card" aria-labelledby="co-h">
      <div className="co-head">
        <span className="co-tile" aria-hidden="true"><Clock size={22} strokeWidth={1.75} /></span>
        <h1 id="co-h" className="co-h1">We’re still confirming your payment</h1>
        <p className="co-sub">Your bank is taking a little longer than usual. If you were charged, your membership switches on as soon as we hear back. You won’t be charged twice.</p>
      </div>
      <div className="co-actions">
        <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={onCheck} disabled={checking} aria-busy={checking || undefined}>
          {checking ? "Checking…" : "Check again"}
        </button>
        <button type="button" className="hs-btn hs-btn-secondary hs-btn-block" onClick={onDone}>Go to my dashboard</button>
      </div>
      <p className="co-help">Still waiting after a few minutes? Contact support from Settings and we’ll sort it out.</p>
    </section>
  );
}
