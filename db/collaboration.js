'use strict';

const { createHash } = require('crypto');
const pool = require('./pool');
const {
  normalizeEmail,
  normalizeHouseholdName,
  normalizeOwnership,
  normalizeGrant,
  normalizeOwnershipAllocations,
  READ_SCOPES,
} = require('../lib/collaboration');
const { PEOPLE_LIMIT } = require('../lib/household-shares');
const { canonicalEmail } = require('../lib/waitlist-gate');
const { summarizeCanonicalSnapshot, summarizeCanonicalAllocation, valuationFreshness } = require('../lib/canonical-wealth');

// Household membership is invite-and-accept (HEL-184). A household_members
// row only grants access while status = 'active', and a member only becomes
// active by accepting an invite sent to their own email address. Every read
// below checks status = 'active' for the viewer and for each member whose
// data or details it returns.
//
// The 'owner' is the first person: they pay and they invite (Mahmoud, 2 Jan
// 2027). Otherwise the adults are equal, and anyone can leave. When the owner
// leaves or deletes their login, the person who joined next takes over.

// Joining and inviting both depend on who a person already shares with, so they
// happen one at a time for everyone involved. Taken before any row lock, lowest
// id first, so two people can't each wait for the other.
async function lockPeople(client, ...userIds) {
  const ids = [...new Set(userIds.map(String))].sort((a, b) => Number(a) - Number(b));
  for (const id of ids) await client.query("SELECT pg_advisory_xact_lock(hashtextextended('household-person:' || $1::text, 0))", [id]);
}

const tooMany = (message) => Object.assign(new Error(message), { statusCode: 429 });
const MAX_HOUSEHOLDS = 10;

async function createHousehold(userId, name) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockPeople(client, userId);
    const made = (await client.query('SELECT COUNT(*)::int AS made FROM households WHERE created_by = $1', [userId])).rows[0].made;
    if (made >= MAX_HOUSEHOLDS) throw tooMany('You have reached the limit for households.');
    const household = (await client.query(
      'INSERT INTO households(name,created_by) VALUES($1,$2) RETURNING *',
      [normalizeHouseholdName(name), userId]
    )).rows[0];
    await client.query(
      "INSERT INTO household_members(household_id,user_id,role,ownership,status) VALUES($1,$2,'owner',100,'active')",
      [household.id, userId]
    );
    await client.query('COMMIT');
    return household;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listHouseholds(userId) {
  return (await pool.query(
    `SELECT h.*, hm.role, hm.ownership,
            (SELECT COUNT(*)::int FROM household_members person
              WHERE person.household_id = h.id AND person.status = 'active') AS people
       FROM households h
       JOIN household_members hm ON hm.household_id = h.id
      WHERE hm.user_id = $1 AND hm.status = 'active'
      ORDER BY people DESC, hm.joined_at, h.id`,
    [userId]
  )).rows;
}

async function getHousehold(householdId, userId) {
  const household = (await pool.query(
    `SELECT h.*, hm.role, hm.ownership
       FROM households h
       JOIN household_members hm ON hm.household_id = h.id
      WHERE h.id = $1 AND hm.user_id = $2 AND hm.status = 'active'`,
    [householdId, userId]
  )).rows[0];
  if (!household) return null;

  const members = (await pool.query(
    `SELECT hm.household_id, hm.user_id, u.email, u.name, hm.role, hm.ownership, hm.joined_at
       FROM household_members hm
       JOIN users u ON u.id = hm.user_id
      WHERE hm.household_id = $1 AND hm.status = 'active'
      ORDER BY CASE WHEN hm.role = 'owner' THEN 0 ELSE 1 END, hm.joined_at, hm.user_id`,
    [householdId]
  )).rows;
  // Pending invites are shown to the owner only, and only as typed: no join
  // to users, so an invite never confirms an account, a name or a user id.
  const invites = household.role === 'owner' ? (await pool.query(
    `SELECT id, household_id, invitee_email, ownership, status, created_at
       FROM household_invites
      WHERE household_id = $1 AND status = 'pending'
      ORDER BY created_at, id`,
    [householdId]
  )).rows : [];
  return { ...household, members, invites };
}

