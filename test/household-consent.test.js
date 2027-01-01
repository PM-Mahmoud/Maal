'use strict';

// HEL-184: household membership needs the invitee's acceptance.
// Handler-level checks with a stubbed db module (no database needed). The SQL
// contract itself is covered by the opt-in test/household-consent-db.test.js.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const calls = [];
const dbStub = {
  inviteMember: async (...args) => { calls.push(['inviteMember', ...args]); return { id: '9', household_id: args[0], invitee_email: args[2], ownership: '40.00', status: 'pending' }; },
  listHouseholdInvites: async (...args) => { calls.push(['listHouseholdInvites', ...args]); return []; },
  acceptHouseholdInvite: async (...args) => { calls.push(['acceptHouseholdInvite', ...args]); return null; },
  declineHouseholdInvite: async (...args) => { calls.push(['declineHouseholdInvite', ...args]); return { id: '9' }; },
  revokeHouseholdInvite: async (...args) => { calls.push(['revokeHouseholdInvite', ...args]); return { id: '9' }; },
  leaveHousehold: async (...args) => { calls.push(['leaveHousehold', ...args]); return { ok: true }; },
  addMember: async (...args) => { calls.push(['addMember', ...args]); return { user_id: args[2] }; },
};
require.cache[require.resolve('../db/collaboration')] = {
  id: require.resolve('../db/collaboration'), filename: require.resolve('../db/collaboration'),
  loaded: true, exports: dbStub,
};
let inviterAccess = { paywalled: false };
for (const [file, exports] of [
  ['../services/access', { forUser: async () => inviterAccess }],
  ['../db/users', { findUserById: async (id) => ({ id }) }],
]) require.cache[require.resolve(file)] = { id: require.resolve(file), filename: require.resolve(file), loaded: true, exports };
const collaboration = require('../services/collaboration');

function fakeRes() {
  return {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
const req = (userId, params = {}, body = {}) => ({ session: { userId }, params, body, query: {} });

let passed = 0;
async function test(name, fn) {
  calls.length = 0;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

(async () => {
  console.log('\nHousehold membership consent (HEL-184)');

  await test('adding a member by user id is refused and never reaches the database', async () => {
    const res = fakeRes();
    await collaboration.addMemberHandler(req('1', { householdId: '5' }, { userId: '2', ownership: 50 }), res);
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  });

  await test('inviting by email creates a pending invite with only the typed email', async () => {
    const res = fakeRes();
    await collaboration.addMemberHandler(req('1', { householdId: '5' }, { email: ' Partner@Example.com ', ownership: 40 }), res);
    assert.equal(res.statusCode, 201);
    assert.deepEqual(calls, [['inviteMember', '5', '1', 'partner@example.com', 40]]);
    assert.equal(res.body.status, 'pending');
    calls.length = 0;
    await collaboration.addMemberHandler({ ...req('1', { householdId: '5' }, { email: 'partner@example.com', ownership: 40 }), appSignIn: { id: 1 } }, fakeRes());
    assert.deepEqual(calls, [['inviteMember', '5', '1', 'partner@example.com', undefined]], 'the iPhone app can’t set a percentage');
    calls.length = 0;
  });

  await test('the person who invites pays, so an ended trial or someone else’s membership is not enough', async () => {
    for (const unpaid of [{ paywalled: true }, { paywalled: false, coveredByFamily: true }]) {
      inviterAccess = unpaid;
      const res = fakeRes();
      await collaboration.addMemberHandler(req('1', { householdId: '5' }, { email: 'partner@example.com' }), res);
      // Someone already covered isn't asked to buy a membership.
      assert.equal(res.statusCode, unpaid.coveredByFamily ? 409 : 402);
      assert.equal(res.body.code, unpaid.coveredByFamily ? undefined : 'membership_needed');
    }
    inviterAccess = { paywalled: false };
    assert.equal(calls.length, 0);
  });

  await test('an invalid invite email is a 400', async () => {
    const res = fakeRes();
    await collaboration.addMemberHandler(req('1', { householdId: '5' }, { email: 'not-an-email' }), res);
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  });

  await test('accept, decline and leave act only for the signed-in user', async () => {
    let res = fakeRes();
    await collaboration.acceptHouseholdInviteHandler(req('3', { inviteId: '9' }), res);
    assert.equal(res.statusCode, 404);
    res = fakeRes();
    await collaboration.declineHouseholdInviteHandler(req('3', { inviteId: '9' }), res);
    assert.equal(res.statusCode, 200);
    res = fakeRes();
    await collaboration.leaveHouseholdHandler(req('3', { householdId: '5' }), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(calls, [
      ['acceptHouseholdInvite', '9', '3'],
      ['declineHouseholdInvite', '9', '3'],
      ['leaveHousehold', '5', '3'],
    ]);
  });

  await test('invite endpoints require a session', async () => {
    const res = fakeRes();
    await collaboration.listHouseholdInvitesHandler({ session: {}, params: {}, body: {}, query: {} }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(calls.length, 0);
  });

  await test('household routes are registered for invite, accept, decline, revoke and leave', async () => {
    const api = fs.readFileSync(path.join(__dirname, '..', 'routes', 'api.js'), 'utf8');
    for (const route of [
      "router.get('/v1/collaboration/household-invites'",
      "router.post('/v1/collaboration/household-invites/:inviteId/accept'",
      "router.post('/v1/collaboration/household-invites/:inviteId/decline'",
      "router.delete('/v1/collaboration/households/:householdId/invites/:inviteId'",
      "router.post('/v1/collaboration/households/:householdId/leave'",
    ]) assert.ok(api.includes(route), `missing ${route}`);
  });

  await test('every household_members read in the data layer requires an active membership', async () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'db', 'collaboration.js'), 'utf8');
    assert.ok(!/addMember\b/.test(source), 'direct addMember is removed');
    const reads = source.split(/\n(?=async function )/).filter((fn) =>
      /^async function (listHouseholds|getHousehold|replaceHouseholdOwnership|getHouseholdCanonicalSnapshot|updateMemberOwnership)\b/.test(fn));
    assert.equal(reads.length, 5);
    for (const fn of reads) {
      const name = fn.match(/^async function (\w+)/)[1];
      const joins = (fn.match(/household_members\s+\w+/g) || []).length;
      const active = (fn.match(/\.status = 'active'/g) || []).length;
      assert.ok(joins > 0 && active >= joins, `${name}: ${joins} membership references but ${active} active checks`);
    }
  });

  await test('the consent migration is additive and keeps existing members active', async () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'migrations', '1764600610000_household_member_consent.js'), 'utf8');
    assert.match(source, /ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'/);
    assert.match(source, /ALTER COLUMN status SET DEFAULT 'pending'/);
    assert.match(source, /CREATE TABLE IF NOT EXISTS household_invites/);
    assert.ok(!/DROP (TABLE|COLUMN)|ALTER TABLE (users|linked_accounts|transactions|session)\b/i.test(source));
  });

  console.log(`\n${passed} household consent checks passed\n`);
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
