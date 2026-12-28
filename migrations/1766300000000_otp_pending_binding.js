'use strict';

// HEL-291: tie a pending signup password to the browser that chose it. The
// signup browser keeps a random value in its session; only its HMAC is stored
// here, next to the code. The pending password is activated only when the
// redeeming browser presents the matching value. Additive and nullable, on the
// user_otp_codes side table only; the protected `users` table is not altered.
// NULL means "no browser can activate a pending password with this code".
module.exports = {
  name: 'otp_pending_binding',
  up: async (client) => {
    await client.query(`ALTER TABLE user_otp_codes ADD COLUMN IF NOT EXISTS pending_binding_hash TEXT`);
  },
};
