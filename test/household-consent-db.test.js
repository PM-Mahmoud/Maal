'use strict';

// Opt-in PostgreSQL contract test for household membership consent (HEL-184).
// It recreates only a local *_test database:
//   DATABASE_URL=postgres://localhost:5432/maal_test npm run test:household-consent-db
const assert = require('assert');
const { Pool } = require('pg');

function localTestUrl() {
  if (!process.env.DATABASE_URL) return null;
  let url;
  try { url = new URL(process.env.DATABASE_URL); } catch { url = null; }
  if (!url || !new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  return url.toString();
}

function assertAbsent(value, needles, message) {
  const text = JSON.stringify(value);
  for (const needle of needles) {
    assert.ok(!text.includes(needle), `${message}: found ${JSON.stringify(needle)}`);
  }
}

async function main() {
  const url = localTestUrl();
  if (!url) {
    console.log('↷ Household consent PostgreSQL contract skipped: set DATABASE_URL to a local *_test database');
    return;
  }

  const admin = new Pool({ connectionString: url });
  try {
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await admin.query(`
      CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT);
      CREATE TABLE vault_files (
        id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'vault', filename TEXT NOT NULL, mime TEXT,
        size_bytes INTEGER NOT NULL DEFAULT 0, content BYTEA NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await require('../migrations/1756000000000_collaboration_extensibility').up(admin);
    await require('../migrations/1756200000000_build8_collaboration').up(admin);
    await require('../migrations/1750800000000_asset_tables').up(admin);
    await require('../migrations/1755500000000_canonical_wealth').up(admin);
    await require('../migrations/1757430000074_household_ownership').up(admin);

    // A household that existed before consent was introduced keeps its member.
    const legacyOwner = (await admin.query("INSERT INTO users(email,name) VALUES('legacy-owner@example.com','Legacy Owner') RETURNING id")).rows[0].id;
    const legacyMember = (await admin.query("INSERT INTO users(email,name) VALUES('legacy-member@example.com','Legacy Member') RETURNING id")).rows[0].id;
    const legacy = (await admin.query("INSERT INTO households(name,created_by) VALUES('Legacy',$1) RETURNING id", [legacyOwner])).rows[0].id;
    await admin.query(
      "INSERT INTO household_members(household_id,user_id,role,ownership) VALUES($1,$2,'owner',100),($1,$3,'member',50)",
      [legacy, legacyOwner, legacyMember]
    );

    await require('../migrations/1764600610000_household_member_consent').up(admin);
    await require('../migrations/1764600610000_household_member_consent').up(admin); // idempotent
    await require('../migrations/1768200000000_household_account_shares').up(admin);
    await require('../migrations/1768300000000_household_invite_limits').up(admin);

    const owner = (await admin.query("INSERT INTO users(email,name) VALUES('owner@example.com','Owner Person') RETURNING id")).rows[0].id;
    const victim = (await admin.query("INSERT INTO users(email,name) VALUES('victim@example.com','Victim Person') RETURNING id")).rows[0].id;
    const invitee = (await admin.query("INSERT INTO users(email,name) VALUES('Invitee@Example.com','Invitee Person') RETURNING id")).rows[0].id;

    // The victim's own wealth, which must never reach anyone without consent.
    const victimSubject = 'financial_account:777';
    await admin.query(
      `INSERT INTO valuations (user_id,subject_type,subject_key,classification,amount_minor,currency,as_of,source,confidence)
       VALUES ($1,'financial_account',$2,'cash',98765432,'AUD',NOW(),'manual',1)`, [victim, victimSubject]
    );
    const instrument = (await admin.query(
      "INSERT INTO instruments(user_id,name,instrument_type,ticker) VALUES($1,'Victim Secret Fund','etf','VSF') RETURNING id", [victim]
    )).rows[0].id;
    const brokerage = (await admin.query(
      "INSERT INTO financial_accounts(user_id,account_type,name,as_of) VALUES($1,'brokerage','Victim Broker',NOW()) RETURNING id", [victim]
    )).rows[0].id;
    const holding = (await admin.query(
      'INSERT INTO holdings(user_id,financial_account_id,instrument_id,units,as_of) VALUES($1,$2,$3,10,NOW()) RETURNING id',
      [victim, brokerage, instrument]
    )).rows[0].id;
    await admin.query(
      `INSERT INTO valuations (user_id,subject_type,subject_key,classification,amount_minor,currency,as_of,source,confidence)
       VALUES ($1,'holding',$2,'investment',55554444,'AUD',NOW(),'manual',1)`, [victim, `holding:${holding}`]
    );
    const victimSecrets = ['victim@example.com', 'Victim Person', '98765432', '55554444', 'Victim Secret Fund'];

    process.env.DATABASE_URL = url;
    const collaboration = require('../db/collaboration');
    assert.equal(collaboration.addMember, undefined, 'direct member insertion by user id is gone');

    // Existing memberships are kept as active.
    const legacyView = await collaboration.getHousehold(legacy, legacyMember);
    assert.ok(legacyView, 'legacy members stay active after the migration');
    assert.equal(legacyView.members.length, 2);

    const household = await collaboration.createHousehold(owner, 'Family');

    // 1. Inviting by email reveals nothing beyond what the inviter typed.
    const invite = await collaboration.inviteMember(household.id, owner, 'victim@example.com', 40);
    assert.equal(invite.status, 'pending');
    assert.equal(invite.invitee_email, 'victim@example.com');
    assertAbsent(invite, ['Victim Person'], 'invite response leaks the invitee');
    assert.deepEqual(Object.keys(invite).filter((k) => /user|name/.test(k)), [], 'invite response carries no user fields');
    assert.equal(await collaboration.inviteMember(household.id, victim, 'other@example.com'), null, 'non-owners cannot invite');
    await assert.rejects(() => collaboration.inviteMember(household.id, owner, 'OWNER@example.com'), /yourself/);

    // 2. Pending invitee is not a member: the owner sees only the typed email.
    const ownerView = await collaboration.getHousehold(household.id, owner);
    assert.deepEqual(ownerView.members.map((m) => String(m.user_id)), [String(owner)]);
    assert.deepEqual(ownerView.invites.map((i) => i.invitee_email), ['victim@example.com']);
    assertAbsent(ownerView, ['Victim Person'], 'owner view leaks a pending invitee name');
    assert.deepEqual(Object.keys(ownerView.invites[0]).filter((k) => /user|name/.test(k)), [],
      'owner view of a pending invite carries no user fields');

    // 3. Pending invitee cannot read the household.
    assert.equal(await collaboration.getHousehold(household.id, victim), null, 'pending invitee cannot read household');
    assert.equal(await collaboration.getHouseholdCanonicalSnapshot(household.id, victim), null, 'pending invitee cannot read wealth');
    assert.equal((await collaboration.listHouseholds(victim)).length, 0, 'pending invitee has no households');

    // 4. The owner cannot allocate a non-consenting user's subjects, so the
    //    victim's wealth never appears in the household snapshot.
    const alloc = [{ userId: String(owner), ownershipPercent: 100 }];
    assert.equal(await collaboration.replaceHouseholdOwnership(
      household.id, owner, victim, 'financial_account', victimSubject, alloc), null);
    assert.equal(await collaboration.replaceHouseholdOwnership(
      household.id, owner, victim, 'holding', `holding:${holding}`, alloc), null);
    assertAbsent(await collaboration.getHouseholdCanonicalSnapshot(household.id, owner), victimSecrets,
      'snapshot leaks a non-consenting user');
    assertAbsent(await collaboration.getHousehold(household.id, owner), victimSecrets.filter((s) => s !== 'victim@example.com'),
      'household leaks a non-consenting user');

    // A membership row without acceptance (column default) grants nothing.
    await admin.query("INSERT INTO household_members(household_id,user_id,role,ownership) VALUES($1,$2,'member',100)", [household.id, invitee]);
    assert.equal(await collaboration.getHousehold(household.id, invitee), null, 'unaccepted row cannot read');
    assertAbsent(await collaboration.getHousehold(household.id, owner), ['Invitee Person', 'Invitee@Example.com'],
      'unaccepted row is listed');
    await admin.query('DELETE FROM household_members WHERE household_id = $1 AND user_id = $2', [household.id, invitee]);

    // 5. Only the invited address can accept.
    assert.equal((await collaboration.listHouseholdInvites(invitee)).length, 0);
    assert.equal(await collaboration.acceptHouseholdInvite(invite.id, invitee), null, 'other users cannot accept');
    const incoming = await collaboration.listHouseholdInvites(victim);
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0].household_name, 'Family');

    // 6. Decline, then re-invite and accept.
    assert.ok(await collaboration.declineHouseholdInvite(invite.id, victim));
    assert.equal(await collaboration.acceptHouseholdInvite(invite.id, victim), null, 'declined invites cannot be accepted');
    assert.equal((await collaboration.getHousehold(household.id, owner)).invites.length, 0);
    const second = await collaboration.inviteMember(household.id, owner, 'victim@example.com', 40);
    const membership = await collaboration.acceptHouseholdInvite(second.id, victim);
    assert.equal(membership.status, 'active');
    assert.equal(membership.ownership, '40.00');
    assert.equal((await collaboration.getHousehold(household.id, victim)).members.length, 2);

    // 7. Even an active member's subjects need that member's own action.
    assert.equal(await collaboration.replaceHouseholdOwnership(
      household.id, owner, victim, 'financial_account', victimSubject, alloc), null, 'owner cannot allocate member subjects');
    assertAbsent(await collaboration.getHouseholdCanonicalSnapshot(household.id, owner), ['98765432', 'Victim Secret Fund'],
      'snapshot shows unallocated member wealth');
    const shared = await collaboration.replaceHouseholdOwnership(
      household.id, victim, victim, 'financial_account', victimSubject,
      [{ userId: String(victim), ownershipPercent: 60 }, { userId: String(owner), ownershipPercent: 40 }]);
    assert.equal(shared.length, 2, 'members can allocate their own subjects');
    assert.ok(JSON.stringify(await collaboration.getHouseholdCanonicalSnapshot(household.id, owner)).includes('98765432'));
    assert.equal(await collaboration.replaceHouseholdOwnership(
      household.id, victim, victim, 'financial_account', victimSubject,
      [{ userId: String(invitee), ownershipPercent: 50 }]), null, 'allocations only to active members');

    // 8. Leaving removes access and withdraws the member's allocations.
    assert.ok(await collaboration.leaveHousehold(household.id, victim));
    assert.equal(await collaboration.getHousehold(household.id, victim), null);
    assertAbsent(await collaboration.getHouseholdCanonicalSnapshot(household.id, owner), victimSecrets,
      'snapshot still shows a departed member');

    // 9. The owner can withdraw a pending invite; nobody else can.
    const third = await collaboration.inviteMember(household.id, owner, 'invitee@example.com');
    assert.equal(await collaboration.revokeHouseholdInvite(household.id, victim, third.id), null);
    assert.ok(await collaboration.revokeHouseholdInvite(household.id, owner, third.id));
    assert.equal(await collaboration.acceptHouseholdInvite(third.id, invitee), null, 'revoked invites cannot be accepted');

    // 10. The owner can leave too. The next person takes over, and the last one out ends it.
    const waiting = await collaboration.inviteMember(household.id, owner, 'victim@example.com');
    assert.ok(await collaboration.acceptHouseholdInvite(waiting.id, victim));
    assert.ok(await collaboration.leaveHousehold(household.id, owner), 'the owner can leave');
    assert.equal(await collaboration.getHousehold(household.id, owner), null);
    const handedOn = await collaboration.getHousehold(household.id, victim);
    assert.equal(handedOn.role, 'owner');
    assert.equal(handedOn.created_by, victim, 'the household no longer hangs on the login that left');
    assert.ok(await collaboration.leaveHousehold(household.id, victim));
    assert.equal((await admin.query('SELECT 1 FROM households WHERE id = $1', [household.id])).rows.length, 0);

    // 11. An address is matched the way sign-up stores it, one partner at a time.
    const add = async (email, name) => (await admin.query('INSERT INTO users(email,name) VALUES($1,$2) RETURNING id', [email, name])).rows[0].id;
    const sam = await add('sam@example.com', 'Sam');
    const sara = await add('saralee@gmail.com', 'Sara Lee');
    const other = await add('other-person@example.com', 'Other');
    const home = await collaboration.createHousehold(sam, 'Family');
    assert.equal(await collaboration.hasPendingInvite('saralee@gmail.com'), false);
    const typed = await collaboration.inviteMember(home.id, sam, 'Sara.Lee+home@gmail.com');
    assert.equal(await collaboration.hasPendingInvite('saralee@gmail.com'), true, 'a dotted Gmail invite lets the plain address sign up');
    assert.equal(await collaboration.hasPendingInvite('other-person@example.com'), false);
    assert.deepEqual(await collaboration.homeFamily(sara), { household: null, invite: { id: String(typed.id), from: 'Sam' } });
    assert.deepEqual(await collaboration.homeFamily(other), { household: null, invite: null });
    // Two people who invited each other end up in one household, with no invite left over.
    const saras = await collaboration.createHousehold(sara, 'Family');
    const back = await collaboration.inviteMember(saras.id, sara, 'sam@example.com');
    assert.ok(await collaboration.acceptHouseholdInvite(typed.id, sara));
    assert.equal(await collaboration.acceptHouseholdInvite(back.id, sam), null);
    assert.deepEqual(await collaboration.homeFamily(sam), { household: { id: String(home.id), others: ['Sara Lee'] }, invite: null });
    assert.equal(String((await collaboration.listHouseholds(sara))[0].id), String(home.id), 'the shared household comes first');
    // Someone who already shares can't invite or accept anyone else.
    await assert.rejects(() => collaboration.inviteMember(saras.id, sara, 'other-person@example.com'), { statusCode: 409 });
    const others = await collaboration.createHousehold(other, 'Family');
    const late = await collaboration.inviteMember(others.id, other, 'sara.lee@gmail.com');
    await assert.rejects(() => collaboration.acceptHouseholdInvite(late.id, sara), { statusCode: 409 });
    // An invite from someone who left the household lets nobody in.
    await admin.query('DELETE FROM household_members WHERE household_id = $1', [others.id]);
    assert.equal(await collaboration.hasPendingInvite('saralee@gmail.com'), false);

    // 12. Withdrawing, or leaving and starting again, never opens the waitlist to more addresses.
    const eager = await add('eager@example.com', 'Eager');
    let place = await collaboration.createHousehold(eager, 'Family');
    const ask = async (n) => collaboration.inviteMember(place.id, eager, `guest${n}@example.com`);
    for (let n = 0; n < 5; n++) await collaboration.revokeHouseholdInvite(place.id, eager, (await ask(n)).id);
    await assert.rejects(() => ask(5), { statusCode: 429 });
    await collaboration.leaveHousehold(place.id, eager);
    assert.equal((await collaboration.listHouseholds(eager)).length, 0);
    place = await collaboration.createHousehold(eager, 'Family');
    await assert.rejects(() => ask(5), { statusCode: 429 });
    assert.ok(await ask(0), 'someone already invited can be asked again');
    await admin.query("UPDATE household_invited_addresses SET first_invited_at = NOW() - INTERVAL '2 days' WHERE user_id = $1", [eager]);
    await collaboration.revokeHouseholdInvite(place.id, eager, (await ask(0)).id);
    // Many at once still leave one waiting.
    const burst = await Promise.allSettled([5, 6, 7, 8].map(ask));
    assert.equal(burst.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(Number((await admin.query("SELECT COUNT(*) FROM household_invites WHERE invited_by = $1 AND status = 'pending'", [eager])).rows[0].count), 1);

    await admin.query("INSERT INTO household_invited_addresses(user_id, address_hash, first_invited_at) SELECT $1, 'old' || n, NOW() - INTERVAL '9 days' FROM generate_series(1, 20) n", [eager]);
    await admin.query("UPDATE household_invites SET status = 'revoked' WHERE invited_by = $1", [eager]);
    await assert.rejects(() => ask(30), { statusCode: 429 });

    // 13. Two accepts at the same moment leave one person in one household.
    const [ann, ben, cam] = [await add('ann@example.com', 'Ann'), await add('ben@example.com', 'Ben'), await add('cam@example.com', 'Cam')];
    const from = async (who, to) => collaboration.inviteMember((await collaboration.createHousehold(who, 'Family')).id, who, to);
    const invites = [await from(ann, 'ben@example.com'), await from(cam, 'ben@example.com')];
    const both = await Promise.allSettled(invites.map((i) => collaboration.acceptHouseholdInvite(i.id, ben)));
    assert.equal(both.filter((r) => r.status === 'fulfilled' && r.value).length, 1);
    const [dee, eli] = [await add('dee@example.com', 'Dee'), await add('eli@example.com', 'Eli')];
    const cross = [[await from(dee, 'eli@example.com'), eli], [await from(eli, 'dee@example.com'), dee]];
    const crossed = await Promise.allSettled(cross.map(([i, who]) => collaboration.acceptHouseholdInvite(i.id, who)));
    assert.equal(crossed.filter((r) => r.status === 'fulfilled' && r.value).length, 1);
    assert.ok(crossed.every((r) => r.status === 'fulfilled' || r.reason.statusCode === 409), 'no deadlock');

    console.log('✓ Household consent PostgreSQL contract: invite, accept, decline, leave and no data without consent');
  } finally {
    if (global.__maalPool) await global.__maalPool.end();
    await admin.end();
    delete global.__maalPool;
    delete process.env.DATABASE_URL;
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
