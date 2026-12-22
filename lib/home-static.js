'use strict';

/**
 * Homepage text for crawlers that don't run JavaScript — owns: the HTML put
 * inside the React shell's <div id="root"> on `/`, and the homepage's JSON-LD.
 * Does NOT own: the page people see (client/src/routes/index.tsx). React
 * replaces this markup when it mounts, so it reuses the page's own class names
 * to look close to the real page for that moment.
 *
 * Most AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read raw HTML only, and
 * the shell alone gives them 39 characters of text. Keep the hero and section
 * headings word for word the same as index.tsx: test/seo.test.js checks, and a
 * page that shows crawlers different words from people is cloaking.
 */

const { MEMBERSHIP, TRIAL_DAYS } = require('./membership');
const company = require('./company');

const SITE_ORIGIN = 'https://www.hellomaal.com';

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

const HOME = {
  h1: 'One place to make sense of your money.',
  sub: 'See your cash flow, assets, and debts in one clean dashboard. Plan for big life milestones, map out your path to retirement, and ask real questions about your finances with AI.',
  note: 'Connect manually or upload a bank statement in seconds. Automated, read-only Open Banking is coming soon.',
  scoreCta: 'Get your free HelloMaal Score',
  askLabel: 'Ask questions about your money',
  askExamples: [
    'am I on track for retirement?',
    'where is my money going each month?',
    'how fast can I clear my HECS?',
    'what does my home insurance cover?',
  ],
  sections: [
    {
      id: 'track',
      h2: 'Clear snapshot of everything you own and owe.',
      items: [
        ['All-in-One Net Worth.', 'Bring together cash accounts, super, property, investments, and debts together in one view. Track your net worth over time.'],
        ['Cash Flow & Spend Intelligence.', 'Categorise spending automatically, forecast recurring bills, and monitor real-time spending against your monthly budget.'],
        ['Portfolio & Asset Allocation.', 'Track shares, ETFs, and crypto in one view with clear visibility into your exposure, diversification, and asset mix.'],
        ['Equity Compensation.', 'Monitor vested vs. unvested RSUs and options so you always know what’s liquid now and what’s on your vesting schedule.'],
      ],
    },
    {
      id: 'plan',
      h2: 'Institutional-grade scenario modelling for real life.',
      items: [
        ['Long-Horizon Forecasting.', 'Stress-test major decisions like a home purchase, private education, or career break and project their compounding impact through to retirement.'],
        ['Goal Trajectory.', 'Saving for a house deposit or a trip to Japan? HelloMaal calculates how much to set aside each month and when you’ll get there.'],
        ['Financial Health Score.', 'Get a prioritised action roadmap built on a 100-point benchmark across liquidity, debt-to-income, super adequacy, wealth accumulation, and risk protection.'],
        ['Automated Zakat Engine.', 'Calculate your obligation using live balances and spot prices for gold and silver, complete with scheduled due-date reminders.'],
      ],
    },
    {
      id: 'ask',
      h2: 'An AI assistant grounded in your actual numbers.',
      lead: 'HelloMaal AI combines your live financial profile with Australian tax and superannuation rules to deliver contextual answers. Model how fast you can clear your HECS/HELP balance, or ask questions about any document stored in your Vault.',
      aside: '(AI can make mistakes—always verify critical figures.)',
    },
    {
      id: 'protect',
      h2: 'Centralise your critical records and estate readiness.',
      items: [
        ['Encrypted Document Vault.', 'Securely house tax returns, super statements, insurance policies, and estate records and ask HelloMaal AI questions about them anytime.'],
        ['Guided Will Builder (Beta).', 'Complete a streamlined questionnaire to generate a legally structured standard or Shariah-compliant Islamic will.'],
      ],
    },
    {
      id: 'grow',
      tag: 'Coming soon',
      h2: 'Curated access to high-conviction wealth opportunities.',
      lead: 'A vetted ecosystem of in-house financial tools and partner-led investment products designed to put your idle capital to work and grow your wealth.',
    },
    {
      id: 'next',
      h2: 'What we’re building right now.',
      lead: 'Direct, read-only Open Banking feeds are next. Tax-time automation, 1:1 licensed financial planner sessions, and live credit score monitoring are on the way.',
    },
  ],
  closingH2: 'Build clarity from day one.',
  closing: 'Join the waitlist for full platform access, or unlock your free HelloMaal Score while you wait.',
  closingOpen: 'Start your free trial for full platform access, or unlock your free HelloMaal Score.',
};

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;

// Static text only (no member data): & is the one character that needs escaping.
const esc = (s) => s.replace(/&/g, '&amp;');

