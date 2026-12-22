import { useEffect, useRef } from "react";

const LOOPS = 34;

/**
 * The film's banknote rosette, drawn once as a still picture: line loops wound
 * around a ring, with the far side fainter than the near side. `size` is how
 * large it is drawn; CSS decides how large it shows. It waits until it is close
 * to the screen, so the page doesn't pay for it on load.
 */
export function Rosette({ size, lobes, colour, line = 1, turn = 1.4 }: {
  size: number; lobes: number; colour: string; line?: number; turn?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const draw = () => paint(el, { size, lobes, colour, line, turn });
    if (!("IntersectionObserver" in window)) { draw(); return; }
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      draw();
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [size, lobes, colour, line, turn]);
  return <canvas ref={ref} width={size * 2} height={size * 2} aria-hidden />;
}

function paint(el: HTMLCanvasElement, o: { size: number; lobes: number; colour: string; line: number; turn: number }) {
  const c = el.getContext("2d");
  if (!c) return;
  const { sin, cos, PI } = Math;
  const radius = o.size / 2 / 1.12;
  const steps = o.lobes * 26;
  // How far the ring leans away from us, on two axes.
  const tiltX = 0.55 * sin(o.turn * 0.9 + o.lobes) + 0.25;
  const tiltY = 0.5 * cos(o.turn * 0.75 + o.lobes * 2);
  const near = new Path2D();
  const far = new Path2D();
  for (let loop = 0; loop < LOOPS; loop += 1) {
    let last: Path2D | null = null;
    let from: [number, number] | null = null;
    for (let i = 0; i <= steps; i += 1) {
      const angle = (i / steps) * 2 * PI;
      const phase = o.lobes * angle + (loop / LOOPS) * 2 * PI + o.turn * 0.8;
      const r = radius * (0.66 + 0.34 * cos(phase));
      const depth = radius * 0.36 * sin(phase);
      const x = r * cos(angle);
      const y = r * sin(angle);
      const y1 = y * cos(tiltX) - depth * sin(tiltX);
      const z1 = y * sin(tiltX) + depth * cos(tiltX);
      const z2 = z1 * cos(tiltY) - x * sin(tiltY);
      const scale = 1 + z2 / (radius * 7);
      const to: [number, number] = [(x * cos(tiltY) + z1 * sin(tiltY)) * scale, y1 * scale];
      const path = z2 > 0 ? near : far;
      if (path !== last) path.moveTo(...(from ?? to));
      path.lineTo(...to);
      last = path;
      from = to;
    }
  }
  c.setTransform(2, 0, 0, 2, o.size, o.size);
  c.clearRect(-o.size, -o.size, o.size * 2, o.size * 2);
  c.strokeStyle = o.colour;
  c.lineWidth = o.line;
  c.globalAlpha = 0.3;
  c.stroke(far);
  c.globalAlpha = 0.92;
  c.stroke(near);
}
