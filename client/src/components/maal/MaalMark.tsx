// Maal mark — one eye-a looking up at the arrow tip (Figma: maal/Mark).
// Ink parts use currentColor; `theme="dark"` forces white for callers that pass it.
export function MaalMark({
  size = 20,
  theme,
  className,
}: {
  size?: number;
  theme?: "light" | "dark";
  className?: string;
}) {
  const ink = theme === "dark" ? "#FFFFFF" : "currentColor";
  return (
    <svg width={size} height={size} viewBox="0 0 143 142" fill="none" className={className} aria-hidden="true">
      <circle cx="61.43" cy="79.585" r="61.43" fill={ink}/><circle cx="61.4295" cy="79.585" r="35.785" fill="#fff"/><path d="M142.805 0L139.185 36.27L106.535 3.62L142.805 0Z" fill={ink}/><path d="M97.21 139.225V45.5949L122.86 19.9449V139.225H97.21Z" fill={ink}/><circle cx="71.4987" cy="69.7378" r="18.61" fill="#101010"/><circle cx="77.4586" cy="63.7878" r="5.025" fill="#fff"/>
    </svg>
  );
}
