// HEL-320: which /api/v1/logos request a screen makes for a holding, a Market
// watch symbol, a coin or a merchant. Logos come from HelloMaal's own server
// (routes/logos.js), which fetches and caches them from Logo.dev; the browser
// never calls a logo provider directly. Pure: tested in test/logo-url.test.js.

import { merchantKey } from "../../../shared/merchant-logos.mjs";

const TICKER = /^(?:ASX:)?[A-Z0-9]{1,6}(?:\.[A-Z]{1,3})?$/;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

/**
 * { kind, q, exchange? } for the logos endpoint, or null when no logo can
 * exist (no symbol, a fund code that is not an ISIN, an implausible ticker).
 *   assetKind: 'stock' | 'etf' | 'managed_fund' | 'crypto' | 'other' | 'merchant'
 *   value:     ticker ('VAS.AX', 'ASX:CBA', 'AAPL'), coin ('BTC', 'BTC-AUD'),
 *              ISIN, or a transaction's description (only the known merchant in it is sent)
 *   exchange:  'ASX' when a bare ticker is an ASX listing
 */
export function logoRequest(assetKind, value, exchange) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (assetKind === "merchant") {
    const key = merchantKey(raw);
    return key ? { kind: "merchant", q: key } : null;
  }
  const v = raw.toUpperCase();
  if (assetKind === "crypto") {
    const coin = v.replace(/[-/](AUD|USD|USDT|USDC)$/, "");
    return /^[A-Z0-9]{2,10}$/.test(coin) ? { kind: "crypto", q: coin } : null;
  }
  if (ISIN.test(v)) return { kind: "isin", q: v };
  if (assetKind === "managed_fund") return null; // APIR codes have no logo lookup
  if (!TICKER.test(v)) return null;
  const asx = String(exchange || "").trim().toUpperCase() === "ASX" && !v.includes(".") && !v.startsWith("ASX:");
  return asx ? { kind: "ticker", q: v, exchange: "ASX" } : { kind: "ticker", q: v };
}

/** Same-origin URL for a logoRequest(), or null. */
export function logoUrl(req) {
  if (!req) return null;
  const p = new URLSearchParams({ kind: req.kind, q: req.q });
  if (req.exchange) p.set("exchange", req.exchange);
  return `/api/v1/logos?${p.toString()}`;
}
