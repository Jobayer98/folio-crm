import { randomUUID } from "node:crypto";
import { Controller, Get, Header, HttpException, Inject, Injectable, Module, Query } from "@nestjs/common";
import type { PipeTransform } from "@nestjs/common";
import { ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { Database, RedisConnection } from "../platform/public.js";

class HealthStatus {
  @ApiProperty({ type: String, enum: ["ok"], example: "ok" })
  status!: "ok";
}
class HealthResponse {
  @ApiProperty({ type: HealthStatus })
  data!: HealthStatus;
}
class ErrorDetail {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty({ type: String, format: "uuid" }) requestId!: string;
}
class HealthError {
  @ApiProperty({ type: ErrorDetail }) error!: ErrorDetail;
}

function failure(status: number, code: string, message: string) {
  return new HttpException({ error: { code, message, requestId: randomUUID() } }, status);
}
class EmptyQuery implements PipeTransform {
  transform(query: Record<string, unknown>) {
    if (Object.keys(query).length) throw failure(400, "INVALID_INPUT", "Health probes accept no query parameters.");
    return query;
  }
}

/** Probes the process's shared pool and Redis client (D22), so readiness reflects what requests actually use. */
@Injectable()
class Readiness {
  private pending?: Promise<boolean>;
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  check() {
    this.pending ??= this.probe().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async probe() {
    const results = await Promise.allSettled([this.database.ping(), this.redis.client.ping()]);
    return results[0].status === "fulfilled" && results[1].status === "fulfilled" && results[1].value === "PONG";
  }
}

@ApiTags("health")
@Controller("api/v1/health")
@ApiBadRequestResponse({ type: HealthError, description: "Unexpected query parameter." })
class HealthController {
  constructor(@Inject(Readiness) private readonly readiness: Readiness) {}

  @Get("live")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ operationId: "getLiveness", summary: "Check API process liveness" })
  @ApiOkResponse({ type: HealthResponse, description: "The process can serve requests." })
  live(@Query(new EmptyQuery()) _query: Record<string, unknown>): HealthResponse {
    return { data: { status: "ok" } };
  }

  @Get("ready")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ operationId: "getReadiness", summary: "Check PostgreSQL and Redis availability" })
  @ApiOkResponse({ type: HealthResponse, description: "Both required dependencies responded." })
  @ApiServiceUnavailableResponse({ type: HealthError, description: "A required dependency is unavailable." })
  async ready(@Query(new EmptyQuery()) _query: Record<string, unknown>): Promise<HealthResponse> {
    if (!(await this.readiness.check())) throw failure(503, "UNAVAILABLE", "Service temporarily unavailable.");
    return { data: { status: "ok" } };
  }
}

@Module({ controllers: [HealthController], providers: [Readiness] })
export class HealthModule {}
