'use strict';

// Zakat calculator (Services → Zakat): one saved record per member per zakat
// date, for the Past years page and the reminder before the next zakat date.
//
// Additive side table: `users` is protected and is only referenced. The record
// keeps the exact inputs, the metal prices and the result the server worked
// out, so a past year always shows the numbers the member saw that day.
module.exports = {
  name: 'zakat_records',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS zakat_records (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        zakat_date DATE NOT NULL,
        nisab_metal TEXT NOT NULL CHECK (nisab_metal IN ('silver', 'gold')),
        year_basis TEXT NOT NULL CHECK (year_basis IN ('lunar', 'gregorian')),
        input JSONB NOT NULL,
        result JSONB NOT NULL,
        zakatable_cents BIGINT NOT NULL CHECK (zakatable_cents >= 0),
        nisab_cents BIGINT,
        due_cents BIGINT NOT NULL CHECK (due_cents >= 0),
        methodology_version TEXT NOT NULL,
        paid_at TIMESTAMPTZ,
        reminder_on BOOLEAN NOT NULL DEFAULT FALSE,
        next_zakat_date DATE,
        remind_on DATE,
        reminder_sent_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, zakat_date)
      );
      CREATE INDEX IF NOT EXISTS zakat_records_by_user ON zakat_records (user_id, zakat_date DESC);
      CREATE INDEX IF NOT EXISTS zakat_records_due_reminders
        ON zakat_records (remind_on) WHERE reminder_on AND reminder_sent_at IS NULL;
    `);
  },
};
