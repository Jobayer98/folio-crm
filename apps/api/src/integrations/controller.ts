import { Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiExcludeController,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  connectionVersionInput,
  createApiKeyInput,
  createWebhookInput,
  listApiKeysQuery,
  listConnectionsQuery,
  listDeliveriesQuery,
  rotateSecretInput,
  startOAuthInput,
  updateConnectionInput,
} from "@folio/contracts/integrations";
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
  errorReference,
  uuidParam,
  type PublicRequest,
} from "../platform/public.js";
import { RequestAuthentication } from "../auth/public.js";
import { PartOf, RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { ApiKeys } from "./api-keys.js";
import { Connections } from "./connections.js";
import { CUSTOM_WEBHOOK_ENDPOINT, Deliveries, PROVIDER_WEBHOOK_ENDPOINT } from "./deliveries.js";
import { Disconnections } from "./disconnect.js";
import { DeliveryHistory } from "./history.js";
import { OAuthConnections } from "./oauth.js";
import {
  ApiKeyCreatedResponse,
  ApiKeyListResponse,
  ApiKeyResponse,
  CreateApiKeyInput,
  CreateWebhookInput,
  IntegrationConnectionListResponse,
  IntegrationConnectionResponse,
  IntegrationDeliveryListResponse,
  IntegrationDeliveryResponse,
  IntegrationProviderListResponse,
  ConnectionVersionInput,
  OAuthStartResponse,
  RotateSecretInput,
  RotatedSecretResponse,
  StartOAuthInput,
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
    @Inject(OAuthConnections) private readonly oauth: OAuthConnections,
    @Inject(Disconnections) private readonly disconnections: Disconnections,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
    @Inject(DeliveryHistory) private readonly history: DeliveryHistory,
  ) {}

  @Post("connections/oauth")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "startOAuthConnection", summary: "Start connecting a provider; returns where to send the member" })
  @ApiBody({ type: StartOAuthInput })
  @ApiOkResponse({ type: OAuthStartResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async startOAuth(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<OAuthStartResponse> {
    noQuery(req);
    const input = startOAuthInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.oauth.start(actorOf(req), res, await this.auth.sessionKey(req), input.data.provider);
  }

  @Post("connections/:connectionId/reauthorize")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reauthorizeConnection", summary: "Start approving a connection's access again" })
  @ApiBody({ type: ConnectionVersionInput })
  @ApiOkResponse({ type: OAuthStartResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async reauthorize(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<OAuthStartResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    noQuery(req);
    const input = connectionVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const actor = actorOf(req);
    const { data } = await this.connections.get(actor, connectionId);
    return this.oauth.start(actor, res, await this.auth.sessionKey(req), data.provider, { connectionId, expectedVersion: input.data.expectedVersion });
  }

  @Post("connections/:connectionId/disconnect")
  @WorksWhenLocked()
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "disconnectConnection", summary: "Disconnect: intake stops now, tokens are revoked and removed" })
  @ApiBody({ type: ConnectionVersionInput })
  @ApiOkResponse({ type: IntegrationConnectionResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  disconnect(@Req() req: Request): Promise<IntegrationConnectionResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    noQuery(req);
    const input = connectionVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.disconnections.disconnect(actorOf(req), connectionId, input.data.expectedVersion);
  }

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

  @Get("connections/:connectionId/deliveries")
  @RequirePermission("integrations.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"] } })
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listConnectionDeliveries", summary: "List a connection's deliveries, newest first, without their content" })
  @ApiOkResponse({ type: IntegrationDeliveryListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  deliveries(@Req() req: Request): Promise<IntegrationDeliveryListResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    const query = listDeliveriesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.history.list(actorOf(req), connectionId, query.data);
  }

  @Post("connections/:connectionId/deliveries/:deliveryId/replay")
  @RequirePermission("integrations.manage")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("deliveryId")
  @uuidParam("connectionId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "replayDelivery", summary: "Process a failed delivery once more" })
  @ApiAcceptedResponse({ type: IntegrationDeliveryResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  replay(@Req() req: Request): Promise<IntegrationDeliveryResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    const deliveryId = pathId(req, "deliveryId", "delivery");
    noQuery(req);
    return this.history.replay(actorOf(req), connectionId, deliveryId);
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  rotate(@Req() req: Request): Promise<RotatedSecretResponse> {
    const connectionId = pathId(req, "connectionId", "connection");
    noQuery(req);
    const input = rotateSecretInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.webhooks.rotate(actorOf(req), connectionId, input.data.expectedVersion);
  }
}

/** Settings → API keys (BR-INT-013 to 015): Owners and Admins only. A key's secret is in the creation response only. */
@ApiTags("integrations")
@Controller("api/v1/workspaces/:workspaceId/api-keys")
@PartOf("api")
export class ApiKeysController {
  constructor(@Inject(ApiKeys) private readonly keys: ApiKeys) {}

  @Get()
  @RequirePermission("integrations.manage")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listApiKeys", summary: "List the workspace's API keys, newest first" })
  @ApiOkResponse({ type: ApiKeyListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<ApiKeyListResponse> {
    const query = listApiKeysQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.keys.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("integrations.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createApiKey", summary: "Create an API key; its secret is shown once" })
  @ApiBody({ type: CreateApiKeyInput })
  @ApiCreatedResponse({ type: ApiKeyCreatedResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ApiKeyCreatedResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createApiKeyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.keys.create(actorOf(req), input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Post(":apiKeyId/revoke")
  @WorksWhenLocked()
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("apiKeyId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "revokeApiKey", summary: "Revoke an API key; it stops at once" })
  @ApiOkResponse({ type: ApiKeyResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  revoke(@Req() req: Request): Promise<ApiKeyResponse> {
    const id = pathId(req, "apiKeyId", "API key");
    noQuery(req);
    return this.keys.revoke(actorOf(req), id);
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
  @PublicEndpoint({ name: CUSTOM_WEBHOOK_ENDPOINT, module: "lead_capture", maxBodyBytes: Math.min(WEBHOOK_BODY, MAX_PUBLIC_BODY), contentTypes: ["application/json"] })
  async receive(@Req() req: PublicRequest) {
    await this.deliveries.receive(req.publicTarget, req, req.rawBody);
    return { received: true };
  }
}

/**
 * The provider's return after consent (`completeOAuthConnection`). Always answers 303 to a fixed Folio path built from
 * stored IDs, whatever the query holds (TM-81): the new connection, or the Integrations list with an error code.
 */
@ApiTags("integrations")
@Controller("api/v1/oauth")
export class OAuthCallbackController {
  constructor(
    @Inject(OAuthConnections) private readonly oauth: OAuthConnections,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
  ) {}

  @Get(":provider/callback")
  @ApiOperation({ operationId: "completeOAuthConnection", summary: "Finish connecting a provider and go back to Folio" })
  @readOperation()
  @ApiQuery({ name: "error", required: false, schema: { type: "string", maxLength: 256 } })
  @ApiQuery({ name: "code", required: false, schema: { type: "string", maxLength: 2048 } })
  @ApiQuery({ name: "state", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiParam({ name: "provider", schema: { type: "string", maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" } })
  @ApiResponse({ status: 303, description: "Back to Folio: the connection, or the Integrations list with an error code." })
  @errors(401, 429, 503)
  async callback(@Req() req: Request, @Res() res: Response) {
    const provider = String(req.params.provider ?? "");
    const { userId } = await this.auth.authenticate(req);
    const target = /^[a-z]+(-[a-z]+)*$/.test(provider) && provider.length <= 50
      ? await this.oauth.complete(provider, req.query as Record<string, unknown>, userId, await this.auth.sessionKey(req))
      : "/workspaces?error=OAUTH_STATE_INVALID";
    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, target);
  }
}

/**
 * Per-provider intake: `POST /hooks/p/{provider}` for providers that send every customer's events to one address, and
 * its subscription handshake. Outside the workspace API; failures before the ledger are the uniform 404.
 */
@ApiExcludeController()
@Controller("hooks/p")
export class ProviderIntakeController {
  constructor(@Inject(Deliveries) private readonly deliveries: Deliveries) {}

  @Post(":provider")
  @HttpCode(200)
  @PublicEndpoint({ name: PROVIDER_WEBHOOK_ENDPOINT, target: "provider", maxBodyBytes: MAX_PUBLIC_BODY, contentTypes: ["application/json", "text/plain"] })
  async receive(@Req() req: PublicRequest, @Res({ passthrough: true }) res: Response) {
    const check = req.rawBody.length === 0 ? await this.deliveries.validation(req.publicTarget.id, req) : null;
    if (check !== null) {
      // The answer to an address check is the sender's own text, never markup.
      res.type("text/plain").setHeader("X-Content-Type-Options", "nosniff");
      return check;
    }
    await this.deliveries.receiveFromProvider(req.publicTarget.id, req.rawBody, req.headers);
    return { received: true };
  }

  @Get(":provider")
  async handshake(@Req() req: Request, @Res() res: Response) {
    const query = Object.fromEntries(Object.entries(req.query).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const answer = await this.deliveries.handshake(String(req.params.provider ?? ""), query);
    res.setHeader("Cache-Control", "no-store");
    if (answer === null) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found.", requestId: errorReference() } });
      return;
    }
    res.type("text/plain").send(answer);
  }
}
