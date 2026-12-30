export type UsualMonth = {
  months: number;
  cumulative: number[];
  current: Array<number | null>;
  spent: number;
  toDate: number;
  difference: number;
  total: number;
};
export function usualMonth(txns: object[], today?: Date, excluded?: string[], back?: number): UsualMonth | null;
