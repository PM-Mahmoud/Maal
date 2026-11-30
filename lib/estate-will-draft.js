'use strict';
// lib/estate-will-draft.js — deterministic, template-based DRAFT will (HEL-161 to HEL-166).
//
// Pure: no I/O, no model calls. Every clause comes from the templates below and is filled
// only with the user's own answers (basic info, state, relationship, executors, backups,
// guardians, assets, distributions, wishes). Nothing is invented. The draft is sent to our
// licensed will provider, who reviews it; it is not valid until reviewed and then signed in
// front of two witnesses. Covered by test/estate-will-draft.test.js.

const ep = require('./estate-plan');

const DRAFT_LABEL = 'Draft will — not valid until reviewed by our will provider and signed with two witnesses';
const DEFAULT_TRUST_AGE = 25;
const MIN_TRUST_AGE = 18;
const MAX_TRUST_AGE = 30;

/** "A", "A and B", "A, B and C". */
function joinNames(names) {
  const list = names.filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const money = (n) => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-AU')}`;
};

function clampTrustAge(age) {
  const n = Math.round(Number(age));
  if (!Number.isFinite(n)) return DEFAULT_TRUST_AGE;
  return Math.min(MAX_TRUST_AGE, Math.max(MIN_TRUST_AGE, n));
}

// ─── Clause templates ──────────────────────────────────────────────────────
// Each returns { id, heading, paragraphs } or null when it does not apply.

function revocationClause({ name, stateName }) {
  return {
    id: 'revocation',
    heading: 'Revocation',
    paragraphs: [
      `I, ${name}, of ${stateName}, revoke all earlier wills and testamentary documents I have made and declare this to be my last will.`,
    ],
  };
}

function relationshipClause({ status }) {
  if (status === 'married') {
    return { id: 'relationship', heading: 'My relationship', paragraphs: ['At the date of this will I am married.'] };
  }
  if (status === 'de_facto') {
    return { id: 'relationship', heading: 'My relationship', paragraphs: ['At the date of this will I am in a de facto relationship.'] };
  }
  if (status === 'single') {
    return { id: 'relationship', heading: 'My relationship', paragraphs: ['At the date of this will I am not married and not in a de facto relationship.'] };
  }
  return null;
}

function executorClause({ executors, backups }) {
  const paragraphs = [];
  if (executors.length === 1) {
    paragraphs.push(`I appoint ${executors[0]} as the executor and trustee of this will.`);
  } else {
    paragraphs.push(`I appoint ${joinNames(executors)} jointly as the executors and trustees of this will.`);
  }
  if (backups.length) {
    const who = backups.length === 1 ? backups[0] : `${joinNames(backups)} jointly`;
    const lead = executors.length === 1 ? 'my executor dies before me, or is unable or unwilling to act' : 'none of my executors is able and willing to act';
    paragraphs.push(`If ${lead}, I appoint ${who} as ${backups.length === 1 ? 'executor and trustee' : 'executors and trustees'} in their place.`);
  }
  paragraphs.push('In this will, "my executor" means whoever is acting as executor and trustee of this will at the time.');
  return { id: 'executors', heading: 'Executors', paragraphs };
}

function guardianClause({ guardians, tier }) {
  if (!guardians.length || tier === 'basic') return null;
  const who = guardians.length === 1 ? guardians[0] : `${joinNames(guardians)} jointly`;
  return {
    id: 'guardians',
    heading: 'Guardians',
    paragraphs: [
      `If I die leaving a child under 18 and there is no surviving parent with parental responsibility, I appoint ${who} as ${guardians.length === 1 ? 'guardian' : 'guardians'} of that child.`,
    ],
  };
}

function debtsClause() {
  return {
    id: 'debts',
    heading: 'Debts and expenses',
    paragraphs: ['My executor must pay my debts, funeral expenses and the costs of administering my estate from my estate before distributing the residue.'],
  };
}

