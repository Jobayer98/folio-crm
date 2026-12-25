import {
  operatorBusinessActivityQuery, operatorBusinessExport, operatorBusinessMembersQuery, operatorBusinessQuery, operatorBusinessReactivate, operatorBusinessSorts, operatorBusinessSuspend, operatorPageQuery,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { Businesses } from "./businesses.js";
import {
  OperatorBusinessConnectionListResponse, OperatorBusinessCountsResponse, OperatorBusinessEntryListResponse, OperatorBusinessListResponse, OperatorBusinessMemberListResponse, OperatorBusinessReactivateInput,
  OperatorBusinessResponse, OperatorBusinessSuspendInput, OperatorBusinessUsageResponse, OperatorBusinessWorkspaceListResponse,
} from "./businesses-types.js";
import { sourceOf } from "./http.js";
import { dayQuery, enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";

const filters = () =>
  applyDecorators(textQuery("search", 100), textQuery("plan"), textQuery("status"), textQuery("subscription"), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorBusinessSorts], "-registered"));
const idOf = (req: Request) => pathId(req, "businessId", "business");

/** The businesses on the platform, and suspending them. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class BusinessesController {
  constructor(
    @Inject(Businesses) private readonly businesses: Businesses,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("businesses")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "listBusinesses", summary: "List businesses" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorBusinessListResponse })
  list(@Req() req: Request) {
    return this.businesses.list(parse(operatorBusinessQuery, req.query));
  }

  @Get("businesses/export")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "exportBusinesses", summary: "Download the filtered businesses as CSV" })
  @filters()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorBusinessExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "businesses", await this.businesses.export(filter, operator, sourceOf(req)));
  }

  @Get("businesses-summary")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "getBusinessSummary", summary: "Count businesses, and name their plans" })
  @ApiOkResponse({ type: OperatorBusinessCountsResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.businesses.counts();
  }

  @Get("businesses/:businessId")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "getBusiness", summary: "Read a business" })
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.businesses.get(idOf(req));
  }

  @Get("businesses/:businessId/workspaces")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "listBusinessWorkspaces", summary: "List a business's workspaces with record counts" })
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessWorkspaceListResponse })
  workspaces(@Req() req: Request) {
    noQuery(req);
    return this.businesses.workspaces(idOf(req));
  }

  @Get("businesses/:businessId/members")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "listBusinessMembers", summary: "List a business's members" })
  @pageQueries()
  @enumQuery("sort", ["name", "-name", "role", "-role", "joined", "-joined"], "role")
  @ApiQuery({ name: "status", required: false, schema: { type: "string", maxLength: 2000 } })
  @ApiQuery({ name: "role", required: false, schema: { type: "string", maxLength: 2000 } })
  @ApiQuery({ name: "search", required: false, schema: { type: "string", maxLength: 100 } })
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessMemberListResponse })
  members(@Req() req: Request) {
    return this.businesses.members(idOf(req), parse(operatorBusinessMembersQuery, req.query));
  }

  @Get("businesses/:businessId/usage")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "getBusinessUsage", summary: "Read what a business uses of its plan" })
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessUsageResponse })
  usage(@Req() req: Request) {
    noQuery(req);
    return this.businesses.usage(idOf(req));
  }

  @Get("businesses/:businessId/connections")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "listBusinessConnections", summary: "List what a business connected" })
  @pageQueries()
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessConnectionListResponse })
  connections(@Req() req: Request) {
    return this.businesses.connections(idOf(req), parse(operatorPageQuery, req.query));
  }

  @Get("businesses/:businessId/activity")
  @Requires("businesses.view", "read")
  @ApiOperation({ operationId: "listBusinessActivity", summary: "List what administrators did to a business" })
  @pageQueries()
  @textQuery("action")
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorBusinessEntryListResponse })
  activity(@Req() req: Request) {
    return this.businesses.activity(idOf(req), parse(operatorBusinessActivityQuery, req.query));
  }

  @Post("businesses/:businessId/suspend")
  @HttpCode(200)
  @Requires("businesses.suspend", "change")
  @ApiOperation({ operationId: "suspendBusiness", summary: "Suspend a business" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorBusinessSuspendInput })
  @ApiOkResponse({ type: OperatorBusinessResponse })
  @errors(409)
  suspend(@Req() req: Request, @Body() body: unknown) {
    return this.businesses.suspend(idOf(req), parse(operatorBusinessSuspend, body), currentOperator(req), sourceOf(req));
  }

  @Post("businesses/:businessId/reactivate")
  @HttpCode(200)
  @Requires("businesses.suspend", "change")
  @ApiOperation({ operationId: "reactivateBusiness", summary: "Reactivate a suspended business" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorBusinessReactivateInput })
  @ApiOkResponse({ type: OperatorBusinessResponse })
  @errors(409)
  reactivate(@Req() req: Request, @Body() body: unknown) {
    return this.businesses.reactivate(idOf(req), parse(operatorBusinessReactivate, body), currentOperator(req), sourceOf(req));
  }
}
