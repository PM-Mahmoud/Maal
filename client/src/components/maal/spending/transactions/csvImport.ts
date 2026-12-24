import { addTransaction } from "@/lib/transactions.functions";
import { accountKey, addDays, dayOf, parseCsv, previewStatementRows, rowFingerprint, type ImportRow } from "../../../../../../shared/transactions-list.mjs";
import { getReportTransactions } from "../reports/api";
import type { AccountInfo } from "./useTransactionsData";

const MAX_STATEMENT_ROWS = 5000;
// Days checked per request, well under the endpoint's 20,000-row cap.
const CHUNK_DAYS = 366;

/**
 * The statement rows the member doesn't have yet, checked against their saved
 * transactions, so a second upload adds nothing on any device. With an account
 * chosen, another account's identical transactions don't count; ones with no
 * account do. Throws when the check fails, so nothing is imported unchecked.
 */
export async function newStatementRows(rows: ImportRow[], account?: AccountInfo): Promise<{ rows: ImportRow[]; skipped: number }> {
  const days = [...new Set(rows.map((r) => r.occurred_on))].sort();
  const existing: string[] = [];
  let checkedTo = "";
  for (const day of days) {
    if (day <= checkedTo) continue;
    const last = addDays(day, CHUNK_DAYS - 1);
    checkedTo = last < days[days.length - 1] ? last : days[days.length - 1];
    const { transactions, truncated } = await getReportTransactions(day, checkedTo, undefined, true);
    if (truncated) throw new Error("You have too many transactions in these dates to check for duplicates. Split the statement into shorter periods.");
    for (const t of transactions) {
      const key = accountKey(t);
      if (account && key !== account.key && key !== "manual") continue;
      existing.push(rowFingerprint({ occurred_on: dayOf(t) ?? "", description: t.description ?? "", amount: Number(t.amount) }));
    }
  }
  return previewStatementRows(rows, existing);
}

export type ImportOutcome = { ok: boolean; message: string };

export async function readStatementFile(file: File): Promise<string[][]> {
  if (!/\.csv$/i.test(file.name)) {
    throw new Error("Upload a CSV statement exported by your bank.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a CSV up to 5 MB.");
  }
  const rows = parseCsv((await file.text()).trimStart(), { rejectUnclosedQuotes: true });
  if (!rows.length) {
    throw new Error("The CSV is empty.");
  }
  if (rows.length > MAX_STATEMENT_ROWS) {
    throw new Error("Split the statement into CSV files of up to 5,000 rows.");
  }
  return rows;
}

/** Save the previewed rows one by one, linked to the chosen account. */
export async function importStatementRows({ rows, skipped }: { rows: ImportRow[]; skipped: number }, cashAccountId?: string): Promise<ImportOutcome> {
  let inserted = 0;
  for (const row of rows) {
    try {
      await addTransaction({ data: { ...row, category: "other", ...(cashAccountId && { cash_account_id: cashAccountId }) } });
      inserted++;
    } catch {
      // Keep saving subsequent rows. Retry will skip those already saved.
    }
  }

  const failed = rows.length - inserted;
  const skipMessage = skipped ? ` ${skipped} duplicate ${skipped === 1 ? "row was" : "rows were"} skipped.` : "";
  const summary = `Imported ${inserted} ${inserted === 1 ? "transaction" : "transactions"}.${skipMessage}`;
  if (failed) {
    return {
      ok: false,
      message: `${summary} ${failed} ${failed === 1 ? "row couldn’t" : "rows couldn’t"} be saved. Review the file again to retry.`,
    };
  }
  return { ok: true, message: summary };
}
