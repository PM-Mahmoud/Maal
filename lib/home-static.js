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

const SITE_ORIGIN = 'https://www.hellomaal.com';

const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

const HOME = {
  badge: 'Australian tax and super rules, built in',
  h1: 'Ask anything about your money.',
  h1Em: 'Get answers from your own numbers.',
  sub: 'HelloMaal puts your accounts, super, HECS, property and debts in one place, scores your financial health out of 100, and answers your questions using Australian tax and super rules. The rules are worked out in tested code, not guessed by AI.',
  scoreCta: 'Get your free HelloMaal Score',
  askExamples: [
    'am I on track for retirement?',
    'where is my money going each month?',
    'how fast can I clear my HECS?',
    'should I pay off HECS early or invest?',
  ],
  sections: [
    {
      eyebrow: 'Everything in one place',
      h2: 'See how it all', h2Em: 'fits together.',
      lead: 'Add your accounts and assets by hand today, with read-only bank connections on the way. Every number is linked to the others, so your score, plan and answers reflect everything you own and owe.',
      items: [
        ['Your money in one number.', 'A 0–100 read across five pillars: savings, debt, super, wealth trajectory and protection.'],
        ['AI chat that knows the whole picture.', 'Ask HelloMaal answers with your real numbers, Australian tax and super rules, and plain English.'],
        ['Every account and asset, one picture.', 'Bank accounts, property, shares, super, cash and debts, including HECS, added by hand. Read-only bank connections are on the way.'],
      ],
    },
    {
      eyebrow: 'How it works',
      h2: 'From scattered accounts to', h2Em: 'one honest number.',
      items: [
        ['Add what you have', 'Add your accounts, income, super, HECS, mortgage and savings by hand in a few minutes. Read-only bank connections are coming.'],
        ['Get your HelloMaal Score', 'A weighted 0–100 read of your financial health, with what’s helping and what’s holding you back.'],
        ['Ask, then improve', 'Ask HelloMaal what to look at next and see ways to grow, so your score keeps climbing.'],
      ],
    },
    {
      eyebrow: 'Why HelloMaal',
      h2: 'Built to grow your money,', h2Em: 'on your terms.',
      items: [
        ['Honest about debt', 'HelloMaal looks at the debts you already have honestly, and never pushes you towards new loans or credit cards.'],
        ['Tax and super, kept current', 'Super, HECS-HELP, EOFY and the ATO, with tax and super figures kept up to date for each financial year.'],
        ['Secure and read-only', 'When bank connections launch, they’ll be read-only and come through accredited data recipients under the Consumer Data Right. HelloMaal can never move your money, never stores your bank password and never sells your data.'],
        ['Not a credit score', 'A credit score exists for lenders. The HelloMaal Score measures your whole financial wellbeing, and it exists for you.'],
      ],
    },
  ],
  closingH2: 'Stop guessing.', closingEm: 'Start knowing.',
  closing: 'Two minutes to your first HelloMaal Score. No bank login, no card.',
};

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;

// Static text only (no member data), so no escaping is needed beyond what the
// copy above already avoids (<, > and & do not appear in it).
function homeBodyHtml({ gated = true } = {}) {
  const trial = gated ? { href: '/waitlist', label: 'Join the waitlist' } : { href: '/signup', label: 'Start your free trial' };
  const sections = HOME.sections.map((s, i) => `
      <section class="hl-section">
        <div class="hl-inner">
          <div class="hl-head">
            <p class="hl-eyebrow">${s.eyebrow}</p>
            <h2 class="hl-h2">${s.h2} <em>${s.h2Em}</em></h2>${s.lead ? `\n            <p class="hl-lead">${s.lead}</p>` : ''}
          </div>
          <ul>${s.items.map(([h, p]) => `\n            <li><h3 class="hl-h3s">${h}</h3><p>${p}</p></li>`).join('')}
          </ul>
        </div>
      </section>`).join('');
  return `<div class="hm-site" data-static-home>
    <nav class="hs-nav" aria-label="Main">
      <a href="/">HelloMaal</a> · <a href="/#how">How it works</a> · <a href="/score">HelloMaal Score</a> · <a href="/pricing">Pricing</a> · <a href="/about">About</a> · <a href="https://help.hellomaal.com">Help centre</a>
    </nav>
    <main>
      <section class="hl-hero hs-forest">
        <div class="hl-hero-copy">
          <p class="hl-badge">${HOME.badge}</p>
          <h1 class="hl-h1">${HOME.h1} <em>${HOME.h1Em}</em></h1>
          <p class="hl-sub">${HOME.sub}</p>
          <div class="hl-ctas">
            <a href="/score" class="hs-btn hs-btn-light">${HOME.scoreCta}</a>
            <a href="${trial.href}" class="hs-btn hs-btn-glass">${trial.label}</a>
          </div>
          <p class="hl-ask-note">Questions people ask HelloMaal: ${HOME.askExamples.join(' · ')}</p>
        </div>
      </section>${sections}
      <section class="hl-section hl-alt" id="pricing">
        <div class="hl-inner">
          <h2 class="hl-h2">One membership. <em>Try it free for ${TRIAL_DAYS} days.</em></h2>
          <p>HelloMaal Membership: ${dollars(MEMBERSHIP.monthCents)} a month, or ${dollars(MEMBERSHIP.yearCents)}/year billed annually. Starts with a ${TRIAL_DAYS}-day free trial, no card needed. Cancel anytime. The HelloMaal Score is free for everyone.</p>${gated ? '\n          <p>Opening to everyone in February 2027. Until then, we let people in from the waitlist.</p>' : ''}
        </div>
      </section>
      <section class="hl-closing">
        <h2 class="hl-h2">${HOME.closingH2} <em>${HOME.closingEm}</em></h2>
        <p>${HOME.closing}</p>
        <a href="/score" class="hs-btn hs-btn-light">${HOME.scoreCta}</a>
      </section>
    </main>
    <footer>
      <p>HelloMaal Pty Ltd, Australia. <a href="/security">Security</a> · <a href="/ai-transparency">AI transparency</a> · <a href="/contact">Contact</a></p>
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
      legalName: 'HelloMaal Pty Ltd',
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
      description: 'Australian money app: ask questions about your own finances, see your net worth, super and HECS in one place, and get a free 0–100 HelloMaal Score. General information, not financial advice.',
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
