// Display helpers for the Equity pages. Display only: every figure comes from
// the server (lib/equity.js, tested).
import type { CSSProperties } from "react";
import { CATEGORY_PALETTE, pairStyle } from "../../../../../shared/category-colours.mjs";
import type { Frequency, GrantType, TaxTreatment } from "./api";

const whole = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const prices = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const units = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });

export const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const aud = (v: unknown) => whole.format(n(v));
export const audCents = (v: unknown) => cents.format(n(v));
/** Price per share, with up to 4 decimals ("$0.045"). */
export const sharePrice = (v: unknown) => prices.format(n(v));
export const count = (v: unknown) => units.format(n(v));
export const plural = (v: unknown, one: string, many = `${one}s`) => `${count(v)} ${n(v) === 1 ? one : many}`;

/** 'YYYY-MM-DD' → DD/MM/YYYY. */
export function day(iso: string | null | undefined) {
  const m = typeof iso === "string" && iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
}
/** 'YYYY-MM' → "January 2026" / short "Jan 26". */
export function monthLabel(key: string, short = false) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1, 1);
  return short
    ? d.toLocaleDateString("en-AU", { month: "short", year: "2-digit" })
    : d.toLocaleDateString("en-AU", { month: "long", year: "numeric" });
}

export const GRANT_TYPES: { key: GrantType; label: string; tag: string; text: string; palette: keyof typeof CATEGORY_PALETTE }[] = [
  {
    key: "option", label: "Option", tag: "Employee option", palette: "Housing",
    text: "A right to buy company shares later at a set exercise price. Options usually vest over time, and you pay the exercise price when you exercise them.",
  },
  {
    key: "right", label: "Right", tag: "Performance or service right", palette: "Shopping",
    text: "Often called RSUs or zero-price options. Rights convert into shares for little or no cost once they vest or performance hurdles are met.",
  },
  {
    key: "share", label: "Share", tag: "Employee share", palette: "Bills & Utilities",
    text: "Shares you own outright, bought through an employee share plan or given to you (sometimes at a discount). They may still be subject to vesting or a holding lock.",
  },
];
export const grantType = (k: GrantType) => GRANT_TYPES.find((g) => g.key === k) ?? GRANT_TYPES[0];
export const tagStyle = (k: GrantType) => pairStyle(CATEGORY_PALETTE[grantType(k).palette]) as CSSProperties;
export const COST_STYLE = pairStyle(CATEGORY_PALETTE["Housing"]) as CSSProperties;
export const TAX_STYLE = pairStyle(CATEGORY_PALETTE["Bills & Utilities"]) as CSSProperties;

export const TAX_TREATMENTS: { key: TaxTreatment; label: string; text: string }[] = [
  { key: "deferred", label: "Tax-deferred", text: "Taxed later, at the deferred taxing point (often when the units vest or are exercised and can be sold)." },
  { key: "upfront", label: "Taxed upfront", text: "Any discount was taxed in the year you received the grant." },
  { key: "startup", label: "Startup concession", text: "Eligible unlisted startups: generally no tax until you sell, then capital gains tax applies." },
];
export const taxTreatment = (k: TaxTreatment) => TAX_TREATMENTS.find((t) => t.key === k) ?? TAX_TREATMENTS[0];

export const FREQUENCIES: { key: Frequency; label: string }[] = [
  { key: "monthly", label: "Monthly" },
  { key: "quarterly", label: "Quarterly" },
  { key: "yearly", label: "Yearly" },
];
