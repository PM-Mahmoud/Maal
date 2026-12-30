type Trial = { active: boolean; endsAt: string | null; daysLeft: number } | null | undefined;
export type JoinOfferSeen = { endsAt: string | null; stage: number };
export function joinOfferStage(daysLeft: number): 1 | 3 | null;
export function joinOfferDue(trial: Trial, seen: JoinOfferSeen | null): boolean;
export function yearlySaving(prices: { monthCents: number; yearCents: number }): string;
export function savedLine(saved?: { netWorth?: number | null; goals?: number | null; hidden?: boolean }): string;
