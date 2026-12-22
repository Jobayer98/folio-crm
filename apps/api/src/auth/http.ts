import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { RateLimiter, errorReference } from "../platform/public.js";

export function authError(status: number, code: string, message: string, details?: Record<string, string>, cause?: unknown) {
  return new HttpException({ error: { code, message, requestId: errorReference(), details } }, status, cause === undefined ? {} : { cause });
}
/** `cause` is for logs only; it never reaches the response. */
export const unavailable = (cause?: unknown) =>
  authError(503, "UNAVAILABLE", "Service temporarily unavailable. Please try again.", undefined, cause);

export function webOrigin() {
  const origin = new URL(process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000");
  if (
    origin.href !== `${origin.origin}/` ||
    !(
      origin.protocol === "https:" ||
      (process.env.NODE_ENV !== "production" &&
        origin.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(origin.hostname))
    )
  ) {
    throw unavailable();
  }
  return origin.origin;
}

const csrfName = () => (webOrigin().startsWith("https:") ? "__Host-folio_csrf" : "folio_csrf");
function csrfCookie(req: Request) {
  const name = `${csrfName()}=`;
  const values = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name));
  const token = values.length === 1 ? values[0]?.slice(name.length) : undefined;
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}
export function issueCsrf(req: Request, res: Response) {
  const token = csrfCookie(req) ?? randomBytes(32).toString("base64url");
  res.cookie(csrfName(), token, {
    httpOnly: true,
    secure: webOrigin().startsWith("https:"),
    sameSite: "strict",
    path: "/",
  });
  return token;
}

/**
 * Origin and double-submit CSRF proof required on every unsafe browser request. Commands take no query parameters,
 * except the names a route explicitly allows (`allowedQuery`, for example `expectedVersion` on an archive); the route
 * then validates them itself. The Origin and CSRF checks never change.
 */
export function assertBrowserCommand(req: Request, allowedQuery: readonly string[] = [], body: "json" | "multipart" = "json") {
  const cookie = csrfCookie(req);
  const header = req.get("x-csrf-token");
  if (
    req.get("origin") !== webOrigin() ||
    !cookie ||
    !header ||
    !/^[A-Za-z0-9_-]{43}$/.test(header) ||
    !timingSafeEqual(Buffer.from(cookie), Buffer.from(header))
  ) {
    throw authError(403, "FORBIDDEN", "Refresh the page and try again.");
  }
  // A body must be JSON; a command without a body (DELETE, resend) has no Content-Type, and `req.is` is then null.
  // An upload route reads its multipart body itself and refuses any other, after authentication like any body error.
  const unexpected = Object.keys(req.query).some((name) => !allowedQuery.includes(name));
  const wrongBody = body === "json" && req.is("application/json") === false;
  if (wrongBody || unexpected) {
    throw authError(400, "INVALID_INPUT", "Send a JSON body without query parameters.");
  }
}

export type CookieKind = "access" | "refresh";
export function cookieOptions() {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: true,
    secure: webOrigin().startsWith("https:"),
  };
}
export function cookieName(kind: CookieKind) {
  return `${cookieOptions().secure ? "__Host-" : ""}folio_${kind}`;
}
export function sessionCookie(req: Request, kind: CookieKind) {
  const prefix = `${cookieName(kind)}=`;
  const values = (req.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(prefix));
  const value = values.length === 1 ? values[0]?.slice(prefix.length) : undefined;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

/** The client address: the socket peer, or the forwarded client when the peer is a trusted proxy (`trust proxy`). */
function clientAddress(req: Request) {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

@Injectable()
export class AuthRequests {
  constructor(@Inject(RateLimiter) private readonly limiter: RateLimiter) {}
  async check(req: Request, res: Response, action: "register" | "verify" | "login" | "refresh" | "logout" | "forgot" | "reset") {
    assertBrowserCommand(req);
    if (action === "forgot" || action === "reset") {
      await this.limit(res, `${action}-address`, `auth:public:${action}:${clientAddress(req)}`, 5, 3600);
      return;
    }
    await this.limit(res, `${action}-address`, `auth:public:${action}:${clientAddress(req)}`, action === "login" ? 10 : 20);
  }
  async loginAccount(res: Response, email: string) {
    await this.limit(res, "login-account", `auth:account:${createHash("sha256").update(email).digest("hex")}`, 10);
  }
  async recoveryAccount(res: Response, action: "forgot" | "reset", account: string) {
    const key = createHash("sha256").update(account).digest("hex");
    await this.limit(res, `${action}-account`, `auth:${action}:account:${key}`, 5, 3600);
  }
  async identity(res: Response, id: string) {
    await this.limit(res, "identity", `auth:identity:${id}`, 120, 60);
  }
  /** Identity limits on the shared limiter: fail closed; Retry-After is the remaining window. */
  private async limit(res: Response, name: string, key: string, max: number, windowSeconds = 900) {
    await this.limiter.limit(res, { name, key, max, windowSeconds, failClosed: true });
  }
}
