export type SpendBlock = {
  /** Null for the block that small amounts share. */
  key: string | null;
  keys: string[];
  amount: number;
  pct: number;
  x: number;
  y: number;
  w: number;
  h: number;
};
export function spendMap(rows: Array<{ key: string; amount: number | string }>, opts?: { aspect?: number; minShare?: number }): SpendBlock[];
