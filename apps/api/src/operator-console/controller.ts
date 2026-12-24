import { mailReady } from "@folio/config/env";
import {
  operatorAuditExport,
  operatorAuditQuery,
  operatorCode,
  operatorForgot,
  operatorLogin,
  operatorNewPassword,
  operatorPasswordChange,
  operatorPermissions,
  operatorPreferences,
  operatorProfile,
} from "@folio/contracts/operator-console";
import { Body, Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { CsrfResponse } from "../auth/public.js";
import { RateLimiter, errors, invalid, noBody, noQuery, pathId, unavailable, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { OperatorAccount } from "./account.js";
import { OperatorAudit } from "./audit.js";
import { clearSessionCookie, proof, sessionToken, setSessionCookie, sourceOf } from "./http.js";
import { SignIn, type StartedSession } from "./sign-in.js";
import {
  OperatorAuditEntryResponse,
  OperatorAuditFiltersResponse,
  OperatorAuditListResponse,
  OperatorAuthenticatorResponse,
  OperatorCodeInput,
  OperatorForgotPasswordInput,
  OperatorLoginInput,
  OperatorMeResponse,
  OperatorNewPasswordInput,
  OperatorPasswordInput,
  OperatorPreferencesInput,
  OperatorProfileInput,
  OperatorSessionListResponse,
  OperatorSignInStepResponse,
} from "./types.js";

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: Parameters<typeof invalid>[0] };
}
function parse<T>(schema: Schema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid(result.error);
  return result.data;
}

const QUARTER = 900;
const HOUR = 3600;

const textQuery = (name: string, maxLength = 2000) => ApiQuery({ name, required: false, schema: { type: "string", maxLength } });
const dayQuery = (name: string) => ApiQuery({ name, required: false, schema: { type: "string", format: "date" } });
// Decorators run from the last to the first, so the contract lists these the other way round.
const auditQueries = () =>
  applyDecorators(
    textQuery("search", 100),
    textQuery("operatorId"),
    textQuery("action"),
    textQuery("resourceType"),
    textQuery("result"),
    textQuery("businessId"),
    dayQuery("from"),
    dayQuery("to"),
    ApiQuery({ name: "sort", required: false, schema: { type: "string", enum: ["time", "-time"], default: "-time" } }),
  );
const pageQueries = () =>
  applyDecorators(
    ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000, default: 1 } }),
    ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } }),
  );

@ApiTags("operator-console")
@Controller("api/v1/operator")
export class OperatorConsoleController {
  constructor(
    @Inject(SignIn) private readonly signIn: SignIn,
    @Inject(OperatorAccount) private readonly account: OperatorAccount,
    @Inject(OperatorAudit) private readonly audit: OperatorAudit,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("csrf")
  @Requires("none", "read")
  @ApiOperation({ operationId: "getOperatorCsrf", summary: "Obtain the console's CSRF token and matching cookie" })
  @ApiOkResponse({ type: CsrfResponse })
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noQuery(req);
    return { data: { token: proof.issue(req, res) } };
  }

