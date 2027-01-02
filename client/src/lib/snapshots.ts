// lib/snapshots.ts
// One day of net worth, as Home reads it (shared/net-worth-history.mjs).

export type Snapshot = {
  date: string;
  netWorth: number;
  assets: number;
  investments: number;
  debts: number;
};
