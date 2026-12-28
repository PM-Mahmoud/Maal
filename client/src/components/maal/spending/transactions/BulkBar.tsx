import { EyeOff, FolderInput, Tag, Trash2, X } from "lucide-react";

/**
 * The floating bulk-edit bar (HEL-206): shows while one or more transactions
 * are selected. Categorise and Tag open the "Editing N transactions" drawer on
 * that editor; Exclude hides the rows from spending straight away (with Undo
 * in the page toast). Delete works on transactions the member added or
 * imported (`deletable` of them); bank transactions can only be excluded.
 */
export function BulkBar({ count, deletable, busy, onCategorise, onTag, onExclude, onDelete, onClear }: {
  count: number;
  deletable: number;
  busy?: boolean;
  onCategorise: () => void;
  onTag: () => void;
  onExclude: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="tx-bulkbar" role="toolbar" aria-label={`Bulk actions for ${count} selected transaction${count === 1 ? "" : "s"}`}>
      <span className="tx-bulk-count" aria-live="polite">{count.toLocaleString("en-AU")} selected</span>
      <span className="tx-bulk-sep" aria-hidden />
      <button type="button" className="tx-bulk-btn" onClick={onCategorise} disabled={busy}>
        <FolderInput aria-hidden /><span>Categorise</span>
      </button>
      <button type="button" className="tx-bulk-btn" onClick={onTag} disabled={busy}>
        <Tag aria-hidden /><span>Tag</span>
      </button>
      <button type="button" className="tx-bulk-btn" onClick={onExclude} disabled={busy}>
        <EyeOff aria-hidden /><span>{busy ? "Excluding…" : "Exclude"}</span>
      </button>
      {deletable > 0 ? (
        <button type="button" className="tx-bulk-btn" onClick={onDelete} disabled={busy}>
          <Trash2 aria-hidden /><span>Delete</span>
        </button>
      ) : (
        <>
          <span className="tx-bulk-tip" title="Bank transactions can’t be deleted. Exclude them to leave them out of your spending.">
            <button type="button" className="tx-bulk-btn" disabled aria-describedby="tx-bulk-delete-why">
              <Trash2 aria-hidden /><span>Delete</span>
            </button>
          </span>
          <span id="tx-bulk-delete-why" className="sr-only">Bank transactions can’t be deleted. Exclude them to leave them out of your spending.</span>
        </>
      )}
      <button type="button" className="tx-bulk-close" onClick={onClear} aria-label="Clear selection (Esc)">
        <X aria-hidden />
      </button>
    </div>
  );
}