function householdFull() {
  const message = PEOPLE_LIMIT === 2 ? 'You can share with one person for now.' : `A household can have up to ${PEOPLE_LIMIT} people.`;
  return Object.assign(new Error(message), { statusCode: 409 });
}

// Holds the household and everything its owner pays for until the transaction
// ends, so two people accepting at once can't both take the last place.
// Returns the owner's id, or null when there is no such household.
async function lockHousehold(client, householdId) {
  await client.query('SELECT id FROM households WHERE id = $1 FOR UPDATE', [householdId]);
  const owner = (await client.query(
    "SELECT user_id FROM household_members WHERE household_id = $1 AND role = 'owner' AND status = 'active'", [householdId]
  )).rows[0];
  if (!owner) return null;
  await client.query(
    "SELECT household_id FROM household_members WHERE user_id = $1 AND role = 'owner' ORDER BY household_id FOR UPDATE", [owner.user_id]
  );
  return owner.user_id;
}

// People one membership covers: the owner and everyone in their households.
async function peopleCovered(client, ownerId) {
  return Number((await client.query(
    `SELECT COUNT(DISTINCT member.user_id) AS people
       FROM household_members mine
       JOIN household_members member ON member.household_id = mine.household_id AND member.status = 'active'
      WHERE mine.user_id = $1 AND mine.role = 'owner' AND mine.status = 'active'`,
    [ownerId]
  )).rows[0].people);
}

const INVITE_COLUMNS = 'id,household_id,invitee_email,ownership,status,created_at';

// Sign-up rewrites some addresses (Gmail loses its dots and +tags), so invites
// are stored and matched in that form, or the person invited never sees theirs.
const inviteAddress = (email) => canonicalEmail(email) || normalizeEmail(email);

/** The form of a member's own address that invites are matched on, or null. */
async function ownAddress(db, userId) {
  const row = (await db.query('SELECT email FROM users WHERE id = $1', [userId])).rows[0];
  return row ? inviteAddress(row.email) : null;
}

// A household of two has room for no one else, so a person is in one at a time.
async function sharesWithSomeone(db, userId) {
  return (await db.query(
    `SELECT 1 FROM household_members mine
       JOIN household_members other
         ON other.household_id = mine.household_id AND other.user_id <> mine.user_id AND other.status = 'active'
      WHERE mine.user_id = $1 AND mine.status = 'active' LIMIT 1`, [userId]
  )).rows.length > 0;
}

/** Was this address invited by someone who still runs that household? It may then sign up (services/waitlist-access.js). */
async function hasPendingInvite(email) {
  return (await pool.query(
    `SELECT 1 FROM household_invites i
       JOIN household_members owner
         ON owner.household_id = i.household_id AND owner.user_id = i.invited_by
        AND owner.role = 'owner' AND owner.status = 'active'
      WHERE i.invitee_email = $1 AND i.status = 'pending' LIMIT 1`, [inviteAddress(email)]
  )).rows.length > 0;
}

// An invite lets an address past the waitlist, so one member can only name so
// many different ones. Withdrawn and declined invites count too, and so do those
// of a household that has ended. The lifetime number matches a friend's referral code (lib/referrals.js).
const NEW_ADDRESSES_A_DAY = 5;
const NEW_ADDRESSES_EVER = 20;

async function countAddress(client, userId, address) {
  const hash = createHash('sha256').update(address).digest('hex');
  const named = (await client.query(
    `SELECT COUNT(*)::int AS ever,
            COUNT(*) FILTER (WHERE first_invited_at > NOW() - INTERVAL '24 hours')::int AS today,
            COALESCE(BOOL_OR(address_hash = $2), FALSE) AS known
       FROM household_invited_addresses WHERE user_id = $1`, [userId, hash]
  )).rows[0];
  if (named.known) return;
  if (named.ever >= NEW_ADDRESSES_EVER) throw tooMany('You have reached the limit for invites. Contact support if you need another.');
  if (named.today >= NEW_ADDRESSES_A_DAY) throw tooMany('That’s enough invites for today. Try again tomorrow.');
  await client.query('INSERT INTO household_invited_addresses(user_id, address_hash) VALUES($1,$2)', [userId, hash]);
}

async function inviteMember(householdId, actorId, email, ownership = 100) {
  return inTransaction((client) => inviteIn(client, householdId, actorId, email, ownership));
}

