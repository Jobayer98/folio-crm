import { Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiExcludeController, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { createWebhookInput, listConnectionsQuery, rotateSecretInput, updateConnectionInput } from "@folio/contracts/integrations";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import {
  MAX_PUBLIC_BODY,
  PublicEndpoint,
  apiError,
  commandOperation,
  errors,
  idempotencyKeyRequired,
  invalid,
  noQuery,
  pathId,
  readOperation,
  uuidParam,
  type PublicRequest,
} from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { Connections } from "./connections.js";
import { CUSTOM_WEBHOOK_ENDPOINT, Deliveries } from "./deliveries.js";
import {
  CreateWebhookInput,
  IntegrationConnectionListResponse,
  IntegrationConnectionResponse,
  IntegrationProviderListResponse,
  RotateSecretInput,
  RotatedSecretResponse,
  UpdateConnectionInput,
  WebhookCreatedResponse,
} from "./types.js";
import { Webhooks } from "./webhooks.js";

/** The largest custom-webhook body (Integrations §G). */
const WEBHOOK_BODY = 256 * 1024;

/**
 * Settings → Integrations. Every route runs the workspace pipeline first (authentication, active membership, role
 * permission); `integrations.*` belongs to Owners and Admins only and is never delegable (BR-INT-002).
 */
@ApiTags("integrations")
@Controller("api/v1/workspaces/:workspaceId/integrations")
export class IntegrationsController {
  constructor(
    @Inject(Connections) private readonly connections: Connections,
    @Inject(Webhooks) private readonly webhooks: Webhooks,
  ) {}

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

  @Post("connections/webhook")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createWebhookConnection", summary: "Create a custom webhook and its signing secret" })
  @ApiBody({ type: CreateWebhookInput })
  @ApiCreatedResponse({ type: WebhookCreatedResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async createWebhook(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<WebhookCreatedResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createWebhookInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.webhooks.create(actorOf(req), input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Patch("connections/:connectionId")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateIntegrationConnection", summary: "Rename a connection" })
  @ApiBody({ type: UpdateConnectionInput })
  @ApiOkResponse({ type: IntegrationConnectionResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  rename(@Req() req: Request): Promise<IntegrationConnectionResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    noQuery(req);
    const input = updateConnectionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.webhooks.rename(actorOf(req), connectionId, input.data);
  }

  @Post("connections/:connectionId/rotate-secret")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "rotateWebhookSecret", summary: "Issue a new signing secret; the previous one works for 24 hours" })
  @ApiBody({ type: RotateSecretInput })
  @ApiOkResponse({ type: RotatedSecretResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  rotate(@Req() req: Request): Promise<RotatedSecretResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    noQuery(req);
    const input = rotateSecretInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.webhooks.rotate(actorOf(req), connectionId, input.data.expectedVersion);
  }
}

/**
 * Custom-webhook intake: `POST /hooks/c/{publicId}`, outside the workspace API and its contract bundle, for the
 * customer's systems. No session or cookie. Every failure before the ledger is the guard's uniform 404 (BR-PLT-011).
 */
@ApiExcludeController()
@Controller("hooks/c")
export class WebhookIntakeController {
  constructor(@Inject(Deliveries) private readonly deliveries: Deliveries) {}

  @Post(":publicId")
  @HttpCode(200)
  @PublicEndpoint({ name: CUSTOM_WEBHOOK_ENDPOINT, maxBodyBytes: Math.min(WEBHOOK_BODY, MAX_PUBLIC_BODY), contentTypes: ["application/json"] })
  async receive(@Req() req: PublicRequest) {
    await this.deliveries.receive(req.publicTarget, req, req.rawBody);
    return { received: true };
  }
}
