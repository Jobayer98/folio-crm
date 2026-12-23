import type { RequestHandler } from "express";
import { limitRejections } from "./metrics.js";
import { describeRequest, errorReference } from "./request-context.js";

/** Long enough for the largest body outside uploads over a slow line. */
const DEADLINE_MS = 15_000;
/** A person's or an office's bodies arrive in milliseconds, so this many at once are never all unfinished. */
const UNFINISHED_PER_ADDRESS = 30;

/**
 * Bodies are read into memory before anybody is signed in and before most limits count, so a sender who starts many
 * and never ends them could fill it. Every body gets a deadline (408), and each address may have a few unfinished ones
 * at a time (429). Uploads are left out: they are read as a stream, after the member is known.
 */
export function guardBodies({ deadlineMs = DEADLINE_MS, perAddress = UNFINISHED_PER_ADDRESS } = {}): RequestHandler {
  const unfinished = new Map<string, number>();
  return (req, res, next) => {
    const hasBody = req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;
    const upload = req.path.startsWith("/api/v1/workspaces/") && /^\s*multipart\/form-data\b/i.test(req.headers["content-type"] ?? "");
    if (!hasBody || upload) return next();

    const refuse = (status: number, code: string, message: string) => {
      if (res.headersSent) return void req.destroy();
      describeRequest({ errorCode: code });
      res.setHeader("Connection", "close");
      res.setHeader("Cache-Control", "no-store");
      if (status === 429) res.setHeader("Retry-After", "1");
      res.once("finish", () => req.destroy());
      res.status(status).json({ error: { code, message, requestId: errorReference() } });
    };
    const address = req.ip ?? "unknown";
    const open = unfinished.get(address) ?? 0;
    if (open >= perAddress) {
      limitRejections.inc({ limit: "unfinished-bodies" });
      return refuse(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
    unfinished.set(address, open + 1);
    const timer = setTimeout(() => refuse(408, "REQUEST_TIMEOUT", "The request took too long to arrive."), deadlineMs);
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const left = (unfinished.get(address) ?? 1) - 1;
      if (left > 0) unfinished.set(address, left);
      else unfinished.delete(address);
    };
    // The answer may come before the body was read, for example to a wrong content type.
    for (const event of ["end", "close", "error"]) req.once(event, release);
    res.once("close", release);
    next();
  };
}
