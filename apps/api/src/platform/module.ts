import { Global, Module } from "@nestjs/common";
import { Database } from "./database.js";
import { MailSender } from "./mail.js";
import { RateLimiter } from "./rate-limit.js";
import { RedisConnection } from "./redis.js";

/** Process-wide technical services (MOD-PLT). Global so every context injects the same pool and client (D22). */
@Global()
@Module({
  providers: [Database, RedisConnection, RateLimiter, MailSender],
  exports: [Database, RedisConnection, RateLimiter, MailSender],
})
export class PlatformModule {}
