'use strict';

/**
 * Migration: household_invited_addresses (HEL-406)
 *
 * Every address a member has ever invited, as a SHA-256 of the address, with
 * the day it was first invited. An invite lets its address past the waitlist,
 * so there is a limit on how many one member can name. household_invites can't
 * hold that count: its rows go when a household ends.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one new
 * empty table). Nothing ALTERs users / linked_accounts / transactions / session.
 */
module.exports = {
  name: 'household_invite_limits',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS household_invited_addresses (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        address_hash TEXT NOT NULL,
        first_invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, address_hash)
      );
    `);
  },
};
