import { debtKind } from "./debt-kind.mjs";

/**
 * Connected banks: what the Accounts screens say about them. Pure helpers,
 * covered by test/bank-connection.test.js. ESM so Vite bundles it.
 *
 * `connection` is what GET /api/v1/bank-feeds returns.
 */

const DAY_MS = 86400000;
const NOTICE_DAYS = 30;

export const nameList = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** "5 January 2027", as a day in Sydney. */
export function sharingDate(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Sydney" });
}

/**
 * The one thing worth telling the member about their banks, or null. All
 * sharing ended comes first, then one bank that stopped, then one ending soon.
 */
export function connectionNotice(connection, now = new Date()) {
  if (!connection) return null;
  if (connection.state === "reconnect") {
    const names = nameList((connection.banks || []).map((b) => b.name));
    const since = sharingDate(connection.updated_at);
    return {
      kind: "ended", title: "Your bank connection has ended", action: "Reconnect",
      text: `${names || "Your bank"} no longer ${connection.banks?.length > 1 ? "share" : "shares"} new balances and transactions with HelloMaal.${since ? ` What you see is from ${since}.` : ""}`,
    };
  }
  const recent = (connection.ended || []).filter((b) => now.getTime() - new Date(b.ended_at).getTime() < NOTICE_DAYS * DAY_MS);
  if (recent.length) {
    const many = recent.length > 1;
    return {
      kind: "ended", title: `${nameList(recent.map((b) => b.name))} ${many ? "have" : "has"} stopped sharing`, action: "Reconnect",
      text: `${many ? "Their" : "Its"} accounts no longer count in your net worth.`,
    };
  }
  const soon = (connection.banks || []).filter((b) => b.expires_at && new Date(b.expires_at).getTime() - now.getTime() < NOTICE_DAYS * DAY_MS)
    .sort((a, b) => (a.expires_at < b.expires_at ? -1 : 1));
  if (soon.length) {
    return {
      kind: "ending", title: `Sharing with ${soon[0].name} ends on ${sharingDate(soon[0].expires_at)}`, action: "Renew", bank: soon[0].name,
      text: "Renew it to keep your balances and transactions up to date.",
    };
  }
  return null;
}

/**
 * Accounts added by hand that may be the same as one the bank now shares, so
 * the balance would count twice. We can't be sure, so the member decides.
 * Matches on kind and bank, and for debts on the kind of debt too. A debt typed
 * in has no bank (its name stands in for one) and neither does a home loan typed
 * on a property, so any connected debt of that kind may be the same.
 *
 * @param {object[]} accounts Home accounts that count in net worth
 * @param {(name: string|null) => string} bankKey one key per bank, however its name is written
 * @returns {{manual: object, connected: object[]}[]}
 */
export function possibleDuplicates(accounts, bankKey) {
  const connected = (accounts || []).filter((a) => a.source === "connected");
  if (!connected.length) return [];
  const homeLoans = connected.filter((c) => c.kind === "debt" && c.subtype === "mortgage");
  const onProperty = homeLoans.length ? accounts.filter((a) => a.kind === "property" && /^property:/.test(a.id) && a.categories?.debts > 0) : [];
  const noBank = (a) => a.kind === "debt" && (!a.institution || a.institution === a.name);
  return accounts
    .filter((a) => a.source === "manual" && ["cash", "debt", "super"].includes(a.kind) && (a.institution || noBank(a)))
    .map((manual) => ({
      manual,
      connected: connected.filter((c) => c.kind === manual.kind
        && (noBank(manual) || (c.institution && bankKey(c.institution) === bankKey(manual.institution)))
        && (c.kind !== "debt" || c.subtype === manual.subtype)),
    }))
    .filter((pair) => pair.connected.length)
    .concat(onProperty.map((manual) => ({ manual, connected: homeLoans })));
}

const isHomeLoan = (a) => a.kind === "debt" && /^debt:/.test(a.id) && a.categories?.debts > 0 && debtKind({ kind: a.subtype, label: a.name }) === "mortgage";
const hasTypedLoan = (a) => a.kind === "property" && /^property:/.test(a.id) && a.categories?.debts > 0;

/**
 * Home loans added by hand as their own debt while a property also has a loan
 * typed on it: if it's the same loan, it comes off net worth twice. We can't be
 * sure, so the member decides. A loan the bank shares is possibleDuplicates().
 *
 * @param {object[]} accounts Home accounts that count in net worth
 * @returns {{debt: object, properties: object[]}[]}
 */
export function homeLoansTwice(accounts) {
  const properties = (accounts || []).filter(hasTypedLoan);
  if (!properties.length) return [];
  return accounts.filter((a) => a.source !== "connected" && isHomeLoan(a)).map((debt) => ({ debt, properties }));
}

/**
 * The line under the loan box while adding or editing: a property with a loan
 * when a home loan is already a debt, or the other way round. Null when there
 * is nothing to say.
 *
 * @param {"property"|"debt"} kind what is being typed
 */
export function homeLoanNote(kind, accounts) {
  const others = (accounts || []).filter(kind === "property" ? isHomeLoan : hasTypedLoan);
  if (!others.length) return null;
  const names = nameList(others.map((a) => a.name));
  return kind === "property"
    ? `${names} ${others.length > 1 ? "are" : "is"} already in your debts. If it’s the same loan, leave this blank.`
    : `${names} already ${others.length > 1 ? "have" : "has"} a home loan. If it’s the same loan, it counts twice.`;
}
