// Maal logo — "eyes on the tip of the l" (Figma: logo research → maal/Logo).
// Ink parts use currentColor, so it follows the surrounding text colour (ink on
// light, white/cream on dark). Eyeballs stay white and pupils stay ink so the
// eyes always read. viewBox 485×186.
export function MaalLogo({ height = 26, className, title = "maal" }: { height?: number; className?: string; title?: string }) {
  const ink = "currentColor";
  return (
    <svg width={(height * 485) / 186} height={height} viewBox="0 0 485 186" fill="none" className={className} role="img" aria-label={title}>
      <path d="M26.88 183.989H0V67.1094H26.88V99.0294C29.28 88.9494 33.6 80.7094 39.84 74.3094C46.08 67.9094 54.4 64.7094 64.8 64.7094C75.36 64.7094 83.52 67.6694 89.28 73.5894C95.04 79.5094 98.24 88.0694 98.88 99.2694C101.12 89.0294 105.36 80.7094 111.6 74.3094C118 67.9094 126.4 64.7094 136.8 64.7094C147.84 64.7094 156.24 67.9894 162 74.5494C167.92 81.1094 170.88 90.4694 170.88 102.629V183.989H144V110.789C144 94.6294 136.48 86.5494 121.44 86.5494C106.4 86.5494 98.88 97.1894 98.88 118.469V183.989H72V110.789C72 94.6294 64.48 86.5494 49.44 86.5494C34.4 86.5494 26.88 97.1894 26.88 118.469V183.989Z" fill={ink}/><circle cx="238.559" cy="124.349" r="61.4292" fill={ink}/><circle cx="238.558" cy="124.349" r="35.784" fill="#fff"/><rect x="274.343" y="64.7094" width="25.6452" height="119.28" fill={ink}/><circle cx="367.667" cy="124.349" r="61.4292" fill={ink}/><circle cx="367.667" cy="124.349" r="35.784" fill="#fff"/><rect x="403.451" y="64.7094" width="25.6452" height="119.28" fill={ink}/><path d="M484.771 0L481.151 36.27L448.501 3.62L484.771 0Z" fill={ink}/><path d="M439.176 183.985V45.595L464.826 19.945V183.985H439.176Z" fill={ink}/><circle cx="251.131" cy="118" r="18.6077" fill="#101010"/><circle cx="257.09" cy="112.05" r="5.02407" fill="#fff"/><circle cx="377.323" cy="114.096" r="18.6077" fill="#101010"/><circle cx="383.283" cy="108.146" r="5.02407" fill="#fff"/>
    </svg>
  );
}
