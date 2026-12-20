import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUp, Check, CircleCheck } from "lucide-react";
import { PublicNav, trialLink } from "../components/maal/site/PublicNav";
import { PublicFooter } from "../components/maal/site/PublicFooter";
import {
  AiAnswer, BudgetCard, FinancialHealthCard, GoalsCard, NetWorthCard, ScoreCard, WhereItSitsCard,
} from "../components/maal/landing/HomeCards";
import { useWaitlistGated } from "../lib/waitlist";
import "../components/maal/site/site.css";
import "../components/maal/landing/landing.css";

// Homepage, rebuilt from Figma "HelloMaal · Unified design" page 02 (signed off
// 14 Dec 2026) with previews of the real app cards. Prices must match
// lib/membership.js; test/membership.test.js checks this file. Crawlers that
// don't run JavaScript read lib/home-static.js instead: keep the hero and the
// section headings the same there (test/seo.test.js checks).

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "HelloMaal: ask AI about your money, with a free financial health score" },
      { name: "description", content: "Australian money app. Ask questions about your own finances and get answers from your real numbers, see your net worth, super and HECS in one place, and get a free 0–100 HelloMaal Score. General information, not financial advice." },
      { property: "og:title", content: "HelloMaal: ask AI about your money, with a free financial health score" },
      { property: "og:description", content: "Ask questions about your own finances, see your net worth, super and HECS in one place, and get a free 0–100 HelloMaal Score." },
    ],
  }),
  component: Index,
});

const ASK_PROMPTS = [
  "am I on track for retirement?",
  "where is my money going each month?",
  "how fast can I clear my HECS?",
  "should I pay off HECS early or invest?",
];

function useRotatingPrompt() {
  const [i, setI] = useState(0);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    // Phones show the short prompt from the mobile frame (Figma 18:120).
    const mq = window.matchMedia?.("(max-width: 720px)");
    if (!mq) return;
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    // Rotating prompts are content, not decoration, but they still stop under Reduce motion.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % ASK_PROMPTS.length), 3200);
    return () => clearInterval(t);
  }, []);
  return narrow ? "Ask HelloMaal anything…" : `Ask HelloMaal: ${ASK_PROMPTS[i]}`;
}

