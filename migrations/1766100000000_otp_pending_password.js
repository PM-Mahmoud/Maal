'use strict';

// HEL-291: a password chosen at signup is held next to the emailed code it was
// issued with, and only becomes users.password_hash when that exact code is
// redeemed. Additive and nullable, on the user_otp_codes side table only; the
// protected `users` table is not altered. NULL means "no pending password".
module.exports = {
  name: 'otp_pending_password',
  up: async (client) => {
    await client.query(`ALTER TABLE user_otp_codes ADD COLUMN IF NOT EXISTS pending_password_hash TEXT`);
  },
};
