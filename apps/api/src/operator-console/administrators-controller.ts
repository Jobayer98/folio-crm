import { mailReady } from "@folio/config/env";
import { operatorInvite, operatorListExport, operatorListQuery, operatorRoleChange, operatorRoleCreate, operatorRoleUpdate, operatorSessionsQuery, operatorStateChange } from "@folio/contracts/operator-console";
import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noBody, noQuery, pathId, unavailable, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import { Operators } from "./operators.js";
import { limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";
import { OperatorRoles } from "./roles.js";
import {
  OperatorInviteInput, OperatorListResponse, OperatorResponse, OperatorRoleChangeInput, OperatorRoleInput, OperatorRoleListResponse, OperatorRoleResponse,
  OperatorRoleUpdateInput, OperatorSessionPageResponse, OperatorStateChangeInput, OperatorSummaryResponse,
} from "./types.js";

const sortQuery = (values: string[], preset: string) => ApiQuery({ name: "sort", required: false, schema: { type: "string", enum: values, default: preset } });
const operatorQueries = () =>
  applyDecorators(textQuery("search", 100), textQuery("roleId"), textQuery("status"), sortQuery(["name", "-name", "role", "-role", "status", "-status", "active", "-active"], "-active"));
const sessionQueries = () => applyDecorators(textQuery("search", 100), textQuery("operatorId"), sortQuery(["seen", "-seen"], "-seen"));

/** The people who run the platform, their sessions and their roles. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class AdministratorsController {
  constructor(
    @Inject(Operators) private readonly operators: Operators,
    @Inject(OperatorRoles) private readonly roles: OperatorRoles,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("operators")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "listOperators", summary: "List administrators" })
  @pageQueries()
  @operatorQueries()
  @ApiOkResponse({ type: OperatorListResponse })
  list(@Req() req: Request) {
    return this.operators.list(parse(operatorListQuery, req.query));
  }

  @Get("operators/export")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "exportOperators", summary: "Download the filtered administrators as CSV" })
  @operatorQueries()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorListExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "administrators", await this.operators.export(filter, operator, sourceOf(req)));
  }

  @Get("operators-summary")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "getOperatorSummary", summary: "Count administrators, roles and sessions" })
  @ApiOkResponse({ type: OperatorSummaryResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.operators.counts();
  }

  @Post("operators")
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "inviteOperator", summary: "Invite an administrator" })
  @ApiBody({ type: OperatorInviteInput })
  @ApiCreatedResponse({ type: OperatorResponse })
  @errors(409)
  invite(@Req() req: Request, @Body() body: unknown) {
    const input = parse(operatorInvite, body);
    if (!mailReady(process.env)) throw unavailable();
    return this.operators.invite(input, currentOperator(req), sourceOf(req));
  }

  @Get("operators/:operatorId")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "getOperator", summary: "Read an administrator" })
  @uuidParam("operatorId")
  @ApiOkResponse({ type: OperatorResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.operators.get(pathId(req, "operatorId", "administrator"));
  }

  @Post("operators/:operatorId/resend-invitation")
  @HttpCode(204)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "resendOperatorInvitation", summary: "Send an invitation again" })
  @uuidParam("operatorId")
  @ApiNoContentResponse()
  @errors(409)
  async resend(@Req() req: Request) {
    noBody(req);
    if (!mailReady(process.env)) throw unavailable();
    await this.operators.resendInvitation(pathId(req, "operatorId", "administrator"), currentOperator(req), sourceOf(req));
  }

  @Put("operators/:operatorId/role")
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "changeOperatorRole", summary: "Change an administrator's role" })
  @uuidParam("operatorId")
  @ApiBody({ type: OperatorRoleChangeInput })
  @ApiOkResponse({ type: OperatorResponse })
  @errors(409)
  changeRole(@Req() req: Request, @Body() body: unknown) {
    return this.operators.changeRole(pathId(req, "operatorId", "administrator"), parse(operatorRoleChange, body), currentOperator(req), sourceOf(req));
  }

  @Post("operators/:operatorId/suspend")
  @HttpCode(200)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "suspendOperator", summary: "Suspend an administrator" })
  @uuidParam("operatorId")
  @ApiBody({ type: OperatorStateChangeInput })
  @ApiOkResponse({ type: OperatorResponse })
  @errors(409)
  suspend(@Req() req: Request, @Body() body: unknown) {
    return this.operators.suspend(pathId(req, "operatorId", "administrator"), parse(operatorStateChange, body), currentOperator(req), sourceOf(req));
  }

  @Post("operators/:operatorId/restore")
  @HttpCode(200)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "restoreOperator", summary: "Restore a suspended administrator" })
  @uuidParam("operatorId")
  @ApiBody({ type: OperatorStateChangeInput })
  @ApiOkResponse({ type: OperatorResponse })
  @errors(409)
  restore(@Req() req: Request, @Body() body: unknown) {
    return this.operators.restore(pathId(req, "operatorId", "administrator"), parse(operatorStateChange, body), currentOperator(req), sourceOf(req));
  }

  @Post("operators/:operatorId/unlock")
  @HttpCode(200)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "unlockOperator", summary: "Unlock an administrator after failed sign-ins" })
  @uuidParam("operatorId")
  @ApiBody({ type: OperatorStateChangeInput })
  @ApiOkResponse({ type: OperatorResponse })
  @errors(409)
  unlock(@Req() req: Request, @Body() body: unknown) {
    return this.operators.unlock(pathId(req, "operatorId", "administrator"), parse(operatorStateChange, body), currentOperator(req), sourceOf(req));
  }

  @Post("operators/:operatorId/reset-code")
  @HttpCode(200)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "resetOperatorCode", summary: "Remove an administrator's authenticator" })
  @uuidParam("operatorId")
  @ApiBody({ type: OperatorStateChangeInput })
  @ApiOkResponse({ type: OperatorResponse })
  @errors(409)
  resetCode(@Req() req: Request, @Body() body: unknown) {
    return this.operators.resetCode(pathId(req, "operatorId", "administrator"), parse(operatorStateChange, body), currentOperator(req), sourceOf(req));
  }

  @Get("operator-sessions")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "listOperatorSessions", summary: "List all administrators' open sessions" })
  @pageQueries()
  @sessionQueries()
  @ApiOkResponse({ type: OperatorSessionPageResponse })
  sessions(@Req() req: Request) {
    return this.operators.sessions(parse(operatorSessionsQuery, req.query), currentOperator(req));
  }

  @Delete("operator-sessions/:sessionId")
  @HttpCode(204)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "revokeOperatorSession", summary: "End an administrator's session" })
  @uuidParam("sessionId")
  @ApiNoContentResponse()
  async endSession(@Req() req: Request) {
    noBody(req);
    await this.operators.endSession(pathId(req, "sessionId", "session"), currentOperator(req), sourceOf(req));
  }

  @Get("operator-roles")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "listOperatorRoles", summary: "List roles with their permissions and holders" })
  @ApiOkResponse({ type: OperatorRoleListResponse })
  listRoles(@Req() req: Request) {
    noQuery(req);
    return this.roles.list();
  }

  @Post("operator-roles")
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "createOperatorRole", summary: "Create a custom role" })
  @ApiBody({ type: OperatorRoleInput })
  @ApiCreatedResponse({ type: OperatorRoleResponse })
  @errors(409)
  createRole(@Req() req: Request, @Body() body: unknown) {
    return this.roles.create(parse(operatorRoleCreate, body), currentOperator(req), sourceOf(req));
  }

  @Get("operator-roles/:roleId")
  @Requires("admins.view", "read")
  @ApiOperation({ operationId: "getOperatorRole", summary: "Read a role" })
  @uuidParam("roleId")
  @ApiOkResponse({ type: OperatorRoleResponse })
  getRole(@Req() req: Request) {
    noQuery(req);
    return this.roles.get(pathId(req, "roleId", "role"));
  }

  @Put("operator-roles/:roleId")
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "updateOperatorRole", summary: "Change a custom role" })
  @uuidParam("roleId")
  @ApiBody({ type: OperatorRoleUpdateInput })
  @ApiOkResponse({ type: OperatorRoleResponse })
  @errors(409)
  updateRole(@Req() req: Request, @Body() body: unknown) {
    return this.roles.update(pathId(req, "roleId", "role"), parse(operatorRoleUpdate, body), currentOperator(req), sourceOf(req));
  }

  @Delete("operator-roles/:roleId")
  @HttpCode(204)
  @Requires("admins.manage", "change")
  @ApiOperation({ operationId: "deleteOperatorRole", summary: "Delete a custom role that nobody holds" })
  @uuidParam("roleId")
  @ApiNoContentResponse()
  @errors(409)
  async deleteRole(@Req() req: Request) {
    noQuery(req);
    noBody(req);
    await this.roles.remove(pathId(req, "roleId", "role"), currentOperator(req), sourceOf(req));
  }
}
