import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * The glass body of a floating bar (DESIGN.md section 6). Every browser gets
 * the frost and the lit rim from CSS. Chromium also bends what passes under
 * the rim, through a displacement map cut to the bar's own size. The map is
 * redrawn only when the bar changes size, so scrolling stays smooth.
 */
const canBend = typeof window !== "undefined" && "chrome" in window && CSS.supports("backdrop-filter", "blur(1px)");
const RIM = 13; // px of the edge that bends

function rimMap(w: number, h: number, r: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const cx = Math.max(qx, 0), cy = Math.max(qy, 0), len = Math.hypot(cx, cy);
      const inside = r - (len + Math.min(Math.max(qx, qy), 0));
      let nx = 0, ny = 0;
      if (len > 0) { nx = cx / len; ny = cy / len; } else if (qx > qy) nx = 1; else ny = 1;
      const k = inside < RIM ? (1 - Math.max(inside, 0) / RIM) ** 2 : 0;
      const o = (y * w + x) * 4;
      img.data[o] = 128 - Math.sign(px) * nx * k * 127;
      img.data[o + 1] = 128 - Math.sign(py) * ny * k * 127;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

export function GlassBar({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = `rim${useId().replace(/[^a-z0-9]/gi, "")}`;
  const [map, setMap] = useState<{ w: number; h: number; url: string } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !canBend) return;
    const ro = new ResizeObserver(() => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!w || !h) return; // hidden at this width
      const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2);
      setMap((m) => {
        if (m && m.w === w && m.h === h) return m;
        const url = rimMap(w, h, r);
        return url ? { w, h, url } : null;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={ref} className={`as-bar ${className}`}>
      {map && (
        <svg aria-hidden width="0" height="0" style={{ position: "absolute" }}>
          <filter id={id} x="0" y="0" width={map.w} height={map.h} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="frost" />
            <feImage href={map.url} x="0" y="0" width={map.w} height={map.h} result="rim" preserveAspectRatio="none" />
            <feDisplacementMap in="frost" in2="rim" scale="34" xChannelSelector="R" yChannelSelector="G" />
            <feColorMatrix type="saturate" values="1.6" />
          </filter>
        </svg>
      )}
      <span aria-hidden className="as-bar-glass" style={map ? { backdropFilter: `url(#${id})` } : undefined} />
      {children}
    </div>
  );
}
