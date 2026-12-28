# HelloMaal voice

First written 21 Dec 2026; homepage copy added 22 Dec 2026. Read this before writing any public or in-app copy. DESIGN.md §12 points here.

## Homepage copy: the source wording

Mahmoud wrote and signed off the homepage copy on 22 Dec 2026. It lives in `lib/home-static.js` and `client/src/routes/index.tsx`, and it is the source for the app, documents, legal pages and launch material. Don't reword it unless he asks. Where it breaks a rule below (for example the em dash in the AI warning), his wording wins.

- **Opening line:** "One place to make sense of your money."
- **Product names in public copy:** All-in-One Net Worth, Cash Flow & Spend Intelligence, Portfolio & Asset Allocation, Equity Compensation, Long-Horizon Forecasting, Goal Trajectory, Financial Health Score, Automated Zakat Engine, HelloMaal AI, Encrypted Document Vault, Guided Will Builder (Beta). Short sidebar labels in the app stay short.
- **HelloMaal AI** is the product. "Ask HelloMaal" is the bar and the button.
- **Bank feeds** are "automated, read-only Open Banking", coming soon.
- **Never show customers the word "draft"** for something of ours. It is "Beta" when it works and "Coming soon" when it doesn't.
- **Legal pages** use the product names but don't repeat the marketing claims as promises. Keep the lawyer and scholar checks beside the will builder.

## What we're building, in our own words

Use these lines as the source for About pages, pitch decks and investor notes. Pull short lines from them; don't paste the whole block onto a page.

- **Who it's for.** Any Australian who wants to understand their money, take charge of it and grow it. It caters for Muslims; it isn't only for them.
- **The problem.** Most of us keep money in six or seven places: a bank or two, a super fund, a HECS debt with the ATO, a mortgage, maybe some shares. Each one shows a slice. None shows the whole thing, and none can answer the question you actually have.
- **What HelloMaal is.** The financial context layer for Australians: everything you own and owe in one place, a HelloMaal Score out of 100, and answers from your own numbers.
- **What we believe.** Everyone should have the clear picture that used to take an accountant and a planner. So the HelloMaal Score is free for everyone.
- **Where it's going.** Read-only bank connections, then products we build ourselves or choose carefully from partners.
- **Our own AI (internal only).** The long-term plan for our own Australian financial AI stays out of public copy until Mahmoud says otherwise (decided 21 Dec 2026).
- **How we make money (investors, not the public site).** Give away the intelligence, earn from helping people act on it, and own the infrastructure underneath.
- **Values, built in.** The products are built to work without interest, and HelloMaal is honest about the cost of debt people already have. Public copy never mentions interest-free or profit-based products, in headings or body text. It's part of how the products work, and we don't announce it (decided 21 Dec 2026).

## How we sound

We sound like a friend who's good with money and talks to you straight. We take a cue from PocketSmith's plain warmth, Gather Wealth's short, friendly lines, Origin's concrete figures and CFO Silvia's confidence. We don't copy their lines.

1. **Talk to one person.** "You" and "we". Never "users" or "customers" in public copy.
2. **Name real things.** HECS, the ATO, super, ASFA, a house deposit, a trip to Japan, $18,200. If a line would still work on a US bank's site, rewrite it.
3. **Short sentences, normal rhythm.** One idea per sentence. Mix lengths. Don't stack three-word slogans.
4. **Say what's live and what isn't.** "Read-only bank connections are coming." Never imply a feature exists before it does.
5. **Explain, don't advise.** HelloMaal shows and explains. It never says what someone should do with their money. The AI is "HelloMaal AI" or "Ask HelloMaal", never "advisor".
6. **Calm about money.** No fear, no hype, no urgency tricks.
7. **Headings are one plain sentence.** One colour, no italic or accent-coloured second half (decided 21 Dec 2026). Global CSS keeps an `<em>` inside a heading plain.
8. **First look is short.** One line up front, the rest behind "More" (`client/src/components/maal/MoreText.tsx`) or a "How it's calculated" dialog. Required warnings and the disclaimer always stay visible.

## Words and patterns we avoid

These read as machine-written or as sales copy. The AI-slop check flags them.

- **Words:** unlock, empower, seamless, journey, elevate, supercharge, game-changer, holistic, leverage, effortless, revolutionise, delve, robust, landscape, "next level", "take control of your financial future".
- **Patterns:** "It's not X, it's Y" and "X, not Y" taglines. "Stop X. Start Y." Headlines written as commands ("Unlock your wealth"). Triplets that say nothing ("Smart. Simple. Secure."). "Whether you're X or Y". Rhetorical questions as headlines.
- **Punctuation in copy:** no em dashes, semicolons, arrows or bars. Use a full stop or a comma.
- **Claims:** no "best", "#1", "guaranteed", "risk-free", or promises about returns or scores going up.

## Compliance lines that stay as written

- The mandatory disclaimer on every page: "HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money."
- The general information warning on score, steps, goals and calculator pages ("...does not consider your objectives, financial situation or needs").
- Waitlist wording: sign-ups open from a waitlist, public sign-up planned for February 2027. Never "invite-only".

## Before and after

| Before | After | Why |
|---|---|---|
| Stop guessing. Start knowing. | Where you stand, in two minutes. | Slogan pair, and an imperative headline |
| Built to grow your money, on your terms. | Built for the person whose money it is. | "On your terms" names nothing |
| AI chat that knows the whole picture. | An AI that knows your numbers. | Says what it actually knows |
| A 0–100 read across five pillars | A score out of 100 across savings, debt, super, wealth trajectory and protection | "Read" and "pillars" are jargon |
| Be first to get your HelloMaal Score. | Early access to HelloMaal. | The score is already free for everyone at /score |
