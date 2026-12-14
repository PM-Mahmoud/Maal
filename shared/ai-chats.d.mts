export type ChatLike = { id: string; title: string; is_favourite: boolean; updated_at: string };
export type ChatGroupKey = "favourites" | "today" | "yesterday" | "week" | "month" | "older";
export const GROUP_LABELS: Record<ChatGroupKey, string>;
export function sydneyDay(date: Date | string | number): string;
export function groupThreads<T extends ChatLike>(threads: T[], now?: Date): { key: ChatGroupKey; label: string; threads: T[] }[];
export function nextReset(now?: Date): { iso: string; label: string };
export function financialYearLabel(now?: Date): string;
export function splitMoney(text: string): { text: string; money: boolean }[];
export function insightTitle(label: string): string;
