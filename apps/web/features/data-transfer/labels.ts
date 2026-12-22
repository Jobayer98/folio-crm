import { ApiFailure, failureMessage } from "../tenancy/public";
import type { ImportEntity } from "./api";

export const entityLabels: Record<ImportEntity, { singular: string; plural: string; title: string; list: string }> = {
  LEAD: { singular: "lead", plural: "leads", title: "Leads", list: "leads" },
  CONTACT: { singular: "contact", plural: "contacts", title: "Contacts", list: "contacts" },
  COMPANY: { singular: "company", plural: "companies", title: "Companies", list: "companies" },
};

export const importEntities: ImportEntity[] = ["LEAD", "CONTACT", "COMPANY"];

export const isImportEntity = (value: string | null): value is ImportEntity =>
  value === "LEAD" || value === "CONTACT" || value === "COMPANY";

/** BR-DAT-001's limits, as the upload step states them. */
export const maxBytes = 5 * 1024 * 1024;

const fileReasons: Record<string, (line: string | undefined) => string> = {
  NOT_UTF8: () => "The file is not UTF-8 text. In your spreadsheet, save it as “CSV UTF-8” and upload it again.",
  TOO_LARGE: () => "The file is larger than 5 MB. Split it into smaller files.",
  TOO_MANY_ROWS: () => "The file has more than 10,000 rows. Split it into smaller files.",
  TOO_MANY_COLUMNS: () => "The file has more than 100 columns. Remove the columns you don’t need.",
  NO_HEADER: () => "The first row must name the columns.",
  NO_ROWS: () => "The file has a header but no rows to import.",
  MALFORMED_ROW: (line) =>
    `Line ${line ?? "?"} can’t be read. Check its quotes and its number of columns, and that no cell is longer than 10,000 characters.`,
};

const codes: Record<string, string> = {
  MAPPING_INCOMPLETE: "Map the required fields before you continue.",
  MAPPING_INVALID: "Check the mapping: a field can take only one column.",
  OWNER_NOT_ALLOWED: "Choose an active member as the default owner.",
  INVALID_TRANSITION: "This import can no longer be changed. Start a new import.",
  VERSION_CONFLICT: "This import changed in another tab. Reload the page to see the latest mapping.",
  NOTHING_TO_IMPORT: "No row is ready to import. Fix the file and upload it again.",
  CELLS_PURGED: "These rows were removed after seven days and can no longer be downloaded.",
  NOT_FOUND: "This import is not available. It may belong to someone else.",
  COLUMN_NOT_ALLOWED: "One of these columns is no longer available. Close the dialog and open it again.",
  EXPORT_TOO_LARGE: "This list has too many rows to export at once. Narrow the filter and try again.",
  INVALID_FILTER: "This filter can’t be exported. Check it and try again.",
  RATE_LIMITED: "You’ve started many exports this hour. Try again later.",
};

/** The sentence an import failure shows, with the file's reason and line when the server gave them. */
export function importFailure(error: unknown) {
  if (error instanceof ApiFailure) {
    if (error.code === "FILE_INVALID") return (fileReasons[error.details.reason ?? ""] ?? (() => "The file can’t be read."))(error.details.line);
    if (codes[error.code]) return codes[error.code] as string;
  }
  return failureMessage(error);
}

/** A file size as people read it. */
export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
