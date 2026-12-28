export type HeirKey = string;
export type Heir = { key: HeirKey; label: string; plural: string; group: "spouse" | "children" | "parents" | "siblings" | "distant"; sex: "m" | "f"; max: number; hint: string; only?: "man" | "woman" };
export type Frac = { n: number; d: number };
export type HeirLine = {
  key: HeirKey; label: string; plural: string; count: number; inherits: boolean; reason: string;
  share: Frac; perPerson: Frac; percent: number; perPersonPercent: number; basis: string; display: string;
};
export type FaraidResult = {
  counts: Record<HeirKey, number>; heirs: HeirLine[]; awl: boolean; radd: boolean; notes: string[]; scholarNotes: string[];
  unallocated: Frac; unallocatedPercent: number; allocatedCheck: Frac; recorded: number;
};
export const HEIRS: readonly Heir[];
export const HEIR_GROUPS: readonly { key: Heir["group"]; label: string }[];
export function heirInfo(key: HeirKey): Heir | null;
export function normaliseCounts(raw?: Record<string, number>, sex?: "m" | "f"): Record<HeirKey, number>;
export function calculateFaraid(raw?: Record<string, number>, opts?: { sex?: "m" | "f" }): FaraidResult;
export function fractionText(f: Frac): string;
export function percentText(p: number): string;
