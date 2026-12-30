// When the Join pop-up shows, what the locked screen says is saved, and how the
// yearly price is put into words. Pure; tested by test/join-offer.test.js.

/** The pop-up shows once with 3 days of the trial left and once more with 1. */
export function joinOfferStage(daysLeft) {
  if (!(daysLeft > 0)) return null;
  return daysLeft <= 1 ? 1 : daysLeft <= 3 ? 3 : null;
}

/** `seen` is what this browser last showed: { endsAt, stage }. A new trial starts again. */
export function joinOfferDue(trial, seen) {
  const stage = trial?.active ? joinOfferStage(trial.daysLeft) : null;
  if (!stage) return false;
  return !(seen && seen.endsAt === trial.endsAt && seen.stage <= stage);
}

const dollars = (cents) => `A$${(cents / 100).toFixed(2)}`;

/** "That’s A$12.49 a month, A$29.98 less than paying monthly." Always worked out from the prices. */
export function yearlySaving({ monthCents, yearCents }) {
  return `${dollars(Math.round(yearCents / 12))} a month, ${dollars(12 * monthCents - yearCents)} less than paying monthly`;
}

/**
 * "Your A$102,059 and 6 goals are saved." The amount is left out when amounts
 * are hidden, when it didn't load and when it isn't above zero.
 */
export function savedLine({ netWorth = null, goals = null, hidden = false } = {}) {
  const amount = !hidden && netWorth !== null && Math.round(netWorth) > 0
    ? `A$${Math.round(netWorth).toLocaleString("en-AU")}` : null;
  const count = goals > 0 ? `${goals} goal${goals === 1 ? "" : "s"}` : null;
  if (amount && count) return `Your ${amount} and ${count} are saved.`;
  if (amount) return `Your ${amount} is saved.`;
  if (count) return `Your accounts and ${count} are saved.`;
  return "Your accounts, goals and chats are saved.";
}
