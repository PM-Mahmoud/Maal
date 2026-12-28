'use strict';

// Pure rules for the permission a member gives each bank: which banks are being
// shared, which have stopped, and who is due a reminder to renew. No I/O.
//
// Saved on the connection's health row, in details:
//   banks    [{ name, expires_at }]  shared as of the last import
//   ended    [{ name, ended_at }]    stopped since, kept for 90 days
//   reminded { <bank>: expires_at }  the end date we last emailed about

const DAY_MS = 86400000;
const ENDED_KEPT_DAYS = 90;
const REMIND_DAYS = 14;

function bankKey(name) {
  return String(name || '').trim().toLowerCase();
}

function isoOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/**
 * The banks being shared now, one entry each, and the ones that have stopped
 * since the last import. A bank whose permission runs out while another is still
 * live leaves the import quietly, so this is how the app knows to say so.
 *
 * @param {{banks?:object[], ended?:object[]}} previous what the last import saved
 * @param {{name:string, expires_at:string|null}[]} live one per active consent
 */
function trackBanks(previous, live, now = new Date()) {
  const banks = new Map();
  for (const bank of live || []) {
    const key = bankKey(bank.name);
    if (!key) continue;
    const expires = isoOrNull(bank.expires_at);
    const known = banks.get(key);
    // Two live consents for one bank (two logins, say): the earlier end date comes
    // first, because that is the one Renew extends. The other then takes its turn.
    if (!known || (expires && (!known.expires_at || expires < known.expires_at))) {
      banks.set(key, { name: String(bank.name).trim().slice(0, 200), expires_at: expires });
    }
  }
  const cutoff = new Date(now.getTime() - ENDED_KEPT_DAYS * DAY_MS).toISOString();
  const ended = new Map();
  for (const bank of previous?.ended || []) {
    if (!banks.has(bankKey(bank.name)) && bank.ended_at > cutoff) ended.set(bankKey(bank.name), bank);
  }
  for (const bank of previous?.banks || []) {
    const key = bankKey(bank.name);
    if (!banks.has(key) && !ended.has(key)) ended.set(key, { name: bank.name, ended_at: now.toISOString() });
  }
  return { banks: [...banks.values()], ended: [...ended.values()] };
}

/** The first date any bank's sharing ends, as an ISO timestamp, or null. */
function earliestExpiry(banks) {
  return (banks || []).map((bank) => bank.expires_at).filter(Boolean).sort()[0] || null;
}

/** Banks whose sharing ends within 14 days and that we haven't emailed about for that date. */
function banksToRemind(details, now = new Date()) {
  const from = now.toISOString();
  const to = new Date(now.getTime() + REMIND_DAYS * DAY_MS).toISOString();
  return (details?.banks || []).filter((bank) => bank.expires_at && bank.expires_at > from && bank.expires_at <= to
    && details.reminded?.[bankKey(bank.name)] !== bank.expires_at);
}

/** The `reminded` record after emailing about these banks. */
function markReminded(details, banks) {
  return { ...(details?.reminded || {}), ...Object.fromEntries(banks.map((bank) => [bankKey(bank.name), bank.expires_at])) };
}

module.exports = { REMIND_DAYS, trackBanks, earliestExpiry, banksToRemind, markReminded };
