import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { displaySymbol } from "./format";
import type { Holding } from "./api";

/**
 * Monogram tile for a listing (no third-party logos), tinted by asset class
 * (invest.css --iv-c-*, from shared/category-colours.mjs), or the account's
 * institution logo for provider rows without a ticker.
 */
export function HoldingLogo({ symbol, kind, institution, size = 28 }: {
  symbol: string | null; kind: Holding["kind"]; institution?: string | null; size?: number;
}) {
  if (!symbol && institution) return <InstitutionLogo name={institution} size={size} />;
  const letter = (displaySymbol(symbol) || "?").charAt(0);
  return (
    <span className="iv-mono" data-kind={kind} aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }}>
      {letter}
    </span>
  );
}
