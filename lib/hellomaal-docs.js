'use strict';
// "From HelloMaal" documents: the one source for the copy on /terms, /privacy
// and /security AND the read-only set every member sees in their Vault (Figma
// page 28, "Documents we give you"). Clause html is trusted template copy,
// never user input. Membership terms, Referral terms and the Financial
// information disclaimer are cut from the same clauses, so the Vault never
// says anything the public pages don't.
//
// When the terms are hidden (PUBLIC_TERMS_LINKS=0) every
// document is marked Beta, here and on the public pages.

const UPDATED = '2026-12-31'; // when the published copy last changed (ISO date)
const UPDATED_LABEL = '31 December 2026';

const { NUMBERS: COMPANY_NUMBERS } = require('./company');
const MAIL = '<a class="pp-link pp-underline" href="mailto:hello@hellomaal.com">hello@hellomaal.com</a>';
const SUPPORT_MAIL = '<a class="pp-link pp-underline" href="mailto:support@hellomaal.com">support@hellomaal.com</a>'; // account help, refunds

// The mandatory disclaimer (CLAUDE.md), word for word.
const DISCLAIMER = 'HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.';

function termsClauses({ month, year, referralReward, trialDays, requiredPaid, waitlistInvites }) {
  return [
    { id: 'about', title: 'About these terms', html: `<p>These terms apply when you use the HelloMaal website and app, provided by HelloMaal Pty Ltd (${COMPANY_NUMBERS}). By creating an account, you agree to them.</p>` },
    { id: 'features', title: 'What HelloMaal includes', html: '<p>HelloMaal brings your cash flow, assets and debts into one dashboard. It includes net worth, spending and budgets, portfolio and equity tracking, forecasting, goals, the Financial Health Score (also called the HelloMaal Score), the Automated Zakat Engine, HelloMaal AI, the Encrypted Document Vault and the Guided Will Builder.</p><p>You add accounts manually or upload a bank statement. Figures are only as current and complete as what you add. Forecasts, scores and zakat amounts are estimates, not promises about what will happen.</p>' },
    { id: 'beta', title: 'Beta and coming soon', html: '<p>HelloMaal is in beta. Features marked “Beta” work today but may change, and may contain mistakes. Features marked “Coming soon” aren’t available yet, and we can’t promise when they will be. They include Open Banking feeds, tax-time automation, licensed financial planner sessions, credit score monitoring, and in-house and partner-led products.</p>' },
    { id: 'ai', title: 'HelloMaal AI', html: '<p>HelloMaal AI can make mistakes. Always verify critical figures before you rely on them.</p>' },
    { id: 'wills', title: 'Guided Will Builder and zakat', html: '<p>The Guided Will Builder prepares a will from your answers. HelloMaal is not a law firm and this is not legal advice. Ask a lawyer to check your will before you sign it. For an Islamic will or a zakat amount, check with a scholar you trust.</p>' },
    { id: 'trial', title: 'Free trial', html: `<p>New accounts get ${trialDays} days of membership access. You don’t need a card to start your trial. To keep using membership features after the trial, choose a paid membership.</p>` },
    { id: 'membership', title: 'Membership and renewal', html: `<p>Membership costs ${month} a month, or ${year} a year if you choose yearly billing. It renews automatically at the same price each month or year unless you cancel before the renewal date. Prices are in Australian dollars and include GST.</p><p>You can cancel from Settings › Membership. Cancel before your next renewal to avoid being charged for another month or year.</p>` },
    { id: 'refunds', title: 'Refunds', html: `<p>If you pay for a year of membership, including a yearly renewal, you can ask for a full refund within 14 days of that payment. Your membership ends when we refund it. We don’t give refunds for a change of mind on monthly payments or for part of a month, but cancelling stops future charges.</p><p>If we charge you by mistake, we’ll refund the charge. Nothing in these terms limits your rights under the Australian Consumer Law, including a refund or other remedy when a service has a major failure.</p><p>To ask for a refund, email ${SUPPORT_MAIL}. Refunds go back to the card you paid with and usually take 5 to 10 business days to appear.</p>` },
    { id: 'referrals', title: 'Referral rewards', html: `<p>For every ${requiredPaid} friends who sign up with your referral link and become paying members, you can earn one month free: ${referralReward} off your next membership payment. Refunded memberships don’t count, and rewards are applied one at a time.</p><p>When there’s a waitlist, a referral link can let up to ${waitlistInvites} people skip it. Rewards have no cash value and can’t be transferred. The offer can change or end.</p>` },
    { id: 'general', title: 'General information only', html: '<p>HelloMaal provides general information and education. It is not personal financial advice and does not take into account your objectives, financial situation or needs.</p>' },
    { id: 'contact', title: 'Contact', html: `<p>Questions about these terms? Email ${MAIL}.</p>` },
  ];
}

