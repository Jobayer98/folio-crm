import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { HttpException, Injectable } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import type { Request, Response } from "express";
import { Redis } from "ioredis";
import { readRuntimeEnv } from "@folio/config/env";

export function authError(status: number, code: string, message: string, details?: Record<string, string>) {
  return new HttpException({ error: { code, message, requestId: randomUUID(), details } }, status);
}
export const unavailable = () =>
  authError(503, "UNAVAILABLE", "Service temporarily unavailable. Please try again.");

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

/** Origin and double-submit CSRF proof required on every unsafe browser request (AC-TEN-050, TM-13). */
export function assertBrowserCommand(req: Request) {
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
  if (!req.is("application/json") || Object.keys(req.query).length) {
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

@Injectable()
export class AuthRequests implements OnApplicationShutdown {
  private redis?: Redis;
  async check(req: Request, res: Response, action: "register" | "verify" | "login" | "refresh" | "logout" | "forgot" | "reset") {
    assertBrowserCommand(req);
    if (action === "forgot" || action === "reset") {
      await this.limit(res, `auth:public:${action}:${req.socket.remoteAddress}`, 5, 3600);
      return;
    }
    await this.limit(res, `auth:public:${action}:${req.socket.remoteAddress}`, action === "login" ? 10 : 20);
  }
  async loginAccount(res: Response, email: string) {
    await this.limit(res, `auth:account:${createHash("sha256").update(email).digest("hex")}`, 10);
  }
  async recoveryAccount(res: Response, action: "forgot" | "reset", account: string) {
    const key = createHash("sha256").update(account).digest("hex");
    await this.limit(res, `auth:${action}:account:${key}`, 5, 3600);
  }
  async identity(res: Response, id: string) {
    await this.limit(res, `auth:identity:${id}`, 120, 60);
  }
  private async limit(res: Response, key: string, maximum: number, seconds = 900) {
    if (!this.redis) {
      this.redis = new Redis({
        ...readRuntimeEnv(process.env).redis,
        connectTimeout: 2000,
        commandTimeout: 2500,
        maxRetriesPerRequest: 1,
        retryStrategy: () => 500,
      });
      this.redis.on("error", () => {}); // Command errors are handled below.
    }
    let count: unknown;
    try {
      count = await this.redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
        1,
        key, seconds,
      );
    } catch {
      throw unavailable();
    }
    if (Number(count) > maximum) {
      res.setHeader("Retry-After", String(seconds));
      throw authError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
  }
  onApplicationShutdown() {
    this.redis?.disconnect();
  }
}
