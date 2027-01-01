import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, CircleCheck, Copy, CreditCard, Eye, Gauge, Gift, LayoutGrid, LayoutList, MessageCircle, Share, ShieldCheck, Unlink, Wallet,
} from "lucide-react";
import { Notice } from "@/components/maal/app/Notice";
import { chosenView, setView, type View } from "@/components/maal/home/prefs";
import { DATA_RESET_KEY } from "@/components/maal/settings/api";
import { supabase } from "@/integrations/api";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { ConnectAccountsFlow } from "@/components/maal/connect/ConnectAccountsFlow";
import { GOALS } from "@/components/maal/welcome/goals";
import { DetailsStep } from "@/components/maal/welcome/DetailsStep";
import { inOrder } from "@/components/maal/welcome/inOrder";
import { useCopyLink } from "@/components/maal/onboarding/useCopyLink";
import { FALLBACK_OFFER, markJoinOfferSeen } from "@/components/maal/checkout/offer";
import { getReferrals, type ReferralSummary } from "@/lib/referrals.functions";
import { getUsage, type Usage } from "@/lib/usage.functions";
import "@/components/maal/site/site.css";
import "@/components/maal/welcome/welcome.css";

// /welcome — first-run steps after sign-up (Figma page 17: Goals 78:310,
// Connect accounts 78:628, How you heard 78:1106; page 34: Refer friends
// 501:371 / m 501:463 and You're all set 501:555 / m 501:647). Full screen,
// no app sidebar. Every step can be skipped. "About you" and "Your money" ask
// the first Financial profile questions (welcome/DetailsStep.tsx). Refer friends is an unnumbered
// "One more thing" step; its reward copy stays generic until HEL-212.
// "You're all set" ends on Home with the trial running (not on /subscribe).
// Goal (welcome/goals.tsx) and heard-from ids must match lib/welcome.js (server sanitises).
// Bank connections aren't live yet, so the Connect step says so and offers
// the manual account dialogs instead of claiming a bank link.

export const Route = createFileRoute("/welcome")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ href: "/login" });
    // Once finished, it's closed: go Home. A data reset clears this and opens it
    // again. If the check fails, the steps open rather than block a new member.
    let finished = false;
    try {
      const r = await fetch("/api/v1/profile", { credentials: "include", signal: AbortSignal.timeout(5000) });
      finished = r.ok && !!(await r.json())?.welcome_completed_at;
    } catch { /* open the steps */ }
    if (finished) throw redirect({ href: "/app", replace: true });
  },
  component: Welcome,
});

type Step = "goals" | "about" | "money" | "connect" | "view" | "heard" | "refer" | "done";
const ORDER: Step[] = ["goals", "about", "money", "connect", "view", "heard", "refer", "done"];
const NUMBERED = 6; // goals, about, money, connect, view, heard

const VIEWS = [
  { id: "simple", label: "Simple: the essentials", icon: <LayoutList size={20} strokeWidth={1.75} /> },
  { id: "full", label: "Full: everything", icon: <LayoutGrid size={20} strokeWidth={1.75} /> },
] as const;

const HEARD = [
  ["reddit", "Reddit"], ["friends", "Friends & family"], ["google", "Google"], ["x", "X"],
  ["tiktok", "TikTok"], ["streaming_tv", "Streaming TV"], ["instagram_facebook", "Instagram or Facebook"],
  ["event", "Event"], ["other", "Other"],
] as const;

const SAFETY = [
  { icon: <Eye size={20} strokeWidth={1.75} />, title: "Read-only access", body: "When bank connections launch, HelloMaal will see balances and transactions. It can’t move your money." },
  { icon: <ShieldCheck size={20} strokeWidth={1.75} />, title: "Through an accredited provider", body: "Your bank will share data only with your consent under Australia’s Consumer Data Right, via an accredited data recipient." },
  { icon: <Unlink size={20} strokeWidth={1.75} />, title: "You stay in control", body: "You’ll be able to remove a connection at any time, and we’ll stop collecting its data." },
];

/** False when the answer didn't save, so the step can say so. */
const saveProfile = (patch: Record<string, unknown>): Promise<boolean> => inOrder(async () => {
  try {
    const r = await fetch("/api/v1/profile", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(15000),
    });
    return r.ok;
  } catch { return false; }
});

