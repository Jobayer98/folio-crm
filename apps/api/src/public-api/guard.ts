import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { readPublicApiRateLimit } from "@folio/config/env";
import type { Request, Response } from "express";
import { ApiKeys } from "../integrations/public.js";
import { RateLimiter, apiError, describeRequest, readCapped } from "../platform/public.js";
import type { DelegatedPrincipal } from "../tenancy/public.js";

const MAX_BODY = 256 * 1024;
const principals = new WeakMap<Request, DelegatedPrincipal>();

/** The principal of the request's key, which `ApiKeyGuard` attached. */
export function principalOf(req: Request): DelegatedPrincipal {
  const principal = principals.get(req);
  if (!principal) throw new Error("Public API route without its guard.");
  return principal;
}

/**
 * Every public API request, in order: the address limit, the API key, the key's limit, then the body. The key in the
 * `Authorization` header is the only credential: cookies are not read, none is set, and no CORS header is sent, so a
 * browser page of another site can neither use a session here nor read an answer (BR-INT-015).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly perKey = readPublicApiRateLimit(process.env);

  constructor(
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ApiKeys) private readonly keys: ApiKeys,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const window = { windowSeconds: 60, failClosed: true };
    // Room for two busy keys on one server, while a flood of guesses never reaches the database unbounded.
    await this.limiter.limit(res, { name: "public-api-address", key: "public-api:address", hashed: req.ip ?? "unknown", max: this.perKey * 2, ...window });
    let principal: DelegatedPrincipal;
    try {
      principal = await this.keys.authenticate(req.headers.authorization);
    } catch (error) {
      res.setHeader("WWW-Authenticate", "Bearer");
      throw error;
    }
    describeRequest({ workspaceId: principal.workspaceId });
    await this.limiter.limit(res, { name: "public-api-key", key: `public-api:key:${principal.id}`, max: this.perKey, ...window });
    if (req.method === "POST" || req.method === "PATCH") req.body = await readJson(req, res);
    principals.set(req, principal);
    return true;
  }
}

async function readJson(req: Request, res: Response): Promise<unknown> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    req.resume();
    throw apiError(415, "UNSUPPORTED_MEDIA_TYPE", "Send the body as application/json.");
  }
  const raw = await readCapped(req, res, MAX_BODY);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw apiError(400, "INVALID_INPUT", "Invalid request body.");
  }
}