function Index() {
  const gated = useWaitlistGated();
  const trial = trialLink(gated, true);
  const prompt = useRotatingPrompt();
  const [question, setQuestion] = useState("");

  // The hero Ask bar is a door into HelloMaal: asking starts the trial (or the
  // waitlist while sign-ups are gated), and the question is kept for after sign-up.
  const ask = (e: FormEvent) => {
    e.preventDefault();
    try { if (question.trim()) sessionStorage.setItem("maal_first_question", question.trim().slice(0, 300)); } catch { /* private mode */ }
    window.location.href = trial.href;
  };

  return (
    <div className="hm-site">
      <PublicNav current="home" />

      <main>
        {/* Hero */}
        <section className="hl-hero hs-forest" aria-labelledby="hl-title">
          <div className="hl-guilloche" aria-hidden />
          <div className="hl-hero-copy">
            <p className="hl-badge">Australian tax and super rules, built in</p>
            <h1 id="hl-title" className="hl-h1">Ask anything about your money. <em>Get answers from your own numbers.</em></h1>
            <p className="hl-sub">
              HelloMaal puts your accounts, super, HECS, property and debts in one place, scores your financial health out
              of 100, and answers your questions using Australian tax and super rules. The rules are worked out in tested
              code, not guessed by AI.
            </p>
            <div className="hl-ctas">
              <a href="/score" className="hs-btn hs-btn-light">Get your free HelloMaal Score</a>
              <a href={trial.href} className="hs-btn hs-btn-glass">{trial.label}</a>
            </div>
            <div className="hl-ask-wrap">
              <form className="hl-ask" onSubmit={ask} role="search">
                <label htmlFor="hl-ask-input" className="hs-sr-only">Ask HelloMaal a question</label>
                <input
                  id="hl-ask-input"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={prompt}
                  maxLength={300}
                  autoComplete="off"
                />
                <button type="submit" aria-label="Ask"><ArrowUp size={16} strokeWidth={2} aria-hidden /></button>
              </form>
              <p className="hl-ask-note">See everything. Ask anything.</p>
            </div>
          </div>

          <figure className="hl-preview" aria-label="Example HelloMaal Home screen with sample figures">
            <figcaption className="hs-sr-only">
              Sample member’s Home screen: net worth $184,320, up $2,140 this month; HelloMaal Score 72 out of 100, up 8;
              December budget $1,014 left to spend.
            </figcaption>
            <div className="hc-nw-wrap" aria-hidden><NetWorthCard /></div>
            <div className="hl-preview-col" aria-hidden>
              <FinancialHealthCard />
              <div className="hc-budget-wrap"><BudgetCard /></div>
            </div>
          </figure>
        </section>

        {/* Give your cash a purpose */}
        <section className="hl-cash" aria-labelledby="hl-cash-title">
          <div className="hl-inner">
            <div className="hl-cash-copy">
              <p className="hl-eyebrow">Goals</p>
              <h2 id="hl-cash-title" className="hl-h2">Give your cash <em>a purpose.</em></h2>
              <p className="hl-lead">See what you’ve set aside for bills, emergencies and goals. Then see where spare cash could do more for you.</p>
            </div>
            <figure style={{ margin: 0 }} aria-label="Example goals card with sample figures">
              <figcaption className="hs-sr-only">Sample goals: emergency fund $18,900 of $25,200; home deposit $34,500 of $120,000, behind; Japan trip $2,400 of $6,000.</figcaption>
              <div aria-hidden><GoalsCard /></div>
            </figure>
          </div>
        </section>

        {/* Everything in one place */}
        <section className="hl-section hl-features" aria-labelledby="hl-features-title">
          <div className="hl-inner">
            <div className="hl-head">
              <p className="hl-eyebrow">Everything in one place</p>
              <h2 id="hl-features-title" className="hl-h2">See how it all <em>fits together.</em></h2>
              <p className="hl-lead">
                Add your accounts and assets by hand today, with read-only bank connections on the way. Every number is linked
                to the others, so your score, plan and answers reflect everything you own and owe.
              </p>
            </div>
            <div className="hl-grid2">
              <article className="hl-feature">
                <div className="hl-feature-top"><p className="hl-eyebrow">HelloMaal Score</p></div>
                <h3>Your money in one number.</h3>
                <p>A 0–100 read across five pillars: savings, debt, super, wealth trajectory and protection.</p>
                <p className="hs-sr-only">Sample score 72 out of 100: savings 80, debt 74, super 62, wealth trajectory 70, protection 68.</p>
                <div aria-hidden><ScoreCard /></div>
              </article>
              <article className="hl-feature">
                <div className="hl-feature-top"><p className="hl-eyebrow">Ask HelloMaal</p></div>
                <h3>AI chat that knows the whole picture.</h3>
                <p>Ask HelloMaal answers with your real numbers, Australian tax and super rules, and plain English.</p>
                <AiAnswer />
              </article>
              <article className="hl-feature">
                <div className="hl-feature-top"><p className="hl-eyebrow">Accounts</p></div>
                <h3>Every account and asset, one picture.</h3>
                <p>Bank accounts, property, shares, super, cash and debts, including HECS, added by hand. Read-only bank connections are on the way.</p>
                <p className="hs-sr-only">Sample: assets $202,520 (super $79,228, investments $80,082, cash $43,210); debts $18,200 HECS-HELP.</p>
                <div aria-hidden><WhereItSitsCard /></div>
              </article>
              <article className="hl-feature">
                <div className="hl-feature-top">
                  <p className="hl-eyebrow">Profit-based investing</p>
                  <span className="hl-soon">Coming soon</span>
                </div>
                <h3>Grow without interest.</h3>
                <p>Explore profit-based investment options from our partners, shown as general information so the decisions stay yours.</p>
                <ul className="hl-ticks">
                  <li><CircleCheck size={18} strokeWidth={1.75} aria-hidden />Profit-sharing, not interest</li>
                  <li><CircleCheck size={18} strokeWidth={1.75} aria-hidden />General information only, not advice</li>
                </ul>
              </article>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="hl-section hl-alt hl-how" id="how" aria-labelledby="hl-how-title">
          <div className="hl-inner">
            <div className="hl-head">
              <p className="hl-eyebrow">How it works</p>
              <h2 id="hl-how-title" className="hl-h2">From scattered accounts to <em>one honest number.</em></h2>
            </div>
            <ol className="hl-grid3" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              <li className="hl-step">
                <span className="hl-step-num" aria-hidden>1</span>
                <h3 className="hl-h3s">Add what you have</h3>
                <p>Add your accounts, income, super, HECS, mortgage and savings by hand in a few minutes. Read-only bank connections are coming.</p>
              </li>
              <li className="hl-step">
                <span className="hl-step-num" aria-hidden>2</span>
                <h3 className="hl-h3s">Get your HelloMaal Score</h3>
                <p>A weighted 0–100 read of your financial health, with what’s helping and what’s holding you back.</p>
              </li>
              <li className="hl-step">
                <span className="hl-step-num" aria-hidden>3</span>
                <h3 className="hl-h3s">Ask, then improve</h3>
                <p>Ask HelloMaal what to look at next and see ways to grow, so your score keeps climbing.</p>
              </li>
            </ol>
          </div>
        </section>

        {/* Why */}
        <section className="hl-section hl-why" aria-labelledby="hl-why-title">
          <div className="hl-inner">
            <div className="hl-head">
              <p className="hl-eyebrow">Why HelloMaal</p>
              <h2 id="hl-why-title" className="hl-h2">Built to grow your money, <em>on your terms.</em></h2>
            </div>
            <div className="hl-grid4">
              <div className="hl-why-item">
                <h3 className="hl-h3s">Honest about debt</h3>
                <p>HelloMaal looks at the debts you already have honestly, and never pushes you towards new loans or credit cards.</p>
              </div>
              <div className="hl-why-item">
                <h3 className="hl-h3s">Tax and super, kept current</h3>
                <p>Super, HECS-HELP, EOFY and the ATO, with tax and super figures kept up to date for each financial year.</p>
              </div>
              <div className="hl-why-item">
                <h3 className="hl-h3s">Secure and read-only</h3>
                <p>When bank connections launch, they’ll be read-only and come through accredited data recipients under the Consumer Data Right. HelloMaal can never move your money, never stores your bank password and never sells your data.</p>
              </div>
              <div className="hl-why-item">
                <h3 className="hl-h3s">Not a credit score</h3>
                <p>A credit score exists for lenders. The HelloMaal Score measures your whole financial wellbeing, and it exists for you.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section className="hl-section hl-alt hl-pricing" id="pricing" aria-labelledby="hl-pricing-title">
          <div className="hl-inner">
            <div className="hl-head">
              <p className="hl-eyebrow">Pricing</p>
              <h2 id="hl-pricing-title" className="hl-h2">One membership. <em>Try it free for 14 days.</em></h2>
            </div>
            <div className="hl-plan">
              <div className="hl-plan-title">
                <h3 className="hl-h3s">HelloMaal Membership</h3>
                <span className="hl-tag">2 months free yearly</span>
              </div>
              <p className="hl-price"><span className="hl-price-num">$14.99</span><span>a month</span></p>
              <p className="hl-muted">Or $149.90/year billed annually. Starts with a 14-day free trial, no card needed. Cancel anytime.</p>
              {gated && <p className="hl-muted">Opening to everyone in February 2027. Until then, we let people in from the waitlist.</p>}
              <ul className="hl-includes">
                {[
                  "Access to AI chat with Ask HelloMaal",
                  "Your HelloMaal Score, plan and net worth in one place",
                  "Tax and super tools and retirement projections",
                  "Profit-based investment options from our partners (coming soon, general information only)",
                ].map((item) => (
                  <li key={item}><span className="hl-check" aria-hidden><Check size={13} strokeWidth={2.25} /></span>{item}</li>
                ))}
              </ul>
              <a href={trial.href} className="hs-btn hs-btn-primary hs-btn-block">{trial.label}</a>
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className="hl-closing" aria-labelledby="hl-close-title">
          <div className="hl-band hs-forest">
            <div className="hl-guilloche" aria-hidden />
            <div className="hl-band-copy">
              <h2 id="hl-close-title" className="hl-h2">Stop guessing. <em>Start knowing.</em></h2>
              <p>Two minutes to your first HelloMaal Score. No bank login, no card.</p>
            </div>
            <a href="/score" className="hs-btn hs-btn-light">Get your free HelloMaal Score</a>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
