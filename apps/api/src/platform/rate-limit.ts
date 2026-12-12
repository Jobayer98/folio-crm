import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Response } from "express";
import { apiError, unavailable } from "./errors.js";
import { limitRejections } from "./metrics.js";
import { RedisConnection } from "./redis.js";

export interface LimitRule {
  /** Short fixed name, as a metric label: lowercase words and hyphens. */
  name: string;
  /** Namespaced by the caller (for example `tenancy:` or `auth:`). Personal data goes in `hashed`. */
  key: string;
  hashed?: string;
  max: number;
  windowSeconds: number;
  /**
   * What happens when Redis is unavailable. Abuse-sensitive operations fail closed (503); the rest keep the same limit
   * counted in this process only.
   */
  failClosed: boolean;
}

// Fixed window. Returns the count and the key's remaining time to live, so Retry-After is accurate.
const script = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {n, ttl}`;

/** Windows kept in memory while Redis is away; the oldest go first, so a long outage cannot grow the process. */
const MAX_LOCAL_WINDOWS = 10_000;

/** Shared rate limiter on the process Redis client. */
@Injectable()
export class RateLimiter {
  private readonly local = new Map<string, { count: number; endsAt: number }>();

  constructor(@Inject(RedisConnection) private readonly redis: RedisConnection) {}

  async limit(res: Response, rule: LimitRule) {
    const key = rule.hashed
      ? `${rule.key}:${createHash("sha256").update(rule.hashed).digest("hex")}`
      : rule.key;
    const shared = await this.sharedWindow(key, rule.windowSeconds);
    if (!shared && rule.failClosed) throw unavailable();
    const { count, ttl } = shared ?? this.localWindow(key, rule.windowSeconds);
    if (count > rule.max) {
      limitRejections.inc({ limit: rule.name });
      res.setHeader("Retry-After", String(Math.max(1, ttl)));
      throw apiError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
  }

  private async sharedWindow(key: string, windowSeconds: number) {
    try {
      const result: unknown = await this.redis.client.eval(script, 1, key, windowSeconds);
      const [count, ttl] = Array.isArray(result) ? result.map(Number) : [];
      if (count !== undefined && ttl !== undefined && Number.isFinite(count) && Number.isFinite(ttl)) return { count, ttl };
    } catch {
      // Reported as "no shared window"; the caller decides.
    }
    return undefined;
  }

  private localWindow(key: string, windowSeconds: number) {
    const now = Date.now();
    let window = this.local.get(key);
    if (!window || window.endsAt <= now) {
      window = { count: 0, endsAt: now + windowSeconds * 1000 };
      // Re-inserted at the end, so the first key is always the window that started longest ago.
      this.local.delete(key);
      const [oldest] = this.local.keys();
      if (oldest !== undefined && this.local.size >= MAX_LOCAL_WINDOWS) this.local.delete(oldest);
      this.local.set(key, window);
    }
    window.count += 1;
    return { count: window.count, ttl: Math.ceil((window.endsAt - now) / 1000) };
  }
}
