import {
  operatorAnnouncementArchive, operatorAnnouncementCreate, operatorAnnouncementPublish, operatorAnnouncementQuery, operatorAnnouncementReach, operatorAnnouncementSorts, operatorAnnouncementUpdate,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import {
  OperatorAnnouncementArchiveInput, OperatorAnnouncementInput, OperatorAnnouncementListResponse, OperatorAnnouncementPlanListResponse, OperatorAnnouncementPublishInput, OperatorAnnouncementReachInput, OperatorAnnouncementReachResponse, OperatorAnnouncementResponse, OperatorAnnouncementUpdateInput,
} from "./announcements-types.js";
import { Announcements } from "./announcements.js";
import { sourceOf } from "./http.js";
import { enumQuery, pageQueries, parse, textQuery } from "./requests.js";

const filters = () => applyDecorators(textQuery("search", 100), textQuery("status"), textQuery("priority"), enumQuery("sort", [...operatorAnnouncementSorts], "-start"));
const idOf = (req: Request) => pathId(req, "announcementId", "announcement");

/** Messages of Folio inside the CRM. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class AnnouncementsController {
  constructor(@Inject(Announcements) private readonly announcements: Announcements) {}

  @Get("announcements")
  @Requires("content.view", "read")
  @ApiOperation({ operationId: "listAnnouncements", summary: "List announcements" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorAnnouncementListResponse })
  list(@Req() req: Request) {
    return this.announcements.list(parse(operatorAnnouncementQuery, req.query));
  }

  @Post("announcements")
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "createAnnouncement", summary: "Write an announcement as a draft" })
  @ApiBody({ type: OperatorAnnouncementInput })
  @ApiCreatedResponse({ type: OperatorAnnouncementResponse })
  @errors(409)
  create(@Req() req: Request, @Body() body: unknown) {
    return this.announcements.create(parse(operatorAnnouncementCreate, body), currentOperator(req), sourceOf(req));
  }

  @Get("announcement-plans")
  @Requires("content.view", "read")
  @ApiOperation({ operationId: "listAnnouncementPlans", summary: "Name the plans an announcement can be for" })
  @ApiOkResponse({ type: OperatorAnnouncementPlanListResponse })
  plans(@Req() req: Request) {
    noQuery(req);
    return this.announcements.plans();
  }

  @Post("announcement-reach")
  @HttpCode(200)
  @Requires("content.view", "change")
  @ApiOperation({ operationId: "previewAnnouncementReach", summary: "Count the businesses an audience has now" })
  @ApiBody({ type: OperatorAnnouncementReachInput })
  @ApiOkResponse({ type: OperatorAnnouncementReachResponse })
  reach(@Body() body: unknown) {
    return this.announcements.reach(parse(operatorAnnouncementReach, body));
  }

  @Get("announcements/:announcementId")
  @Requires("content.view", "read")
  @ApiOperation({ operationId: "getAnnouncement", summary: "Read an announcement with its audience and history" })
  @uuidParam("announcementId")
  @ApiOkResponse({ type: OperatorAnnouncementResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.announcements.get(idOf(req));
  }

  @Put("announcements/:announcementId")
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "updateAnnouncement", summary: "Change a draft; a scheduled one becomes a draft again" })
  @uuidParam("announcementId")
  @ApiBody({ type: OperatorAnnouncementUpdateInput })
  @ApiOkResponse({ type: OperatorAnnouncementResponse })
  @errors(409)
  update(@Req() req: Request, @Body() body: unknown) {
    return this.announcements.update(idOf(req), parse(operatorAnnouncementUpdate, body), currentOperator(req), sourceOf(req));
  }

  @Post("announcements/:announcementId/publish")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "publishAnnouncement", summary: "Show an announcement now, or from its start" })
  @uuidParam("announcementId")
  @ApiBody({ type: OperatorAnnouncementPublishInput })
  @ApiOkResponse({ type: OperatorAnnouncementResponse })
  @errors(409)
  publish(@Req() req: Request, @Body() body: unknown) {
    return this.announcements.publish(idOf(req), parse(operatorAnnouncementPublish, body), currentOperator(req), sourceOf(req));
  }

  @Post("announcements/:announcementId/archive")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "archiveAnnouncement", summary: "Take an announcement out of the CRM for good" })
  @uuidParam("announcementId")
  @ApiBody({ type: OperatorAnnouncementArchiveInput })
  @ApiOkResponse({ type: OperatorAnnouncementResponse })
  @errors(409)
  archive(@Req() req: Request, @Body() body: unknown) {
    return this.announcements.archive(idOf(req), parse(operatorAnnouncementArchive, body).version, currentOperator(req), sourceOf(req));
  }
}
