'use strict';

// Share trading accounts through SnapTrade: whether they are on, for whom, and
// which brokers members can pick. Off unless SNAPTRADE_ENABLED is 'true', and
// then only for the emails in SNAPTRADE_TEST_EMAILS. Kept apart from the bank
// feed registry, whose providers the "Connect your bank" screens offer. The
// functions have the same names, so shared code takes either one.

const { envString } = require('./bankfeed-shared');

const PROVIDER = 'snaptrade';
const DEFINITIONS = Object.freeze({
  [PROVIDER]: Object.freeze({ adapterPath: '../services/snaptrade', jobType: 'snaptrade_import' }),
});

// The brokers Australians use, listed first. `match` finds each in SnapTrade's
// own list, whose short codes aren't published; it must not take another
// country's branch, such as Stake UK. `caution` makes the member read a warning
// first: CommSec signs in with their password, which its terms say not to share.
const BROKERS = Object.freeze({
  commsec: Object.freeze({ id: 'commsec', name: 'CommSec', match: /^commsec\b/i, caution: true }),
  stake: Object.freeze({ id: 'stake', name: 'Stake', match: /^stake( au\w*)?$/i }),
  'interactive-brokers': Object.freeze({ id: 'interactive-brokers', name: 'Interactive Brokers', match: /^(interactive brokers|ibkr)\b/i }),
  sandbox: Object.freeze({ id: 'sandbox', name: 'SnapTrade Sandbox', match: /^snaptrade sandbox\b/i }),
});
const DEFAULT_BROKERS = 'commsec,stake,interactive-brokers,all';
const PRACTICE = /\b(sandbox|paper|practice|simulat\w*|demo)\b/i;

const definition = (id) => (Object.hasOwn(DEFINITIONS, id) ? DEFINITIONS[id] : null);
const adapterFor = (id) => (definition(id) ? require(definition(id).adapterPath) : null);
const isEnabled = (id = PROVIDER) => !!definition(id) && envString('SNAPTRADE_ENABLED') === 'true';

function testEmails() {
  return envString('SNAPTRADE_TEST_EMAILS').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
}
const isAllowlisted = (email) => !!email && testEmails().includes(String(email).trim().toLowerCase());

/**
 * The brokers members can pick: { id, name, slug, featured, caution }. `list`
 * is what SnapTrade can connect right now ([{ slug, name }]), or null when it
 * couldn't be read; then only our own entries are known, with no slug. The word
 * `all` in SNAPTRADE_BROKERS adds everything else in the list, except practice brokers.
 */
function offeredBrokers(list) {
  const ids = new Set((envString('SNAPTRADE_BROKERS') || DEFAULT_BROKERS).split(',').map((id) => id.trim().toLowerCase()));
  const slugOf = (broker) => list?.find((row) => broker.match.test(row.name))?.slug || null;
  const featured = [...ids].filter((id) => Object.hasOwn(BROKERS, id))
    .map((id) => ({ id, name: BROKERS[id].name, slug: slugOf(BROKERS[id]), featured: true, caution: BROKERS[id].caution === true }))
    .filter((broker) => !list || broker.slug);
  if (!list || !ids.has('all')) return featured;
  const own = new Set(Object.values(BROKERS).map(slugOf));
  const rest = list.filter((row) => !own.has(row.slug) && !PRACTICE.test(row.name))
    .map((row) => ({ id: row.slug.toLowerCase(), name: row.name, slug: row.slug, featured: false, caution: false }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...featured, ...rest];
}

/** Our entry for a broker as SnapTrade names it, offered or not, or null. */
function brokerNamed(...names) {
  return Object.values(BROKERS).find((broker) => names.some((name) => broker.match.test(String(name || '').trim()))) || null;
}

module.exports = { PROVIDER, DEFINITIONS, BROKERS, definition, adapterFor, isEnabled, testEmails, isAllowlisted, offeredBrokers, brokerNamed };
