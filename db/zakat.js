'use strict';
// db/zakat.js — saved Zakat calculator years (zakat_records). Every query
// filters by user_id in the SQL itself.

const pool = require('./pool');

const COLS = `id, zakat_date::text AS zakat_date, nisab_metal, year_basis, input, result, zakatable_cents, nisab_cents,
  due_cents, methodology_version, paid_at, reminder_on, next_zakat_date::text AS next_zakat_date,
  remind_on::text AS remind_on, created_at, updated_at`;

/** Save a year, replacing one already saved for that date. */
const saveRecord = (userId, r) => insertRecord(userId, r, `DO UPDATE SET
       nisab_metal = EXCLUDED.nisab_metal, year_basis = EXCLUDED.year_basis, input = EXCLUDED.input,
       result = EXCLUDED.result, zakatable_cents = EXCLUDED.zakatable_cents, nisab_cents = EXCLUDED.nisab_cents,
       due_cents = EXCLUDED.due_cents, methodology_version = EXCLUDED.methodology_version,
       paid_at = CASE WHEN EXCLUDED.paid_at IS NULL THEN NULL ELSE COALESCE(zakat_records.paid_at, EXCLUDED.paid_at) END,
       reminder_on = EXCLUDED.reminder_on, next_zakat_date = EXCLUDED.next_zakat_date,
       remind_on = EXCLUDED.remind_on, reminder_sent_at = NULL, updated_at = NOW()`);

/** Save a new year. Null when that date is already saved. */
const createRecord = (userId, r) => insertRecord(userId, r, 'DO NOTHING');

async function insertRecord(userId, r, onConflict) {
  const { rows } = await pool.query(
    `INSERT INTO zakat_records (user_id, zakat_date, nisab_metal, year_basis, input, result, zakatable_cents, nisab_cents,
       due_cents, methodology_version, paid_at, reminder_on, next_zakat_date, remind_on)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (user_id, zakat_date) ${onConflict}
     RETURNING ${COLS}`,
    [userId, r.zakatDate, r.nisabMetal, r.yearBasis, r.input, r.result, r.zakatableCents, r.nisabCents,
      r.dueCents, r.methodologyVersion, r.paidAt, r.reminderOn, r.nextZakatDate, r.remindOn]
  );
  return rows[0] || null;
}

async function getRecord(userId, id) {
  const { rows } = await pool.query(`SELECT ${COLS} FROM zakat_records WHERE id = $1 AND user_id = $2`, [id, userId]);
  return rows[0] || null;
}

async function listRecords(userId) {
  const { rows } = await pool.query(
    `SELECT ${COLS} FROM zakat_records WHERE user_id = $1 ORDER BY zakat_date DESC LIMIT 100`, [userId]);
  return rows;
}

async function updateRecord(userId, id, { paid, reminderOn, dates }) {
  const sets = [];
  const params = [id, userId];
  if (typeof paid === 'boolean') sets.push(paid ? 'paid_at = COALESCE(paid_at, NOW())' : 'paid_at = NULL');
  if (typeof reminderOn === 'boolean') { params.push(reminderOn); sets.push(`reminder_on = $${params.length}`, 'reminder_sent_at = NULL'); }
  if (dates) {
    params.push(dates.zakatDate, dates.nextZakatDate, dates.remindOn);
    const n = params.length;
    sets.push(`zakat_date = $${n - 2}::date`, `next_zakat_date = $${n - 1}::date`, `remind_on = $${n}::date`,
      `input = jsonb_set(input, '{zakatDate}', to_jsonb($${n - 2}::text))`);
    if (typeof reminderOn !== 'boolean') sets.push('reminder_sent_at = NULL');
  }
  if (!sets.length) return null;
  const { rows } = await pool.query(
    `UPDATE zakat_records SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING ${COLS}`, params);
  return rows[0] || null;
}

async function deleteRecord(userId, id) {
  const { rowCount } = await pool.query('DELETE FROM zakat_records WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0;
}

// Reminders that are due today or earlier and not sent yet (cron sweep). Only
// each member's latest year counts, so two saved dates never send two emails.
async function dueReminders(today, limit = 200) {
  const { rows } = await pool.query(
    `SELECT z.id, z.user_id, z.next_zakat_date::text AS next_zakat_date, u.email, u.name
       FROM zakat_records z JOIN users u ON u.id = z.user_id
      WHERE z.reminder_on AND z.reminder_sent_at IS NULL AND z.remind_on <= $1
        AND z.next_zakat_date >= $1
        AND NOT EXISTS (SELECT 1 FROM zakat_records later WHERE later.user_id = z.user_id AND later.zakat_date > z.zakat_date)
      ORDER BY z.remind_on LIMIT $2`, [today, limit]);
  return rows;
}

async function markReminderSent(userId, id) {
  await pool.query('UPDATE zakat_records SET reminder_sent_at = NOW() WHERE id = $1 AND user_id = $2', [id, userId]);
}

/** Atomically claim an unsent reminder. True only for the one sweep that wins. */
async function claimReminder(userId, id) {
  const { rowCount } = await pool.query(
    'UPDATE zakat_records SET reminder_sent_at = NOW() WHERE id = $1 AND user_id = $2 AND reminder_sent_at IS NULL', [id, userId]);
  return rowCount === 1;
}

/** Undo a claim when the email failed, so the next sweep tries again. */
async function releaseReminder(userId, id) {
  await pool.query('UPDATE zakat_records SET reminder_sent_at = NULL WHERE id = $1 AND user_id = $2', [id, userId]);
}

module.exports = { saveRecord, createRecord, getRecord, listRecords, updateRecord, deleteRecord, dueReminders, markReminderSent, claimReminder, releaseReminder };
