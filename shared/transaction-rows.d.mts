export type ListedRow = {
  id: string; description: string; amount: string; post_date: string; status: string | null; account_reference: string | null; own_entry: boolean;
  category_group?: string; category?: string; category_source: string | null; category_confidence?: number;
  relationship_type?: string; relationship_confidence?: string; account_excluded?: boolean;
  hidden: boolean; reviewed: boolean; merchant?: string;
  tags: Array<{ id: string; name: string; color: string }>; splits: Array<Record<string, unknown>>;
};
export function readRows(answer: Record<string, unknown>): { rows: ListedRow[]; truncated: boolean; firstDay: string | null };
