import type { FieldDescriptor } from "@folio/contracts/analytics";
import { csvCell } from "../platform/public.js";

/** What turns stored values into the cells a person reads (BR-DAT-011, BR-DAT-013). */
export interface ExportContext {
  fields: readonly FieldDescriptor[];
  timeZone: string;
  currency: string;
}

/** An instant as ISO 8601 in the workspace's time zone, with its offset, to the second: `2026-12-22T09:30:00+06:00`. */
export function isoInZone(value: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    })
      .formatToParts(value)
      .map((part) => [part.type, part.value]),
  );
  const offset = (parts.timeZoneName ?? "GMT").replace("GMT", "") || "+00:00";
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

/**
 * The header and cell writer for one export. A money column is followed by a Currency column with the workspace's
 * currency, once, after the first money column; amounts stay plain decimals.
 */
export function exportLayout(keys: readonly string[], context: ExportContext) {
  const byKey = new Map(context.fields.map((field) => [field.key, field]));
  const fields = keys.map((key) => {
    const field = byKey.get(key);
    if (!field) throw new Error(`Unknown export field: ${key}`);
    return field;
  });
  const currencyAfter = fields.findIndex((field) => field.type === "money");
  const header = fields.flatMap((field, index) => (index === currencyAfter ? [field.label, "Currency"] : [field.label]));

  const label = (field: FieldDescriptor, value: unknown) => {
    const text = String(value);
    return field.options?.find((option) => option.value === text)?.label ?? text;
  };
  const cell = (field: FieldDescriptor, value: unknown, names: ReadonlyMap<string, string>, references: ReadonlyMap<string, string>): string => {
    if (value === null || value === undefined) return "";
    switch (field.type) {
      case "membership":
        return names.get(String(value)) ?? "";
      case "reference":
        // A record the member may not see exports empty, never its ID.
        return references.get(String(value)) ?? "";
      case "timestamp":
        return isoInZone(value instanceof Date ? value : new Date(String(value)), context.timeZone);
      case "enum":
        return Array.isArray(value) ? value.map((item) => label(field, item)).join("; ") : label(field, value);
      default:
        return String(value);
    }
  };

  return {
    header,
    /** Membership IDs on a page, to look up their names once. */
    memberIds(rows: readonly unknown[][]): string[] {
      const ids = new Set<string>();
      for (const row of rows) {
        fields.forEach((field, index) => {
          if (field.type === "membership" && row[index]) ids.add(String(row[index]));
        });
      }
      return [...ids];
    },
    line(row: readonly unknown[], names: ReadonlyMap<string, string>, references: ReadonlyMap<string, string>): string {
      const cells = fields.flatMap((field, index) => {
        const text = cell(field, row[index], names, references);
        return index === currencyAfter ? [text, row[index] === null || row[index] === undefined ? "" : context.currency] : [text];
      });
      return `${cells.map(csvCell).join(",")}\r\n`;
    },
    headerLine: () => `\uFEFF${header.map(csvCell).join(",")}\r\n`,
  };
}
