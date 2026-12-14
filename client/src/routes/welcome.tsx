import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Check, CircleHelp, Eye, Gauge, Landmark, MessageCircle, ShieldCheck, Sprout, Unlink, Wallet } from "lucide-react";
import { supabase } from "@/integrations/api";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { ConnectAccountsFlow } from "@/components/maal/connect/ConnectAccountsFlow";
import "@/components/maal/site/site.css";
import "@/components/maal/welcome/welcome.css";

// /welcome — first-run steps after sign-up (Figma page 17: Goals 78:310,
// Connect accounts 78:628, How you heard 78:1106). Full screen, no app sidebar.
// Every step can be skipped. The referral step waits for HEL-212.
// Goal / heard-from ids must match lib/welcome.js (server sanitises).
// Bank connections aren't live yet, so the Connect step says so and offers
// the manual account dialogs instead of claiming a bank link.

export const Route = createFileRoute("/welcome")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ href: "/login" });
  },
  component: Welcome,
});

type Step = "goals" | "connect" | "heard";
const ORDER: Step[] = ["goals", "connect", "heard"];

const GOALS: { id: string; label: string; icon: ReactNode }[] = [
  { id: "understand", label: "Understand my money", icon: <Gauge size={18} strokeWidth={1.75} /> },
  { id: "debt", label: "Pay down debt", icon: <Wallet size={18} strokeWidth={1.75} /> },
  { id: "super", label: "Grow my super", icon: <Landmark size={18} strokeWidth={1.75} /> },
  { id: "invest", label: "Invest in interest-free products", icon: <Sprout size={18} strokeWidth={1.75} /> },
  { id: "ask", label: "Use HelloMaal AI", icon: <MessageCircle size={18} strokeWidth={1.75} /> },
  { id: "unsure", label: "Not sure yet", icon: <CircleHelp size={18} strokeWidth={1.75} /> },
];

const HEARD = [
  ["reddit", "Reddit"], ["friends", "Friends & family"], ["google", "Google"], ["x", "X"],
  ["tiktok", "TikTok"], ["streaming_tv", "Streaming TV"], ["instagram_facebook", "Instagram or Facebook"],
  ["event", "Event"], ["other", "Other"],
] as const;

const SAFETY = [
  { icon: <Eye size={20} strokeWidth={1.75} />, title: "Read-only access", body: "When bank connections launch, HelloMaal will see balances and transactions. It can’t move money or make payments." },
  { icon: <ShieldCheck size={20} strokeWidth={1.75} />, title: "Through an accredited provider", body: "Your bank will share data only with your consent under Australia’s Consumer Data Right, via an accredited data recipient." },
  { icon: <Unlink size={20} strokeWidth={1.75} />, title: "You stay in control", body: "You’ll be able to remove a connection at any time, and we’ll stop collecting its data." },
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
  const [step, setStep] = useState<Step>("goals");
  const [firstName, setFirstName] = useState("");
  const [goals, setGoals] = useState<string[]>([]);
  const [heard, setHeard] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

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

  const index = ORDER.indexOf(step);
  const go = (s: Step) => { setStep(s); setAdding(false); window.scrollTo(0, 0); };
  const next = () => { const n = ORDER[index + 1]; if (n) go(n); };
  const back = () => { const p = ORDER[index - 1]; if (p) go(p); };
  const finish = async () => {
    await saveProfile({ heard_from: heard, welcome_completed: true });
    // Subscribe screen; its "Maybe later" and close both continue to the dashboard.
    window.location.assign("/subscribe?from=onboarding");
  };

  return (
    <div className="hm-site wc">
      <header className="wc-top">
        {index > 0
          ? <button type="button" className="wc-chip" onClick={back}><ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />Back</button>
          : <span className="wc-chip-space" aria-hidden="true" />}
        <a href="/" className="wc-logo" aria-label="HelloMaal home"><MaalLogo height={32} /></a>
        {step !== "heard"
          ? <button type="button" className="wc-chip" onClick={next}>Skip</button>
          : <span className="wc-chip-space" aria-hidden="true" />}
      </header>

      <main className="wc-main">
        <div className="wc-col">
          <div className="wc-progress" aria-hidden="true">
            {ORDER.map((s, i) => <span key={s} className={i <= index ? "on" : ""} />)}
          </div>
          <p className="wc-eyebrow">Step {index + 1} of {ORDER.length}</p>

          {step === "goals" && (
            <>
              <h1 className="wc-h1">Welcome to HelloMaal{firstName ? `, ${firstName}` : ""}. Where would you like to start?</h1>
              <p className="wc-sub">Choose what matters most to you right now. You can pick more than one and change it later.</p>
              <div className="wc-goals" role="group" aria-label="Your goals">
                {GOALS.map((g) => {
                  const on = goals.includes(g.id);
                  return (
                    <button key={g.id} type="button" className={`wc-goal${on ? " on" : ""}`} aria-pressed={on}
                      onClick={() => setGoals((cur) => (on ? cur.filter((x) => x !== g.id) : [...cur, g.id]))}>
                      <span className="wc-goal-icon" aria-hidden="true">{g.icon}</span>
                      <span className="wc-goal-label">{g.label}</span>
                      {on && <Check className="wc-tick" size={18} strokeWidth={2} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" disabled={!goals.length}
                onClick={async () => { await saveProfile({ goals }); next(); }}>Next</button>
            </>
          )}

          {step === "connect" && (
            <>
              <h1 className="wc-h1">See all your money in one place</h1>
              <p className="wc-sub">Bank connections are coming soon. For now, you can add accounts by hand or import a statement, or skip this step.</p>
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
                <ConnectAccountsFlow mode="app" initialStep="manual" onClose={() => setAdding(false)} onDone={() => go("heard")} />
              )}
            </>
          )}

          {step === "heard" && (
            <>
              <h1 className="wc-h1 wc-h1-sm">How did you hear about us?</h1>
              <p className="wc-sub">Choose one. It helps us reach more people like you.</p>
              <div className="wc-chips" role="radiogroup" aria-label="How did you hear about HelloMaal">
                {HEARD.map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={heard === id}
                    className={`wc-pick${heard === id ? " on" : ""}`} onClick={() => setHeard(id)}>
                    {heard === id && <Check size={16} strokeWidth={2} aria-hidden="true" />}{label}
                  </button>
                ))}
              </div>
              <button type="button" className="hs-btn hs-btn-primary hs-btn-block" disabled={!heard} onClick={finish}>Next</button>
              <button type="button" className="wc-skip" onClick={finish}>Skip and go to my dashboard</button>
            </>
          )}
        </div>
      </main>

      <footer className="wc-foot">
        <a href="/security" target="_blank" rel="noreferrer">Learn how HelloMaal keeps your data safe</a>
        <p>HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
      </footer>
    </div>
  );
}
