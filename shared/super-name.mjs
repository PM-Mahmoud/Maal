/**
 * A super account's name: the one the member gave it. Accounts still on a
 * stock name ("Super", "Super account") show their fund instead.
 */
export function superName(row) {
  const label = String(row?.label || "").trim();
  const stock = !label || /^super(annuation)?( fund| account)?$/i.test(label);
  return (stock && row?.fund_name) || label || null;
}
