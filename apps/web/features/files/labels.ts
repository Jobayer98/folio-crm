import { fileExtension, fileTypes, maxFilesPerRecord } from "@folio/contracts/files";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { StoredFile } from "./api";

const KB = 1024;
const amount = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** A size as people read it, such as "1.8 MB". */
export function fileSize(bytes: number): string {
  if (bytes < KB) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  // Just under a megabyte rounds to "1 MB", not to "1,024 KB".
  if (Math.round(bytes / KB) < KB) return `${Math.round(bytes / KB)} KB`;
  if (bytes < KB ** 3 - KB ** 2 / 20) return `${amount.format(bytes / KB ** 2)} MB`;
  return `${amount.format(bytes / KB ** 3)} GB`;
}

const kinds: Record<string, string> = {
  pdf: "PDF", png: "PNG image", jpg: "JPEG image", jpeg: "JPEG image", gif: "GIF image", webp: "WebP image", txt: "Text", csv: "CSV", docx: "Word", xlsx: "Excel", pptx: "PowerPoint",
};
export const fileKind = (name: string) => kinds[fileExtension(name) ?? ""] ?? "File";

/** What the file picker offers. */
export const accepted = Object.keys(fileTypes)
  .map((ending) => `.${ending}`)
  .join(",");
export const typeProblem = "Use a PDF, an image (PNG, JPEG, GIF, WebP), a text or CSV file, or a Word, Excel or PowerPoint file.";

export const fileStatus: Record<StoredFile["scanStatus"], { label: string; tone: "info" | "success" | "danger" | "warning" }> = {
  PENDING: { label: "Checking…", tone: "info" },
  CLEAN: { label: "Ready", tone: "success" },
  INFECTED: { label: "Blocked: malware found", tone: "danger" },
  FAILED: { label: "Check failed", tone: "warning" },
};

const messages: Record<string, string> = {
  QUOTA_EXCEEDED: "The workspace's file storage is full. Delete files you no longer need, then try again.",
  PLAN_LIMIT: "Your plan has no room for this file. Delete files you no longer need, or choose a larger plan.",
  FILE_LIMIT: `This record has ${maxFilesPerRecord} files, the most it can have. Delete one you no longer need, then try again.`,
  FILES_UNAVAILABLE: "Files can't be attached on this server.",
  PAYLOAD_TOO_LARGE: "The file is too large.",
  RECORD_ARCHIVED: "This record is archived. Restore it to change its files.",
  FILE_NOT_CLEAN: "This file was blocked. You can only delete it.",
  SCAN_NOT_FAILED: "This file is already being checked again. Its latest status is shown.",
  VERSION_CONFLICT: "Someone else changed this file, so nothing was saved. Close this window to see the latest version.",
  NOT_FOUND: "This file is no longer available.",
};
/** Sending the same file again would be refused again. */
const final = new Set(["FILE_TYPE_NOT_ALLOWED", "PAYLOAD_TOO_LARGE", "INVALID_INPUT", "FILES_UNAVAILABLE", "FORBIDDEN"]);

/** A failed command in words, with its reference, and whether trying again can help. */
export function fileFailure(error: unknown) {
  const code = error instanceof ApiFailure ? error.code : "";
  return {
    // What is wrong with the content only the server knows; it says so in plain words.
    message: (error instanceof ApiFailure && !messages[code] ? error.details.file : undefined) ?? messages[code] ?? failureMessage(error),
    requestId: failureReference(error),
    retryable: !final.has(code),
    tone: error instanceof ApiFailure && error.status < 500 ? ("warning" as const) : ("danger" as const),
  };
}
