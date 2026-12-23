import { Controller, Get, HttpCode, Inject, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { listNotificationsQuery, markNotificationsReadInput, updateNotificationPreferencesInput } from "@folio/contracts/notifications";
import type { Request } from "express";
import { commandOperation, errors, invalid, noQuery, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { Notifications } from "./notifications.js";
import {
  MarkNotificationsReadInput,
  NotificationListResponse,
  NotificationPreferencesResponse,
  UnreadCountResponse,
  UpdateNotificationPreferencesInput,
} from "./types.js";

/**
 * The caller's own in-app notifications and preferences. Every member holds `members.read`; the service limits
 * each read and write to the caller's membership, and RLS does the same.
 */
@ApiTags("notifications")
@Controller("api/v1/workspaces/:workspaceId/me")
export class NotificationsController {
  constructor(@Inject(Notifications) private readonly notifications: Notifications) {}

  @Get("notifications")
  @RequirePermission("members.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 50 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "since", required: false, schema: { type: "string", format: "date-time" } })
  @ApiQuery({ name: "unreadOnly", required: false, schema: { type: "string", enum: ["true", "false"] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listNotifications", summary: "List the caller's notifications, newest first" })
  @ApiOkResponse({ type: NotificationListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<NotificationListResponse> {
    const query = listNotificationsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.notifications.list(actorOf(req), query.data);
  }

  @Post("notifications/read")
  @HttpCode(200)
  @RequirePermission("members.read")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "markNotificationsRead", summary: "Mark some or all of the caller's notifications as read" })
  @ApiBody({ type: MarkNotificationsReadInput })
  @ApiOkResponse({ type: UnreadCountResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async markRead(@Req() req: Request): Promise<UnreadCountResponse> {
    noQuery(req);
    const input = markNotificationsReadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.notifications.markRead(actorOf(req), input.data);
  }

  @Get("notification-preferences")
  @RequirePermission("members.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getNotificationPreferences", summary: "Read which notification kinds the caller receives" })
  @ApiOkResponse({ type: NotificationPreferencesResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async preferences(@Req() req: Request): Promise<NotificationPreferencesResponse> {
    noQuery(req);
    return this.notifications.preferences(actorOf(req));
  }

  @Put("notification-preferences")
  @RequirePermission("members.read")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateNotificationPreferences", summary: "Turn notification kinds on or off for the caller" })
  @ApiBody({ type: UpdateNotificationPreferencesInput })
  @ApiOkResponse({ type: NotificationPreferencesResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async updatePreferences(@Req() req: Request): Promise<NotificationPreferencesResponse> {
    noQuery(req);
    const input = updateNotificationPreferencesInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.notifications.updatePreferences(actorOf(req), input.data);
  }
}
