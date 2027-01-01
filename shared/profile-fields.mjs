// The Financial profile's questions (Financial health): one list drives the
// edit panel, the guided flow and what each save sends, so a question that is
// hidden is never sent. Rules and storage are in lib/financial-profile.js.

const NOT_WORKING = ['unemployed', 'retired', 'student', 'home_duties'];
const owner = (d) => d.housing === 'mortgage' || d.housing === 'own_outright';
const borrows = (d) => d.credit_card === true || d.bnpl === true || d.car_loan === true;

/**
 * key        the answer's name in the API
 * known      hidden or shown read-only when HelloMaal already has the figure
 * parents    the answers that reveal this question
 * group      questions the server checks together, so they are sent together
 * optional   only helps HelloMaal AI, so the guided flow doesn't ask it
 */
export const FIELDS = {
  dependants: [
    { key: 'date_of_birth', kind: 'date', label: 'Date of birth' },
    { key: 'has_partner', kind: 'yesno', label: 'Partner', when: (d, c) => !c.partner },
    { key: 'partner_name', kind: 'text', label: 'Partner’s name', parents: ['has_partner'], when: (d, c) => !c.partner && d.has_partner === true, group: 'partner' },
    { key: 'has_dependants', kind: 'yesno', label: 'Does anyone rely on you for money?', group: 'dependants' },
    { key: 'count', kind: 'count', label: 'How many people?', parents: ['has_dependants'], when: (d) => d.has_dependants === true, group: 'dependants' },
    { key: 'ages', kind: 'ages', label: 'Their ages', parents: ['has_dependants'], when: (d) => d.has_dependants === true, group: 'dependants', optional: true, hint: () => 'For example 4, 7' },
  ],
  income_tax: [
    { key: 'employment_status', kind: 'select', label: 'Work' },
    { key: 'annual_income', kind: 'money', label: 'Yearly income before tax', hint: (d) => (NOT_WORKING.includes(d.employment_status) ? 'With any pension or rent. $0 if none.' : 'Without super') },
    { key: 'partner_employment_status', kind: 'select', label: '{partner}’s work', when: (d, c) => !!c.partner, optional: true },
    { key: 'partner_annual_income', kind: 'money', label: '{partner}’s yearly income before tax', when: (d, c) => !!c.partner, hint: () => '$0 if none' },
    { key: 'has_hecs', kind: 'yesno', label: 'HECS-HELP debt', when: (d, c) => !c.known.hecs_balance },
    { key: 'hecs_balance', kind: 'money', label: 'HECS-HELP balance', known: true, parents: ['has_hecs'], when: (d, c) => !!c.known.hecs_balance || d.has_hecs === true },
    { key: 'tax_residency', kind: 'select', label: 'Tax residency', optional: true },
  ],
  cash_spending: [
    { key: 'cash_estimate', kind: 'money', label: 'Cash and savings', known: true, hint: () => 'Roughly, across your bank accounts' },
    { key: 'monthly_expenses', kind: 'money', label: 'Spending a month', known: true, hint: () => 'Roughly, with rent or home loan' },
  ],
  super_savings: [
    { key: 'super_balance', kind: 'money', label: 'Super balance', known: true, hint: () => 'In your fund’s app. $0 if none.' },
    { key: 'sg_rate', kind: 'percent', label: 'Employer super (% of salary)', optional: true, hint: (d, c) => (c.selfEmployed ? 'Blank if no one pays it' : `${c.sgPercent}% until you add yours`) },
    { key: 'salary_sacrifice', kind: 'money', label: 'Salary sacrifice a year', optional: true },
    { key: 'personal_contributions', kind: 'money', label: 'After-tax contributions a year', optional: true },
    { key: 'fhss', kind: 'yesno', label: 'First Home Super Saver scheme', optional: true },
    { key: 'smsf', kind: 'yesno', label: 'Self-managed super fund', optional: true },
  ],
  debt_credit: [
    { key: 'housing', kind: 'select', label: 'Your home', group: 'home' },
    { key: 'home_value', kind: 'money', label: 'Home value', known: true, parents: ['housing'], when: owner, group: 'home', hint: () => 'Roughly' },
    { key: 'home_loan', kind: 'money', label: 'Home loan left', known: true, parents: ['housing'], when: (d) => d.housing === 'mortgage', group: 'home' },
    { key: 'credit_card', kind: 'yesno', label: 'Credit card', when: (d, c) => !c.known.debt_estimate, group: 'debts' },
    { key: 'bnpl', kind: 'yesno', label: 'Buy now, pay later', when: (d, c) => !c.known.debt_estimate, group: 'debts' },
    { key: 'car_loan', kind: 'yesno', label: 'Car loan', when: (d, c) => !c.known.debt_estimate, group: 'debts' },
    { key: 'debt_estimate', kind: 'money', label: 'Total owed on these', knownLabel: 'Cards and loans', known: true, parents: ['credit_card', 'bnpl', 'car_loan'], when: (d, c) => !!c.known.debt_estimate || borrows(d), group: 'debts', hint: () => 'Not your home loan or HECS-HELP. $0 if you clear your card monthly.' },
  ],
  insurance: [
    { key: 'income_protection', kind: 'yesno', label: 'Income protection' },
    { key: 'life_cover', kind: 'yesno', label: 'Life cover, including through super' },
    { key: 'tpd', kind: 'yesno', label: 'Disability (TPD) cover', optional: true },
    { key: 'private_hospital', kind: 'yesno', label: 'Private hospital cover', optional: true },
    { key: 'home_contents', kind: 'yesno', label: 'Home and contents insurance', optional: true },
  ],
  estate: [
    { key: 'will', kind: 'yesno', label: 'Signed will', known: true },
    { key: 'epoa', kind: 'yesno', label: 'Enduring power of attorney' },
    { key: 'bdbn', kind: 'yesno', label: 'Binding super nomination', optional: true },
    { key: 'enduring_guardian', kind: 'yesno', label: 'Enduring guardian', optional: true },
  ],
  risk: [],
};