function residueClause({ beneficiaries, mode }) {
  const paragraphs = [];
  if (beneficiaries.length === 1) {
    paragraphs.push(`I give the whole of the residue of my estate to ${beneficiaries[0].name}.`);
  } else if (mode === 'equal') {
    paragraphs.push(`I give the residue of my estate to ${joinNames(beneficiaries.map((b) => b.name))} in equal shares.`);
  } else {
    paragraphs.push('I give the residue of my estate to the following people in these shares:');
    for (const b of beneficiaries) paragraphs.push(`${b.name}: ${ep.bpsToPercent(b.shareBps)}%`);
  }
  paragraphs.push('A beneficiary must survive me by 30 days to take a share under this will.');
  if (beneficiaries.length > 1) {
    paragraphs.push('If a beneficiary does not survive me by 30 days, their share passes to the other beneficiaries who do, in proportion to their shares.');
  }
  return { id: 'residue', heading: 'Gift of residue', paragraphs };
}

function trustClause({ tier, trustAge }) {
  if (tier !== 'trust') return null;
  return {
    id: 'testamentary_trust',
    heading: 'Shares for young beneficiaries',
    paragraphs: [
      `If a beneficiary is under ${trustAge} when they become entitled to a share, my executor is to hold that share on trust for them until they reach ${trustAge}.`,
      'Until then my executor may use the income and capital of that share for the beneficiary\'s maintenance, education, advancement and benefit.',
    ],
  };
}

function wishesClause({ funeralWishes, otherWishes }) {
  const paragraphs = [];
  if (funeralWishes) paragraphs.push(`Funeral and burial: ${funeralWishes}`);
  if (otherWishes) paragraphs.push(`Other wishes: ${otherWishes}`);
  if (!paragraphs.length) return null;
  paragraphs.push('These are my wishes. I ask my executor and family to follow them where they reasonably can.');
  return { id: 'wishes', heading: 'My wishes', paragraphs };
}

// ─── Build ─────────────────────────────────────────────────────────────────

/**
 * Builds the draft will from the saved plan.
 *   plan: estate_plans row (legal_name, state, relationship_status, plan_tier, trust_age,
 *         instructions_wanted, funeral_wishes, other_wishes)
 *   people: estate_people rows (name, is_executor, is_backup_executor, is_guardian,
 *           is_beneficiary, share_bps, distribution position)
 *   assets: applySelections() output items (only `included` ones are scheduled)
 * Returns { ok, errors, draft } where draft = { label, title, testator, state, clauses,
 * schedule, notes, attestation }.
 */
