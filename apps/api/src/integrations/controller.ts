import { Controller, Get, Inject, Req } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { listConnectionsQuery } from "@folio/contracts/integrations";
import type { Request } from "express";
import { errors, invalid, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { Connections } from "./connections.js";
import { IntegrationConnectionListResponse, IntegrationConnectionResponse, IntegrationProviderListResponse } from "./types.js";

/**
 * Settings → Integrations. Every route runs the workspace pipeline first (authentication, active membership, role
 * permission); `integrations.*` belongs to Owners and Admins only and is never delegable (BR-INT-002).
 */
@ApiTags("integrations")
@Controller("api/v1/workspaces/:workspaceId/integrations")
export class IntegrationsController {
  constructor(@Inject(Connections) private readonly connections: Connections) {}

  @Get("providers")
  @RequirePermission("integrations.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listIntegrationProviders", summary: "List the providers this server offers, with the workspace's connection counts" })
  @ApiOkResponse({ type: IntegrationProviderListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  providers(@Req() req: Request): Promise<IntegrationProviderListResponse> {
    return this.connections.providerList(actorOf(req));
  }

  @Get("connections")
  @RequirePermission("integrations.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] } })
  @ApiQuery({ name: "provider", required: false, schema: { type: "string", maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listIntegrationConnections", summary: "List the workspace's connections, newest first" })
  @ApiOkResponse({ type: IntegrationConnectionListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<IntegrationConnectionListResponse> {
    const query = listConnectionsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.connections.list(actorOf(req), query.data);
  }

  @Get("connections/:connectionId")
  @RequirePermission("integrations.read")
  @readOperation()
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getIntegrationConnection", summary: "Get one connection with its details and health" })
  @ApiOkResponse({ type: IntegrationConnectionResponse })
  @errors(400, 401, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<IntegrationConnectionResponse> {
    return this.connections.get(actorOf(req), pathId(req, "connectionId", "connection"));
  }
}