function Welcome() {
  const [step, setStep] = useState<Step>("goals");
  const [firstName, setFirstName] = useState("");
  const [goals, setGoals] = useState<string[]>([]);
  const [heard, setHeard] = useState<string | null>(null);
  const [view, pickView] = useState<View>(() => chosenView() ?? "simple");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [wasReset, setWasReset] = useState(false);

  useEffect(() => {
    fetch("/api/v1/profile", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { 
        if (p?.display_name) setFirstName(String(p.display_name).split(" ")[0]);
        // Answers from an earlier visit, unless they have already picked again.
        if (Array.isArray(p?.goals)) setGoals((cur) => (cur.length ? cur : p.goals));
        if (p?.heard_from) setHeard((cur) => cur ?? p.heard_from);
      })
      .catch(() => {});
    fetch("/api/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => { if (u?.name) setFirstName((f) => f || String(u.name).split(" ")[0]); })
      .catch(() => {});
  }, []);

  // Settings › Reset all your data lands here; say that it worked.
  useEffect(() => {
    try {
      if (!sessionStorage.getItem(DATA_RESET_KEY)) return;
      sessionStorage.removeItem(DATA_RESET_KEY);
      setWasReset(true);
      // Not a new member: keep the view they had.
      pickView(chosenView() ?? "full");
    } catch { /* storage off */ }
  }, []);

  // Each new step is announced, and the keyboard starts from its heading.
  const current = useRef(step);
  useEffect(() => {
    if (current.current === step) return;
    current.current = step;
    const heading = document.querySelector<HTMLElement>(".wc-h1");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }, [step]);

  const index = ORDER.indexOf(step);
  const go = (s: Step) => { setStep(s); setAdding(false); setSaveFailed(false); window.scrollTo(0, 0); };
  const next = () => { const n = ORDER[index + 1]; if (n) go(n); };
  const back = () => { const p = ORDER[index - 1]; if (p) go(p); };
  // An answer that didn't save keeps the step open; Skip always moves on.
  const saveThen = async (patch: Record<string, unknown>, then: () => void) => {
    setSaving(true);
    const ok = await saveProfile(patch);
    setSaving(false);
    if (current.current !== step) return; // they skipped or went back while it saved
    if (ok) then(); else setSaveFailed(true);
  };
  const finish = () => saveThen({ heard_from: heard, welcome_completed: true }, () => go("refer"));
  const skipHeard = () => { void saveProfile({ welcome_completed: true }); go("refer"); };
  const allSet = () => go("done");
  // Kept in this browser. Skip keeps the one shown as picked.
  const saveView = () => { setView(view); next(); };
  const showSkip = step !== "heard" && step !== "done";
  const saveError = saveFailed && <p className="st-err" role="alert">We couldn’t save your answer. Try again, or skip this for now.</p>;

  return (
    <div className="hm-site wc">
      {wasReset && <Notice title="Your data has been reset" text="Let’s set things up again." onClose={() => setWasReset(false)} />}
      <header className="wc-top">
        {index > 0
          ? <button type="button" className="wc-chip" onClick={back}><ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />Back</button>
          : <span className="wc-chip-space" aria-hidden="true" />}
        <a href="/" className="wc-logo" aria-label="HelloMaal home"><MaalLogo height={32} /></a>
        {showSkip
          ? <button type="button" className="wc-chip" onClick={step === "refer" ? allSet : step === "view" ? saveView : next}>Skip</button>
          : <span className="wc-chip-space" aria-hidden="true" />}
      </header>

      <main className="wc-main">
        <div className="wc-col mh">
          {step !== "done" && (
            <>
              <div className="wc-progress" aria-hidden="true">
                {ORDER.slice(0, NUMBERED).map((s, i) => <span key={s} className={i <= index ? "on" : ""} />)}
              </div>
              <p className="wc-eyebrow">{index < NUMBERED ? `Step ${index + 1} of ${NUMBERED}` : "One more thing"}</p>
            </>
          )}

          {step === "goals" && (
            <>
              <h1 className="wc-h1">Welcome to HelloMaal{firstName ? `, ${firstName}` : ""}. Where would you like to start?</h1>
              <p className="wc-sub">What matters most right now? Pick any.</p>
              <div className="wc-goals" role="group" aria-label="Your goals">
                {GOALS.map((g) => {
                  const on = goals.includes(g.id);
                  return (
                    <button key={g.id} type="button" className={`wc-goal${on ? " on" : ""}`} aria-pressed={on}
                      onClick={() => setGoals((cur) => (on ? cur.filter((x) => x !== g.id) : [...cur, g.id]))}>
                      <span className="wc-goal-icon" aria-hidden="true">{g.icon}</span>
                      <span className="wc-goal-label">{g.label}</span>
                      {on && <Check className="wc-tick" size={18} strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              {saveError}
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" disabled={!goals.length || saving}
                onClick={() => saveThen({ goals }, next)}>Next</button>
            </>
          )}

          {(step === "about" || step === "money") && <DetailsStep key={step} step={step} onNext={next} />}

          {step === "connect" && (
            <>
              <h1 className="wc-h1">See all your money in one place</h1>
              <p className="wc-sub">Bank connections are coming soon. For now, add accounts by hand or import a statement.</p>
              <ul className="wc-safety">
                {SAFETY.map((p) => (
                  <li key={p.title}>
                    <span className="wc-safety-icon" aria-hidden="true">{p.icon}</span>
                    <div><strong>{p.title}</strong><span>{p.body}</span></div>
                  </li>
                ))}
              </ul>
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={() => setAdding(true)}>Add an account by hand</button>
              <button type="button" className="hs-btn hs-btn-secondary hs-btn-block" onClick={next}>Skip for now</button>
              {adding && (
                <ConnectAccountsFlow mode="app" initialStep="manual" onClose={() => setAdding(false)} onDone={() => go("view")} />
              )}
            </>
          )}

          {step === "view" && (
            <>
              <h1 className="wc-h1 wc-h1-sm">How much do you want to see?</h1>
              <p className="wc-sub">Change it any time in the gear menu.</p>
              <div className="wc-goals" role="group" aria-label="View">
                {VIEWS.map((v) => {
                  const on = view === v.id;
                  return (
                    <button key={v.id} type="button" className={`wc-goal${on ? " on" : ""}`} aria-pressed={on} onClick={() => pickView(v.id)}>
                      <span className="wc-goal-icon" aria-hidden="true">{v.icon}</span>
                      <span className="wc-goal-label">{v.label}</span>
                      {on && <Check className="wc-tick" size={18} strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={saveView}>Next</button>
            </>
          )}

          {step === "heard" && (
            <>
              <h1 className="wc-h1 wc-h1-sm">How did you hear about us?</h1>
              <p className="wc-sub">Choose one.</p>
              <div className="wc-chips" role="radiogroup" aria-label="How did you hear about HelloMaal">
                {HEARD.map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={heard === id}
                    className={`wc-pick${heard === id ? " on" : ""}`} onClick={() => setHeard(id)}>
                    {heard === id && <Check size={16} strokeWidth={1.75} aria-hidden="true" />}{label}
                  </button>
                ))}
              </div>
              {saveError}
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" disabled={!heard || saving} onClick={finish}>Next</button>
              <button type="button" className="wc-skip" onClick={skipHeard}>Skip this question</button>
            </>
          )}

          {step === "refer" && <ReferStep onDone={allSet} />}
          {step === "done" && <AllSetStep firstName={firstName} />}
        </div>
      </main>

      <footer className="wc-foot">
        <a href="/security" target="_blank" rel="noreferrer">Learn how HelloMaal keeps your data safe</a>
        <p>HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
      </footer>
    </div>
  );
}

/* ── One more thing: invite friends (501:371, mobile 501:463) ──────── */

const SHARE_TEXT = "I’m using HelloMaal to see what I own and owe in one place. Here’s my invite:";

const REFER_STEPS = [
  { icon: <Share size={18} strokeWidth={1.75} />, title: "Share your link", body: "Send it to friends and family. They can sign up straight away." },
  { icon: <CreditCard size={18} strokeWidth={1.75} />, title: "They become members", body: "A friend counts once they pay for a HelloMaal membership." },
  { icon: <Gift size={18} strokeWidth={1.75} />, title: "You get your reward", body: "After 3 friends join, your reward is added to your next renewal." },
];

function ReferStep({ onDone }: { onDone: () => void }) {
  const [data, setData] = useState<ReferralSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const { copied, copy } = useCopyLink();

  useEffect(() => {
    let live = true;
    getReferrals().then((d) => { if (live) { setData(d); setFailed(!d); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const shown = data ? data.link.replace(/^https?:\/\/(www\.)?/, "") : "";
  const needed = data?.needed ?? 3;
  const joined = Math.min(data?.towardsNext ?? 0, needed);

  const share = async () => {
    if (!data) return;
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title: "Join me on HelloMaal", text: SHARE_TEXT, url: data.link }); return; }
      catch (e) { if ((e as DOMException)?.name === "AbortError") return; }
    }
    await copy(data.link);
  };

  return (
    <>
      <h1 className="wc-h1">Invite friends to HelloMaal</h1>
      <p className="wc-sub">Friends skip the waitlist. When {needed} become members, you get a reward on your next renewal.</p>
      <p className="wc-label">How it works</p>
      <ul className="wc-card wc-rows">
        {REFER_STEPS.map((r) => (
          <li key={r.title}>
            <span className="wc-row-icon" aria-hidden="true">{r.icon}</span>
            <div><strong>{r.title}</strong><span>{r.body}</span></div>
          </li>
        ))}
      </ul>
      <section className="wc-card wc-invite" aria-labelledby="wc-invite-h">
        <p id="wc-invite-h" className="wc-invite-h">Your invite link</p>
        {failed ? (
          <p className="wc-invite-note" role="status">We couldn’t load your link just now. You’ll find it any time in Settings › Refer friends.</p>
        ) : (
          <>
            <div className="wc-link-row">
              <span className="wc-link" aria-label="Your invite link">{shown || "Loading your link…"}</span>
              <button type="button" className="wc-copy" onClick={() => data && void copy(data.link)} disabled={!data}>
                {copied ? <Check size={16} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={16} strokeWidth={1.75} aria-hidden="true" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <span className="hs-sr-only" role="status" aria-live="polite">{copied ? "Your invite link is copied." : ""}</span>
            <div className="wc-segs" aria-hidden="true">
              {Array.from({ length: needed }, (_, i) => <span key={i} className={i < joined ? "on" : ""} />)}
            </div>
            <p className="wc-invite-note">{joined} of {needed} friends joined</p>
          </>
        )}
      </section>
      <button type="button" className="hs-btn hs-btn-primary hs-btn-block" onClick={share} disabled={!data}>Share my link</button>
      <button type="button" className="wc-text-btn" onClick={onDone}>Skip for now</button>
      <p className="wc-fine">
        Rewards have no cash value and can’t be transferred.{" "}
        {data?.termsUrl ? <a href={data.termsUrl} target="_blank" rel="noreferrer">Referral terms apply.</a> : "Referral terms apply."}
      </p>
    </>
  );
}

/* ── You're all set (501:555, mobile 501:647) ──────────────────────── */

const START_POINTS = [
  { href: "/app/financial-health", icon: <Gauge size={18} strokeWidth={1.75} />, title: "Check your financial health", body: "See your HelloMaal Score and the next steps that matter most." },
  { href: "/app/accounts/connect", icon: <Wallet size={18} strokeWidth={1.75} />, title: "Add an account", body: "Add your accounts to track your net worth in one place." },
  { href: "/app/advisor", icon: <MessageCircle size={18} strokeWidth={1.75} />, title: "Ask HelloMaal AI", body: "Ask a question about your money in plain English." },
];

/** "28 December" in Sydney time, or null. */
function endDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "Australia/Sydney" });
}

function AllSetStep({ firstName }: { firstName: string }) {
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  useEffect(() => { getUsage().then(setUsage).catch(() => setUsage(null)); }, []);
  const name = firstName ? `, ${firstName}` : "";
  const trial = usage?.trial;
  // Next stop is Home: don't greet someone who just finished with the Join pop-up.
  useEffect(() => markJoinOfferSeen(trial), [trial]);
  // A partner's membership covers them too, so there is nothing to offer.
  const paid = !!(usage?.paid || usage?.coveredByFamily);
  const ends = endDate(trial?.endsAt);

  let heading = `You’re all set${name}.`;
  let body = "Everything in HelloMaal is ready for you.";
  if (paid) {
    body = "Your membership is active, so everything in HelloMaal is open to you.";
  } else if (trial?.active) {
    const total = trial.daysLeft >= FALLBACK_OFFER.trialDays - 1 ? `${FALLBACK_OFFER.trialDays}-day ` : "";
    heading = `Your ${total}free trial has started${name}.`;
    body = `Everything in HelloMaal is open to you${ends ? ` until ${ends}` : ` for ${trial.daysLeft} more day${trial.daysLeft === 1 ? "" : "s"}`}. No card needed.`;
  } else if (usage?.paywalled) {
    body = "Your answers are saved. Join HelloMaal to keep using your dashboard.";
  }

  return (
    <>
      <span className="wc-done-tile" aria-hidden="true"><CircleCheck size={22} strokeWidth={1.75} /></span>
      <p className="wc-eyebrow">You’re all set</p>
      <h1 className="wc-h1">{usage === undefined ? `You’re all set${name}.` : heading}</h1>
      <p className="wc-sub">{usage === undefined ? "\u00a0" : body}</p>
      <p className="wc-label">Good places to start</p>
      <ul className="wc-card wc-rows">
        {START_POINTS.map((r) => (
          <li key={r.href}>
            <a href={r.href} className="wc-row-link">
              <span className="wc-row-icon" aria-hidden="true">{r.icon}</span>
              <div><strong>{r.title}</strong><span>{r.body}</span></div>
            </a>
          </li>
        ))}
      </ul>
      <a href="/app" className="hs-btn hs-btn-primary hs-btn-block">Go to my dashboard</a>
      {!paid && (
        <>
          <a href="/subscribe?from=onboarding" className="wc-text-btn">See membership options</a>
          <p className="wc-fine">After your trial, keep everything with a HelloMaal membership. Nothing is charged unless you choose to join.</p>
        </>
      )}
    </>
  );
}
