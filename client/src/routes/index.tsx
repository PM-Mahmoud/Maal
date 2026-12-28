import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUp, CalendarCheck, Check, Gauge, Landmark, ReceiptText } from "lucide-react";
import { PublicNav, trialLink } from "../components/maal/site/PublicNav";
import { PublicFooter } from "../components/maal/site/PublicFooter";
import { GoalsCard } from "../components/maal/landing/HomeCards";
import { AllocationCard, EquityCard, SpendCard, VaultCard, WillCard, ZakatCard } from "../components/maal/landing/FeatureCards";
import { AccountCards, AppWindow, AskDemo, Forecast, ScoreRings } from "../components/maal/landing/HomeScenes";
import { Rosette } from "../components/maal/landing/Rosette";
import { HeroFilm } from "../components/maal/landing/HeroFilm";
import { useWaitlistGated } from "../lib/waitlist";
import { HOME_SAMPLE, sampleDates } from "../../../shared/home-sample.mjs";
import "../components/maal/site/site.css";
import "../components/maal/landing/landing.css";
import "../components/maal/landing/home.css";

// Homepage. The words were written and signed off by Mahmoud on 22 Dec 2026
// (docs/brand/VOICE.md, "Homepage copy"): change them only when he asks. Each
// product line sits with a picture of the real app card. Prices must match
// lib/membership.js; test/membership.test.js checks this file. Crawlers that
// don't run JavaScript read lib/home-static.js instead: keep the words the
// same there (test/seo.test.js checks).

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "HelloMaal: one place to make sense of your money" },
      { name: "description", content: "See your cash flow, assets and debts in one clean dashboard, map out your path to retirement, and ask questions about your money with AI that uses Australian tax and super rules. General information, not financial advice." },
      { property: "og:title", content: "HelloMaal: one place to make sense of your money" },
      { property: "og:description", content: "See your cash flow, assets and debts in one clean dashboard, map out your path to retirement, and ask questions about your money with AI." },
    ],
  }),
  component: Index,
});

const ASK_PROMPTS = [
  "am I on track for retirement?",
  "where is my money going each month?",
  "how fast can I clear my HECS?",
  "what does my home insurance cover?",
];

const NEXT = [
  { label: "Open Banking feeds", icon: Landmark },
  { label: "Tax-time automation", icon: ReceiptText },
  { label: "Licensed planner sessions", icon: CalendarCheck },
  { label: "Credit score monitoring", icon: Gauge },
];

const { score } = HOME_SAMPLE;
const SCORE_PARTS = score.parts.map((p) => `${p.name.toLowerCase()} ${p.points}`).join(", ");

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
  return narrow ? "How fast can I clear my HECS?" : `Ask HelloMaal: ${ASK_PROMPTS[i]}`;
}