/**
 * The few questions /welcome asks a new member, one entry per screen. The rest
 * wait in Financial health, which asks only what is still open.
 */
export const WELCOME_STEPS = {
  about: [
    { section: 'dependants', ask: ['date_of_birth', 'has_dependants'] },
    { section: 'income_tax', ask: ['employment_status', 'annual_income'] },
    { section: 'debt_credit', ask: ['housing'] },
  ],
  money: [
    { section: 'cash_spending', ask: ['cash_estimate', 'monthly_expenses'] },
    { section: 'super_savings', ask: ['super_balance'] },
  ],
};

const isKnown = (f, ctx) => !!f.known && !!ctx.known[f.key] && !ctx.known[f.key].editable;

/** The section's questions that apply right now, each marked `known` when it is read-only. */
export function visibleFields(section, draft, ctx) {
  return FIELDS[section].filter((f) => !f.when || f.when(draft, ctx)).map((f) => ({ ...f, known: isKnown(f, ctx) }));
}

/** The guided flow: only what is still open, plus the follow-ups those answers reveal. */
export function askedFields(section, draft, ctx, open) {
  const asked = new Set(open);
  return visibleFields(section, draft, ctx).filter((f) => {
    if (f.known) return false;
    if (asked.has(f.key)) return true;
    if (f.optional || !(f.parents || []).some((p) => asked.has(p))) return false;
    asked.add(f.key);
    return true;
  });
}

const pad = (n) => String(n).padStart(2, '0');
/** DD/MM/YYYY to ISO; anything else goes as typed, so the server explains what's wrong. */
function isoDate(v) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v).trim());
  return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : v;
}

/** What a save sends: the questions shown, plus the rest of any group the server checks together. */
export function bodyFor(section, draft, ctx, shown) {
  const groups = new Set(shown.map((f) => f.group).filter(Boolean));
  const keys = new Set(shown.map((f) => f.key));
  const body = {};
  for (const f of visibleFields(section, draft, ctx)) {
    if (f.known || !(keys.has(f.key) || (f.group && groups.has(f.group)))) continue;
    const v = draft[f.key];
    body[f.key] = f.kind === 'date' && v ? isoDate(v) : v ?? null;
  }
  // The partner's name only means something with the answer before it.
  if ('partner_name' in body) body.has_partner = draft.has_partner;
  return body;
}
