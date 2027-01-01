import { createHash } from "node:crypto";
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { ModuleKey } from "@folio/database/schema/platform";
import type { Request, Response } from "express";
import { Database, type Transaction } from "./database.js";
import { Entitlements } from "./entitlements.js";
import { apiError } from "./errors.js";
import { Participants, defineKind } from "./participants.js";
import { RateLimiter } from "./rate-limit.js";

/** The largest body any public endpoint may accept (B6). */
export const MAX_PUBLIC_BODY = 1024 * 1024;

export interface PublicEndpointOptions {
  /** `<context>.<what>`; also the name its target lookup registers under. */
  name: string;
  /** Zero for a read: no body and no content type are expected. */
  maxBodyBytes: number;
  /** The module that answers here: while the target's workspace can't use it, the target does not exist. */
  module?: ModuleKey;
  contentTypes: readonly string[];
  /** Per minute, by client address and by target. */
  perAddress?: number;
  perTarget?: number;
  /**
   * How the route names its target: a `:publicId` (default); a `:token` of 256 bits, where having the address is what
   * lets a visitor in; two readable names, `:workspaceSlug` and `:pageSlug`; or a `:provider` code for a provider that
   * sends every customer's events to one address. A provider target has no workspace; the owner resolves it later.
   */
  target?: "public-id" | "token" | "slugs" | "provider";
  /**
   * What a visitor learns of a target that takes nothing in now, being inactive or its workspace closed: by default
   * that there is none; with `tell` the handler gets the target with `active: false` and says so itself.
   */
  whenClosed?: "hide" | "tell";
}

/** A target found by its public ID, read under the owner's context-keyed policy. */
export interface PublicTarget {
  id: string;
  workspaceId: string | null;
  active: boolean;
}

/** The owner module's half of a public endpoint: find the target, then verify the request against it. */
export interface PublicTargetHandler<T extends PublicTarget = PublicTarget> {
  /** The endpoint's name. */
  name: string;
  /** Runs in a transaction whose only context is `app.public_target_hash`. */
  lookup(tx: Transaction, publicIdHash: string): Promise<T | null>;
  /** For `target: "provider"`: the provider's app as the target. No target means the provider is not offered now. */
  lookupProvider?(provider: string): Promise<T | null>;
  /** Signature and replay checks, in constant time. False is answered exactly like an unknown target. */
  verify(target: T, req: Request, rawBody: Buffer): Promise<boolean> | boolean;
}

export const PublicTargets = defineKind<PublicTargetHandler>("public-target", { owner: "platform" });

/** What the guard attaches for the handler. */
export interface PublicRequest extends Request {
  rawBody: Buffer;
  publicTarget: PublicTarget;
}

const OPTIONS = "folio:public-endpoint";
/** 128-bit random value in base64url. */
const PUBLIC_ID = /^[A-Za-z0-9_-]{22}$/;
/** 256-bit random value in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** A readable name in an address. */
const SLUG = /^(?=.{1,60}$)[a-z0-9]+(-[a-z0-9]+)*$/;
const PROVIDER = /^[a-z]+(-[a-z]+)*$/;
// One body for unknown, inactive and wrongly signed targets (BR-PLT-011): only the request ID differs.
const hidden = () => apiError(404, "NOT_FOUND", "Not found.");

/**
 * Declares a public route under `/hooks/` or `/public/` with a `:publicId` or `:token` parameter. Routes are cookie-free: nothing
 * here reads a cookie, and the response sets none.
 */
export function PublicEndpoint(options: PublicEndpointOptions) {
  if (options.maxBodyBytes < 0 || options.maxBodyBytes > MAX_PUBLIC_BODY) throw new Error("Public bodies are at most 1 MiB.");
  return applyDecorators(SetMetadata(OPTIONS, options), UseGuards(PublicEndpointGuard));
}

/**
 * The public endpoint pipeline (B6), in order: address limit before any byte of the body, the body with a hard cap and
 * an allowed content type, the target by its hashed public ID, the target limit, then the owner's verification. A
 * provider is looked up before the body, as that needs no database; its limit is shared by every workspace, so only
 * verified requests count towards it.
 */
