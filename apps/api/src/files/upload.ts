import { PassThrough, type Readable } from "node:stream";
import busboy from "busboy";
import type { Request } from "express";
import { apiError } from "../platform/public.js";

// Room for the multipart boundaries and part headers around the file itself.
const ENVELOPE = 64 * 1024;

const invalid = (details: Record<string, string>) => apiError(400, "INVALID_INPUT", "Check the details and try again.", details);
const notAForm = () => invalid({ body: "Send the file as multipart/form-data." });

/** The least the file in this request can have, from the request's own length; undefined when it does not say. */
export function expectedBytes(req: Request): number | undefined {
  const declared = Number(req.get("content-length") ?? "NaN");
  return Number.isSafeInteger(declared) ? Math.max(0, declared - ENVELOPE) : undefined;
}

type Outcome<T> = { stored: T } | { error: unknown };

/**
 * Hands the one `file` part of a multipart body to `store` as it arrives, so that no more than a chunk is in memory.
 * Answers what `store` made of it once the whole body proved right; otherwise `discard` gets it and this throws. After a
 * refusal the rest of the body is read and dropped, so that the sender gets the answer and not a broken connection.
 *
 * @throws 400 `INVALID_INPUT` for a body that is not such a form, and whatever `store` throws.
 */
export async function receiveFile<T>(req: Request, maxBytes: number, store: (name: string, body: Readable) => Promise<T>, discard: (stored: T) => Promise<void>): Promise<T> {
  if (!req.is("multipart/form-data")) throw notAForm();
  let parser: busboy.Busboy;
  try {
    // One byte more than allowed, so that the store sees a file that is too large instead of one cut to size.
    parser = busboy({ headers: req.headers, defParamCharset: "utf8", limits: { files: 1, fields: 0, parts: 2, fieldNameSize: 32, fileSize: maxBytes + 1, headerPairs: 20 } });
  } catch {
    throw notAForm();
  }
  let storing: Promise<Outcome<T>> | undefined;
  let problem: Error | undefined;
  await new Promise<void>((settled) => {
    const body = new PassThrough();
    parser.on("file", (part, stream, info) => {
      if (part !== "file") {
        problem ??= invalid({ body: "Send the file in a part named file." });
        stream.on("error", () => {}).resume();
        return;
      }
      stream.on("error", (error) => body.destroy(error));
      stream.pipe(body);
      storing = store(info.filename ?? "", body).then(
        (stored) => ({ stored }),
        (error: unknown) => {
          stream.unpipe(body);
          stream.resume();
          body.destroy();
          // Answered now, while the rest of the body is still being dropped.
          settled();
          return { error };
        },
      );
    });
    parser.on("field", () => (problem ??= invalid({ body: "Send one file and nothing else." })));
    for (const limit of ["partsLimit", "filesLimit", "fieldsLimit"] as const) parser.on(limit, () => (problem ??= invalid({ body: "Send one file and nothing else." })));
    parser.on("error", (error: Error) => {
      problem ??= invalid({ body: "The upload could not be read. Try again." });
      body.destroy(error);
      req.unpipe(parser);
      req.resume();
      settled();
    });
    parser.on("close", () => settled());
    // The sender went away: end the parser too, so that a half-stored file is given up.
    req.on("close", () => {
      if (!req.complete) parser.destroy(new Error("The upload was cut off."));
    });
    body.on("error", () => {});
    req.pipe(parser);
  });
  const outcome = await storing;
  if (problem) {
    if (outcome && "stored" in outcome) await discard(outcome.stored);
    throw problem;
  }
  if (!outcome) throw invalid({ file: "Choose a file." });
  if ("error" in outcome) throw outcome.error;
  return outcome.stored;
}
