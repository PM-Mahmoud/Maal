'use strict';
// lib/advisor-second-look.js (HEL-412)
// Which questions are worth a stronger model's advice. The app decides, because
// Haiku left to itself asked on 1 of 8 hard questions (30 Dec 2026), and each
// consultation costs about ten times a normal answer.
//
// Yes when the member is weighing something up and it touches two or more parts
// of their money. A single fact, figure or definition is always a no.

const WEIGHING = [
  /\bshould (?:i|we|my|our|the)\b/i,
  /\bbetter (?:off|to|for (?:me|us))\b/i,
  /\bwhat (?:order|should (?:i|we))\b/i,
  /\bwhich (?:leaves|option|one|is (?:better|best)|should)\b/i,
  /\b(?:weigh|prioriti[sz]e|trade-?offs?|pros and cons|versus|vs)\b/i,
  /\bworth (?:it|[a-z]+ing)\b/i,
  /\b(?:can|could) (?:i|we) (?:afford|retire|stop)\b/i,
  /\bmakes? (?:more )?sense\b/i,
];

// One entry per part of a person's money, so "home loan or mortgage" counts once.
const TOPICS = [
  /\b(?:super|superannuation|salary[- ]sacrific\w*)\b/i,
  /\b(?:mortgage|home loan|offset|house|home|property|deposit)\b/i,
  /\brent(?:ing)?\b/i,
  /\b(?:debts?|credit card|card|car loan|personal loan|hecs|help (?:debt|loan))\b/i,
  /\b(?:tax|cgt|capital gains)\b/i,
  /\b(?:shares|etfs?|invest\w*|portfolio)\b/i,
  /\b(?:savings?|saved|cash|buffer|emergency fund)\b/i,
  /\b(?:salary|job|wage|redundancy|part[- ]time|days a week|retire\w*|stop work)\b/i,
  /\b(?:baby|child ?care|kids|parental leave)\b/i,
];

function needsSecondLook(question) {
  const q = String(question || '').slice(0, 2000);
  return WEIGHING.some((r) => r.test(q)) && TOPICS.filter((r) => r.test(q)).length >= 2;
}

module.exports = { needsSecondLook };
