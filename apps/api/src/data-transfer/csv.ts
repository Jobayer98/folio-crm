import { importLimits, type FileProblem } from "@folio/contracts/data-transfer";

/** A file refused under BR-DAT-001, with the physical line (1 = header) where the problem starts, when there is one. */
export class CsvProblem extends Error {
  constructor(
    readonly reason: FileProblem,
    readonly line?: number,
  ) {
    super(reason);
  }
}

export interface ParsedCsv {
  delimiter: "," | ";" | "\t";
  headers: string[];
  rows: string[][];
}

const delimiters = [",", ";", "\t"] as const;

/**
 * The delimiter the header line uses most among comma, semicolon and tab, counted outside quotes; comma on a tie or
 * when the header has one column.
 */
function detectDelimiter(text: string): ParsedCsv["delimiter"] {
  const counts = new Map<string, number>(delimiters.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && counts.has(c as string)) counts.set(c as string, (counts.get(c as string) ?? 0) + 1);
  }
  let best: ParsedCsv["delimiter"] = ",";
  for (const d of delimiters) if ((counts.get(d) ?? 0) > (counts.get(best) ?? 0)) best = d;
  return best;
}

/**
 * Parses an uploaded CSV under BR-DAT-001: RFC 4180 quoting, CRLF or LF line ends, UTF-8 with an optional byte-order
 * mark, a header row, then at most 10,000 data rows of exactly the header's width. Blank lines are skipped. Stops at
 * the first problem, so a hostile file costs at most one pass over its 5 MiB.
 *
 * @throws CsvProblem for every refused file.
 */
export function parseCsv(bytes: Uint8Array): ParsedCsv {
  if (bytes.byteLength > importLimits.bytes) throw new CsvProblem("TOO_LARGE");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new CsvProblem("NOT_UTF8");
  }
  // A NUL never belongs in text and usually means a UTF-16 or binary file that happens to decode.
  if (text.includes("\u0000")) throw new CsvProblem("NOT_UTF8");
  const delimiter = detectDelimiter(text);
  let headers: string[] | undefined;
  const rows: string[][] = [];
  let line = 1;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const start = line;
    const record: string[] = [];
    let blank = true;
    // One record: fields separated by the delimiter, ended by a line break or the end of the file.
    for (;;) {
      let value = "";
      if (text[i] === '"') {
        blank = false;
        i++;
        for (;;) {
          if (i >= n) throw new CsvProblem("MALFORMED_ROW", start);
          const c = text[i];
          if (c === '"') {
            if (text[i + 1] === '"') {
              value += '"';
              i += 2;
              continue;
            }
            i++;
            break;
          }
          if (c === "\n") line++;
          else if (c === "\r" && text[i + 1] !== "\n") line++;
          value += c;
          i++;
          if (value.length > importLimits.cellCharacters) throw new CsvProblem("MALFORMED_ROW", start);
        }
        const next = text[i];
        if (i < n && next !== delimiter && next !== "\n" && next !== "\r") throw new CsvProblem("MALFORMED_ROW", start);
      } else {
        const from = i;
        while (i < n) {
          const c = text[i];
          if (c === delimiter || c === "\n" || c === "\r") break;
          if (c === '"') throw new CsvProblem("MALFORMED_ROW", start);
          i++;
        }
        value = text.slice(from, i);
        if (value.length > importLimits.cellCharacters) throw new CsvProblem("MALFORMED_ROW", start);
        if (value.length > 0) blank = false;
      }
      record.push(value);
      if (i < n && text[i] === delimiter) {
        blank = false;
        i++;
        continue;
      }
      break;
    }
    // The line break that ends the record.
    if (text[i] === "\r") i++;
    if (text[i] === "\n") i++;
    line++;

    if (blank) continue;
    if (!headers) {
      if (record.length > importLimits.columns) throw new CsvProblem("TOO_MANY_COLUMNS");
      headers = record.map((name) => name.trim());
      if (headers.every((name) => name === "")) throw new CsvProblem("NO_HEADER");
      continue;
    }
    if (record.length !== headers.length) throw new CsvProblem("MALFORMED_ROW", start);
    if (rows.length === importLimits.rows) throw new CsvProblem("TOO_MANY_ROWS");
    rows.push(record);
  }
  if (!headers) throw new CsvProblem("NO_HEADER");
  if (rows.length === 0) throw new CsvProblem("NO_ROWS");
  return { delimiter, headers, rows };
}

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
