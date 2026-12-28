import { useMemo, useRef } from "react";
import { categoryBreakdown, subcategoryBreakdown } from "../../../../../../shared/spending-overview.mjs";
import { spendMap } from "../../../../../../shared/spend-map.mjs";
import { aud } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { catVars, useCustomColours } from "../categoryColour";
import type { SpendTxn } from "./useSpendingData";

/**
 * What is open on the map. No groups: every category. Several: the small ones
 * that share a block. One: that category's subcategories, with `subs` the
 * chosen ones (null is spending with no subcategory).
 */
export type MapPick = { groups: string[]; subs: (string | null)[] | null };
export const NO_PICK: MapPick = { groups: [], subs: null };

const subName = (sub: string | null) => sub ?? "Other";
export function pickLabel({ groups, subs }: MapPick) {
  if (subs?.length === 1) return subName(subs[0]);
  if (subs || groups.length > 1) return "Smaller";
  return groups[0] ?? "";
}

const ASPECT = 1.5; // .so-map in overview.css

/** This month's spending as one shape, split by category. Pressing a block opens it. */
export function SpendMap({ transactions, excluded, today, pick, onPick }: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  today: Date;
  pick: MapPick;
  onPick: (p: MapPick) => void;
}) {
  const privacy = usePrivacy();
  const custom = useCustomColours();
  const back = useRef<HTMLButtonElement>(null);
  const { groups, subs } = pick;
  const one = groups.length === 1 ? groups[0] : null;

  const blocks = useMemo(() => {
    const y = today.getFullYear();
    const m = today.getMonth();
    if (one !== null) {
      return spendMap(subcategoryBreakdown(transactions, y, m, one, excluded).map((r) => ({ key: r.sub ?? "", amount: r.amount })), { aspect: ASPECT });
    }
    const rows = categoryBreakdown(transactions, y, m, excluded).map((r) => ({ key: r.group, amount: r.amount }));
    return groups.length
      ? spendMap(rows.filter((r) => groups.includes(r.key)), { aspect: ASPECT, minShare: 0 })
      : spendMap(rows, { aspect: ASPECT });
  }, [transactions, excluded, today, groups, one]);

  function press(keys: string[]) {
    if (one === null) {
      onPick({ groups: keys, subs: null });
      // The pressed block is gone: keep keyboard focus in the map.
      requestAnimationFrame(() => back.current?.focus({ preventScroll: true }));
      return;
    }
    const next = keys.map((k) => k || null);
    onPick({ groups, subs: String(subs) === String(next) && subs ? null : next });
  }

  return (
    <div className="so-map-wrap">
      {groups.length > 0 && (
        <p className="so-crumbs">
          <button type="button" ref={back} onClick={() => onPick(NO_PICK)}>All</button>
          <span aria-hidden>/</span>
          <b>{pickLabel({ groups, subs: null })}</b>
        </p>
      )}
      <ul className="so-map" aria-label={one ? `${one} by subcategory` : "Spending by category"}>
        {blocks.map((b) => {
          const name = b.key === null ? `${b.keys.length} smaller` : one === null ? b.key : subName(b.key || null);
          const on = one !== null && !!subs && b.keys.every((k) => subs.includes(k || null));
          return (
            <li key={b.key ?? "\u0000small"} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, ...(b.key === null && one === null ? {} : catVars(one ?? b.key, custom)) }}>
              <button type="button" className="so-block" aria-pressed={one !== null ? on : undefined} data-dim={!!subs && !on}
                title={name} aria-label={`${name}, ${privacy ? "amount hidden" : aud(b.amount)}`} onClick={() => press(b.keys)}>
                <span className="so-block-name">{name}</span>
                <span className="so-block-amt mh-amount">{aud(b.amount)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
