// CSV helpers for report exports (RFC 4180, CRLF, spreadsheet-formula safe).

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** One CSV cell: neutralise formula triggers, then quote if needed. */
export function csvCell(value: string): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v) && !PLAIN_NUMBER.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
