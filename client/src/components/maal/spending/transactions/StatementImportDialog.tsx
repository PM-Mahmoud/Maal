import { SelectField } from "../../form/Field";
import { useRef, useState } from "react";
import { AssetLogo } from "@/components/maal/AssetLogo";
import {
  parseMappedStatement, statementColumns,
  type ImportRow, type StatementColumns,
} from "../../../../../../shared/transactions-list.mjs";
import { signedCents } from "@/components/maal/home/format";
import { importStatementRows, newStatementRows, readStatementFile, type ImportOutcome } from "./csvImport";
import { TxDialog } from "./TxDrawer";
import { longDate } from "./TransactionsTable";
import type { AccountInfo } from "./useTransactionsData";

const FIELD_LABELS = { date: "Date", description: "Description", amount: "Amount", debit: "Debit", credit: "Credit" };
type Field = keyof StatementColumns;
type Statement = { name: string; cells: string[][] };

export function StatementImportDialog({ accounts, onClose, onImport }: {
  accounts: Map<string, AccountInfo>;
  onClose: () => void;
  onImport: (outcome: ImportOutcome) => void;
}) {
  const [statement, setStatement] = useState<Statement>();
  const [columns, setColumns] = useState(statementColumns(undefined, false));
  const [hasHeader, setHasHeader] = useState(false);
  const [split, setSplit] = useState(false);
  const [preview, setPreview] = useState<{ rows: ImportRow[]; skipped: number }>();
  const [accountId, setAccountId] = useState("");
  const accountOptions = [...accounts.values()].filter((account) => account.cashAccountId);
  const chosen = accountOptions.find((account) => account.cashAccountId === accountId);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  async function upload(file: File) {
    setBusy(true);
    setError("");
    try {
      const cells = await readStatementFile(file);
      const suggested = statementColumns(cells[0], true);
      const header = suggested.date >= 0;
      const mapping = header ? suggested : statementColumns(undefined, false);
      setStatement({ name: file.name, cells });
      setHasHeader(header);
      setColumns(mapping);
      setSplit(mapping.amount < 0 && mapping.debit >= 0 && mapping.credit >= 0);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn’t read the CSV.");
    } finally {
      setBusy(false);
    }
  }

  async function showPreview() {
    if (!statement) return;
    setError("");
    const mapped = parseMappedStatement(statement.cells, { hasHeader, columns, split });
    if (mapped.error !== undefined) {
      setError(mapped.error);
      return;
    }
    setBusy(true);
    try {
      setPreview(await newStatementRows(mapped.rows, chosen));
    } catch (err: unknown) {
      setError(`Couldn’t check for transactions you already have. ${err instanceof Error ? err.message : "Please try again."}`);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const result = await importStatementRows(preview, chosen?.cashAccountId);
      onImport(result);
    } finally {
      saving.current = false;
    }
  }

  const fields: Field[] = split ? ["date", "description", "debit", "credit"] : ["date", "description", "amount"];
  const title = preview ? "Preview transactions" : statement ? "Match your columns" : "Import a statement";

  return (
    <TxDialog open onOpenChange={(open) => { if (!open && !saving.current) onClose(); }} title={title}>
      {!statement ? (
        <>
          <p className="tx-dialog-text">Choose a CSV exported by your bank. You’ll review the transactions before adding them.</p>
          <label className="tx-field">
            <span className="tx-field-label">CSV statement</span>
            <input type="file" className="tx-import-file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void upload(file);
            }} />
          </label>
        </>
      ) : preview ? (
        <>
          <p className="tx-dialog-text" role="status">
            {preview.rows.length.toLocaleString("en-AU")} {preview.rows.length === 1 ? "transaction" : "transactions"} to import.
            {chosen && ` They’ll be added to ${chosen.fullName || chosen.label}.`}
            {preview.skipped > 0 && ` ${preview.skipped.toLocaleString("en-AU")} ${preview.skipped === 1 ? "row is" : "rows are"} already in your transactions and will be skipped.`}
          </p>
          {preview.rows.length > 0 && (
            <table className="tx-import-preview">
              <caption className="sr-only">First {Math.min(preview.rows.length, 10)} transactions to import</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Amount</th></tr></thead>
              <tbody>
                {preview.rows.slice(0, 10).map((row, index) => (
                  <tr key={index}>
                    <td>{longDate(row.occurred_on)}</td>
                    <td><span className="tx-import-desc"><AssetLogo kind="merchant" symbol={row.description} size={20} />{row.description}</span></td>
                    <td className="mh-amount">{signedCents(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {preview.rows.length > 10 && <p className="tx-muted tx-small">Showing the first 10 transactions.</p>}
          <button type="button" className="tx-btn-ink" onClick={() => void confirm()} disabled={busy || !preview.rows.length}>
            {busy ? "Importing…" : "Confirm import"}
          </button>
          <button type="button" className="tx-btn-line" onClick={() => setPreview(undefined)} disabled={busy}>Back to column matching</button>
        </>
      ) : (
        <>
          <p className="tx-dialog-text tx-import-filename">{statement.name}</p>
          <label className="tx-import-check">
            <input type="checkbox" checked={hasHeader} onChange={(event) => {
              const checked = event.currentTarget.checked;
              setHasHeader(checked);
              setColumns(statementColumns(statement.cells[0], checked));
              setError("");
            }} />
            The first row contains column names
          </label>
          <SelectField label="Amount format" value={split ? "split" : "signed"} onChange={(v) => { setSplit(v === "split"); setError(""); }}
            options={[{ value: "signed", label: "One amount column" }, { value: "split", label: "Separate debit and credit columns" }]} />
          <div className="tx-import-columns">
            {fields.map((field) => (
              <SelectField key={field} label={`${FIELD_LABELS[field]} column`} value={String(columns[field])}
                onChange={(v) => { setColumns({ ...columns, [field]: Number(v) }); setError(""); }}
                options={[{ value: "-1", label: "Choose a column" }, ...statement.cells[0].map((cell, index) => ({
                  value: String(index), label: `Column ${index + 1}${cell.trim() ? ` · ${cell.trim().slice(0, 60)}` : ""}`,
                }))]} />
            ))}
          </div>
          {accountOptions.length > 0 && (
            <SelectField label="Account (optional)" value={accountId} onChange={(v) => { setAccountId(v); setError(""); }}
              placeholder="No account" options={accountOptions.map((a) => ({ value: String(a.cashAccountId), label: a.fullName || a.label }))} />
          )}
          <button type="button" className="tx-btn-ink" onClick={() => void showPreview()} disabled={busy}>{busy ? "Checking…" : "Preview transactions"}</button>
          <button type="button" className="tx-btn-line" disabled={busy} onClick={() => { setStatement(undefined); setError(""); }}>Choose a different file</button>
        </>
      )}
      {error && <p role="alert" className="tx-field-error">{error}</p>}
    </TxDialog>
  );
}