const PRIVACY_CLAUSES = [
  { id: 'who', title: 'Who we are', html: `<p>HelloMaal Pty Ltd (${COMPANY_NUMBERS}) provides the HelloMaal website and app. We handle personal information in line with the Australian Privacy Principles.</p>` },
  { id: 'collect', title: 'What we collect', html: '<p>Details you give us, such as your name, email and the financial information you enter, plus bank statements and documents you upload, the answers you give the Guided Will Builder and how you use HelloMaal.</p>' },
  { id: 'use', title: 'How we use it', html: '<p>To show you your cash flow, assets and debts in one dashboard, prepare your forecasts, goals, Financial Health Score, zakat and will, answer your questions with HelloMaal AI, keep your account secure and improve HelloMaal.</p>' },
  { id: 'cdr', title: 'Open Banking and the Consumer Data Right', html: '<p>Automated, read-only Open Banking is coming soon. Bank connections aren’t live yet. When they launch, they’ll be read-only and provided by accredited data recipients under the Consumer Data Right, who will pass your data on with your consent. HelloMaal is working towards becoming a CDR representative.</p>' },
  { id: 'ai', title: 'HelloMaal AI', html: '<p>HelloMaal AI and some other features use large language models from third-party providers, which receive only what they need for each task. Some providers may process data outside Australia. Using your de-identified data to improve HelloMaal’s AI is off unless you turn it on. Read more on our <a class="pp-link pp-underline" href="/ai-transparency">AI transparency page</a>.</p>' },
  { id: 'sharing', title: 'Sharing', html: '<p>We share information only with service providers who help us run HelloMaal, or when you ask us to. We never sell your data or use it for advertising.</p>' },
  { id: 'choices', title: 'Your choices', html: '<p>You can access and correct your information, remove accounts you’ve added, reset all your data, or delete your HelloMaal account from Settings › Privacy &amp; Security.</p>' },
  { id: 'reset-delete', title: 'Resetting or deleting your data', html: '<p><strong>Reset all data</strong> permanently removes your accounts, holdings, transactions, goals, budgets, AI chats and memory, Vault documents and Financial health answers straight away. We keep your login, membership, consent choices and sign-in activity, so your account keeps working and stays secure, and you start again from the beginning.</p><p><strong>Delete account</strong> cancels your membership, signs you out everywhere and permanently removes your account and everything in it. We email you to confirm.</p><p>After either, we keep only what the law or security needs. Sign-in activity is kept for up to 400 days, and only while your account exists. Our payment provider keeps billing records for as long as tax law requires. Copies in our encrypted backups are overwritten within 30 days and are never used to restore your data. Information already sent to an AI provider to answer a question is not used to train its models and is deleted on that provider’s schedule.</p>' },
  { id: 'complaints', title: 'Complaints', html: `<p>If you have a concern, email ${MAIL}. If you’re not satisfied with our response, you can contact the Office of the Australian Information Commissioner.</p>` },
  { id: 'contact', title: 'Contact', html: `<p>Email ${MAIL}.</p>` },
];

