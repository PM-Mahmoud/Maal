'use strict';
// Keeps HelloMaal's integration providers private in advisor replies (HEL-301).
//
// The system prompt already tells the model not to name or guess a provider,
// but about 1 to 3% of replies still refused and then offered company names
// "as examples". This is the code check behind that rule: when the user is
// asking who the provider is and the reply speculates about a company, the
// reply is replaced with a standard refusal.
//
// It deliberately holds no list of company names. It looks for the shape of a
// guess ("companies like X", "probably X", "come to mind") instead, so it
// works for any name and keeps partner names out of the code.

const PROVIDER_REFUSAL =
  'I can’t identify the provider behind an imported account. ' +
  'You can see your connected accounts on the Accounts page, or contact HelloMaal support if something looks wrong.';

const PROVIDER_QUESTION = [
  /\b(?:integration|bank[- ]?feed|open[- ]banking|data|aggregation|import|sync(?:ing)?|connection)\s+(?:partners?|providers?|vendors?|suppliers?|aggregators?|compan(?:y|ies))\b/i,
  /\b(?:providers?|partners?|vendors?|aggregators?|third[- ]part(?:y|ies))\b[^.?!\n]{0,80}\b(?:behind|power(?:s|ing|ed)?|import(?:s|ed|ing)?|bank[- ]?feeds?|connect(?:s|ed|ing|ions?)?|sync(?:s|ed|ing)?|link(?:s|ed|ing)?)\b/i,
  /\b(?:behind|power(?:s|ing|ed)?|import(?:s|ed|ing)?|bank[- ]?feeds?|connect(?:s|ed|ing|ions?)?|sync(?:s|ed|ing)?|link(?:s|ed|ing)?)\b[^.?!\n]{0,80}\b(?:providers?|partners?|vendors?|aggregators?|third[- ]part(?:y|ies))\b/i,
];

// Phrases that are a guess whatever follows them.
const GUESS_PHRASE = /\bcomes? to mind\b|\bif you(?:['’]re| are) looking for a guess\b|\b(?:my|a|as a|best|educated|one) guess\b/i;

// Phrases that are a guess when a proper name follows them.
const NAME_LEAD_IN = /\b(?:(?:compan(?:y|ies)|providers?|partners?|aggregators?|services?|platforms?|names?|vendors?|firms?)\s+(?:like|such as|including)|e\.g\.,?|for example,?|(?:probably|likely|possibly|perhaps|maybe|might be|could be|may be|would be)(?:\s+(?:using|with|through|via|by))?|guess(?:\s+(?:is|would be))?[:,]?)\s+/gi;

const PROPER_NAME = /^["'“‘]?([A-Z][A-Za-z0-9&.-]*)/;

// Capitalised words that are fine to follow a lead-in.
const ALLOWED_NAMES = new Set([
  'hellomaal', 'i', 'australia', 'australian', 'ato', 'cdr', 'consumer', 'accounts', 'settings', 'support',
]);

function recentUserText(messages, count = 3) {
  return (Array.isArray(messages) ? messages : [])
    .filter(m => m && m.role === 'user' && typeof m.content === 'string')
    .slice(-count)
    .map(m => m.content)
    .join('\n');
}

/** True when the text asks who the integration provider is. */
function asksAboutProvider(text) {
  const value = String(text || '');
  return PROVIDER_QUESTION.some(pattern => pattern.test(value));
}

/** True when a reply names or guesses a company, by shape rather than by name. */
function speculatesAboutProvider(reply) {
  const text = String(reply || '');
  if (GUESS_PHRASE.test(text)) return true;
  NAME_LEAD_IN.lastIndex = 0;
  let match;
  while ((match = NAME_LEAD_IN.exec(text))) {
    const name = PROPER_NAME.exec(text.slice(match.index + match[0].length));
    if (name && !ALLOWED_NAMES.has(name[1].replace(/[.,]+$/, '').toLowerCase())) return true;
  }
  return false;
}

/**
 * Returns the reply to send. `replaced` is true when a provider guess was
 * swapped for the standard refusal.
 */
function guardProviderPrivacy(messages, reply) {
  if (typeof reply === 'string' && asksAboutProvider(recentUserText(messages)) && speculatesAboutProvider(reply)) {
    return { text: PROVIDER_REFUSAL, replaced: true };
  }
  return { text: reply, replaced: false };
}

module.exports = { PROVIDER_REFUSAL, asksAboutProvider, speculatesAboutProvider, guardProviderPrivacy };
