'use strict';

// Registry and access rules for the sandbox bank-feed providers. Both are off
// unless their flag equals 'true', and then only for allow-listed test emails.

const { createProviderRegistry } = require('./provider-adapter-contract');

const DEFINITIONS = Object.freeze({
  'bankfeed-a': Object.freeze({ flag: 'BANKFEED_A_ENABLED', adapterPath: '../services/bankfeed-a', mappingPath: './bankfeed-a-mapping', jobType: 'bankfeed_a_import', healthKey: 'bankfeedA' }),
  'bankfeed-b': Object.freeze({ flag: 'BANKFEED_B_ENABLED', adapterPath: '../services/bankfeed-b', mappingPath: './bankfeed-b-mapping', jobType: 'bankfeed_b_import', healthKey: 'bankfeedB' }),
});

function definition(providerId) {
  return Object.prototype.hasOwnProperty.call(DEFINITIONS, providerId) ? DEFINITIONS[providerId] : null;
}

function adapterFor(providerId) {
  const def = definition(providerId);
  return def ? require(def.adapterPath) : null;
}

function mappingFor(providerId) {
  const def = definition(providerId);
  return def ? require(def.mappingPath) : null;
}

function isEnabled(providerId) {
  const def = definition(providerId);
  return !!def && (process.env[def.flag] || '').trim() === 'true';
}

function testEmails() {
  return (process.env.BANKFEED_TEST_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

function isAllowlisted(email) {
  return !!email && testEmails().includes(String(email).trim().toLowerCase());
}

function providerRegistry() {
  return createProviderRegistry(Object.keys(DEFINITIONS).map(adapterFor));
}

module.exports = { DEFINITIONS, definition, adapterFor, mappingFor, isEnabled, isAllowlisted, testEmails, providerRegistry };
