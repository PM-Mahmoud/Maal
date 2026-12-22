export type ProfileSection = "dependants" | "income_tax" | "cash_spending" | "super_savings" | "debt_credit" | "insurance" | "estate" | "risk";
export type KnownFigure = { value: number | boolean; from: "accounts" | "transactions" | "budget" | "will"; editable?: boolean };
export type Draft = Record<string, string | boolean | null>;
export type FieldContext = { known: Record<string, KnownFigure | undefined>; partner: string | null; selfEmployed: boolean; sgPercent: number };
export type ProfileField = {
  key: string;
  kind: "money" | "percent" | "yesno" | "select" | "text" | "date" | "count" | "ages";
  label: string;
  knownLabel?: string;
  hint?: (d: Draft, c: FieldContext) => string;
  known?: boolean;
  parents?: string[];
  group?: string;
  optional?: boolean;
};
export const FIELDS: Record<ProfileSection, ProfileField[]>;
export function visibleFields(section: ProfileSection, draft: Draft, ctx: FieldContext): ProfileField[];
export function askedFields(section: ProfileSection, draft: Draft, ctx: FieldContext, open: string[]): ProfileField[];
export function bodyFor(section: ProfileSection, draft: Draft, ctx: FieldContext, shown: ProfileField[]): Record<string, unknown>;
