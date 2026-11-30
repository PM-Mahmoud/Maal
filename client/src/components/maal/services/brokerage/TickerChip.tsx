import { colourStyle, tickerInitials } from "./bundle-catalogue";

/** Round initials chip standing in for a company logo (no stock logos). */
export function TickerChip({ ticker, size = "sm" }: { ticker: string; size?: "sm" | "md" }) {
  return (
    <span className="ticker-chip" data-size={size} style={colourStyle(ticker)} aria-hidden="true">
      {tickerInitials(ticker)}
    </span>
  );
}
