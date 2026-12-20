export type CancelGuideEntryData = {
  id: string;
  name: string;
  match: string[];
  domains?: string[];
  url: string;
  steps: string[];
  note?: string | null;
  reviewed: string | null;
};
export function normaliseMerchant(s: unknown): string;
export function findCancelGuide<T extends { match: string[]; reviewed: string | null }>(merchant: unknown, entries: readonly T[] | null | undefined): T | null;
export function validateCancelGuide(entries: unknown): string[];
