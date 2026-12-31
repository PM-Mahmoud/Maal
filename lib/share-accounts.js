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

// `match` finds the broker in SnapTrade's own list, whose short codes aren't
// published. CommSec signs in with the member's CommSec password, and its terms
// forbid sharing that with anyone, so it has to be switched on by name.
const BROKERS = Object.freeze({
  stake: Object.freeze({ id: 'stake', name: 'Stake', match: /^stake\b/i }),
  'interactive-brokers': Object.freeze({ id: 'interactive-brokers', name: 'Interactive Brokers', match: /^(interactive brokers|ibkr)\b/i }),
  commsec: Object.freeze({ id: 'commsec', name: 'CommSec', match: /^commsec\b/i }),
  sandbox: Object.freeze({ id: 'sandbox', name: 'SnapTrade Sandbox', match: /^snaptrade sandbox\b/i }),
});
const DEFAULT_BROKERS = 'stake,interactive-brokers';

const definition = (id) => (Object.hasOwn(DEFINITIONS, id) ? DEFINITIONS[id] : null);
const adapterFor = (id) => (definition(id) ? require(definition(id).adapterPath) : null);
const isEnabled = (id = PROVIDER) => !!definition(id) && envString('SNAPTRADE_ENABLED') === 'true';

function testEmails() {
  return envString('SNAPTRADE_TEST_EMAILS').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
}
const isAllowlisted = (email) => !!email && testEmails().includes(String(email).trim().toLowerCase());

/** The brokers members can pick, in the order they are listed in SNAPTRADE_BROKERS. */
function offeredBrokers() {
  const ids = (envString('SNAPTRADE_BROKERS') || DEFAULT_BROKERS).split(',').map((id) => id.trim().toLowerCase());
  return [...new Set(ids)].filter((id) => Object.hasOwn(BROKERS, id)).map((id) => BROKERS[id]);
}

/** Our entry for a broker as SnapTrade names it, offered or not, or null. */
function brokerNamed(...names) {
  return Object.values(BROKERS).find((broker) => names.some((name) => broker.match.test(String(name || '').trim()))) || null;
}

module.exports = { PROVIDER, DEFINITIONS, BROKERS, definition, adapterFor, isEnabled, testEmails, isAllowlisted, offeredBrokers, brokerNamed };
