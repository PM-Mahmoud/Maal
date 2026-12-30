'use strict';
// lib/advisor-said.js: keeps saved facts out of the advisor's prompt when the
// member has just said something different (HEL-383), or asks a general question
// that isn't about them (HEL-422). PURE: no DB, no model.
//
// The prompt already says that the member's own words win, but a model that can
// see "rents their home" next to "my house was flooded" kept raising it. A fact
// it never sees can't be raised, and the fact-check reads the same prompt.
//
// Taking out a true fact is worse than leaving in a wrong one, because the
// prompt rules still cover the second. So this reads one sentence at a time,
// wants a plain statement in the first person, and skips any sentence with a
// wish, a plan or a "not" in it. Common ways of saying a thing are missed on
// purpose. The saved profile, the figures and the score are never changed.
// Tests: test/advisor-said.test.js.

const { hasPartner } = require('./score-inputs');

const MAX_CHARS = 2000; // of each message: a statement about yourself comes early
const MAX_NOTE = 500;

const re = (source) => new RegExp(source, 'i');
const IM = "\\bi(?:['’]?m| am) (?:now |currently |still |also |a |an ){0,2}";
const HOME = '(?:home|house|unit|flat|apartment|place)';
const PARTNER = '(?:wife|husband|partner|spouse|fianc[ée]e?)';

