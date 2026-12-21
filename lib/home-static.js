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
  sub: 'Your super, HECS, mortgage and savings in one place, scored out of 100. Ask a question and HelloMaal answers from your real numbers, with the tax and super maths done in tested code.',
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
      h2: 'One picture of', h2Em: 'everything you own and owe.',
      lead: 'Add your accounts and assets by hand today. Read-only bank connections are on the way. Because every number is linked, a change to your super moves your score, your plan and the answers you get.',
      items: [
        ['Your money in one number.', 'A score out of 100 across savings, debt, super, wealth trajectory and protection, so you can see which one is holding you back.'],
        ['An AI that knows your numbers.', 'Ask HelloMaal knows your balances, your HECS and your super, and it knows the Australian rules. Ask whether you can clear your HECS by 35 and the answer is about you.'],
        ['Every account, in one view.', 'Bank accounts, super, shares, property, cash and debts, HECS included. Add them by hand now. Read-only bank connections are coming.'],
      ],
    },
    {
      eyebrow: 'How it works',
      h2: 'From scattered accounts to', h2Em: 'one clear number.',
      items: [
        ['Your accounts, added by hand', 'Your income, super, HECS, mortgage and savings, added by hand in a few minutes. Read-only bank connections are coming.'],
        ['Your HelloMaal Score', 'A score out of 100, with what’s helping and what’s dragging it down.'],
        ['Questions and next steps', 'Ask what to look at first, work through your next steps and watch how each one moves your score.'],
      ],
    },
    {
      eyebrow: 'Why HelloMaal',
      h2: 'Built for the person', h2Em: 'whose money it is.',
      items: [
        ['No nudges into debt', 'We’ll show you what the loans you already have are really costing you. We won’t steer you towards new ones.'],
        ['Tax and super, kept current', 'We check tax, super and HECS figures against the ATO every July, so your answers use this year’s numbers.'],
        ['Secure and read-only', 'When bank connections launch, they’ll be read-only and come through an accredited provider under the Consumer Data Right. HelloMaal can’t move your money, never sees your bank password and doesn’t sell your data.'],
        ['Not a credit score', 'A credit score tells lenders about you. The HelloMaal Score tells you about you, across everything you own and owe.'],
      ],
    },
  ],
  closingH2: 'Where you stand,', closingEm: 'in two minutes.',
  closing: 'Five answers and you have your first HelloMaal Score. No bank login, no card.',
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
