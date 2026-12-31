import { createMeetingInput, listMeetingsQuery, meetingOutcomeInput, setAvailabilityInput, updateMeetingInput } from "@folio/contracts/calendar";
import { Controller, Get, HttpCode, Inject, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { commandOperation, errors, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { Availability } from "./availability.js";
import { Meetings } from "./meetings.js";
import { AvailabilityResponse, CreateMeetingInput, MeetingListResponse, MeetingOutcomeInput, MeetingResponse, SetAvailabilityInput, UpdateMeetingInput } from "./types.js";

/** Meetings and each member's own working hours. The services enforce which meetings a member sees (BR-CAL-002). */
@ApiTags("calendar")
@Controller("api/v1/workspaces/:workspaceId")
@PartOf("calendar")
export class CalendarController {
  constructor(
    @Inject(Meetings) private readonly meetings: Meetings,
    @Inject(Availability) private readonly availability: Availability,
  ) {}

  @Get("meetings")
  @RequirePermission("meetings.read")
  @readOperation()
  @ApiQuery({ name: "teamId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "memberIds", required: false, schema: { type: "string", maxLength: 739 } })
  @ApiQuery({ name: "to", required: true, schema: { type: "string", format: "date-time" } })
  @ApiQuery({ name: "from", required: true, schema: { type: "string", format: "date-time" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listMeetings", summary: "List the meetings of a time range" })
  @ApiOkResponse({ type: MeetingListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listMeetingsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.meetings.list(actorOf(req), query.data);
  }

  @Post("meetings")
  @RequirePermission("meetings.write")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createMeeting", summary: "Schedule a meeting" })
  @ApiBody({ type: CreateMeetingInput })
  @ApiCreatedResponse({ type: MeetingResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  create(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noQuery(req);
    const input = createMeetingInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.meetings.create(actorOf(req), input.data, res);
  }

  @Get("meetings/:meetingId")
  @RequirePermission("meetings.read")
  @readOperation()
  @uuidParam("meetingId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getMeeting", summary: "Read a meeting" })
  @ApiOkResponse({ type: MeetingResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const meetingId = pathId(req, "meetingId", "meeting");
    noQuery(req);
    return this.meetings.get(actorOf(req), meetingId);
  }

  @Patch("meetings/:meetingId")
  @RequirePermission("meetings.write")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("meetingId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateMeeting", summary: "Change or reschedule a meeting" })
  @ApiBody({ type: UpdateMeetingInput })
  @ApiOkResponse({ type: MeetingResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const meetingId = pathId(req, "meetingId", "meeting");
    noQuery(req);
    const input = updateMeetingInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.meetings.update(actorOf(req), meetingId, input.data, res);
  }

  @Post("meetings/:meetingId/outcome")
  @RequirePermission("meetings.write")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("meetingId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setMeetingOutcome", summary: "Say how a meeting ended, or cancel it" })
  @ApiBody({ type: MeetingOutcomeInput })
  @ApiOkResponse({ type: MeetingResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  outcome(@Req() req: Request) {
    const meetingId = pathId(req, "meetingId", "meeting");
    noQuery(req);
    const input = meetingOutcomeInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.meetings.setOutcome(actorOf(req), meetingId, input.data);
  }

  @Get("members/me/availability")
  @RequirePermission("meetings.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getAvailability", summary: "Read the caller's working hours" })
  @ApiOkResponse({ type: AvailabilityResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  readHours(@Req() req: Request) {
    noQuery(req);
    return this.availability.get(actorOf(req));
  }

  @Put("members/me/availability")
  @RequirePermission("meetings.write")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setAvailability", summary: "Set the caller's working hours" })
  @ApiBody({ type: SetAvailabilityInput })
  @ApiOkResponse({ type: AvailabilityResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  setHours(@Req() req: Request) {
    noQuery(req);
    const input = setAvailabilityInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.availability.set(actorOf(req), input.data);
  }
}