async function inviteIn(client, householdId, actorId, email, ownership) {
  const share = normalizeOwnership(ownership);
  const inviteeEmail = inviteAddress(email);
  await lockPeople(client, actorId);
  if (await ownAddress(client, actorId) === inviteeEmail) {
    throw new Error('Invalid invite: you cannot invite yourself.');
  }
  const runsIt = (await client.query(
    "SELECT 1 FROM household_members WHERE household_id = $1 AND user_id = $2 AND role = 'owner' AND status = 'active'",
    [householdId, actorId]
  )).rows.length > 0;
  if (!runsIt) return null;
  if (PEOPLE_LIMIT === 2 && await sharesWithSomeone(client, actorId)) throw householdFull();
  // Refuse early when no place is left, counting invites still waiting.
  const places = (await client.query(
    `SELECT COUNT(DISTINCT member.user_id)
            + (SELECT COUNT(DISTINCT i.invitee_email) FROM household_invites i
                WHERE i.invited_by = $1 AND i.status = 'pending' AND i.invitee_email <> $2) AS taken
       FROM household_members mine
       JOIN household_members member ON member.household_id = mine.household_id AND member.status = 'active'
      WHERE mine.user_id = $1 AND mine.role = 'owner' AND mine.status = 'active'`,
    [actorId, inviteeEmail]
  )).rows[0];
  if (Number(places?.taken) >= PEOPLE_LIMIT) throw householdFull();
  await countAddress(client, actorId, inviteeEmail);
  return (await client.query(
    `INSERT INTO household_invites(household_id,invitee_email,invited_by,ownership)
     SELECT $1, $3, $2, $4
      WHERE EXISTS (
        SELECT 1 FROM household_members owner
         WHERE owner.household_id = $1 AND owner.user_id = $2
           AND owner.role = 'owner' AND owner.status = 'active'
      )
     ON CONFLICT (household_id,invitee_email) WHERE status = 'pending'
     DO UPDATE SET ownership = EXCLUDED.ownership, invited_by = EXCLUDED.invited_by
     RETURNING ${INVITE_COLUMNS}`,
    [householdId, actorId, inviteeEmail, share]
  )).rows[0] || null;
}

async function listHouseholdInvites(userId) {
  const address = await ownAddress(pool, userId);
  if (!address) return [];
  return (await pool.query(
    `SELECT i.id, i.household_id, h.name AS household_name, i.ownership, i.status, i.created_at,
            inviter.name AS invited_by_name
       FROM household_invites i
       JOIN households h ON h.id = i.household_id
       LEFT JOIN users inviter ON inviter.id = i.invited_by
      WHERE i.status = 'pending'
        AND i.invitee_email = $1
      ORDER BY i.created_at DESC`,
    [address]
  )).rows;
}

