import { Controller, Get, Inject, Req } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiProperty, ApiQuery, ApiTags } from "@nestjs/swagger";
import { listAuditQuery } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { errors, invalid, readOperation, uuidParam } from "../platform/public.js";
import { AuditLog } from "./audit-log.js";
import { RequirePermission, actorOf } from "./pipeline.js";

const uuid = { type: String, format: "uuid" } as const;

export class AuditActor {
  @ApiProperty({ type: String, enum: ["MEMBER", "SYSTEM", "INTEGRATION", "AUTOMATION"] })
  type!: "MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION";
  @ApiProperty({ ...uuid, nullable: true }) membershipId!: string | null;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: Boolean }) deactivated!: boolean;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) runId!: string | null;
}
export class AuditEntity {
  @ApiProperty({ type: String }) type!: string;
  @ApiProperty(uuid) id!: string;
}
export class AuditLogEntry {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, format: "date-time" }) occurredAt!: string;
  @ApiProperty({ type: AuditActor }) actor!: AuditActor;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: AuditEntity }) entity!: AuditEntity;
  @ApiProperty({ type: "object", additionalProperties: true }) changes!: Record<string, unknown>;
  @ApiProperty({ type: String, nullable: true }) requestId!: string | null;
}
export class AuditListResponse {
  @ApiProperty({ type: [AuditLogEntry] }) data!: AuditLogEntry[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

/**
 * The audit log's route. It lives here because the role check and the members' names are Tenancy's, and Audit, which
 * Tenancy writes to, cannot depend on it.
 */
@ApiTags("audit")
@Controller("api/v1/workspaces/:workspaceId/audit")
export class AuditController {
  constructor(@Inject(AuditLog) private readonly log: AuditLog) {}

  @Get()
  @RequirePermission("audit.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "to", required: false, schema: { type: "string", format: "date" } })
  @ApiQuery({ name: "from", required: false, schema: { type: "string", format: "date" } })
  @ApiQuery({ name: "actorMembershipId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "entityId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "entityType", required: false, schema: { type: "string", maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listAuditEntries", summary: "List the workspace's audit entries, newest first" })
  @ApiOkResponse({ type: AuditListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<AuditListResponse> {
    const query = listAuditQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.log.list(actorOf(req), query.data);
  }
}
