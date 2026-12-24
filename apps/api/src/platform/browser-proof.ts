import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { apiError } from "./errors.js";

const token = /^[A-Za-z0-9_-]{43}$/;

/** The one well-formed value of a cookie that holds a 43-character secret; none when it is sent twice. */
export function secretCookie(req: Request, name: string): string | undefined {
  const prefix = `${name}=`;
  const values = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(prefix));
  const value = values.length === 1 ? values[0]?.slice(prefix.length) : undefined;
  return value && token.test(value) ? value : undefined;
}

/**
 * Proof that a command comes from one web app's own pages: its Origin, and a token sent both as a cookie and as a header.
 * Each web app has an instance with its own address and cookie, so a proof for one is worth nothing for another.
 */
export class BrowserProof {
  /** `origin` is read for each request; on https the cookie is Secure and has the `__Host-` prefix. */
  constructor(
    private readonly origin: () => string,
    private readonly cookie: string,
  ) {}

  private get secure() {
    return this.origin().startsWith("https:");
  }
  private get name() {
    return `${this.secure ? "__Host-" : ""}${this.cookie}`;
  }

  issue(req: Request, res: Response): string {
    const value = secretCookie(req, this.name) ?? randomBytes(32).toString("base64url");
    res.cookie(this.name, value, { httpOnly: true, secure: this.secure, sameSite: "strict", path: "/" });
    return value;
  }

  /**
   * Origin and double-submit CSRF proof required on every unsafe browser request. Commands take no query parameters,
   * except the names a route explicitly allows (`allowedQuery`, for example `expectedVersion` on an archive); the route
   * then validates them itself. The Origin and CSRF checks never change.
   */
  assert(req: Request, allowedQuery: readonly string[] = [], body: "json" | "multipart" = "json") {
    const cookie = secretCookie(req, this.name);
    const header = req.get("x-csrf-token");
    if (req.get("origin") !== this.origin() || !cookie || !header || !token.test(header) || !timingSafeEqual(Buffer.from(cookie), Buffer.from(header))) {
      throw apiError(403, "FORBIDDEN", "Refresh the page and try again.");
    }
    // A body must be JSON; a command without a body (DELETE, resend) has no Content-Type, and `req.is` is then null.
    // An upload route reads its multipart body itself and refuses any other, after authentication like any body error.
    const unexpected = Object.keys(req.query).some((name) => !allowedQuery.includes(name));
    const wrongBody = body === "json" && req.is("application/json") === false;
    if (wrongBody || unexpected) {
      throw apiError(400, "INVALID_INPUT", "Send a JSON body without query parameters.");
    }
  }
}
