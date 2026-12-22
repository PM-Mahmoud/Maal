import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * A clock for the signature animations (DESIGN.md section 8). Returns seconds
 * elapsed: it holds at 0 until the element is on screen, runs once to
 * `duration`, then stays there. With reduced motion, or when `enabled` is
 * false, it is always `duration`, so the finished state shows straight away.
 * `onDone` runs once the clock has finished, or at once when nothing plays.
 */
export function usePlayOnce<T extends Element>(duration: number, enabled = true, onDone?: () => void) {
  const ref = useRef<T>(null);
  const [t, setT] = useState(duration);

  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el || !("IntersectionObserver" in window) || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const skip = setTimeout(() => done.current?.());
      return () => clearTimeout(skip);
    }
    let raf = 0;
    setT(0);
    const io = new IntersectionObserver(([entry]) => {
      // A third of the element, or of the screen when the element is taller.
      const seen = entry.intersectionRect.height;
      if (!entry.isIntersecting || seen < 0.35 * Math.min(entry.boundingClientRect.height, window.innerHeight)) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const s = Math.min(duration, Math.max(0, (now - start) / 1000));
        setT(s);
        if (s < duration) raf = requestAnimationFrame(tick);
        else done.current?.();
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [duration, enabled]);

  return [ref, t] as const;
}
