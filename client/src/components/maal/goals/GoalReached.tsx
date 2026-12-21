import { useEffect } from "react";
import { easeBoth, easeOut } from "../../../../../shared/motion.mjs";
import { aud } from "@/components/maal/home/format";
import { usePlayOnce } from "../motion/usePlayOnce";
import type { Goal } from "./api";

// "Goal reached": the bar closes into a tick and the banknote pattern opens
// behind it, over the goal's own card, once. The card's own status already says
// the goal was reached, so this layer is hidden from screen readers.
const PLAY = 2.3;
const HOLD = 0.9;
const TOTAL = PLAY + HOLD;
const CX = 200;
const CY = 88;

const ROSETTE = Array.from({ length: 16 }, (_, j) => Array.from({ length: 169 }, (_, i) => {
  const a = (i / 168) * Math.PI * 2;
  const r = 60 + 20 * Math.cos(7 * a + (j * Math.PI * 2) / 16);
  return `${i ? "L" : "M"}${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;
}).join("")).join("");

export function GoalReached({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const [ref, t] = usePlayOnce<SVGSVGElement>(TOTAL);
  useEffect(() => {
    // The clock starts at its end value, so wait for a real run before closing.
    const timer = setTimeout(onDone, (TOTAL + 0.35) * 1000);
    return () => clearTimeout(timer);
  }, [onDone]);

  const close = easeBoth(t, 0.55, 1.05);
  const tick = easeOut(t, 1, 1.35);
  const open = easeOut(t, 0.9, 2);
  const words = easeOut(t, 1.15, 1.6);
  const w = 320 + (60 - 320) * close;
  const h = 8 + (60 - 8) * close;
  return (
    <div className="gl-reached" aria-hidden style={{ opacity: easeOut(t, 0, 0.2) * (1 - easeBoth(t, TOTAL - 0.3, TOTAL)) }}>
      <svg ref={ref} viewBox="0 0 400 176">
        <path d={ROSETTE} className="gl-reached-rosette" opacity={0.34 * open}
          transform={`translate(${CX} ${CY}) rotate(${-25 * (1 - open)}) scale(${0.35 + 0.65 * open})`} />
        <rect className="gl-reached-bar" x={CX - w / 2} y={CY - h / 2} width={w} height={h} rx={h / 2} />
        {tick > 0 && <path className="gl-reached-tick" d={`M${CX - 12} ${CY + 1}l8 8 17-18`} strokeDasharray={`${38 * tick} 60`} />}
      </svg>
      <p style={{ opacity: words, transform: `translateY(${8 * (1 - words)}px)` }}>
        <strong>{goal.name}, done</strong>
        <span className="mh-amount">{aud(goal.target_amount)}</span>
      </p>
    </div>
  );
}
