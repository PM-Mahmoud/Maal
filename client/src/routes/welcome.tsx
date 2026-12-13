import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Wallet, Gauge, Landmark, Sprout, Sparkles, Ellipsis, Check } from "lucide-react";
import { supabase } from "@/integrations/api";
import { MaalMark } from "@/components/maal/MaalMark";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { ReferFriendsStep } from "@/components/maal/onboarding/ReferFriendsStep";
import { ConnectAccountsFlow } from "@/components/maal/connect/ConnectAccountsFlow";
import "../v2-landing.css";

// /welcome — first-run onboarding (specs/onboarding-v2-membership.md, PR 4).
// Full-screen (no app sidebar). Steps: referral offer → goals → add accounts
// (manual for now) → how did you hear → dashboard. Every step can be skipped.
// Goal / heard-from ids must match lib/welcome.js (server sanitises).

export const Route = createFileRoute("/welcome")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ href: "/login" });
  },
  component: Welcome,
});

type Step = "referral" | "goals" | "connect" | "heard";
const ORDER: Step[] = ["referral", "goals", "connect", "heard"];

const GOALS: { id: string; label: string; icon: ReactNode }[] = [
  { id: "understand", label: "Understand my money", icon: <Gauge className="size-4" /> },
  { id: "debt", label: "Pay down debt", icon: <Wallet className="size-4" /> },
  { id: "super", label: "Grow my super", icon: <Landmark className="size-4" /> },
  { id: "invest", label: "Invest the profit-based way", icon: <Sprout className="size-4" /> },
  { id: "ask", label: "Ask HelloMaal anything", icon: <Sparkles className="size-4" /> },
  { id: "unsure", label: "Not sure yet", icon: <Ellipsis className="size-4" /> },
];

const HEARD = [
  ["reddit", "Reddit"], ["friends", "Friends & family"], ["google", "Google"], ["x", "X"],
  ["tiktok", "TikTok"], ["streaming_tv", "Streaming TV"], ["instagram_facebook", "Instagram/Facebook"],
  ["event", "Event"], ["other", "Other"],
] as const;

// Australian banks, shown by name only (no logos).
const BANKS: [string, string][] = [
  ["CommBank", "CB"], ["Westpac", "W"], ["NAB", "NAB"], ["ANZ", "ANZ"], ["Macquarie", "M"], ["ING", "ING"],
  ["Bankwest", "BW"], ["St.George", "SG"], ["Bendigo Bank", "B"], ["Suncorp", "S"], ["BOQ", "BOQ"], ["ubank", "u"],
  ["Up", "Up"], ["HSBC", "HSBC"], ["Great Southern Bank", "GSB"], ["Heritage", "H"], ["Bank Australia", "BA"], ["Rabobank", "R"],
];

async function saveProfile(patch: Record<string, unknown>) {
  try {
    await fetch("/api/v1/profile", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  } catch { /* answers are optional; never block the flow */ }
}

function Welcome() {
  const [step, setStep] = useState<Step>("referral");
  const [firstName, setFirstName] = useState("");
  const [goals, setGoals] = useState<string[]>([]);
  const [heard, setHeard] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/profile", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { if (p?.display_name) setFirstName(String(p.display_name).split(" ")[0]); })
      .catch(() => {});
    fetch("/api/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => { if (u?.name) setFirstName((f) => f || String(u.name).split(" ")[0]); })
      .catch(() => {});
  }, []);

  const go = (s: Step) => { setStep(s); window.scrollTo(0, 0); };
  const next = () => {
    const i = ORDER.indexOf(step);
    const n = ORDER[i + 1];
    if (n) go(n);
  };
  const back = () => {
    const i = ORDER.indexOf(step);
    const p = ORDER[i - 1];
    if (p) go(p);
  };
  const finish = async () => {
    await saveProfile({ heard_from: heard, welcome_completed: true });
    // Subscribe screen (Figma "Subscribing to a plan from onboarding"); its
    // "Maybe later" and close both continue to the dashboard.
    window.location.assign("/subscribe?from=onboarding");
  };

  const dark = step === "connect";
  // Header right-hand action per step: Skip, nothing on the last question.
  const rightAction = step === "heard" ? null : "Skip";

  return (
    <div className={`v2 wl wl-step-${step}${dark ? " is-dark" : ""}`}>
      <header className="wl-top">
        <button type="button" className="wl-chip" onClick={back} disabled={step === "referral"} style={step === "referral" ? { visibility: "hidden" } : undefined}>Back</button>
        <span className="wl-logo"><MaalLogo height={26} /></span>
        {rightAction
          ? <button type="button" className="wl-chip" onClick={next}>{rightAction}</button>
          : <span className="wl-chip" aria-hidden="true" style={{ visibility: "hidden" }}>Skip</span>}
      </header>

      <main className="wl-main">
        {step === "referral" && <ReferFriendsStep />}

        {step === "goals" && (
          <div className="wl-col">
            <h1 className="wl-h1">Welcome to HelloMaal{firstName ? `, ${firstName}` : ""}! Where would you like to start?</h1>
            <p className="wl-sub">Choose what matters most to you right now. You can change this later.</p>
            <div className="wl-options" role="group" aria-label="Your goals">
              {GOALS.map((g) => {
                const on = goals.includes(g.id);
                return (
                  <button key={g.id} type="button" className={`wl-option${on ? " on" : ""}`} aria-pressed={on} aria-label={g.label}
                    onClick={() => setGoals((cur) => (on ? cur.filter((x) => x !== g.id) : [...cur, g.id]))}>
                    <span className="wl-option-icon" aria-hidden="true">{g.icon}</span>{g.label}
                    {on && <Check className="size-4 wl-tick" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <button type="button" className="v2-btn v2-btn-ink v2-btn-lg v2-btn-block wl-cta" disabled={!goals.length}
              onClick={async () => { await saveProfile({ goals }); next(); }}>Next</button>
          </div>
        )}

        {step === "connect" && (
          <ConnectAccountsFlow
            mode="onboarding"
            chrome={false}
            onSkip={() => go("heard")}
            onDone={() => go("heard")}
          />
        )}

        {step === "heard" && (
          <div className="wl-col">
            <h1 className="wl-h1">How did you hear about us?</h1>
            <p className="wl-sub">Please choose one option below.</p>
            <div className="wl-options wl-options-tight" role="radiogroup" aria-label="How did you hear about HelloMaal">
              {HEARD.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={heard === id}
                  className={`wl-option wl-option-plain${heard === id ? " on" : ""}`} onClick={() => setHeard(id)}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="v2-btn v2-btn-ink v2-btn-lg v2-btn-block wl-cta" disabled={!heard} onClick={finish}>Next</button>
            <button type="button" className="wl-skip-link" onClick={finish}>Skip and go to my dashboard</button>
          </div>
        )}
      </main>

      {step !== "referral" && (
        <footer className="wl-foot">
          <a href="/security" target="_blank" rel="noreferrer">Learn how HelloMaal keeps your data safe</a>
        </footer>
      )}
      <p className="wl-disclaimer">HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
    </div>
  );
}
