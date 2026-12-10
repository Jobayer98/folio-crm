import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  activityTargetTypes,
  archiveActivityQuery,
  logActivityInput,
  timelineQuery,
  updateActivityInput,
} from "@folio/contracts/engagement";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Activities } from "./activities.js";
import { ActivityResponse, LogActivityInput, TimelineResponse, UpdateActivityInput } from "./types.js";

/**
 * Activities and record timelines. Every route runs the workspace pipeline first (authentication, active membership,
 * role permission); the service rechecks rights under its transaction and enforces target visibility and authorship.
 */
@ApiTags("engagement")
@Controller("api/v1/workspaces/:workspaceId")
export class EngagementController {
  constructor(@Inject(Activities) private readonly activities: Activities) {}

  @Get("timeline")
  @RequirePermission("activities.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiQuery({ name: "targetId", required: true, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "targetType", required: true, schema: { type: "string", enum: [...activityTargetTypes] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getTimeline", summary: "Read a record's timeline" })
  @ApiOkResponse({ type: TimelineResponse })
  @errors(400, 401, 404, 503)
  timeline(@Req() req: Request) {
    const query = timelineQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.activities.timeline(actorOf(req), query.data);
  }

  @Post("activities")
  @RequirePermission("activities.log")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "logActivity", summary: "Log an activity" })
  @ApiBody({ type: LogActivityInput })
  @ApiCreatedResponse({ type: ActivityResponse })
  @errors(400, 401, 403, 404, 413, 503)
  log(@Req() req: Request) {
    noQuery(req);
    const input = logActivityInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.activities.log(actorOf(req), input.data);
  }

  @Patch("activities/:activityId")
  @RequirePermission("activities.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("activityId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateActivity", summary: "Edit an activity" })
  @ApiBody({ type: UpdateActivityInput })
  @ApiOkResponse({ type: ActivityResponse })
  @errors(400, 401, 403, 404, 409, 413, 503)
  update(@Req() req: Request) {
    const activityId = pathId(req, "activityId", "activity");
    noQuery(req);
    const input = updateActivityInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.activities.update(actorOf(req), activityId, input.data);
  }

  @Delete("activities/:activityId")
  @RequirePermission("activities.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("activityId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveActivity", summary: "Archive an activity" })
  @ApiNoContentResponse()
  @errors(400, 401, 403, 404, 409, 503)
  async archive(@Req() req: Request) {
    const activityId = pathId(req, "activityId", "activity");
    const query = archiveActivityQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.activities.archive(actorOf(req), activityId, query.data.expectedVersion);
  }
}
