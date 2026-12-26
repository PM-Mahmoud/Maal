'use strict';
// lib/advisor-said.js: keeps saved facts out of the advisor's prompt when the
// member has just said something different (HEL-383). PURE: no DB, no model.
//
// The prompt already says that the member's own words win, but a model that can
// see "rents their home" next to "my house was flooded" kept raising it. A fact
// it never sees can't be raised, and the fact-check reads the same prompt.
//
// It only takes facts away, and only a home, partner, children, work or age
// fact that differs from a first-person statement in the chat. When that is not
// clear, everything stays and the prompt rules decide. The saved profile, the
// figures and the score are never changed. Tests: test/advisor-said.test.js.

const { hasPartner } = require('./score-inputs');

const MAX_CHARS = 2000; // of each message: a statement about yourself comes early
const MAX_NOTE = 500;

// "If I'm single" and "when I'm retired" are plans, not facts.
const IM = "(?<!\\b(?:if|when|once|until|unless|before|after|whether) )\\bi(?:['’]?m| am) (?:now |currently |still |also |a |an ){0,2}";
const re = (source) => new RegExp(source, 'i');

// What the member can say about themselves, by topic and side.
const SAID = {
  home: {
    owner: re("\\bmy own (?:home|house|unit|flat|apartment)\\b|\\bown (?:my|our) (?:own )?(?:home|house|unit|flat|apartment|place)\\b|\\b(?:my|our) house\\b(?! (?:deposit|hunt|search|mate))|\\b(?:my|our) (?:mortgage|home loan)\\b(?! (?:application|pre-?approval|broker))|" + IM + '(?:home ?owner)\\b'),
    renter: re("\\bi(?:['’]?m)? (?:currently |still )?rent(?:ing)?\\b(?! (?:[\\w'’]+ ){0,4}out\\b)|\\bmy (?:landlord|rent)\\b"),
  },
  partner: {
    partnered: re("\\b(?:my|our) (?:new |current )?(?:wife|husband|partner|spouse|fianc[ée]e?)\\b|\\bwe(?:['’]re| are) (?:married|de facto)\\b|" + IM + '(?:married|partnered)\\b'),
    single: re(IM + '(?:single|divorced|separated|widow(?:ed|er)?)\\b(?!-)|\\bi (?:have no|don[\'’]?t have a) (?:partner|spouse)\\b|\\bi live alone\\b|\\bmy (?:late|ex)[- ](?:wife|husband|partner|spouse)\\b'),
  },
  children: {
    some: re("\\b(?:my|our) (?:[\\w-]+ ){0,2}(?:sons?|daughters?|kids?|child|children|baby|toddler|twins)\\b"),
    none: re("\\b(?:i|we) (?:have no|don['’]?t have(?: any)?) (?:kids|children|dependants)\\b"),
  },
  work: {
    employee: re("\\b(?:two|2|three|3|both) jobs\\b|\\bsecond job\\b|\\bmy (?:boss|employer|shifts?)\\b|(?<!\\b(?:if|when|should|can|could|do|would|must) )\\bi (?:work|teach|nurse) (?:at|for|in)\\b(?! (?:my|longer\\b|more\\b))|" + IM + '(?:casual |full[- ]time |part[- ]time )?(?:employee|employed)\\b'),
    self: re("\\bmy (?:own )?(?:business|abn)\\b|\\bi(?:['’]?m)? run(?:ning)? (?:a|my) (?:[\\w-]+ )?business\\b|" + IM + '(?:self[- ]employed|sole trader|freelancer?|contractor)\\b'),
    none: re("\\b(?:lost my job|out of work)\\b|\\bi (?:don['’]?t|do not) work\\b|\\b(?:i(?:['’]?m| am)|and) on (?:the )?(?:age pension|jobseeker)\\b|" + IM + '(?:retired|unemployed|not working|pensioner)\\b'),
  },
};

// The same sides in a memory note ("Lives with their partner in a rented flat").
const NOTED = {
  home: {
    owner: re("\\bowns (?:their|his|her|a|an) (?:own )?(?:home|house|unit|flat|apartment)\\b|\\bhome ?owner\\b"),
    renter: re('\\brent(?:s|ing|ed|er)\\b(?! (?:[\\w-]+ ){0,4}out\\b)'),
  },
  partner: {
    partnered: re("(?<!\\b(?:no|business|ex) |ex-)\\b(?:married|partner|wife|husband|spouse|de facto|fianc[ée]e?)\\b"),
    single: re('\\b(?:single(?! (?:income|premium|fund|payment))|divorced|separated|widow(?:ed|er)?|no partner)\\b'),
  },
  children: {
    some: re("(?<!\\bno )\\b(?:sons?|daughters?|kids?|child|children|baby|toddler|twins)\\b"),
    none: re('\\bno (?:kids|children|dependants)\\b'),
  },
  work: {
    employee: re('(?<!self[- ])\\bemployed (?:at|by|full|part|as)\\b|\\bemployee\\b|\\bworks (?:at|for|full[- ]time|part[- ]time)\\b|\\bcasual (?:job|work)'),
    self: re("\\b(?:self[- ]employed|sole trader|freelanc(?:e|er|ing)|contractor)\\b|\\b(?:runs|owns) (?:their|his|her|a|an) (?:own )?(?:[\\w-]+ ){0,2}business\\b"),
    none: re('\\b(?:retired|unemployed|not (?:currently )?working)\\b'),
  },
};

