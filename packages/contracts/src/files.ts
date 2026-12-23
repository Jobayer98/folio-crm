import { z } from "zod";

/** The records a member attaches files to, as the paths spell them, and what they are called in the data. */
export const fileParentPaths = { leads: "LEAD", contacts: "CONTACT", companies: "COMPANY", deals: "DEAL" } as const;
export type FileParentPath = keyof typeof fileParentPaths;

export const fileScanStatuses = ["PENDING", "CLEAN", "INFECTED", "FAILED"] as const;
export type FileScanStatus = (typeof fileScanStatuses)[number];

/** What may be attached (BR-FIL-002): the endings a name may have, and the type the content must then be. */
export const fileTypes = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  txt: "text/plain",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;
export type FileExtension = keyof typeof fileTypes;
export type FileType = (typeof fileTypes)[FileExtension];

export const maxFileName = 200;
export const maxFilesPerRecord = 100;

/** The name's ending when it is one that may be attached, in lower case. */
export function fileExtension(name: string): FileExtension | null {
  const ending = /.\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  return Object.hasOwn(fileTypes, ending) ? (ending as FileExtension) : null;
}

/**
 * The name a file is kept under (BR-FIL-003): what follows the last path separator, without control characters and
 * without the marks that reverse text, which can make an ending look like another.
 */
export const cleanFileName = (raw: string) =>
  (raw.split(/[\\/]/).pop() ?? "")
    .replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .normalize("NFC");

export const fileParentPath = z.enum(Object.keys(fileParentPaths) as [FileParentPath, ...FileParentPath[]], "Choose leads, contacts, companies or deals.");

export const listFilesQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z
    .string()
    .regex(/^([1-9][0-9]?|100)$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .optional(),
});
export type ListFilesQuery = z.infer<typeof listFilesQuery>;

const version = z.number().int().min(1).max(2147483647);

export const renameFileInput = z.strictObject({
  expectedVersion: version,
  name: z
    .string("Enter a name.")
    .max(1000, `Use at most ${maxFileName} characters.`)
    .transform(cleanFileName)
    .refine((name) => name.length > 0, "Enter a name.")
    .refine((name) => Array.from(name).length <= maxFileName, `Use at most ${maxFileName} characters.`),
});
export type RenameFileInput = z.infer<typeof renameFileInput>;

export const deleteFileQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Send the version you saw.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Send the version you saw."),
});
