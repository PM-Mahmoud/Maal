'use strict';

module.exports = {
  name: 'credential_versions',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS credential_versions (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1
      )
    `);
  },
};