  @Post("login")
  @HttpCode(200)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorLogin", summary: "Sign in as an operator, first step: the password" })
  @ApiBody({ type: OperatorLoginInput })
  @ApiOkResponse({ type: OperatorSignInStepResponse })
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.byAddress(req, res, "login", 10, QUARTER);
    const { email, password } = parse(operatorLogin, body);
    await this.byAccount(res, "login", email, 10, QUARTER);
    return this.nextStep(res, await this.signIn.login(email, password, sourceOf(req)));
  }

  @Post("enrol")
  @HttpCode(200)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorEnrolCode", summary: "Get a new authenticator key for a first sign-in" })
  @ApiOkResponse({ type: OperatorAuthenticatorResponse })
  @errors(409)
  async enrol(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.byAddress(req, res, "code", 30, QUARTER);
    noBody(req);
    return { data: await this.signIn.enrol(sessionToken(req)) };
  }

  @Post("verify")
  @HttpCode(200)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorVerifyCode", summary: "Sign in as an operator, second step: the code" })
  @ApiBody({ type: OperatorCodeInput })
  @ApiOkResponse({ type: OperatorMeResponse })
  @errors(409)
  async verify(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.byAddress(req, res, "code", 30, QUARTER);
    const { code } = parse(operatorCode, body);
    const session = await this.signIn.verify(sessionToken(req), code, sourceOf(req));
    setSessionCookie(res, session.token, session.expiresAt);
    return { data: me(await this.signIn.current(session.token)) };
  }

  @Post("forgot-password")
  @HttpCode(202)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorForgotPassword", summary: "Ask for a reset link by email" })
  @ApiBody({ type: OperatorForgotPasswordInput })
  @ApiAcceptedResponse({ description: "Accepted, whether or not the account exists." })
  async forgot(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.byAddress(req, res, "forgot", 5, HOUR);
    const { email } = parse(operatorForgot, body);
    await this.byAccount(res, "forgot", email, 5, HOUR);
    if (!mailReady(process.env)) throw unavailable();
    await this.signIn.forgot(email, sourceOf(req));
  }

  @Post("reset-password")
  @HttpCode(204)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorResetPassword", summary: "Set a new password with a reset link" })
  @ApiBody({ type: OperatorNewPasswordInput })
  @ApiNoContentResponse()
  async reset(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.byAddress(req, res, "reset", 10, HOUR);
    const { token, password } = parse(operatorNewPassword, body);
    await this.signIn.reset(token, password, sourceOf(req));
    clearSessionCookie(res);
  }

  @Post("accept-invitation")
  @HttpCode(200)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorAcceptInvitation", summary: "Accept an invitation with a first password" })
  @ApiBody({ type: OperatorNewPasswordInput })
  @ApiOkResponse({ type: OperatorSignInStepResponse })
  async accept(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.byAddress(req, res, "accept", 10, HOUR);
    const { token, password } = parse(operatorNewPassword, body);
    return this.nextStep(res, await this.signIn.acceptInvitation(token, password, sourceOf(req)));
  }

  @Post("logout")
  @HttpCode(204)
  @Requires("none", "change")
  @ApiOperation({ operationId: "operatorLogout", summary: "End the operator's session" })
  @ApiNoContentResponse()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noBody(req);
    await this.signIn.logout(sessionToken(req), sourceOf(req));
    clearSessionCookie(res);
  }

  @Get("me")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "getOperatorMe", summary: "Read the signed-in operator with role and permissions" })
  @ApiOkResponse({ type: OperatorMeResponse })
  current(@Req() req: Request) {
    noQuery(req);
    return { data: me(currentOperator(req)) };
  }

  @Patch("me")
  @Requires("signed-in", "change")
  @ApiOperation({ operationId: "updateOperatorMe", summary: "Change the signed-in operator's name and job title" })
  @ApiBody({ type: OperatorProfileInput })
  @ApiOkResponse({ type: OperatorMeResponse })
  @errors(409)
  async update(@Req() req: Request, @Body() body: unknown) {
    await this.account.update(currentOperator(req), parse(operatorProfile, body), sourceOf(req));
    return { data: me(await this.signIn.current(sessionToken(req))) };
  }

  @Post("me/password")
  @HttpCode(204)
  @Requires("signed-in", "change")
  @ApiOperation({ operationId: "changeOperatorPassword", summary: "Change the signed-in operator's password" })
  @ApiBody({ type: OperatorPasswordInput })
  @ApiNoContentResponse()
  async changePassword(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const operator = currentOperator(req);
    await this.byAccount(res, "password", operator.id, 5, QUARTER);
    const { currentPassword, password } = parse(operatorPasswordChange, body);
    await this.account.changePassword(operator, currentPassword, password, sourceOf(req));
  }

  @Put("me/preferences")
  @Requires("signed-in", "change")
  @ApiOperation({ operationId: "updateOperatorPreferences", summary: "Choose which notices arrive by email" })
  @ApiBody({ type: OperatorPreferencesInput })
  @ApiOkResponse({ type: OperatorMeResponse })
  async setPreferences(@Req() req: Request, @Body() body: unknown) {
    await this.account.preferences(currentOperator(req), parse(operatorPreferences, body), sourceOf(req));
    return { data: me(await this.signIn.current(sessionToken(req))) };
  }

  @Get("me/sessions")
  @Requires("signed-in", "read")
  @ApiOperation({ operationId: "listMySessions", summary: "List the signed-in operator's own open sessions" })
  @ApiOkResponse({ type: OperatorSessionListResponse })
  sessions(@Req() req: Request) {
    noQuery(req);
    return this.account.sessions(currentOperator(req));
  }

  @Delete("me/sessions/:sessionId")
  @HttpCode(204)
  @Requires("signed-in", "change")
  @ApiOperation({ operationId: "revokeMySession", summary: "End one of the signed-in operator's own sessions" })
  @uuidParam("sessionId")
  @ApiNoContentResponse()
  async endSession(@Req() req: Request) {
    noBody(req);
    await this.account.endSession(currentOperator(req), pathId(req, "sessionId", "session"), sourceOf(req));
  }

  @Get("audit")
  @Requires("audit.view", "read")
  @ApiOperation({ operationId: "listOperatorAudit", summary: "List the operator log" })
  @pageQueries()
  @auditQueries()
  @ApiOkResponse({ type: OperatorAuditListResponse })
  list(@Req() req: Request) {
    return this.audit.list(parse(operatorAuditQuery, req.query));
  }

  @Get("audit/export")
  @Requires("audit.view", "read")
  @ApiOperation({ operationId: "exportOperatorAudit", summary: "Download the entries of a filtered log as CSV" })
  @auditQueries()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async exportAudit(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorAuditExport, req.query);
    await this.byAccount(res, "export", operator.id, 10, HOUR);
    return sendCsv(res, "audit-log", await this.audit.export(filter, operator, sourceOf(req)));
  }

  @Get("audit-filters")
  @Requires("audit.view", "read")
  @ApiOperation({ operationId: "getOperatorAuditFilters", summary: "List what the log can be filtered by" })
  @ApiOkResponse({ type: OperatorAuditFiltersResponse })
  auditFilters(@Req() req: Request) {
    noQuery(req);
    return this.audit.filters();
  }

  @Get("audit/:entryId")
  @Requires("audit.view", "read")
  @ApiOperation({ operationId: "getOperatorAuditEntry", summary: "Read one entry of the operator log" })
  @uuidParam("entryId")
  @ApiOkResponse({ type: OperatorAuditEntryResponse })
  entry(@Req() req: Request) {
    noQuery(req);
    return this.audit.get(pathId(req, "entryId", "entry"));
  }

  private nextStep(res: Response, started: StartedSession & { step: "code" | "enrol" }) {
    setSessionCookie(res, started.token, started.expiresAt);
    return { data: { step: started.step } };
  }

  private byAddress(req: Request, res: Response, action: string, max: number, windowSeconds: number) {
    return this.limiter.limit(res, { name: `operator-${action}-address`, key: `operator:${action}:address`, hashed: req.ip ?? "unknown", max, windowSeconds, failClosed: true });
  }
  private byAccount(res: Response, action: string, email: string, max: number, windowSeconds: number) {
    return this.limiter.limit(res, { name: `operator-${action}-account`, key: `operator:${action}:account`, hashed: email, max, windowSeconds, failClosed: true });
  }
}

function me({ id, name, email, jobTitle, role, permissions, preferences, version }: ReturnType<typeof currentOperator>) {
  return { id, name, email, jobTitle, role, permissions: operatorPermissions.filter((permission) => permissions.has(permission)), preferences, version };
}

function sendCsv(res: Response, name: string, { csv, rows, complete }: { csv: string; rows: number; complete: boolean }): string {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader("X-Export-Rows", String(rows));
  res.setHeader("X-Export-Complete", String(complete));
  return csv;
}