const HOUSING_SIDE = { rent: 'renter', mortgage: 'owner', own_outright: 'owner', family: 'neither', other: 'neither' };
// A student or carer may also have a job, so those are never taken out.
const WORK_SIDE = {
  full_time: 'employee', part_time: 'employee', casual: 'employee',
  self_employed: 'self', contractor: 'self', unemployed: 'none', retired: 'none',
};

// "I'm 74 and on the pension", not "I'm 20 minutes away" or "I'm 30 years into my loan".
const SAID_AGE = re(IM + '(?:turning |aged )?(\\d{2})\\b(?!\\s*(?:%|[.,]\\d|k\\b|per\\b|percent|grand|thousand|dollars|cents|km|kilomet|minutes?|mins?|hours?|days?|weeks?|months?|years?\\b(?! old)))');
const NOTED_AGE = /^(?:they are |(?:the )?(?:user|member) is |is |aged?:? )(\d{2})\b(?!\s*(?:%|weeks?|months?))/i;
// "Wife is self-employed" says nothing about the member's own work, age or home.
const ABOUT_SOMEONE_ELSE = /^(?:(?:their|the|his|her|my) )?(?:partner|wife|husband|spouse|mother|father|mum|dad|parents?|sons?|daughters?|child|children|friend|brother|sister)\b/i;
// The member wants to see or check what is saved, so nothing is held back.
const ASKS_WHAT_IS_SAVED = /\b(?:my|your) (?:saved |financial )?(?:profile|details|records?|memory)\b|\byou (?:remember|know|have) (?:about|on|for) me\b|\bdo you (?:still )?remember\b|\b(?:i|we)(?:['’]ve| have)? (?:already )?told you\b/i;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** The one side the text states, or null for none or for more than one. */
function sideOf(patterns, text) {
  const sides = Object.keys(patterns).filter((side) => patterns[side].test(text));
  return sides.length === 1 ? sides[0] : null;
}

/** { home, partner, children, work, age } as the member last stated them; absent when they didn't. */
function whatTheySaid(messages) {
  const texts = (messages || []).filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    .map((m) => m.content.slice(0, MAX_CHARS));
  const said = {};
  if (!texts.length || ASKS_WHAT_IS_SAVED.test(texts.at(-1))) return said;
  for (const text of texts) { // oldest first, so the latest statement wins
    for (const topic of Object.keys(SAID)) {
      const side = sideOf(SAID[topic], text);
      if (side) said[topic] = side;
    }
    const age = SAID_AGE.exec(text);
    if (age) said.age = Number(age[1]);
  }
  return said;
}

/** A copy of onboarding_data without the answers that differ from what they said. */
function profileFor(said, onboarding) {
  if (!isObj(onboarding)) return onboarding;
  const od = { ...onboarding };
  const fp = isObj(od.financial_profile) ? { ...od.financial_profile } : {};
  if (said.home && HOUSING_SIDE[fp.housing] && HOUSING_SIDE[fp.housing] !== said.home) delete fp.housing;
  const saved = hasPartner(od) ? 'partnered' : fp.has_partner === false ? 'single' : null;
  if (said.partner && saved && saved !== said.partner) {
    for (const key of ['partner', 'partner_name']) delete od[key];
    for (const key of ['has_partner', 'partner_employment_status', 'partner_annual_income']) delete fp[key];
  }
  if (said.children === 'some' && fp.has_dependants === false) delete fp.has_dependants;
  if (said.children === 'none') {
    delete od.dependants;
    delete fp.dependant_ages;
  }
  const work = WORK_SIDE[od.employment_status];
  if (said.work && work && work !== said.work) delete od.employment_status;
  if (od.financial_profile) od.financial_profile = fp;
  return od;
}

/** The memory notes without the ones that differ from what they said. */
function memoryFor(said, memory) {
  if (!memory || !Object.keys(said).length) return memory;
  return String(memory).split('\n').filter((line) => {
    const note = line.replace(/^\s*[-*•]\s*/, '').slice(0, MAX_NOTE);
    const someoneElse = ABOUT_SOMEONE_ELSE.test(note);
    for (const topic of Object.keys(NOTED)) {
      if (!said[topic] || (someoneElse && (topic === 'home' || topic === 'work'))) continue;
      const side = sideOf(NOTED[topic], note);
      if (side && side !== said[topic]) return false;
    }
    // A birthday since the note was written is not a clash.
    const age = said.age && !someoneElse && NOTED_AGE.exec(note);
    return !(age && Math.abs(Number(age[1]) - said.age) > 1);
  }).join('\n');
}

/**
 * What the prompt may say about the member for this chat:
 * { onboarding, memory }. Neither input is changed.
 */
function savedFactsFor(messages, { onboarding, memory } = {}) {
  const said = whatTheySaid(messages);
  return { onboarding: profileFor(said, onboarding), memory: memoryFor(said, memory) };
}

module.exports = { savedFactsFor, whatTheySaid };
