export function clamp01(x: number): number;
export function easeOut(t: number, start: number, end: number): number;
export function easeBoth(t: number, start: number, end: number): number;
export function runningTotal(parts: number[], t: number, starts: number[], duration?: number): number;
export function goalsJustReached(
  goals: { id: string; reached: boolean; progress_pct: number; archived: boolean }[],
  openBefore: string[] | null,
): { play: string[]; open: string[] };
