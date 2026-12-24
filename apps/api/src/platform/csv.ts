const FORMULA = /^[=+\-@\t\r]/;

/**
 * One CSV cell as spreadsheets read it safely (BR-DAT-013): a leading `=`, `+`, `-`, `@`, tab or carriage return gets
 * a single quote so it is never run as a formula; quoted per RFC 4180 when it holds a comma, quote or line break.
 */
export function csvCell(value: string): string {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A whole CSV file: UTF-8 with a byte-order mark, comma-delimited, CRLF line ends (BR-DAT-013). */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string>>): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
