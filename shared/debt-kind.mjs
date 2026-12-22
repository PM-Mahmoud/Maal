/**
 * What kind of debt a `debts` row is. One rule for the server (forecast, score,
 * net worth) and the browser (Home), so a HECS-HELP loan is recognised the same
 * way everywhere. Covered by test/typed-hecs.test.js.
 */

// The add form saves every debt as "other", so the name has to be enough. A bare
// "help" is not: "Loan to help Mum" is no student loan.
const HECS_NAME = /hecs|sfss|\b(fee|vet|os|sa|startup|start-up)[- ]?help\b|\bhelp[- ](debt|loan|balance)\b|^help$|\bstud(y|ent)[- ](loan|debt)\b|\buni(versity)?[- ](loan|debt)\b/;

export function debtBucket(kind, label) {
  const type = String(kind || '').trim().toLowerCase();
  const name = String(label || '').trim().toLowerCase();
  const k = `${type} ${name}`;
  if (/^(hecs|help|student)/.test(type) || HECS_NAME.test(name)) return 'hecs';
  if (/mortgage|home.?loan/.test(k)) return 'mortgage';
  if (/credit|card/.test(k)) return 'creditCards';
  if (/loan|car|personal|vehicle/.test(k)) return 'loans';
  return 'otherDebts';
}

/** The debt's type. The type the member chose wins; its name only helps with "Other" or when it says HECS-HELP. */
export function debtKind(debt) {
  const chosen = debtBucket(debt.kind, '');
  const named = debtBucket('', debt.label);
  return chosen === 'otherDebts' || named === 'hecs' ? named : chosen;
}

/**
 * The HECS-HELP balance typed in Financial health that no account holds yet.
 * Once a HECS-HELP account exists it answers instead, even at $0 or hidden from
 * net worth, so the loan is never counted twice.
 */
export function typedHecs(debts, typedBalance) {
  if ((debts || []).some((d) => debtKind(d) === 'hecs')) return 0;
  const balance = Number(typedBalance);
  return Number.isFinite(balance) ? Math.max(0, balance) : 0;
}
