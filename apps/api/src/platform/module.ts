import { Global, Module } from "@nestjs/common";
import { Database } from "./database.js";
import { RateLimiter } from "./rate-limit.js";

/** Process-wide technical services (MOD-PLT). Global so each context injects the same pool and limiter (D22). */
@Global()
@Module({ providers: [Database, RateLimiter], exports: [Database, RateLimiter] })
export class PlatformModule {}
