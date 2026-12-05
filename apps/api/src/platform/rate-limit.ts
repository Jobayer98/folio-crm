import { createHash } from "node:crypto";
import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { readRuntimeEnv } from "@folio/config/env";
import type { Response } from "express";
import { Redis } from "ioredis";
import { apiError, unavailable } from "./errors.js";

export interface LimitRule {
  /** Key parts. Parts that may hold personal data must be passed in `hashed`. */
  key: string;
  hashed?: string;
  max: number;
  windowSeconds: number;
  /** Abuse-sensitive operations fail closed (503) when Redis is unavailable (Platform §5). */
  failClosed: boolean;
}

// Fixed window. Returns the count and the key's remaining time to live, so Retry-After is accurate (fixes I-4).
const script = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {n, ttl}`;

/** Shared rate limiter (REQ-PLT-005). One command client per process (D22). */
@Injectable()
export class RateLimiter implements OnApplicationShutdown {
  private redis?: Redis;

  async limit(res: Response, rule: LimitRule) {
    const key = rule.hashed
      ? `${rule.key}:${createHash("sha256").update(rule.hashed).digest("hex")}`
      : rule.key;
    let result: unknown;
    try {
      result = await this.client().eval(script, 1, `limit:${key}`, rule.windowSeconds);
    } catch {
      if (rule.failClosed) throw unavailable();
      return;
    }
    const [count, ttl] = Array.isArray(result) ? result.map(Number) : [Number.NaN, Number.NaN];
    if (!Number.isFinite(count) || !Number.isFinite(ttl)) {
      if (rule.failClosed) throw unavailable();
      return;
    }
    if ((count as number) > rule.max) {
      res.setHeader("Retry-After", String(Math.max(1, ttl as number)));
      throw apiError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
  }

  private client() {
    if (!this.redis) {
      this.redis = new Redis({
        ...readRuntimeEnv(process.env).redis,
        connectTimeout: 2000,
        commandTimeout: 2500,
        maxRetriesPerRequest: 1,
        retryStrategy: () => 500,
      });
      this.redis.on("error", () => {}); // Command failures are handled in limit().
    }
    return this.redis;
  }

  onApplicationShutdown() {
    this.redis?.disconnect();
  }
}
