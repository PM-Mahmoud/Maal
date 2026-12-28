import "./motion.css";

// Small drawn marks (DESIGN.md section 8). All decorative: the text beside each
// one says the same thing. Reduce motion shows the finished drawing.

const ROSETTE = Array.from({ length: 6 }, (_, j) => Array.from({ length: 113 }, (_, i) => {
  const a = (i / 112) * Math.PI * 2;
  const r = 15 + 6 * Math.cos(7 * a + (j * Math.PI * 2) / 6);
  return `${i ? "L" : "M"}${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;
}).join("")).join("");

/** The banknote pattern, turning slowly while HelloMaal AI works on an answer. */
export function Thinking() {
  return <svg className="mo-thinking" viewBox="-22 -22 44 44" aria-hidden><path d={ROSETTE} /></svg>;
}

/** A tick that draws itself. */
export function DrawnTick() {
  return <svg className="mo-tick" viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} /></svg>;
}

/** A page dropping into its folder, then a tick. */
export function Filed() {
  return (
    <svg className="mo-filed" viewBox="0 0 40 40" aria-hidden>
      <path className="mo-filed-back" d="M5 18v-4a3 3 0 0 1 3-3h7l3 3h14a3 3 0 0 1 3 3v15H5z" />
      <g className="mo-filed-page"><rect x="13" y="4" width="14" height="18" rx="2" /><path d="M16.5 9h7M16.5 13h7" /></g>
      <path className="mo-filed-front" d="M5 19h30v13a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z" />
      <path className="mo-filed-tick" d="M15 27l3.5 3.5L25.5 23.5" pathLength={1} />
    </svg>
  );
}
