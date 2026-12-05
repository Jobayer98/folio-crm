import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { readRuntimeEnv } from "@folio/config/env";
import { Redis } from "ioredis";

/**
 * The process's single Redis command client (D22, REQ-PLT-001). Commands time out after 2.5 s and are not queued
 * for long while disconnected, so callers can fail closed quickly. BullMQ gets its own connections in M07.
 */
@Injectable()
export class RedisConnection implements OnApplicationShutdown {
  private redis?: Redis;

  get client() {
    if (!this.redis) {
      this.redis = new Redis({
        ...readRuntimeEnv(process.env).redis,
        connectTimeout: 2000,
        commandTimeout: 2500,
        maxRetriesPerRequest: 1,
        retryStrategy: () => 500,
      });
      this.redis.on("error", () => {}); // Command failures surface to each caller.
    }
    return this.redis;
  }

  onApplicationShutdown() {
    this.redis?.disconnect();
  }
}