@Injectable()
export class PublicEndpointGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.get<PublicEndpointOptions | undefined>(OPTIONS, context.getHandler());
    if (!options) throw new Error("Public route without options.");
    const req = context.switchToHttp().getRequest<PublicRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    // Set here, so that a refusal is not kept by a cache either.
    res.setHeader("Cache-Control", "no-store");
    const limit = { windowSeconds: 60, failClosed: true };
    await this.limiter.limit(res, { name: "public-address", key: `public:${options.name}:address`, hashed: req.ip ?? "unknown", max: options.perAddress ?? 120, ...limit });

    const handler = this.participants.find(PublicTargets, options.name);
    if (!handler) throw new Error(`No target handler for ${options.name}.`);
    let target: PublicTarget | null = null;
    if (options.target === "provider") {
      const provider = req.params.provider;
      target = typeof provider === "string" && PROVIDER.test(provider) ? ((await handler.lookupProvider?.(provider)) ?? null) : null;
      if (!target?.active) {
        req.resume();
        throw hidden();
      }
    }

    if (options.maxBodyBytes > 0) {
      const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!options.contentTypes.includes(type)) {
        req.resume();
        throw apiError(415, "UNSUPPORTED_MEDIA_TYPE", "This content type is not accepted.");
      }
      req.rawBody = await readCapped(req, res, options.maxBodyBytes);
    } else req.rawBody = Buffer.alloc(0);

    if (options.target !== "provider") {
      const value = addressOf(options.target, req.params);
      if (value === null) throw hidden();
      const hash = createHash("sha256").update(value).digest("hex");
      target = await this.database.run({ publicTargetHash: hash }, (tx) => handler.lookup(tx, hash));
    }
    const tells = options.whenClosed === "tell";
    if (!target || (!target.active && !tells)) throw hidden();
    const targetLimit = { name: "public-target", key: `public:${options.name}:target:${target.id}`, max: options.perTarget ?? 600, ...limit };
    if (options.target !== "provider") await this.limiter.limit(res, targetLimit);
    if (!(await handler.verify(target, req, req.rawBody))) throw hidden();
    if (options.target === "provider") await this.limiter.limit(res, targetLimit);
    // BR-BIL-004: a workspace that is locked, or lost the module, takes nothing in and does not tell strangers why.
    const held = target.workspaceId !== null && (await this.entitlements.isHeld(target.workspaceId, undefined, options.module));
    if (held && !tells) throw hidden();
    req.publicTarget = held ? { ...target, active: false } : target;
    return true;
  }
}

/** What the target's hash is made from, or null for an address no target can have. */
function addressOf(target: PublicEndpointOptions["target"], params: Request["params"]): string | null {
  const fits = (value: unknown, shape: RegExp): value is string => typeof value === "string" && shape.test(value);
  if (target === "slugs") {
    const { workspaceSlug, pageSlug } = params;
    return fits(workspaceSlug, SLUG) && fits(pageSlug, SLUG) ? `${workspaceSlug}/${pageSlug}` : null;
  }
  const [value, shape] = target === "token" ? [params.token, TOKEN] : [params.publicId, PUBLIC_ID];
  return fits(value, shape) ? value : null;
}

/** How much of a refused body is read and dropped, and for how long, before the refusal is sent. */
const DISCARD_BYTES = 1024 * 1024;
const DISCARD_MS = 2_000;

/**
 * Reads the body up to `max` bytes. Past it: 413, and the connection closes. A limited rest is read and dropped first:
 * closing with bytes unread resets the connection, and the sender may then never see the answer.
 */
export async function readCapped(req: Request, res: Response, max: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"]);
  const body = declared > max ? null : await collect(req, max);
  if (body) return body;
  res.setHeader("Connection", "close");
  if (!(declared > max + DISCARD_BYTES)) await discard(req);
  throw apiError(413, "PAYLOAD_TOO_LARGE", "The request is too large.");
}

/** The whole body, or null once it passes `max` bytes; the request is then paused. */
function collect(req: Request, max: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= max) return void chunks.push(chunk);
      req.off("data", onData);
      req.pause();
      resolve(null);
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
  });
}

/** Drops what still arrives, until the body ends or a limit is reached. Never fails. */
function discard(req: Request): Promise<void> {
  return new Promise((resolve) => {
    let size = 0;
    const stop = () => {
      clearTimeout(timer);
      req.off("data", onData);
      req.pause();
      resolve();
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > DISCARD_BYTES) stop();
    };
    const timer = setTimeout(stop, DISCARD_MS);
    for (const event of ["end", "close", "error"]) req.once(event, stop);
    req.on("data", onData);
    req.resume();
  });
}
