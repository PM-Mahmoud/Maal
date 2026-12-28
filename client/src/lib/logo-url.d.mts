export type LogoAssetKind = "stock" | "etf" | "managed_fund" | "crypto" | "other" | "merchant";
export type LogoRequest = { kind: "ticker" | "crypto" | "isin" | "merchant"; q: string; exchange?: "ASX" };
export function logoRequest(assetKind: LogoAssetKind, value: string | null | undefined, exchange?: string | null): LogoRequest | null;
export function logoUrl(req: LogoRequest | null): string | null;