async function acceptHouseholdInvite(inviteId, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const address = await ownAddress(client, userId);
    // Lock before changing the invite, in the same order as leaving does.
    const waiting = (await client.query(
      `SELECT i.household_id, owner.user_id AS owner_id FROM household_invites i
         JOIN household_members owner ON owner.household_id = i.household_id AND owner.role = 'owner' AND owner.status = 'active'
        WHERE i.id = $1 AND i.status = 'pending' AND i.invitee_email = $2`,
      [inviteId, address]
    )).rows[0];
    if (waiting) await lockPeople(client, userId, waiting.owner_id);
    const ownerId = waiting ? await lockHousehold(client, waiting.household_id) : null;
    const invite = ownerId && (await client.query(
      `UPDATE household_invites
          SET status = 'accepted', invitee_user_id = $2, responded_at = NOW()
        WHERE id = $1 AND status = 'pending' AND invitee_email = $3
        RETURNING household_id, ownership`,
      [inviteId, userId, address]
    )).rows[0];
    if (!invite) {
      await client.query('ROLLBACK');
      return null;
    }
    if (PEOPLE_LIMIT === 2 && await sharesWithSomeone(client, userId)) throw householdFull();
    const member = (await client.query(
      `INSERT INTO household_members(household_id,user_id,role,ownership,status)
       VALUES ($1,$2,'member',$3,'active')
       ON CONFLICT (household_id,user_id) DO UPDATE SET status = 'active'
       RETURNING household_id,user_id,role,ownership,status,joined_at`,
      [invite.household_id, userId, invite.ownership]
    )).rows[0];
    if (await peopleCovered(client, ownerId) > PEOPLE_LIMIT) throw householdFull();
    // With two places, their own invites have nowhere left to go.
    if (PEOPLE_LIMIT === 2) {
      await client.query(
        "UPDATE household_invites SET status = 'revoked', responded_at = NOW() WHERE invited_by = $1 AND status = 'pending'", [userId]
      );
    }
    await client.query('COMMIT');
    return member;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** What Home needs: who the member shares with, or else an invite waiting for them. */
async function homeFamily(userId) {
  const people = (await pool.query(
    `SELECT mine.household_id, u.name
       FROM household_members mine
       JOIN household_members other
         ON other.household_id = mine.household_id AND other.user_id <> mine.user_id AND other.status = 'active'
       JOIN users u ON u.id = other.user_id
      WHERE mine.user_id = $1 AND mine.status = 'active'
      ORDER BY mine.joined_at, mine.household_id, other.joined_at`, [userId]
  )).rows;
  if (people.length) {
    const id = String(people[0].household_id);
    return { household: { id, others: people.filter((p) => String(p.household_id) === id).map((p) => p.name || null) }, invite: null };
  }
  const [invite] = await listHouseholdInvites(userId);
  return { household: null, invite: invite ? { id: String(invite.id), from: invite.invited_by_name || null } : null };
}

async function declineHouseholdInvite(inviteId, userId) {
  return (await pool.query(
    `UPDATE household_invites
        SET status = 'declined', invitee_user_id = $2, responded_at = NOW()
      WHERE id = $1 AND status = 'pending' AND invitee_email = $3
      RETURNING id, household_id, status`,
    [inviteId, userId, await ownAddress(pool, userId)]
  )).rows[0] || null;
}

async function revokeHouseholdInvite(householdId, actorId, inviteId) {
  return (await pool.query(
    `UPDATE household_invites invite
        SET status = 'revoked', responded_at = NOW()
      WHERE invite.id = $3 AND invite.household_id = $1 AND invite.status = 'pending'
        AND EXISTS (
          SELECT 1 FROM household_members owner
           WHERE owner.household_id = $1 AND owner.user_id = $2
             AND owner.role = 'owner' AND owner.status = 'active'
        )
      RETURNING invite.id, invite.household_id, invite.status`,
    [householdId, actorId, inviteId]
  )).rows[0] || null;
}

async function updateMemberOwnership(householdId, actorId, userId, ownership) {
  const share = normalizeOwnership(ownership);
  return (await pool.query(
    `UPDATE household_members member
        SET ownership = CASE WHEN member.role = 'owner' THEN member.ownership ELSE $4 END
       FROM household_members owner
      WHERE member.household_id = $1
        AND member.user_id = $3
        AND member.status = 'active'
        AND owner.household_id = $1
        AND owner.user_id = $2
        AND owner.role = 'owner'
        AND owner.status = 'active'
        AND member.role = 'member'
      RETURNING member.*`,
    [householdId, actorId, userId, share]
  )).rows[0] || null;
}

// Ends one membership. What they shared goes with it (household_account_shares
// and ownership_interests cascade), and so do the allocations of their own
// subjects, closed here. What they added stays theirs.
async function endMembership(client, householdId, userId) {
  await client.query(
    'DELETE FROM household_members WHERE household_id = $1 AND user_id = $2', [householdId, userId]
  );
  await client.query(
    `UPDATE ownership_interests
        SET effective_to = NOW(), updated_at = NOW()
      WHERE household_id = $1 AND user_id = $2 AND effective_to IS NULL`,
    [householdId, userId]
  );
}

async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const MEMBERSHIP_ROW = 'SELECT household_id, user_id, role FROM household_members WHERE household_id = $1 AND user_id = $2';

/** The owner removes someone else. */
async function removeMember(householdId, actorId, userId) {
  return inTransaction(async (client) => {
    if (!(await client.query(MEMBERSHIP_ROW, [householdId, actorId])).rows.length) return null;
    const ownerId = await lockHousehold(client, householdId);
    if (!ownerId || String(ownerId) !== String(actorId) || String(userId) === String(actorId)) return null;
    const member = (await client.query(MEMBERSHIP_ROW, [householdId, userId])).rows[0];
    if (!member) return null;
    await endMembership(client, householdId, userId);
    return member;
  });
}

async function leave(client, householdId, userId) {
  if (!(await client.query(MEMBERSHIP_ROW, [householdId, userId])).rows.length) return null;
  const ownerId = await lockHousehold(client, householdId);
  // Read again: it may have changed while waiting for the lock.
  const member = (await client.query(MEMBERSHIP_ROW, [householdId, userId])).rows[0];
  if (!member) return null;
  if (String(ownerId) === String(userId)) {
    const next = (await client.query(
      `SELECT user_id FROM household_members
        WHERE household_id = $1 AND user_id <> $2 AND status = 'active'
        ORDER BY joined_at, user_id LIMIT 1`, [householdId, userId]
    )).rows[0];
    if (!next) {
      await client.query('DELETE FROM households WHERE id = $1', [householdId]);
      return member;
    }
    // households.created_by cascades, so it has to move before a login is deleted.
    await client.query('UPDATE households SET created_by = $2 WHERE id = $1', [householdId, next.user_id]);
    await client.query(
      "UPDATE household_members SET role = 'owner' WHERE household_id = $1 AND user_id = $2", [householdId, next.user_id]
    );
    // Invites they sent offered their membership.
    await client.query(
      `UPDATE household_invites SET status = 'revoked', responded_at = NOW()
        WHERE household_id = $1 AND status = 'pending'`, [householdId]
    );
  }
  await endMembership(client, householdId, userId);
  return member;
}

/** Anyone can leave, at once and without approval. */
async function leaveHousehold(householdId, userId) {
  return inTransaction(async (client) => {
    await lockPeople(client, userId);
    return leave(client, householdId, userId);
  });
}

/** Before a login is deleted: leave every household, so nobody else loses theirs. */
async function leaveAllHouseholds(userId) {
  return inTransaction(async (client) => {
    await lockPeople(client, userId);
    const { rows } = await client.query(
      'SELECT household_id FROM household_members WHERE user_id = $1 ORDER BY household_id', [userId]
    );
    // All of them before any member row, the order lockHousehold() keeps.
    await client.query('SELECT id FROM households WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [rows.map((r) => r.household_id)]);
    for (const row of rows) await leave(client, row.household_id, userId);
    return rows.length;
  });
}

// The older allocation records (valuations, holdings). Accounts people type or
// connect are not in them: the household total is db/household-shares.js.
// A member's subjects are only ever allocated by that member: the actor must
// be the subject's owner and an active member, and every allocation must name
// an active member. Nobody can place another user's assets in a household.
async function replaceHouseholdOwnership(householdId, actorId, subjectOwnerUserId, subjectType, subjectKey, values) {
  const allocations = normalizeOwnershipAllocations(values);
  if (String(actorId) !== String(subjectOwnerUserId)) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const allowed = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM household_members subject_owner
          WHERE subject_owner.household_id = $1 AND subject_owner.user_id = $2
            AND subject_owner.status = 'active'
       ) AS subject_owner_is_member,
       EXISTS (
         SELECT 1 FROM valuations
          WHERE user_id = $2 AND subject_type = $3 AND subject_key = $4
       ) AS subject_exists,
       (SELECT COUNT(*)::int FROM household_members member
         WHERE member.household_id = $1 AND member.user_id = ANY($5::bigint[])
           AND member.status = 'active') AS allocation_members`,
      [householdId, subjectOwnerUserId, subjectType, subjectKey, allocations.map((row) => row.userId)]
    );
    const guard = allowed.rows[0];
    if (!guard.subject_owner_is_member || !guard.subject_exists ||
        guard.allocation_members !== allocations.length) {
      await client.query('ROLLBACK');
      return null;
    }

    // Personal labels have no household, and allocations in other households
    // belong to their own owners. Replace only this household's allocations.
    await client.query(
      `UPDATE ownership_interests
          SET effective_to = NOW(), updated_at = NOW()
        WHERE user_id = $1 AND subject_type = $2 AND subject_key = $3
          AND household_id = $4 AND effective_to IS NULL`,
      [subjectOwnerUserId, subjectType, subjectKey, householdId]
    );
    const inserted = [];
    for (const allocation of allocations) {
      const row = (await client.query(
        `INSERT INTO ownership_interests
           (user_id,subject_type,subject_key,owner_type,owner_label,ownership_percent,
            effective_from,household_id,owner_user_id)
         SELECT $1::bigint,$2::text,$3::text,
                CASE WHEN $4::bigint = $1::bigint THEN 'self' ELSE 'joint' END,
                COALESCE(NULLIF(member.name, ''), 'Household member'),$5::numeric,NOW(),$6::bigint,$4::bigint
           FROM users member
          WHERE member.id = $4::bigint
         RETURNING *`,
        [subjectOwnerUserId, subjectType, subjectKey, allocation.userId,
          allocation.ownershipPercent, householdId]
      )).rows[0];
      inserted.push(row);
    }
    await client.query('COMMIT');
    return inserted;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getHouseholdCanonicalSnapshot(householdId, userId) {
  const member = (await pool.query(
    `SELECT viewer.role FROM household_members viewer
      WHERE viewer.household_id = $1 AND viewer.user_id = $2 AND viewer.status = 'active'`,
    [householdId, userId]
  )).rows[0];
  if (!member) return null;

  const [valuations, ownershipInterests, holdings] = await Promise.all([
    pool.query(
      `SELECT DISTINCT v.*
         FROM valuations v
         JOIN ownership_interests oi
           ON oi.user_id = v.user_id AND oi.subject_type = v.subject_type AND oi.subject_key = v.subject_key
        WHERE oi.household_id = $1 AND oi.effective_from <= NOW()
          AND EXISTS (
            SELECT 1 FROM household_members viewer
             WHERE viewer.household_id = oi.household_id AND viewer.user_id = $2
               AND viewer.status = 'active'
          )
          AND EXISTS (
            SELECT 1 FROM household_members subject_owner
             WHERE subject_owner.household_id = oi.household_id AND subject_owner.user_id = oi.user_id
               AND subject_owner.status = 'active'
          )
          AND (oi.effective_to IS NULL OR oi.effective_to > NOW())
        ORDER BY v.as_of, v.created_at, v.id`,
      [householdId, userId]
    ).then((result) => result.rows),
    pool.query(
      `SELECT oi.*
         FROM ownership_interests oi
         JOIN household_members hm
           ON hm.household_id = oi.household_id AND hm.user_id = oi.owner_user_id
          AND hm.status = 'active'
        WHERE oi.household_id = $1 AND oi.effective_from <= NOW()
          AND EXISTS (
            SELECT 1 FROM household_members viewer
             WHERE viewer.household_id = oi.household_id AND viewer.user_id = $2
               AND viewer.status = 'active'
          )
          AND EXISTS (
            SELECT 1 FROM household_members subject_owner
             WHERE subject_owner.household_id = oi.household_id AND subject_owner.user_id = oi.user_id
               AND subject_owner.status = 'active'
          )
          AND (oi.effective_to IS NULL OR oi.effective_to > NOW())
        ORDER BY oi.created_at, oi.id`,
      [householdId, userId]
    ).then((result) => result.rows),
    pool.query(
      `SELECT DISTINCT h.*, i.name AS instrument_name, i.instrument_type, i.ticker, i.isin, i.apir, i.exchange
         FROM holdings h
         JOIN instruments i ON i.id = h.instrument_id AND i.user_id = h.user_id
         JOIN ownership_interests oi
           ON oi.user_id = h.user_id AND oi.subject_type = 'holding'
          AND oi.subject_key = 'holding:' || h.id::text
        WHERE oi.household_id = $1 AND oi.effective_from <= NOW()
          AND EXISTS (
            SELECT 1 FROM household_members viewer
             WHERE viewer.household_id = oi.household_id AND viewer.user_id = $2
               AND viewer.status = 'active'
          )
          AND EXISTS (
            SELECT 1 FROM household_members subject_owner
             WHERE subject_owner.household_id = oi.household_id AND subject_owner.user_id = oi.user_id
               AND subject_owner.status = 'active'
          )
          AND (oi.effective_to IS NULL OR oi.effective_to > NOW())
        ORDER BY h.as_of DESC, h.id DESC`,
      [householdId, userId]
    ).then((result) => result.rows),
  ]);
  const normalized = {
    holdings,
    ownershipInterests,
    valuations: valuations.map((row) => ({
      ...row, subjectType: row.subject_type, subjectKey: row.subject_key,
      amountMinor: row.amount_minor, asOf: row.as_of,
      presentationAmountMinor: row.presentation_amount_minor,
      presentationCurrency: row.presentation_currency,
      recordedAt: row.created_at, freshness: valuationFreshness(row),
    })),
  };
  return {
    householdId: String(householdId), role: member.role,
    valuations, ownershipInterests, holdings,
    summary: summarizeCanonicalSnapshot(normalized),
    allocation: summarizeCanonicalAllocation(normalized),
  };
}

async function createGrant(ownerUserId, input) {
  const grant = normalizeGrant(input);
  const owner = (await pool.query('SELECT email FROM users WHERE id = $1', [ownerUserId])).rows[0];
  if (owner && normalizeEmail(owner.email) === grant.email) return null;

  // Keep the pending recipient binding private until acceptance.
  return (await pool.query(
    `INSERT INTO access_grants
       (owner_user_id,grantee_email,grantee_user_id,role,scopes,expires_at)
     VALUES ($1,$2,(SELECT id FROM users WHERE LOWER(email) = $2),$3,$4,$5)
     RETURNING id,owner_user_id,grantee_email,NULL::bigint AS grantee_user_id,role,scopes,status,expires_at,created_at,revoked_at`,
    [ownerUserId, grant.email, grant.role, grant.scopes, grant.expiresAt]
  )).rows[0];
}

async function listGrants(ownerUserId) {
  // A revoked row does not tell us whether the recipient accepted.
  return (await pool.query(
    `SELECT g.id,g.owner_user_id,g.grantee_email,
            CASE WHEN g.status = 'active' THEN g.grantee_user_id END AS grantee_user_id,
            g.role,g.scopes,
            g.status,g.expires_at,g.created_at,g.revoked_at,
            u.name AS grantee_name
       FROM access_grants g
       LEFT JOIN users u ON u.id = g.grantee_user_id AND g.status = 'active'
      WHERE g.owner_user_id = $1
      ORDER BY g.created_at DESC`,
    [ownerUserId]
  )).rows;
}

async function listIncomingGrants(granteeUserId) {
  return (await pool.query(
    `SELECT g.id,g.owner_user_id,g.grantee_email,g.role,g.scopes,g.status,
            g.expires_at,g.created_at,g.revoked_at,
            u.name AS owner_name, u.email AS owner_email
       FROM access_grants g
       JOIN users u ON u.id = g.owner_user_id
      WHERE g.grantee_user_id = $1
         OR (g.grantee_user_id IS NULL AND LOWER(g.grantee_email) =
             (SELECT LOWER(email) FROM users WHERE id = $1))
      ORDER BY g.created_at DESC`,
    [granteeUserId]
  )).rows;
}

async function acceptGrant(grantId, granteeUserId) {
  return (await pool.query(
    `UPDATE access_grants
        SET grantee_user_id = $2, status = 'active'
      WHERE id = $1
        AND status = 'pending'
        AND (grantee_user_id = $2 OR LOWER(grantee_email) =
             (SELECT LOWER(email) FROM users WHERE id = $2))
        AND (expires_at IS NULL OR expires_at > NOW())
      RETURNING id,owner_user_id,grantee_email,grantee_user_id,role,scopes,status,expires_at,created_at,revoked_at`,
    [grantId, granteeUserId]
  )).rows[0] || null;
}

async function revokeGrant(ownerUserId, grantId) {
  return (await pool.query(
    `UPDATE access_grants
        SET status = 'revoked', revoked_at = NOW()
      WHERE id = $1 AND owner_user_id = $2 AND status <> 'revoked'
      RETURNING id,owner_user_id,grantee_email,NULL::bigint AS grantee_user_id,role,scopes,status,expires_at,created_at,revoked_at`,
    [grantId, ownerUserId]
  )).rows[0] || null;
}

async function getReadAccess(requesterUserId, ownerUserId, scope) {
  if (!READ_SCOPES.includes(scope)) throw new Error('Unknown collaboration scope.');
  if (String(requesterUserId) === String(ownerUserId)) {
    return { owner_user_id: ownerUserId, grantee_user_id: requesterUserId, owner: true, scopes: [...READ_SCOPES] };
  }
  return (await pool.query(
    `SELECT id,owner_user_id,grantee_user_id,role,scopes,expires_at
       FROM access_grants
      WHERE owner_user_id = $2
        AND grantee_user_id = $1
        AND status = 'active'
        AND $3 = ANY(scopes)
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY created_at DESC
      LIMIT 1`,
    [requesterUserId, ownerUserId, scope]
  )).rows[0] || null;
}

async function linkDocument(userId, input) {
  const taxYear = input.taxYear === undefined || input.taxYear === null || input.taxYear === ''
    ? null : Number(input.taxYear);
  if (taxYear !== null && (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2200)) {
    throw new Error('Tax year must be a four-digit year.');
  }
  const documentType = String(input.documentType || '').trim().slice(0, 80);
  if (!documentType) throw new Error('Document type is required.');
  return (await pool.query(
    `INSERT INTO supporting_documents
       (user_id,vault_file_id,tax_year,document_type,entity_type,entity_id)
     SELECT $1,$2,$3,$4,$5,$6
       FROM vault_files
      WHERE vault_files.id = $2 AND vault_files.user_id = $1 AND vault_files.kind = 'vault'
     RETURNING *`,
    [userId, input.vaultFileId, taxYear, documentType,
      input.entityType ? String(input.entityType).slice(0, 80) : null,
      input.entityId || null]
  )).rows[0] || null;
}

async function listDocuments(userId, taxYear) {
  const year = taxYear === undefined || taxYear === null || taxYear === '' ? null : Number(taxYear);
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2200)) {
    throw new Error('Tax year must be a four-digit year.');
  }
  return (await pool.query(
    `SELECT d.id,d.user_id,d.vault_file_id,d.tax_year,d.document_type,d.entity_type,d.entity_id,d.created_at,
            v.filename,v.mime,v.size_bytes
       FROM supporting_documents d
       JOIN vault_files v ON v.id = d.vault_file_id AND v.user_id = d.user_id
      WHERE d.user_id = $1 AND ($2::int IS NULL OR d.tax_year = $2)
      ORDER BY d.created_at DESC`,
    [userId, year]
  )).rows;
}

async function unlinkDocument(userId, documentId) {
  return (await pool.query(
    'DELETE FROM supporting_documents WHERE id = $1 AND user_id = $2 RETURNING id',
    [documentId, userId]
  )).rows[0] || null;
}

async function getSharedDocument(ownerUserId, documentId) {
  return (await pool.query(
    `SELECT d.id,d.tax_year,d.document_type,d.entity_type,d.entity_id,d.created_at,
            v.filename,v.mime,v.content,v.storage_key
       FROM supporting_documents d
       JOIN vault_files v ON v.id = d.vault_file_id AND v.user_id = d.user_id
      WHERE d.id = $1 AND d.user_id = $2`,
    [documentId, ownerUserId]
  )).rows[0] || null;
}

async function listSharedTransactions(ownerUserId, limit = 5000) {
  const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 5000);
  return (await pool.query(
    `SELECT id,basiq_id,description,amount,status,post_date,created_at
       FROM transactions
      WHERE user_id = $1
      ORDER BY post_date DESC NULLS LAST, id DESC
      LIMIT $2`,
    [ownerUserId, safeLimit]
  )).rows;
}

module.exports = {
  createHousehold,
  listHouseholds,
  getHousehold,
  inviteMember,
  listHouseholdInvites,
  hasPendingInvite,
  homeFamily,
  acceptHouseholdInvite,
  declineHouseholdInvite,
  revokeHouseholdInvite,
  updateMemberOwnership,
  removeMember,
  leaveHousehold,
  leaveAllHouseholds,
  replaceHouseholdOwnership,
  getHouseholdCanonicalSnapshot,
  createGrant,
  listGrants,
  listIncomingGrants,
  acceptGrant,
  revokeGrant,
  getReadAccess,
  linkDocument,
  listDocuments,
  unlinkDocument,
  getSharedDocument,
  listSharedTransactions,
};
