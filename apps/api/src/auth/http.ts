import { createHash } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { BrowserProof, RateLimiter, errorReference, secretCookie } from "../platform/public.js";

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

const proof = new BrowserProof(webOrigin, "folio_csrf");
export const issueCsrf = (req: Request, res: Response) => proof.issue(req, res);
/** The CRM's proof for a command, see `BrowserProof.assert`. */
export const assertBrowserCommand = (req: Request, allowedQuery: readonly string[] = [], body: "json" | "multipart" = "json") =>
  proof.assert(req, allowedQuery, body);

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
export const sessionCookie = (req: Request, kind: CookieKind) => secretCookie(req, cookieName(kind));

/** The client address: the socket peer, or the forwarded client when the peer is a trusted proxy (`trust proxy`). */
export function clientAddress(req: Request) {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

@Injectable()
export class AuthRequests {
  constructor(@Inject(RateLimiter) private readonly limiter: RateLimiter) {}
  async check(req: Request, res: Response, action: "register" | "verify" | "login" | "refresh" | "logout" | "forgot" | "reset" | "demo") {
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
  /** Commands about the caller's own second step, which a stolen session must not be able to guess its way through. */
  async mfaAccount(res: Response, userId: string) {
    await this.limit(res, "mfa-account", `auth:mfa:account:${userId}`, 10);
  }
  async recoveryAccount(res: Response, action: "forgot" | "reset", account: string) {
    const key = createHash("sha256").update(account).digest("hex");
    await this.limit(res, `${action}-account`, `auth:${action}:account:${key}`, 5, 3600);
  }
  /** `who` is the account, or the address where many people share one. */
  async identity(res: Response, who: string) {
    await this.limit(res, "identity", `auth:identity:${who}`, 120, 60);
  }
  /** Identity limits on the shared limiter: fail closed; Retry-After is the remaining window. */
  private async limit(res: Response, name: string, key: string, max: number, windowSeconds = 900) {
    await this.limiter.limit(res, { name, key, max, windowSeconds, failClosed: true });
  }
}
