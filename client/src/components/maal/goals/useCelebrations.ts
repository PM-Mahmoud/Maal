import { useCallback, useEffect, useState } from "react";
import { goalsJustReached } from "../../../../../shared/motion.mjs";
import type { Goal } from "./api";

const KEY = "maal.goals.open";

/**
 * Goals to celebrate now: open the last time this browser showed the page,
 * reached today. `paused` (a drawer is covering the cards) keeps them waiting.
 */
export function useCelebrations(goals: Goal[] | null, paused: boolean) {
  const [playing, setPlaying] = useState<string[]>([]);

  useEffect(() => {
    if (!goals || paused) return;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(KEY) || "null");
      const { play, open } = goalsJustReached(goals, Array.isArray(saved) ? saved : null);
      localStorage.setItem(KEY, JSON.stringify(open));
      if (play.length && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        setPlaying((p) => [...new Set([...p, ...play])]);
      }
    } catch { /* storage blocked: the card still shows Reached */ }
  }, [goals, paused]);

  const done = useCallback((id: string) => setPlaying((p) => p.filter((x) => x !== id)), []);
  return { playing, done };
}
