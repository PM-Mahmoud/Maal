/** One category on one day, or in one month: cents added up, not a transaction. */
export type TotalRow = { post_date: string; amount: number; category_group?: string; category?: string; relationship_type?: string };
export function totalRows(answer: { from: string; totals: Array<[string | null, string | null, 0 | 1, string, string]> }): TotalRow[];
