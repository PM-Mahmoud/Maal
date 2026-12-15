'use strict';

// HEL-291: record what an emailed code was issued for ('signup', 'login' or
// 'settings') so a new signup cannot replace a live sign-in code. Additive and
// nullable, on the user_otp_codes side table only; the protected `users` table
// is not altered. NULL (rows written before this change) means unknown.
module.exports = {
  name: 'otp_code_purpose',
  up: async (client) => {
    await client.query(`ALTER TABLE user_otp_codes ADD COLUMN IF NOT EXISTS purpose TEXT`);
  },
};
