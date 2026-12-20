'use strict';

// HEL-282: who did an admin action. The Cloudflare Access email of the staff
// member, set on admin events only. Member events never fill it.
module.exports = {
  name: 'security_events_actor',
  up: async (client) => {
    await client.query('ALTER TABLE security_events ADD COLUMN IF NOT EXISTS actor TEXT');
  },
};
