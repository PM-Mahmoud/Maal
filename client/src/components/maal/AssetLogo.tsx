import { useState, type ComponentType } from "react";
import { Briefcase, Building2, Gem, Layers, ShoppingBag, Wallet } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { logoRequest, logoUrl, type LogoAssetKind } from "@/lib/logo-url.mjs";
import "./asset-logo.css";

/**
 * HEL-320: the one logo for holdings, Market watch symbols, coins and
 * merchants. Images come from HelloMaal's own /api/v1/logos (routes/logos.js),
 * which fetches them from Logo.dev on the server and caches them, so members'
 * browsers never call a logo provider and the key never leaves the server.
 * On a 404 or load error it shows the asset-class icon; never a letter tile.
 */
const FALLBACK: Record<LogoAssetKind, ComponentType<{ "aria-hidden"?: boolean }>> = {
  stock: Building2,
  etf: Layers,
  managed_fund: Briefcase,
  crypto: Gem,
  other: Wallet,
  merchant: ShoppingBag,
};

// Per page load: URLs that loaded or failed, so remounts skip the flash.
const seen = new Map<string, "ok" | "failed">();

export function AssetLogo({ kind, symbol, exchange, institution, size = 28, mine, className = "" }: {
  kind: LogoAssetKind;
  /** Ticker, coin, ISIN or merchant name. */
  symbol: string | null | undefined;
  /** "ASX" when a bare ticker is an ASX listing. */
  exchange?: string | null;
  /** Account rows without a symbol show their institution's logo. */
  institution?: string | null;
  size?: number;
  /** Ring for the member's own holdings (earnings calendar). */
  mine?: boolean;
  className?: string;
}) {
  const src = logoUrl(logoRequest(kind, symbol, exchange));
  const [, rerender] = useState(0);
  if (!symbol && institution) return <InstitutionLogo name={institution} size={size} />;
  const state = src ? seen.get(src) : "failed";
  const Icon = FALLBACK[kind] || Wallet;
  const mark = (s: "ok" | "failed") => { if (src) { seen.set(src, s); rerender((n) => n + 1); } };
  return (
    <span className={`mh-alogo ${className}`} data-kind={kind} data-state={state === "ok" ? "img" : "icon"}
      data-mine={mine ? "true" : undefined} aria-hidden style={{ width: size, height: size }}>
      {state !== "ok" && <Icon aria-hidden />}
      {src && state !== "failed" && (
        <img src={src} alt="" loading="lazy" decoding="async"
          onLoad={() => mark("ok")} onError={() => mark("failed")} />
      )}
    </span>
  );
}
