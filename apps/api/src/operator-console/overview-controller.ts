import { operatorNoticesRead, operatorOverviewQuery, operatorSearchQuery } from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, noQuery } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { SystemHealth } from "./health.js";
import { sourceOf } from "./http.js";
import { Notices } from "./notices.js";
import { OperatorNoticesReadInput, OperatorNoticesResponse, OperatorOverviewResponse, OperatorPlatformStatusResponse, OperatorSearchResponse } from "./overview-types.js";
import { Overview } from "./overview.js";
import { dayQuery, limitExports, parse, sendCsv } from "./requests.js";

const range = () => applyDecorators(dayQuery("from"), dayQuery("to"));

/** The first page of the console and what surrounds every page. Each answers with what the operator's role includes. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class OverviewController {
  constructor(
    @Inject(Overview) private readonly overview: Overview,
    @Inject(SystemHealth) private readonly health: SystemHealth,
    @Inject(Notices) private readonly notices: Notices,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("overview")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "getOverview", summary: "Read the state of the whole platform" })
  @range()
  @ApiOkResponse({ type: OperatorOverviewResponse })
  get(@Req() req: Request) {
    return this.overview.get(parse(operatorOverviewQuery, req.query), currentOperator(req));
  }

  @Get("overview/export")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "exportOverview", summary: "Download the overview's figures as CSV" })
  @range()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const days = parse(operatorOverviewQuery, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "platform-summary", await this.overview.export(days, operator, sourceOf(req)));
  }

  @Get("platform-status")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getPlatformStatus", summary: "Read whether the platform works" })
  @ApiOkResponse({ type: OperatorPlatformStatusResponse })
  status(@Req() req: Request) {
    noQuery(req);
    return this.health.status();
  }

  @Get("search")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "searchPlatform", summary: "Find businesses and users" })
  @ApiQuery({ name: "search", required: true, schema: { type: "string", minLength: 2, maxLength: 100 } })
  @ApiOkResponse({ type: OperatorSearchResponse })
  search(@Req() req: Request) {
    return this.overview.search(parse(operatorSearchQuery, req.query).search, currentOperator(req));
  }

  @Get("notifications")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "listOperatorNotifications", summary: "List the signed-in operator's notices" })
  @ApiOkResponse({ type: OperatorNoticesResponse })
  list(@Req() req: Request) {
    noQuery(req);
    return this.notices.list(currentOperator(req));
  }

  @Post("notifications/read")
  @HttpCode(204)
  @Requires("signed-in", "change")
  @ApiOperation({ operationId: "markOperatorNotificationsRead", summary: "Mark one notice, or all seen ones, as read" })
  @ApiBody({ type: OperatorNoticesReadInput })
  @ApiNoContentResponse()
  async read(@Req() req: Request, @Body() body: unknown): Promise<void> {
    await this.notices.read(currentOperator(req), parse(operatorNoticesRead, body));
  }
}