// A sentence with one of these is a plan, a wish or the past, not a fact.
const NOT_A_FACT = /\b(?:if|when|once|until|unless|before (?:i|we)|whether|suppose|supposing|imagine|say|wish|hop(?:e|ing)|plan(?:s|ning)?|think(?:ing)?|want(?:s|ing)?|like to|would|should|could|might|may|buy(?:ing)?|build(?:ing)?|sav(?:e|ing) (?:for|up)|borrow(?:ing)?|start(?:ing)?|becom(?:e|ing)|sold|used to|former|previous(?:ly)?|no longer|died|passed away|broke up|split up|left me|ex|afford|first home)\b/i;
const NEGATED = /\b(?:not|never|don['’]?t|do not|haven['’]?t|didn['’]?t|isn['’]?t|aren['’]?t)\b/i;

// What the member can say about themselves, by topic and side.
const SAID = {
  home: {
    owner: re(`\\bmy own (?:home|house|unit|flat|apartment)\\b|\\bown (?:my|our) (?:own )?${HOME}\\b|\\b(?:my|our) house\\b(?! (?:deposit|hunt|search|mate))|${IM}home ?owner\\b`),
    renter: re("\\b(?:i|we)(?:['’]?m| am|['’]?re| are)? (?:currently |still |both )?rent(?:ing)?\\b(?! (?:[\\w'’]+ ){0,4}out\\b)(?! (?:a|an|my|the|our|some) (?!(?:small |[\\w-]+[- ]bed(?:room)? )?(?:flat|house|unit|apartment|home|room|place)\\b))|\\bmy (?:landlord|rent)\\b(?! insurance)"),
  },
  partner: {
    partnered: re(`\\b(?:my|our) (?:new |current )?${PARTNER}\\b|\\bwe(?:['’]re| are) (?:married|de facto)\\b|${IM}(?:married|partnered)\\b`),
    single: re(`${IM}(?:single|divorced|separated|widow(?:ed|er)?)\\b(?!-)`),
  },
  children: {
    some: re('\\b(?:my|our) (?:[\\w-]+ ){0,2}(?:sons?|daughters?|kids?|child|children|baby|toddler|twins)\\b'),
  },
  work: {
    employee: re(`\\b(?:i (?:have|work)|i['’]?ve got|my|between) (?:my )?(?:two|2|three|3|both) (?:[\\w-]+ )?jobs\\b|\\bmy (?:first|second|other|main) job\\b|\\bmy (?:boss|employer)\\b|\\bi (?:work|teach|nurse) (?:at|for|in)\\b(?! (?:my|longer|more))|${IM}(?:casual |full[- ]time |part[- ]time )?(?:employee|employed)\\b`),
    self: re(`\\bmy (?:own )?business\\b(?! (?:card|class|trip|partner))|\\bi(?:['’]?m)? run(?:ning)? (?:a|my) (?:[\\w-]+ )?business\\b|${IM}(?:self[- ]employed|sole trader|freelancer?|contractor)\\b`),
    none: re(`\\b(?:i|i['’]?ve|i have) (?:just |recently )?lost my job\\b|\\b(?:i(?:['’]?m| am)|and) on (?:the )?(?:age pension|jobseeker)\\b|${IM}(?:retired|unemployed|pensioner)\\b`),
  },
};
// Words that make one topic unclear in a sentence, so it is skipped there: a home
// the member lets out, a partner who is gone, or work that has since changed.
const UNCLEAR = {
  home: /\b(?:tenant(?:s|ed)?|rented out|invest\w*|rental|lease\w*|deposit|get(?:ting)?|lost)\b/i,
  partner: re(`\\b(?:separat\\w+|divorc\\w+|split|deceased)\\b.{0,80}\\b${PARTNER}\\b|\\b${PARTNER}\\b.{0,80}\\b(?:separat\\w+|divorc\\w+|split|deceased|left)\\b|\\blost my ${PARTNER}\\b`),
  work: /\b(?:(?:19|20)\d\d|last year|years? ago|new (?:one|job)|on the side|day job)\b/i,
};
// "My son" may be 45. Only a child who is clearly young makes "No dependants" wrong.
const YOUNG = /\b(?:baby|toddler|newborn|school|childcare|day ?care|(?:is|are|aged) (?:1?\d)|1?\d[- ](?:years?|months?)[- ]old)\b/i;
// These are negative by nature, so they are read apart from NEGATED.
const SAID_NOT = {
  partner: ['single', re(`\\bi (?:have no|don['’]?t have a|do not have a) ${PARTNER}\\b`)],
  children: ['none', re("\\b(?:i|we) (?:have no|don['’]?t have(?: any)?|do not have(?: any)?) (?:kids|children|dependants)\\b")],
};
// "I'm 74 and on the pension". What follows must end the thought, or "I'm 20
// minutes away", "I'm 60/40 in shares" and "I'm 15 payments behind" would count.
const SAID_AGE = re(`${IM}(?:aged )?(\\d{2})(?=\\s*(?:$|[.,;:!?)](?!\\d)|years? old\\b|and\\b|now\\b|with\\b))`);

// The same sides in part of a memory note ("lives with their partner in a rented flat").
const NOTED = {
  home: {
    owner: re(`\\bowns (?:their|his|her|a|an) (?:own )?${HOME}\\b|\\bhome ?owner\\b`),
    renter: re('\\brent(?:s|ing|ed|er)\\b(?! (?:[\\w-]+ ){0,4}out\\b)'),
  },
  partner: {
    partnered: re(`(?<!\\b(?:no|business|ex) |ex-)\\b(?:married|de facto|${PARTNER})\\b`),
    single: re('\\b(?:single(?! (?:income|premium|fund|payment))|divorced|separated|widow(?:ed|er)?|no partner)\\b'),
  },
  children: {
    some: re('(?<!\\bno )\\b(?:sons?|daughters?|kids?|child|children|baby|toddler|twins)\\b'),
    none: re('\\bno (?:kids|children|dependants)\\b'),
  },
  work: {
    employee: re('(?<!self[- ])\\bemployed (?:at|by|full|part|as)\\b|\\bemployee\\b|\\bworks (?:at|for|full[- ]time|part[- ]time)\\b'),
    self: re('\\b(?:self[- ]employed|sole trader|freelanc(?:e|er|ing)|contractor)\\b|\\b(?:runs|owns) (?:their|his|her|a|an) (?:own )?(?:[\\w-]+ ){0,2}business\\b'),
    none: re('\\b(?:retired|unemployed|not (?:currently )?working)\\b'),
  },
};
const NOTED_AGE = /^(?:they are |(?:the )?(?:user|member) is |is |aged?:? )(\d{2})(?=\s*(?:$|[.)]|years? old\b))/i;
// Notes about other people are never touched. A note that opens with the
// partner or a child can only clash on that topic.
const OTHER_PEOPLE = /\b(?:mother|father|mum|dad|parents?|friends?|brothers?|sisters?|siblings?|nieces?|nephews?|grand\w+|ex)\b/i;
const A_PLAN = /\b(?:plans?|planning|wants?|hop(?:es|ing)|saving|stop|until|worried|prefers?)\b/i;
const OPENS_WITH = {
  partner: re(`^(?:(?:their|the|his|her|my) )?${PARTNER}\\b`),
  children: /^(?:(?:their|the|his|her|my) )?(?:sons?|daughters?|kids?|child|children|baby|twins)\b/i,
};

const HOUSING_SIDE = { rent: 'renter', mortgage: 'owner', own_outright: 'owner', family: 'neither', other: 'neither' };
// A student or carer may also have a job, so those are never taken out.
const WORK_SIDE = {
  full_time: 'employee', part_time: 'employee', casual: 'employee',
  self_employed: 'self', contractor: 'self', unemployed: 'none', retired: 'none',
};

// The member wants to see or check what is saved, so nothing is held back.
// Questions about earlier chats are ASKS_ABOUT_MEMORY in services/advisor-memory.js.
const ASKS_WHAT_IS_SAVED = /\b(?:my|your) (?:saved |financial )?(?:profile|details|records?|memory|account says?)\b|\bmy account\b.{0,20}\bsay\b|\byou (?:remember|recall|know|have)\b.{0,20}\b(?:about|on|for) (?:me|my)\b|\b(?:have|got) (?:saved|recorded|stored|on file)\b|\b(?:remember|recall)\b/i;

// "When does Parenting Payment stop?" is not about the member, but answers told
// them what a remembered child or a saved partner's income meant for them. A chat
// is general only while every message in it is a plain question that speaks of
// nobody here: no "I", "we" or "you" (or "im", "ur"), no "the wife" or "the
// mortgage", and no statement first ("Two kids, renting. What help is there?").
// A choice or a need ("Is it worth fixing the loan?", "How much cover is needed?")
// is theirs even without "I", so it keeps the saved facts, as does anything
// unclear: losing a fact they need is worse than keeping one they don't.
const PERSONAL = /\b(?:i|me|my|mine|myself|we|our|ours|ourselves|you|your|yours|im|ive|id|weve|u|ur|urs|hubby|the (?:wife|husband|missus|partner|kids|children|family|household|home loan|mortgage|house))\b/i;
const PERSONAL_US = /\bus\b/; // lower case only: "US shares" are not theirs
const A_CHOICE = /\b(?:should|better|best|worth|afford|recommend\w*|suggest\w*|good (?:idea|time|target)|smart|wise|sensible|make sense|need(?:ed|s)?|enough|available|eligib\w*|entitle\w*|qualif\w*|refinanc\w*|what about|help with|saved|on file)\b/i;
const A_STATEMENT = /[.!\n]\s+\S/;
const A_QUESTION = /(?:^|[?,:]\s*)(?:and |but |so )?(?:what|what['’]?s|how|can|could|will|would|is|are|do|does|did|when|where|which|who|why)\b[^.!\n]*\?\s*$/i;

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
    const plain = [];
    for (const sentence of text.split(/[.!?;]+\s|\n/)) {
      if (NOT_A_FACT.test(sentence)) continue;
      for (const topic of Object.keys(SAID_NOT)) {
        if (SAID_NOT[topic][1].test(sentence)) said[topic] = SAID_NOT[topic][0];
      }
      if (!NEGATED.test(sentence)) plain.push(sentence);
    }
    for (const topic of Object.keys(SAID)) {
      const clear = plain.filter((sentence) => (topic === 'children' ? YOUNG.test(sentence) : !UNCLEAR[topic].test(sentence)));
      const side = sideOf(SAID[topic], clear.join('\n'));
      if (side) said[topic] = side;
    }
    const age = plain.map((sentence) => SAID_AGE.exec(sentence)).find(Boolean);
    if (age) said.age = Number(age[1]);
  }
  return said;
}

/** True when nothing in this chat is about the member: "How is HECS indexed?". */
function isGeneralQuestion(messages) {
  const texts = (messages || []).filter((m) => m && m.role === 'user' && typeof m.content === 'string').map((m) => m.content);
  // Too long to read in full counts as unclear.
  if (!texts.length || texts.some((text) => text.length > MAX_CHARS || PERSONAL.test(text) || PERSONAL_US.test(text))) return false;
  return texts.map((text) => text.trim()).every((text) => A_QUESTION.test(text)
    && !A_STATEMENT.test(text) && !A_CHOICE.test(text) && !ASKS_WHAT_IS_SAVED.test(text));
}

/** A copy of onboarding_data without the home, partner, children and work answers. */
function profileWithoutHousehold(onboarding) {
  if (!isObj(onboarding)) return onboarding;
  const { partner, partner_name, dependants, employment_status, ...od } = onboarding;
  if (isObj(od.financial_profile)) {
    const { housing, has_partner, partner_employment_status, partner_annual_income, has_dependants, dependant_ages, ...fp } = od.financial_profile;
    od.financial_profile = fp;
  }
  return od;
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

/** True when this part of a note says something else than the member did. */
function clashes(said, part, topics) {
  // "Has a partner who is self-employed" says nothing about the member's work.
  const aboutFamily = NOTED.partner.partnered.test(part) || NOTED.children.some.test(part);
  for (const topic of topics) {
    if (topic === 'work' && aboutFamily) continue;
    const side = said[topic] && sideOf(NOTED[topic], part);
    if (side && side !== said[topic]) return true;
  }
  // A birthday since the note was written is not a clash.
  const age = said.age && !aboutFamily && NOTED_AGE.exec(part);
  return !!age && Math.abs(Number(age[1]) - said.age) > 1;
}

/**
 * The memory notes without those that differ from what they said. A note is
 * kept or left out whole: cutting "lives with their partner, who has a HECS
 * debt" would hand the partner's debt to the member. A note that also holds
 * something else ("Rents, permanent resident") stays for the prompt rules.
 */
function memoryFor(said, memory) {
  if (!memory || !Object.keys(said).length) return memory;
  return String(memory).split('\n').filter((line) => {
    const note = line.replace(/^\s{0,8}(?:[-*•] ?)?/, '');
    if (note.length > MAX_NOTE || OTHER_PEOPLE.test(note) || A_PLAN.test(note)) return true;
    const opener = Object.keys(OPENS_WITH).find((topic) => OPENS_WITH[topic].test(note));
    if (opener) return !clashes(said, note, [opener]);
    return !note.split(/[,;] | and |\. /).every((part) => clashes(said, part, Object.keys(NOTED)));
  }).join('\n');
}

/**
 * What the prompt may say about the member for this chat:
 * { onboarding, memory }. Neither input is changed. A general question gets no
 * memories and none of their household or work (nor the typed home value and loan
 * that go with the housing answer); account balances and goals are passed
 * separately and stay.
 */
function savedFactsFor(messages, { onboarding, memory } = {}) {
  if (isGeneralQuestion(messages)) return { onboarding: profileWithoutHousehold(onboarding), memory: memory && '' };
  const said = whatTheySaid(messages);
  return { onboarding: profileFor(said, onboarding), memory: memoryFor(said, memory) };
}

module.exports = { savedFactsFor, whatTheySaid, isGeneralQuestion };
