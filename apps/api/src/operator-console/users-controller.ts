import { mailReady } from "@folio/config/env";
import { operatorPageQuery, operatorUserChange, operatorUserExport, operatorUserQuery, operatorUserSorts } from "@folio/contracts/operator-console";
import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noBody, noQuery, pathId, unavailable, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { OperatorBusinessEntryListResponse } from "./businesses-types.js";
import { sourceOf } from "./http.js";
import { dayQuery, enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";
import {
  OperatorUserChangeInput, OperatorUserCountsResponse, OperatorUserListResponse, OperatorUserMembershipListResponse, OperatorUserResponse, OperatorUserSecurityEventListResponse, OperatorUserSessionListResponse,
} from "./users-types.js";
import { Users } from "./users.js";

const filters = () =>
  applyDecorators(textQuery("search", 100), textQuery("status"), textQuery("verified"), textQuery("businesses"), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorUserSorts], "-active"));
const idOf = (req: Request) => pathId(req, "userId", "user");

/** The people who use the CRM, and closing or opening their accounts. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class UsersController {
  constructor(
    @Inject(Users) private readonly users: Users,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("users")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "listPlatformUsers", summary: "List users" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorUserListResponse })
  list(@Req() req: Request) {
    return this.users.list(parse(operatorUserQuery, req.query));
  }

  @Get("users/export")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "exportPlatformUsers", summary: "Download the filtered users as CSV" })
  @filters()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorUserExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "users", await this.users.export(filter, operator, sourceOf(req)));
  }

  @Get("users-summary")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "getPlatformUserSummary", summary: "Count users" })
  @ApiOkResponse({ type: OperatorUserCountsResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.users.counts();
  }

  @Get("users/:userId")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "getPlatformUser", summary: "Read a user" })
  @uuidParam("userId")
  @ApiOkResponse({ type: OperatorUserResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.users.get(idOf(req));
  }

  @Get("users/:userId/memberships")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "listUserMemberships", summary: "List a user's memberships" })
  @pageQueries()
  @uuidParam("userId")
  @ApiOkResponse({ type: OperatorUserMembershipListResponse })
  memberships(@Req() req: Request) {
    return this.users.memberships(idOf(req), parse(operatorPageQuery, req.query));
  }

  @Get("users/:userId/sessions")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "listUserSessions", summary: "List a user's open sessions" })
  @pageQueries()
  @uuidParam("userId")
  @ApiOkResponse({ type: OperatorUserSessionListResponse })
  sessions(@Req() req: Request) {
    return this.users.sessions(idOf(req), parse(operatorPageQuery, req.query));
  }

  @Get("users/:userId/security-events")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "listUserSecurityEvents", summary: "List what happened to a user's sign-in" })
  @pageQueries()
  @uuidParam("userId")
  @ApiOkResponse({ type: OperatorUserSecurityEventListResponse })
  securityEvents(@Req() req: Request) {
    return this.users.securityEvents(idOf(req), parse(operatorPageQuery, req.query));
  }

  @Get("users/:userId/audit")
  @Requires("users.view", "read")
  @ApiOperation({ operationId: "listUserAudit", summary: "List what administrators did to a user" })
  @pageQueries()
  @uuidParam("userId")
  @ApiOkResponse({ type: OperatorBusinessEntryListResponse })
  audit(@Req() req: Request) {
    return this.users.audit(idOf(req), parse(operatorPageQuery, req.query));
  }

  @Delete("users/:userId/sessions/:sessionId")
  @HttpCode(204)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "revokeUserSession", summary: "End one session of a user" })
  @uuidParam("sessionId")
  @uuidParam("userId")
  @ApiNoContentResponse()
  async endSession(@Req() req: Request) {
    noBody(req);
    await this.users.endSession(idOf(req), pathId(req, "sessionId", "session"), currentOperator(req), sourceOf(req));
  }

  @Post("users/:userId/disable")
  @HttpCode(200)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "disableUser", summary: "Disable a user" })
  @uuidParam("userId")
  @ApiBody({ type: OperatorUserChangeInput })
  @ApiOkResponse({ type: OperatorUserResponse })
  @errors(409)
  disable(@Req() req: Request, @Body() body: unknown) {
    return this.users.disable(idOf(req), parse(operatorUserChange, body).reason, currentOperator(req), sourceOf(req));
  }

  @Post("users/:userId/enable")
  @HttpCode(200)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "enableUser", summary: "Enable a disabled user" })
  @uuidParam("userId")
  @ApiBody({ type: OperatorUserChangeInput })
  @ApiOkResponse({ type: OperatorUserResponse })
  @errors(409)
  enable(@Req() req: Request, @Body() body: unknown) {
    return this.users.enable(idOf(req), parse(operatorUserChange, body).reason, currentOperator(req), sourceOf(req));
  }

  @Post("users/:userId/unlock")
  @HttpCode(200)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "unlockUser", summary: "Unlock a user" })
  @uuidParam("userId")
  @ApiBody({ type: OperatorUserChangeInput })
  @ApiOkResponse({ type: OperatorUserResponse })
  @errors(409)
  unlock(@Req() req: Request, @Body() body: unknown) {
    return this.users.unlock(idOf(req), parse(operatorUserChange, body).reason, currentOperator(req), sourceOf(req));
  }

  @Post("users/:userId/end-sessions")
  @HttpCode(200)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "revokeUserSessions", summary: "End all sessions of a user" })
  @uuidParam("userId")
  @ApiBody({ type: OperatorUserChangeInput })
  @ApiOkResponse({ type: OperatorUserResponse })
  endSessions(@Req() req: Request, @Body() body: unknown) {
    return this.users.endSessions(idOf(req), parse(operatorUserChange, body).reason, currentOperator(req), sourceOf(req));
  }

  @Post("users/:userId/resend-verification")
  @HttpCode(204)
  @Requires("users.manage", "change")
  @ApiOperation({ operationId: "resendUserVerification", summary: "Send a user the verification link again" })
  @uuidParam("userId")
  @ApiNoContentResponse()
  @errors(409)
  async resendVerification(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noBody(req);
    if (!mailReady(process.env)) throw unavailable();
    const id = idOf(req);
    await this.limiter.limit(res, { name: "operator-verification-account", key: "operator:verification:account", hashed: id, max: 5, windowSeconds: 3600, failClosed: true });
    await this.users.resendVerification(id, currentOperator(req), sourceOf(req));
  }
}
