import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { readApiRateLimit } from "@folio/config/env";
import { RateLimiter, apiError, describeRequest } from "../platform/public.js";
import { assertBrowserCommand, clientAddress, sessionCookie } from "./http.js";
import { Sessions } from "./sessions.js";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** Identity's `authenticate` capability for other contexts. */
@Injectable()
export class RequestAuthentication {
  private readonly perMinute = readApiRateLimit(process.env);

  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  /**
   * Resolves the verified user behind the access cookie, or throws 401 UNAUTHORIZED. Also counts the request against
   * the user's general limit, over all their sessions and workspaces: 429 with Retry-After once it is used up. Without
   * Redis the limit counts in this process, so signed-in work continues.
   *
   * The demo account is refused every change with 403 DEMO_READ_ONLY, here, so that no route can forget it
   * (BR-IDN-012). `reads` marks a request that changes nothing although its method could.
   */
  async authenticate(req: Request, { reads = false } = {}): Promise<{ userId: string }> {
    const { data } = await this.sessions.current(sessionCookie(req, "access"));
    describeRequest({ userId: data.id });
    if (data.demo && !reads && !SAFE.has(req.method)) throw apiError(403, "DEMO_READ_ONLY", "The demo can't be changed. Create an account to try this.");
    await this.limiter.limit(req.res as Response, {
      name: "api-user",
      // Visitors of the demo share an account, not a limit.
      key: data.demo ? `api:demo:${clientAddress(req)}` : `api:user:${data.id}`,
      max: this.perMinute,
      windowSeconds: 60,
      failClosed: false,
    });
    return { userId: data.id };
  }

  /**
   * A stable, non-secret key for the caller's signed-in session (SHA-256 of its family), for binding a flow such as an
   * OAuth authorization to the session that started it. 401 without a valid session.
   */
  async sessionKey(req: Request): Promise<Buffer> {
    const family = await this.sessions.familyOf(sessionCookie(req, "access"));
    return createHash("sha256").update(family).digest();
  }

  /**
   * Requires the configured Origin, a matching CSRF proof and a JSON body without query parameters other than the
   * route's explicitly allowed ones.
   */
  assertBrowserCommand(req: Request, allowedQuery: readonly string[] = [], body: "json" | "multipart" = "json") {
    assertBrowserCommand(req, allowedQuery, body);
  }
}
