import busboy from "busboy";
import { importEntityInput, importLimits, type ImportEntity } from "@folio/contracts/data-transfer";
import type { Request } from "express";
import { apiError } from "../platform/public.js";

export interface Upload {
  entity: ImportEntity;
  fileName: string;
  /** Null when the file passed 5 MiB: its bytes were read and dropped, never kept. */
  bytes: Uint8Array | null;
}

// Room for the multipart boundaries, part headers and the `entity` field around the file itself.
const ENVELOPE = 64 * 1024;

const invalid = (details: Record<string, string>) => apiError(400, "INVALID_INPUT", "Check the details and try again.", details);

/** Keeps a display name only: no path, no control characters, at most 255 characters. */
function displayName(raw: string) {
  const base = raw.split(/[\\/]/).pop() ?? "";
  return Array.from(base.replace(/\p{Cc}/gu, "").trim()).slice(0, 255).join("");
}

/**
 * Reads `createImport`'s multipart body (an `entity` field and one `file` part) into memory with hard limits: one
 * file of at most 5 MiB (BR-DAT-001), two parts, small fields. Nothing is written to disk.
 *
 * @throws 400 `INVALID_INPUT` for a body that is not such a form.
 */
export function readUpload(req: Request): Promise<Upload> {
  if (!req.is("multipart/form-data")) return Promise.reject(invalid({ body: "Send the file as multipart/form-data." }));
  const declared = Number(req.get("content-length") ?? "NaN");
  return new Promise<Upload>((resolve, reject) => {
    let entity: string | undefined;
    let fileName: string | undefined;
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = Number.isFinite(declared) && declared > importLimits.bytes + ENVELOPE;
    let problem: Error | undefined;
    let parser: busboy.Busboy;
    try {
      parser = busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: { files: 1, fields: 1, parts: 3, fieldSize: 64, fieldNameSize: 32, fileSize: importLimits.bytes, headerPairs: 20 },
      });
    } catch {
      reject(invalid({ body: "Send the file as multipart/form-data." }));
      return;
    }
    parser.on("field", (name, value) => {
      if (name === "entity" && entity === undefined) entity = value;
      else problem ??= invalid({ [name]: "Unexpected field." });
    });
    parser.on("file", (name, stream, info) => {
      if (name !== "file" || fileName !== undefined) {
        problem ??= invalid({ [name]: "Unexpected file." });
        stream.resume();
        return;
      }
      fileName = displayName(info.filename ?? "");
      stream.on("data", (chunk: Buffer) => {
        if (tooLarge) return;
        size += chunk.length;
        chunks.push(chunk);
      });
      stream.on("limit", () => {
        tooLarge = true;
        chunks.length = 0;
      });
    });
    parser.on("partsLimit", () => (problem ??= invalid({ body: "Send only the entity and one file." })));
    parser.on("filesLimit", () => (problem ??= invalid({ file: "Send one file." })));
    parser.on("fieldsLimit", () => (problem ??= invalid({ body: "Send only the entity and one file." })));
    parser.on("error", () => reject(invalid({ body: "The upload could not be read. Try again." })));
    parser.on("close", () => {
      if (problem) return reject(problem);
      const chosen = importEntityInput.safeParse(entity);
      if (!chosen.success) return reject(invalid({ entity: "Choose companies, contacts or leads." }));
      if (fileName === undefined) return reject(invalid({ file: "Choose a CSV file." }));
      if (fileName === "") return reject(invalid({ file: "The file needs a name." }));
      resolve({ entity: chosen.data, fileName, bytes: tooLarge ? null : new Uint8Array(Buffer.concat(chunks, size)) });
    });
    req.pipe(parser);
  });
}
