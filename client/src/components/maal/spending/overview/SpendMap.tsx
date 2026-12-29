import { useEffect, useMemo, useRef, useState } from "react";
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
export type MapPick = {
  groups: string[];
  subs: (string | null)[] | null;
  /** The small categories this one was opened from. */
  from?: string[];
};
export const NO_PICK: MapPick = { groups: [], subs: null };

const subName = (sub: string | null) => sub ?? "Other";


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
  const wrap = useRef<HTMLDivElement>(null);
  // Wide and low beside a panel, closer to square on a phone.
  const [aspect, setAspect] = useState(2.4);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setAspect(e.contentRect.width < 560 ? 1.25 : 2.4));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  const { groups, subs, from } = pick;
  const y = today.getFullYear();
  const m = today.getMonth();
  const inside = useMemo(() => (groups.length === 1 ? subcategoryBreakdown(transactions, y, m, groups[0], excluded) : []),
    [transactions, excluded, y, m, groups]);
  // A category with nothing to split is only marked on the map it sits in.
  const marked = groups.length === 1 && inside.length < 2 ? groups[0] : null;
  const one = groups.length === 1 && marked === null ? groups[0] : null;
  const level = marked !== null ? from ?? [] : groups;

  const blocks = useMemo(() => {
    // Hidden amounts: equal blocks, so the sizes give nothing away.
    const draw = (rows: { key: string; amount: number }[], minShare?: number) => (privacy
      ? spendMap(rows.map((r) => ({ key: r.key, amount: 1 })), { aspect, minShare: 0 })
      : spendMap(rows, { aspect, minShare }));
    if (one !== null) {
      const rows = inside.map((r) => ({ key: r.sub ?? "", amount: r.amount }));
      return draw(rows);
    }
    const all = categoryBreakdown(transactions, y, m, excluded).map((r) => ({ key: r.group, amount: r.amount }));
    const rows = level.length ? all.filter((r) => level.includes(r.key)) : all;
    return draw(rows, level.length ? 0 : undefined);
  }, [transactions, excluded, y, m, inside, level.join("|"), one, privacy, aspect]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pressed block or link is gone afterwards: keep keyboard focus in the map.
  const refocus = () => requestAnimationFrame(() => {
    if (wrap.current && !wrap.current.contains(document.activeElement)) wrap.current.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  });
  function press(keys: string[]) {
    if (one === null) {
      const again = marked !== null && keys.length === 1 && keys[0] === marked;
      const up = level.length ? level : undefined;
      onPick(again ? { groups: up ?? [], subs: null } : { groups: keys, subs: null, from: keys.length === 1 ? up : undefined });
      refocus();
      return;
    }
    const next = keys.map((k) => k || null);
    onPick({ groups, subs: String(subs) === String(next) && subs ? null : next });
  }

  return (
    <div className="so-map-wrap" ref={wrap}>
      {(one !== null || level.length > 0) && (
        <p className="so-crumbs">
          <button type="button" onClick={() => { onPick(NO_PICK); refocus(); }}>All</button>
          <span aria-hidden>/</span>
          {one !== null && from && (
            <><button type="button" onClick={() => { onPick({ groups: from, subs: null }); refocus(); }}>Others</button><span aria-hidden>/</span></>
          )}
          <b>{one ?? "Others"}</b>
        </p>
      )}
      <ul className="so-map" style={{ aspectRatio: aspect }} aria-label={one ? `${one} by subcategory` : "Spending by category"}>
        {blocks.map((b) => {
          const name = b.key === null ? `${b.keys.length} others` : one === null ? b.key : subName(b.key || null);
          const on = one !== null ? !!subs && b.keys.every((k) => subs.includes(k || null)) : marked !== null && b.keys.includes(marked);
          const dim = !on && (one !== null ? !!subs : marked !== null);
          return (
            <li key={b.key ?? "\u0000small"} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, ...(b.key === null && one === null ? {} : catVars(one ?? b.key, custom)) }}>
              <button type="button" className="so-block" aria-pressed={one !== null || on ? on : undefined} data-dim={dim}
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