function Index() {
  const gated = useWaitlistGated();
  const trial = trialLink(gated, true);
  const prompt = useRotatingPrompt();
  const { zakatDue } = sampleDates();
  const [question, setQuestion] = useState("");

  // The Ask bar is a door into HelloMaal: asking starts the trial (or the
  // waitlist while sign-ups are gated), and the question is kept for after sign-up.
  const ask = (e: FormEvent) => {
    e.preventDefault();
    try { if (question.trim()) sessionStorage.setItem("maal_first_question", question.trim().slice(0, 300)); } catch { /* private mode */ }
    window.location.href = trial.href;
  };

  return (
    <div className="hm-site hm-home">
      <PublicNav current="home" />

      <main>
        {/* Hero */}
        <section className="hl-hero hs-forest" aria-labelledby="hl-title">
          <div className="hl-guilloche" aria-hidden />
          <div className="hl-hero-copy">
            <h1 id="hl-title" className="hl-h1">One place to make sense of your money.</h1>
            <p className="hl-sub">
              See your cash flow, assets, and debts in one clean dashboard. Plan for big life milestones, map out your path to
              retirement, and ask real questions about your finances with AI.
            </p>
            <div className="hl-ctas">
              <a href={trial.href} className="hs-btn hs-btn-light">{trial.label}</a>
              <a href="/score" className="hs-btn hs-btn-glass">Get your free HelloMaal Score</a>
            </div>
            <p className="hl-note">Connect manually or upload a bank statement in seconds. Automated, read-only Open Banking is coming soon.</p>
          </div>
          <HeroFilm />

          <figure className="hx-preview" aria-label="Example HelloMaal Home screen with sample figures">
            <figcaption className="hs-sr-only">
              Sample member’s Home screen: net worth $184,320, up $2,140 this month; HelloMaal Score {score.total} out of 100,
              up {score.change}; $1,014 of this month’s budget left to spend.
            </figcaption>
            <AppWindow />
          </figure>
        </section>

        {/* Track */}
        <section className="hl-section hl-features" id="track" aria-labelledby="hl-track-title">
          <div className="hl-inner">
            <div className="hl-head"><h2 id="hl-track-title" className="hl-h2">Clear snapshot of everything you own and owe.</h2></div>
            <div className="hx-bento">
              <article className="hx-wide">
                <div className="hx-wide-copy">
                  <h3>All-in-One Net Worth.</h3>
                  <p>
                    Bring together cash accounts, super, property, investments, and debts together in one view.
                    Track your net worth over time.
                  </p>
                </div>
                <p className="hs-sr-only">Sample: net worth $184,320; assets $202,520 (super $79,228, investments $80,082, cash $43,210); debts $18,200 HECS-HELP.</p>
                <AccountCards />
              </article>
              <article className="hx-tile">
                <h3>Cash Flow & Spend Intelligence.</h3>
                <p>
                  Categorise spending automatically, forecast recurring bills, and monitor real-time spending
                  against your monthly budget.
                </p>
                <p className="hs-sr-only">Sample: $2,486 spent of a $3,500 monthly budget across housing, food, bills and transport, with $1,014 left and an electricity bill of $184 coming up.</p>
                <div className="hx-pic" aria-hidden><SpendCard /></div>
              </article>
              <article className="hx-tile">
                <h3>Portfolio & Asset Allocation.</h3>
                <p>
                  Track shares, ETFs, and crypto in one view with clear visibility into your exposure,
                  diversification, and asset mix.
                </p>
                <p className="hs-sr-only">Sample: a portfolio of $80,082, with 46% in shares, 37% in ETFs and 17% in crypto.</p>
                <div className="hx-pic" aria-hidden><AllocationCard /></div>
              </article>
              <article className="hx-tile">
                <h3>Equity Compensation.</h3>
                <p>
                  Monitor vested vs. unvested RSUs and options so you always know what’s liquid now and what’s
                  on your vesting schedule.
                </p>
                <p className="hs-sr-only">Sample: 1,500 of 2,400 RSUs vested, 900 still to vest.</p>
                <div className="hx-pic" aria-hidden><EquityCard /></div>
              </article>
            </div>
          </div>
        </section>

        {/* Plan */}
        <section className="hl-section hx-plan" id="plan" aria-labelledby="hl-plan-title">
          <div className="hl-inner">
            <div className="hl-head"><h2 id="hl-plan-title" className="hl-h2">Institutional-grade scenario modelling for real life.</h2></div>
            <Forecast>
              <h3>Long-Horizon Forecasting.</h3>
              <p>
                Stress-test major decisions like a home purchase, private education, or career break and
                project their compounding impact through to retirement.
              </p>
            </Forecast>
            <div className="hx-three">
              <article className="hx-glass">
                <h3>Goal Trajectory.</h3>
                <p>
                  Saving for a house deposit or a trip to Japan? HelloMaal calculates how much to set aside
                  each month and when you’ll get there.
                </p>
                <p className="hs-sr-only">Sample goals: emergency fund $18,900 of $25,200; home deposit $34,500 of $120,000, behind; Japan trip $2,400 of $6,000.</p>
                <div aria-hidden><GoalsCard /></div>
              </article>
              <article className="hx-glass">
                <h3>Financial Health Score.</h3>
                <p>
                  Get a prioritised action roadmap built on a 100-point benchmark across liquidity,
                  debt-to-income, super adequacy, wealth accumulation, and risk protection.
                </p>
                <p className="hs-sr-only">Sample score {score.total} out of 100: {SCORE_PARTS}.</p>
                <div aria-hidden><ScoreRings /></div>
              </article>
              <article className="hx-glass">
                <h3>Automated Zakat Engine.</h3>
                <p>
                  Calculate your obligation using live balances and spot prices for gold and silver, complete
                  with scheduled due-date reminders.
                </p>
                <p className="hs-sr-only">Sample: zakat of $1,836 on cash, shares and crypto, due {zakatDue} with a reminder a week before.</p>
                <div aria-hidden><ZakatCard /></div>
              </article>
            </div>
          </div>
        </section>

        {/* Ask. The label says "Ask questions about your money" so AI search tools still find those words. */}
        <section className="hl-section" id="ask" aria-labelledby="hl-ask-title">
          <div className="hl-inner hl-split">
            <div className="hl-split-copy">
              <h2 id="hl-ask-title" className="hl-h2">An AI assistant grounded in your actual numbers.</h2>
              <p className="hl-lead">
                HelloMaal AI combines your live financial profile with Australian tax and superannuation rules to deliver
                contextual answers. Model how fast you can clear your HECS/HELP balance, or ask questions about any document
                stored in your Vault. <em>(AI can make mistakes—always verify critical figures.)</em>
              </p>
            </div>
            <div className="hx-stage">
              <AskDemo />
              <form className="hl-askform" onSubmit={ask} role="search">
                <label htmlFor="hl-ask-input">Ask questions about your money</label>
                <div className="hl-ask">
                  <input
                    id="hl-ask-input"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder={prompt}
                    maxLength={300}
                    autoComplete="off"
                  />
                  <button type="submit" aria-label="Ask"><ArrowUp size={16} strokeWidth={2} aria-hidden /></button>
                </div>
                <p className="hl-ask-note">HelloMaal keeps your question until you’ve signed up.</p>
              </form>
            </div>
          </div>
        </section>

        {/* Protect */}
        <section className="hl-section hl-features hl-alt" id="protect" aria-labelledby="hl-protect-title">
          <div className="hl-inner">
            <div className="hl-head"><h2 id="hl-protect-title" className="hl-h2">Centralise your critical records and estate readiness.</h2></div>
            <div className="hl-grid2">
              <article className="hl-feature">
                <h3>Encrypted Document Vault.</h3>
                <p>
                  Securely house tax returns, super statements, insurance policies, and estate records and ask
                  HelloMaal AI questions about them anytime.
                </p>
                <p className="hs-sr-only">Sample Vault: a tax return, a super statement, a home insurance policy and a signed will.</p>
                <div aria-hidden><VaultCard /></div>
              </article>
              <article className="hl-feature">
                <h3>Guided Will Builder (Beta).</h3>
                <p>
                  Complete a streamlined questionnaire to generate a legally structured standard or
                  Shariah-compliant Islamic will.
                </p>
                <p className="hs-sr-only">Sample: the will questionnaire with its six steps complete.</p>
                <div aria-hidden><WillCard /></div>
              </article>
            </div>
          </div>
        </section>

        {/* Grow */}
        <section className="hl-section hl-grow" id="grow" aria-labelledby="hl-grow-title">
          <div className="hl-inner hx-grow">
            <div className="hl-head">
              <span className="hl-soon">Coming soon</span>
              <h2 id="hl-grow-title" className="hl-h2">Curated access to high-conviction wealth opportunities.</h2>
              <p className="hl-lead">
                A vetted ecosystem of in-house financial tools and partner-led investment products designed to put your idle
                capital to work and grow your wealth.
              </p>
            </div>
            <Rosette size={620} lobes={7} colour="#07583F" line={0.8} turn={2.2} />
          </div>
        </section>

        {/* Coming next */}
        <section className="hl-section hl-next" id="next" aria-labelledby="hl-next-title">
          <div className="hl-inner">
            <div className="hl-head">
              <h2 id="hl-next-title" className="hl-h2">What we’re building right now.</h2>
              <p className="hl-lead">
                Direct, read-only Open Banking feeds are next. Tax-time automation, 1:1 licensed financial planner sessions, and
                live credit score monitoring are on the way.
              </p>
            </div>
            <ul className="hl-grid4" aria-hidden>
              {NEXT.map((n) => <li key={n.label} className="hl-next-item"><span className="hc-tile"><n.icon size={18} strokeWidth={1.75} /></span>{n.label}</li>)}
            </ul>
          </div>
        </section>

        {/* Pricing */}
        <section className="hl-section hl-alt hl-pricing" id="pricing" aria-labelledby="hl-pricing-title">
          <div className="hl-inner">
            <div className="hl-head">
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
                  "Net worth, cash flow, portfolio and equity in one dashboard",
                  "Forecasting, goals and your Financial Health Score",
                  "HelloMaal AI, grounded in your actual numbers",
                  "Encrypted Document Vault and Guided Will Builder (Beta)",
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
              <h2 id="hl-close-title" className="hl-h2">Build clarity from day one.</h2>
              <p>
                {gated
                  ? "Join the waitlist for full platform access, or unlock your free HelloMaal Score while you wait."
                  : "Start your free trial for full platform access, or unlock your free HelloMaal Score."}
              </p>
            </div>
            <div className="hl-band-ctas">
              <a href={trial.href} className="hs-btn hs-btn-light">{trial.label}</a>
              <a href="/score" className="hs-btn hs-btn-glass">Get your free HelloMaal Score</a>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