// [icon, title, body] — the /security cards (Figma page 06).
const SECURITY_CARDS = [
  ['landmark', 'Open Banking under the CDR', 'Automated, read-only Open Banking is coming soon. Bank connections aren’t live yet. When they launch, they’ll be provided by accredited data recipients under Australia’s Consumer Data Right. With your consent, they’ll collect your data from your bank and pass it on so HelloMaal can show you your finances. HelloMaal is working towards becoming a CDR representative, but isn’t one yet.'],
  ['eye', 'Read-only access', 'Connections will be read-only and can’t move money. Your bank login stays with your bank. HelloMaal never sees or stores it.'],
  ['lock', 'Encrypted Document Vault', 'Your data is encrypted in transit and at rest, including the statements and documents you upload to your Vault.'],
  ['shield-check', 'Two-factor sign-in', 'Turn on two-factor authentication in Settings to add a second check every time you log in.'],
  ['key-round', 'Restricted access', 'Your data is linked to your account only. Access is limited to authorised systems and the operational needs of running HelloMaal.'],
  ['sliders-horizontal', 'You stay in control', 'Choose what you add and what you share, and remove any account at any time. You can delete your HelloMaal account from Settings.'],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function securityLocals() {
  return { cards: SECURITY_CARDS };
}

/**
 * The six documents in Vault order (Figma 395:449). `locals` is
 * lib/public-terms termsLocals() (prices, trial days, referral numbers, draft).
 */
function hellomaalDocs(locals) {
  const terms = termsClauses(locals);
  const pick = (...ids) => ids.map((id) => terms.find((c) => c.id === id));
  const docs = [
    { key: 'terms', title: 'Terms of Service', note: null, page: '/terms', clauses: terms },
    { key: 'privacy', title: 'Privacy policy', note: null, page: '/privacy', clauses: PRIVACY_CLAUSES },
    { key: 'membership', title: 'Membership terms', note: null, page: '/terms#membership', clauses: pick('trial', 'membership', 'refunds', 'contact') },
    {
      key: 'disclaimer', title: 'Financial information disclaimer', note: null, page: null,
      clauses: [
        pick('general')[0],
        { id: 'disclaimer', title: 'Our disclaimer', html: `<p>${esc(DISCLAIMER)}</p>` },
      ],
    },
    { key: 'referral', title: 'Referral terms', note: null, page: '/terms#referrals', clauses: pick('referrals', 'contact') },
    {
      key: 'security', title: 'Security and data', note: 'How we protect your information', page: '/security',
      clauses: SECURITY_CARDS.map(([, title, body], i) => ({ id: `s${i + 1}`, title, html: `<p>${esc(body)}</p>` })),
    },
  ];
  return docs.map((d) => ({ ...d, updated: UPDATED, updatedLabel: UPDATED_LABEL, draft: !!locals.draft }));
}

function findDoc(locals, key) {
  return hellomaalDocs(locals).find((d) => d.key === key) || null;
}

/** Plain text of a clause for the PDF: tags dropped, entities decoded. */
function clauseText(html) {
  return String(html)
    .replace(/<\/p>\s*<p>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .trim();
}

/**
 * True when the document changed after the member joined, so the Vault shows
 * the "Updated" pill (until they open it; the client remembers that).
 */
function changedSince(doc, joinedAt) {
  const joined = joinedAt ? new Date(joinedAt) : null;
  if (!joined || Number.isNaN(joined.getTime())) return false;
  return new Date(`${doc.updated}T00:00:00+10:00`).getTime() > joined.getTime();
}

module.exports = { hellomaalDocs, findDoc, termsClauses, PRIVACY_CLAUSES, SECURITY_CARDS, securityLocals, clauseText, changedSince, DISCLAIMER, UPDATED_LABEL };
