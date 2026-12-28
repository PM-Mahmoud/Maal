// Signature motion helpers (DESIGN.md section 8): pure timing and counting, so
// the figures an animation lands on are tested. Times are in seconds.

export const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** Ease-out progress from 0 to 1 between start and end. */
export function easeOut(t, start, end) {
  return 1 - (1 - clamp01((t - start) / (end - start))) ** 4;
}

/** Ease-in-out progress from 0 to 1 between start and end. */
export function easeBoth(t, start, end) {
  const x = clamp01((t - start) / (end - start));
  return x ** 2.6 / (x ** 2.6 + (1 - x) ** 2.6);
}

/**
 * A total that builds up as each part arrives. Parts may be negative (a debt
 * takes the total back down). Ends exactly on the sum of the parts.
 */
export function runningTotal(parts, t, starts, duration = 0.4) {
  return Math.round(parts.reduce((sum, v, i) => sum + v * easeOut(t, starts[i], starts[i] + duration), 0));
}

/**
 * Which goals to celebrate. `openBefore` is the list of goal ids that were
 * still open the last time this browser showed the Goals page (null the first
 * time). A goal plays only when it was open then and is at 100% now, so old
 * wins never replay, a goal marked as reached early stays quiet, and a goal
 * given a new target can be celebrated again.
 */
export function goalsJustReached(goals, openBefore) {
  const live = goals.filter((g) => !g.archived);
  const before = new Set(openBefore ?? []);
  return {
    play: live.filter((g) => g.reached && g.progress_pct >= 100 && before.has(g.id)).map((g) => g.id),
    open: live.filter((g) => !g.reached).map((g) => g.id),
  };
}