function buildDraftWill({ plan, people = [], assets = [], distributionMode } = {}) {
  const errors = [];
  const p = plan || {};
  const name = ep.cleanName(p.legal_name);
  const stateName = ep.AU_STATES[p.state];
  if (!name) errors.push('Add your full legal name.');
  if (!stateName) errors.push('Choose your state or territory.');
  const sorted = [...people].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const executors = sorted.filter((x) => x.is_executor).map((x) => x.name);
  const backups = sorted.filter((x) => x.is_backup_executor).map((x) => x.name);
  const guardians = sorted.filter((x) => x.is_guardian).map((x) => x.name);
  if (!executors.length) errors.push('Add at least one executor.');
  const beneficiaries = sorted.filter((x) => x.is_beneficiary).map((x) => ({ name: x.name, shareBps: Number(x.share_bps) }));
  const shareCheck = ep.validateShares(beneficiaries.map((b) => b.shareBps));
  if (!beneficiaries.length) errors.push('Add at least one beneficiary.');
  else if (!shareCheck.ok) errors.push(shareCheck.error);
  if (errors.length) return { ok: false, errors, draft: null };

  const tier = ep.PLAN_TIERS[p.plan_tier] ? p.plan_tier : 'basic';
  const equal = ep.equalShares(beneficiaries.length);
  // Shares that match an equal split read as "in equal shares", whatever mode was chosen.
  const isEqual = beneficiaries.every((x, i) => x.shareBps === equal[i]);
  const mode = (distributionMode || p.distribution_mode) === 'custom' && !isEqual ? 'custom' : 'equal';
  const trustAge = clampTrustAge(p.trust_age);
  const wanted = p.instructions_wanted === true;
  const wish = (raw) => (wanted ? String(raw || '').trim() : '');
  const funeralWishes = wish(p.funeral_wishes);
  const otherWishes = wish(p.other_wishes);

  const clauses = [
    revocationClause({ name, stateName }),
    relationshipClause({ status: p.relationship_status }),
    executorClause({ executors, backups }),
    guardianClause({ guardians, tier }),
    debtsClause(),
    residueClause({ beneficiaries, mode }),
    trustClause({ tier, trustAge }),
    wishesClause({ funeralWishes, otherWishes }),
  ].filter(Boolean).map((c, i) => ({ ...c, number: i + 1 }));

  const included = assets.filter((a) => a.included);
  const schedule = included.map((a) => ({ name: a.name, group: ep.ASSET_GROUPS[a.group].label, value: a.value }));
  const total = included.reduce((t, a) => t + (Number(a.value) || 0), 0);

  const notes = [
    'Superannuation is not covered by this will. It is paid by your super fund, usually according to a binding death benefit nomination.',
    'Assets you own jointly usually pass to the surviving joint owner and are not covered by this will.',
    `The schedule of assets is for information only and lists what you selected (estimated ${money(total)} before debts). The gift of residue covers everything you own at your death.`,
  ];
  if (guardians.length && tier === 'basic') notes.push('Guardians are part of the will with guardians plan. Change your plan to include them.');
  if (p.relationship_status === 'married' || p.relationship_status === 'de_facto') {
    notes.push('Marriage, divorce or the end of a de facto relationship can change or revoke a will under state law. Review your will if your relationship changes.');
  }

  return {
    ok: true,
    errors: [],
    draft: {
      label: DRAFT_LABEL,
      title: `Last will and testament of ${name}`,
      testator: name,
      state: stateName,
      tier,
      clauses,
      schedule,
      scheduleTotal: Math.round(total * 100) / 100,
      notes,
      attestation: {
        testatorLine: `Signed by ${name} as their last will, in the presence of us, both present at the same time, who at their request and in their presence and in the presence of each other have signed as witnesses.`,
        witnesses: 2,
      },
    },
  };
}

/**
 * The minimum the provider needs to prepare the will. No balances beyond the asset
 * schedule, no account numbers, no Maal identifiers other than the opaque reference.
 */
function buildProviderPayload({ plan, people = [], draft, reference }) {
  const p = plan || {};
  const person = (x) => ({
    name: x.name,
    roles: [x.is_executor && 'executor', x.is_backup_executor && 'backup_executor', x.is_guardian && 'guardian', x.is_beneficiary && 'beneficiary'].filter(Boolean),
    shareBps: x.is_beneficiary ? Number(x.share_bps) : null,
    relationship: x.relationship || null,
    email: x.email || null,
    phone: x.phone || null,
  });
  return {
    reference,
    plan: draft.tier,
    willmaker: {
      legalName: p.legal_name,
      preferredName: p.preferred_name || null,
      dateOfBirth: p.date_of_birth || null,
      phone: p.phone || null,
      email: p.email || null,
      state: p.state,
      relationshipStatus: p.relationship_status || null,
    },
    people: people.map(person),
    assets: draft.schedule,
    wishes: {
      funeral: p.instructions_wanted ? (p.funeral_wishes || null) : null,
      other: p.instructions_wanted ? (p.other_wishes || null) : null,
    },
    draft: { title: draft.title, clauses: draft.clauses.map((c) => ({ heading: c.heading, paragraphs: c.paragraphs })) },
  };
}

module.exports = {
  DRAFT_LABEL, DEFAULT_TRUST_AGE, MIN_TRUST_AGE, MAX_TRUST_AGE,
  joinNames, clampTrustAge, buildDraftWill, buildProviderPayload,
};
