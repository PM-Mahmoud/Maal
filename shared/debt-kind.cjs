// GENERATED from shared/debt-kind.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
/**
 * What kind of debt a `debts` row is. One rule for the server (forecast, score,
 * net worth) and the browser (Home), so a HECS-HELP loan is recognised the same
 * way everywhere. Covered by test/typed-hecs.test.js.
 */

function debtBucket(kind, label) {
  const k = `${kind || ''} ${label || ''}`.toLowerCase();
  if (/mortgage|home.?loan/.test(k)) return 'mortgage';
  if (/credit|card/.test(k)) return 'creditCards';
  if (/hecs|help|student/.test(k)) return 'hecs';
  if (/loan|car|personal|vehicle/.test(k)) return 'loans';
  return 'otherDebts';
}

/** The debt's type. The type the member chose wins; its name only helps with "Other". */
function debtKind(debt) {
  const chosen = debtBucket(debt.kind, '');
  return chosen === 'otherDebts' ? debtBucket('', debt.label) : chosen;
}

/**
 * The HECS-HELP balance typed in Financial health that no account holds yet.
 * Once a HECS-HELP account exists it answers instead, even at $0 or hidden from
 * net worth, so the loan is never counted twice.
 */
function typedHecs(debts, typedBalance) {
  if ((debts || []).some((d) => debtKind(d) === 'hecs')) return 0;
  const balance = Number(typedBalance);
  return Number.isFinite(balance) ? Math.max(0, balance) : 0;
}

module.exports = { debtBucket, debtKind, typedHecs };
