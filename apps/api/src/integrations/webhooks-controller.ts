import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { connectionVersionInput, createWebhookSubscriptionInput, listWebhookDeliveriesQuery, updateWebhookSubscriptionInput } from "@folio/contracts/integrations";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { apiError, commandOperation, errors, idempotencyKeyRequired, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import {
  CreateWebhookSubscriptionInput,
  UpdateWebhookSubscriptionInput,
  WebhookDeliveryListResponse,
  WebhookSubscriptionCreatedResponse,
  WebhookSubscriptionListResponse,
  WebhookSubscriptionResponse,
  WebhookTestResponse,
  WebhookVersionInput,
} from "./types.js";
import { WebhookDeliveries } from "./webhook-deliveries.js";
import { WebhookSubscriptions } from "./webhook-subscriptions.js";

/**
 * Settings → Webhooks (BR-INT-019 to BR-INT-022): Owners and Admins only, for reading too, because an address often
 * gives access by itself. A webhook's secret is in the creation response only.
 */
@ApiTags("integrations")
@Controller("api/v1/workspaces/:workspaceId/webhooks")
@PartOf("api")
export class WebhookSubscriptionsController {
  constructor(
    @Inject(WebhookSubscriptions) private readonly webhooks: WebhookSubscriptions,
    @Inject(WebhookDeliveries) private readonly deliveries: WebhookDeliveries,
  ) {}

  @Get()
  @RequirePermission("integrations.manage")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listWebhooks", summary: "List the workspace's webhooks, newest first" })
  @ApiOkResponse({ type: WebhookSubscriptionListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<WebhookSubscriptionListResponse> {
    noQuery(req);
    return this.webhooks.list(actorOf(req));
  }

  @Post()
  @RequirePermission("integrations.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createWebhook", summary: "Create a webhook; its signing secret is shown once" })
  @ApiBody({ type: CreateWebhookSubscriptionInput })
  @ApiCreatedResponse({ type: WebhookSubscriptionCreatedResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<WebhookSubscriptionCreatedResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createWebhookSubscriptionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.webhooks.create(actorOf(req), res, input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Patch(":webhookId")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @uuidParam("webhookId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateWebhook", summary: "Change a webhook's address or events" })
  @ApiBody({ type: UpdateWebhookSubscriptionInput })
  @ApiOkResponse({ type: WebhookSubscriptionResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<WebhookSubscriptionResponse> {
    const id = pathId(req, "webhookId", "webhook");
    noQuery(req);
    const input = updateWebhookSubscriptionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.webhooks.update(actorOf(req), res, id, input.data);
  }

  @Delete(":webhookId")
  @WorksWhenLocked()
  @RequirePermission("integrations.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("webhookId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteWebhook", summary: "Delete a webhook with its log; it stops at once" })
  @ApiNoContentResponse({ description: "Deleted." })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async delete(@Req() req: Request): Promise<void> {
    const id = pathId(req, "webhookId", "webhook");
    noQuery(req);
    noBody(req);
    await this.webhooks.delete(actorOf(req), id);
  }

  @Post(":webhookId/test")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("webhookId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "testWebhook", summary: "Send a signed test message now and return how it went" })
  @ApiOkResponse({ type: WebhookTestResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  test(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<WebhookTestResponse> {
    const id = pathId(req, "webhookId", "webhook");
    noQuery(req);
    noBody(req);
    return this.deliveries.test(actorOf(req), res, id);
  }

  @Post(":webhookId/resume")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("webhookId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "resumeWebhook", summary: "Start a paused webhook again, from its oldest undelivered event" })
  @ApiBody({ type: WebhookVersionInput })
  @ApiOkResponse({ type: WebhookSubscriptionResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  resume(@Req() req: Request): Promise<WebhookSubscriptionResponse> {
    const id = pathId(req, "webhookId", "webhook");
    noQuery(req);
    const input = connectionVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.webhooks.resume(actorOf(req), id, input.data.expectedVersion);
  }

  @Get(":webhookId/deliveries")
  @RequirePermission("integrations.manage")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["PENDING", "DELIVERED", "FAILED"] } })
  @uuidParam("webhookId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listWebhookAttempts", summary: "List a webhook's delivery attempts of the last 30 days, newest first" })
  @ApiOkResponse({ type: WebhookDeliveryListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  log(@Req() req: Request): Promise<WebhookDeliveryListResponse> {
    const id = pathId(req, "webhookId", "webhook");
    const query = listWebhookDeliveriesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.deliveries.list(actorOf(req), id, query.data);
  }
}