function homeBodyHtml({ gated = true } = {}) {
  const trial = gated ? { href: '/waitlist', label: 'Join the waitlist' } : { href: '/signup', label: 'Start your free trial' };
  const section = (s) => `
      <section class="hl-section" id="${s.id}">
        <div class="hl-inner">
          <div class="hl-head">${s.tag ? `\n            <span class="hl-soon">${s.tag}</span>` : ''}
            <h2 class="hl-h2">${s.h2}</h2>${s.lead ? `\n            <p class="hl-lead">${s.lead}${s.aside ? ` <em>${s.aside}</em>` : ''}</p>` : ''}${s.id === 'ask' ? `\n            <p>${HOME.askLabel}: ${HOME.askExamples.join(' · ')}</p>` : ''}
          </div>${s.items ? `
          <ul>${s.items.map(([t, p]) => `\n            <li><h3 class="hl-h3s">${esc(t)}</h3><p>${p}</p></li>`).join('')}
          </ul>` : ''}
        </div>
      </section>`;
  const sections = HOME.sections.map(section).join('');
  return `<div class="hm-site" data-static-home>
    <nav class="hs-nav" aria-label="Main">
      <a href="/">HelloMaal</a> · <a href="/#track">Features</a> · <a href="/score">HelloMaal Score</a> · <a href="/pricing">Pricing</a> · <a href="/about">About</a> · <a href="https://help.hellomaal.com">Help centre</a>
    </nav>
    <main>
      <section class="hl-hero hs-forest">
        <div class="hl-hero-copy">
          <h1 class="hl-h1">${HOME.h1}</h1>
          <p class="hl-sub">${HOME.sub}</p>
          <div class="hl-ctas">
            <a href="${trial.href}" class="hs-btn hs-btn-light">${trial.label}</a>
            <a href="/score" class="hs-btn hs-btn-glass">${HOME.scoreCta}</a>
          </div>
          <p class="hl-note">${HOME.note}</p>
        </div>
      </section>${sections}
      <section class="hl-section hl-alt" id="pricing">
        <div class="hl-inner">
          <h2 class="hl-h2">One membership. <em>Try it free for ${TRIAL_DAYS} days.</em></h2>
          <p>HelloMaal Membership: ${dollars(MEMBERSHIP.monthCents)} a month, or ${dollars(MEMBERSHIP.yearCents)}/year billed annually. Starts with a ${TRIAL_DAYS}-day free trial, no card needed. Cancel anytime. The HelloMaal Score is free for everyone.</p>${gated ? '\n          <p>Opening to everyone in February 2027. Until then, we let people in from the waitlist.</p>' : ''}
        </div>
      </section>
      <section class="hl-closing">
        <h2 class="hl-h2">${HOME.closingH2}</h2>
        <p>${gated ? HOME.closing : HOME.closingOpen}</p>
        <a href="${trial.href}" class="hs-btn hs-btn-light">${trial.label}</a>
        <a href="/score" class="hs-btn hs-btn-glass">${HOME.scoreCta}</a>
      </section>
    </main>
    <footer>
      <p>HelloMaal Pty Ltd (${company.NUMBERS}), Australia. <a href="/security">Security</a> · <a href="/ai-transparency">AI transparency</a> · <a href="/contact">Contact</a></p>
      <p>${DISCLAIMER}</p>
    </footer>
  </div>`;
}

// Organization, WebSite and the app with its two offers (the free score and the
// membership). Prices come from lib/membership.js so they can't drift.
function homeJsonLd() {
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${SITE_ORIGIN}/#org`,
      name: 'HelloMaal',
      legalName: company.NAME,
      identifier: [
        { '@type': 'PropertyValue', propertyID: 'ACN', value: company.ACN },
        { '@type': 'PropertyValue', propertyID: 'ABN', value: company.ABN },
      ],
      url: `${SITE_ORIGIN}/`,
      logo: `${SITE_ORIGIN}/images/apple-touch-icon.png`,
      areaServed: 'AU',
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_ORIGIN}/#website`,
      name: 'HelloMaal',
      url: `${SITE_ORIGIN}/`,
      inLanguage: 'en-AU',
      publisher: { '@id': `${SITE_ORIGIN}/#org` },
    },
    {
      '@type': 'WebApplication',
      name: 'HelloMaal',
      url: `${SITE_ORIGIN}/`,
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'Web',
      description: 'See your cash flow, assets and debts in one clean dashboard, map out your path to retirement, and ask questions about your money with AI that uses Australian tax and super rules. General information, not financial advice.',
      publisher: { '@id': `${SITE_ORIGIN}/#org` },
      offers: [
        { '@type': 'Offer', name: 'HelloMaal Score', price: '0', priceCurrency: 'AUD', url: `${SITE_ORIGIN}/score` },
        { '@type': 'Offer', name: 'HelloMaal Membership (monthly)', price: (MEMBERSHIP.monthCents / 100).toFixed(2), priceCurrency: 'AUD', url: `${SITE_ORIGIN}/pricing` },
        { '@type': 'Offer', name: 'HelloMaal Membership (yearly)', price: (MEMBERSHIP.yearCents / 100).toFixed(2), priceCurrency: 'AUD', url: `${SITE_ORIGIN}/pricing` },
      ],
    },
  ];
  // < is escaped so the JSON can never close the script element early.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

module.exports = { HOME, DISCLAIMER, homeBodyHtml, homeJsonLd };
