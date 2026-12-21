import { useLayoutEffect, useRef, useState } from "react";

/**
 * A clock for the signature animations (DESIGN.md section 8). Returns seconds
 * elapsed: it holds at 0 until the element is on screen, runs once to
 * `duration`, then stays there. With reduced motion, or when `enabled` is
 * false, it is always `duration`, so the finished state shows straight away.
 */
export function usePlayOnce<T extends Element>(duration: number, enabled = true) {
  const ref = useRef<T>(null);
  const [t, setT] = useState(duration);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el || !("IntersectionObserver" in window)) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    setT(0);
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const s = Math.min(duration, Math.max(0, (now - start) / 1000));
        setT(s);
        if (s < duration) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.35 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [duration, enabled]);

  return [ref, t] as const;
}
