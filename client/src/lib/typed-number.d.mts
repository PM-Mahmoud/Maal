export type NumberOptions = { decimals?: number; negative?: boolean; digits?: number };
export function cleanNumber(raw: unknown, options?: NumberOptions): string;
export function numberValue(text: string, options?: { decimals?: number }): string;
export function groupNumber(text: string | number): string;
export function hasOtherCharacters(raw: unknown, options?: { negative?: boolean }): boolean;
