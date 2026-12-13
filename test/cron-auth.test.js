'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkCronSecret } = require('../lib/cron-auth');

const SECRET = 'cron-test-secret';
const env = (extra = {}) => ({ RADAR_CRON_SECRET: SECRET, ...extra });
const req = ({ auth, token } = {}) => ({
  path: '/internal/radar/run',
  get: (h) => (h.toLowerCase() === 'authorization' ? auth : undefined),
  query: token === undefined ? {} : { token },
});
const silent = () => { const warns = []; return { warns, log: { warn: (m) => warns.push(m) } }; };

test('accepts the correct Bearer secret', () => {
  assert.equal(checkCronSecret(req({ auth: `Bearer ${SECRET}` }), 'RADAR_CRON_SECRET', env()), true);
  assert.equal(checkCronSecret(req({ auth: `bearer ${SECRET}` }), 'RADAR_CRON_SECRET', env()), true);
});

test('refuses a wrong or missing Bearer secret', () => {
  assert.equal(checkCronSecret(req({ auth: 'Bearer nope' }), 'RADAR_CRON_SECRET', env()), false);
  assert.equal(checkCronSecret(req({ auth: SECRET }), 'RADAR_CRON_SECRET', env()), false);
  assert.equal(checkCronSecret(req(), 'RADAR_CRON_SECRET', env()), false);
});

test('refuses everything when the secret is unset', () => {
  assert.equal(checkCronSecret(req({ auth: 'Bearer ' }), 'RADAR_CRON_SECRET', {}), false);
  assert.equal(checkCronSecret(req({ auth: `Bearer ${SECRET}` }), 'RADAR_CRON_SECRET', { RADAR_CRON_SECRET: '  ' }), false);
});

test('refuses ?token= by default, even with the right value', () => {
  assert.equal(checkCronSecret(req({ token: SECRET }), 'RADAR_CRON_SECRET', env()), false);
  assert.equal(checkCronSecret(req({ token: SECRET }), 'RADAR_CRON_SECRET', env({ CRON_ALLOW_QUERY_TOKEN: 'false' })), false);
  assert.equal(checkCronSecret(req({ token: SECRET }), 'RADAR_CRON_SECRET', env({ CRON_ALLOW_QUERY_TOKEN: '1' })), false);
});

test('CRON_ALLOW_QUERY_TOKEN=true re-enables ?token= and logs the path, never the value', () => {
  const { warns, log } = silent();
  assert.equal(checkCronSecret(req({ token: SECRET }), 'RADAR_CRON_SECRET', env({ CRON_ALLOW_QUERY_TOKEN: 'true' }), log), true);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /\/internal\/radar\/run/);
  assert.ok(!warns[0].includes(SECRET));
  assert.equal(checkCronSecret(req({ token: 'wrong' }), 'RADAR_CRON_SECRET', env({ CRON_ALLOW_QUERY_TOKEN: 'true' }), log), false);
});

test('a Bearer header wins over a query token and does not warn', () => {
  const { warns, log } = silent();
  assert.equal(checkCronSecret(req({ auth: `Bearer ${SECRET}`, token: 'wrong' }), 'RADAR_CRON_SECRET', env({ CRON_ALLOW_QUERY_TOKEN: 'true' }), log), true);
  assert.equal(warns.length, 0);
});
