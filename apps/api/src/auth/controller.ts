import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiSecurity,
  ApiUnauthorizedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { forgotInput, resetInput, loginInput, registration, sessionCommand, verification } from "@folio/contracts/auth";
import { AuthRequests, authError, clientAddress, cookieName, cookieOptions, issueCsrf, sessionCookie as cookie } from "./http.js";
import { sourceOf } from "./security-events.js";
import { Sessions } from "./sessions.js";
import { Registration } from "./registration.js";
import {
  ForgotPasswordInput, ResetPasswordInput,
  LoginInput,
  SessionCommand,
  IdentityResponse,
  AuthError,
  CsrfResponse,
  MfaChallengeResponse,
  RegisterInput,
  RegisterResponse,
  VerifyInput,
  VerifyResponse,
} from "./types.js";

export const mutationDocs = (session?: "accessCookie" | "refreshCookie") =>
  applyDecorators(
    ApiSecurity(session ? { csrfCookie: [], [session]: [] } : { csrfCookie: [] }),
    ApiHeader({
      name: "Origin",
      required: true,
      description: "Configured web origin.",
    }),
    ApiHeader({
      name: "X-CSRF-Token",
      required: true,
      description: "Token returned by GET /auth/csrf.",
    }),
    ApiBadRequestResponse({
      type: AuthError,
      description: "Invalid input or verification link.",
    }),
    ApiPayloadTooLargeResponse({
      type: AuthError,
      description: "Body exceeds 256 KiB.",
    }),
    ApiForbiddenResponse({
      type: AuthError,
      description: "CSRF cookie, header or origin check failed.",
    }),
    ApiTooManyRequestsResponse({
      type: AuthError,
      description: "Local attempt limit exceeded. See Retry-After.",
    }),
    ApiServiceUnavailableResponse({
      type: AuthError,
      description: "Required dependency unavailable.",
    }),
  );

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(AuthRequests) private readonly requests: AuthRequests,
    @Inject(Registration) private readonly accounts: Registration,
  ) {}

  @Get("csrf")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "getRegistrationCsrf",
    summary: "Obtain a browser CSRF token and matching cookie",
  })
  @ApiOkResponse({ type: CsrfResponse })
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return { data: { token: issueCsrf(req, res) } };
  }

  @Post("register")
  @mutationDocs()
  @ApiOperation({
    operationId: "register",
    summary: "Create an unverified account and send a verification link",
    description:
      "An unverified account with matching credentials may request a new link. Each accepted request creates a verification challenge. No session is issued.",
  })
  @ApiBody({ type: RegisterInput })
  @ApiCreatedResponse({ type: RegisterResponse })
  @ApiConflictResponse({
    type: AuthError,
    description: "Conflicting registration details.",
  })
  async register(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "register");
    const result = registration.safeParse(body);
    if (!result.success) {
      const details = Object.fromEntries(
        result.error.issues.map((issue) => [
          issue.path[0] ?? "body",
          issue.code === "unrecognized_keys" ? "Unexpected fields." : issue.message,
        ]),
      );
      throw authError(400, "INVALID_INPUT", "Check the registration details.", details);
    }
    return this.accounts.register(result.data);
  }

  @Post("verify")
  @HttpCode(200)
  @mutationDocs()
  @ApiOperation({
    operationId: "verifyEmail",
    summary: "Consume a single-use verification link",
  })
  @ApiBody({ type: VerifyInput })
  @ApiOkResponse({ type: VerifyResponse })
  async verify(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "verify");
    const result = verification.safeParse(body);
    if (!result.success) throw authError(400, "INVALID_INPUT", "Invalid verification details.");
    return this.accounts.verify(result.data.token, sourceOf(req));
  }

  @Post("forgot-password")
  @HttpCode(202)
  @mutationDocs()
  @ApiOperation({ operationId: "forgotPassword", summary: "Request a password reset link" })
  @ApiBody({ type: ForgotPasswordInput })
  @ApiAcceptedResponse({ description: "Recovery request accepted." })
  async forgot(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "forgot");
    const input = forgotInput.safeParse(body);
    if (!input.success) throw authError(400, "INVALID_INPUT", "Check the email address.");
    await this.requests.recoveryAccount(res, "forgot", input.data.email);
    await this.accounts.forgot(input.data.email, sourceOf(req));
  }

  @Post("reset-password")
  @HttpCode(204)
  @mutationDocs()
  @ApiOperation({ operationId: "resetPassword", summary: "Set a new password using a recovery link" })
  @ApiBody({ type: ResetPasswordInput })
  @ApiNoContentResponse()
  async reset(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "reset");
    const input = resetInput.safeParse(body);
    if (!input.success) throw authError(400, "INVALID_INPUT", "Check the reset details.");
    const challenge = await this.accounts.findReset(input.data.token);
    await this.requests.recoveryAccount(res, "reset", challenge.userId);
    await this.accounts.reset(challenge, input.data.password, sourceOf(req));
  }

  @Post("login")
  @HttpCode(200)
  @mutationDocs()
  @ApiOperation({
    operationId: "login",
    summary: "Authenticate a verified account",
  })
  @ApiBody({ type: LoginInput })
  @ApiOkResponse({ type: IdentityResponse })
  @ApiAcceptedResponse({ type: MfaChallengeResponse, description: "The password is right and a code is needed. No session yet." })
  @ApiUnauthorizedResponse({ type: AuthError })
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "login");
    const input = loginInput.safeParse(body);
    if (!input.success) throw authError(400, "INVALID_INPUT", "Check the email and password.");
    await this.requests.loginAccount(res, input.data.email);
    const result = await this.sessions.login(input.data.email, input.data.password, sourceOf(req));
    if ("challengeToken" in result) {
      res.status(202);
      return { data: { status: "MFA_REQUIRED", challengeToken: result.challengeToken, expiresAt: result.challengeExpiresAt.toISOString() } };
    }
    setCookies(res, result);
    return { data: result.data };
  }

  @Post("demo")
  @HttpCode(200)
  @mutationDocs()
  @ApiOperation({ operationId: "startDemo", summary: "Sign in to the shared, read-only demo account" })
  @ApiBody({ type: SessionCommand })
  @ApiOkResponse({ type: IdentityResponse })
  @ApiNotFoundResponse({ type: AuthError, description: "This server has no demo." })
  async demo(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "demo");
    validateCommand(body);
    const result = await this.sessions.demo(sourceOf(req));
    setCookies(res, result);
    return { data: result.data };
  }

  @Post("refresh")
  @HttpCode(200)
  @mutationDocs("refreshCookie")
  @ApiOperation({ operationId: "refresh", summary: "Rotate a session" })
  @ApiBody({ type: SessionCommand })
  @ApiOkResponse({ type: IdentityResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "refresh");
    validateCommand(body);
    const result = await this.sessions.change(cookie(req, "refresh"), "refresh", sourceOf(req));
    if (!result.access) throw authError(503, "UNAVAILABLE", "Unable to refresh session.");
    setCookies(res, result);
    return { data: result.data };
  }

  @Post("logout")
  @HttpCode(204)
  @mutationDocs("refreshCookie")
  @ApiOperation({ operationId: "logout", summary: "Revoke a session family" })
  @ApiBody({ type: SessionCommand })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: AuthError })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "logout");
    validateCommand(body);
    await this.sessions.change(cookie(req, "refresh"), "logout", sourceOf(req));
    for (const kind of ["access", "refresh"] as const) res.clearCookie(cookieName(kind), cookieOptions());
  }

  @Get("me")
  @ApiOperation({
    operationId: "getCurrentIdentity",
    summary: "Read the signed-in account",
  })
  @ApiSecurity("accessCookie")
  @ApiOkResponse({ type: IdentityResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiBadRequestResponse({ type: AuthError })
  @ApiServiceUnavailableResponse({ type: AuthError })
  @ApiTooManyRequestsResponse({ type: AuthError })
  async me(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (Object.keys(req.query).length) throw authError(400, "INVALID_INPUT", "Unexpected query parameters.");
    const result = await this.sessions.current(cookie(req, "access"));
    await this.requests.identity(res, result.data.demo ? `demo:${clientAddress(req)}` : result.data.id);
    return result;
  }
}

export function validateCommand(body: unknown) {
  if (!sessionCommand.safeParse(body).success)
    throw authError(400, "INVALID_INPUT", "Send an empty JSON object.");
}
export function setCookies(res: Response, session: { access: string; refresh: string; expiresAt: Date }) {
  res.cookie(cookieName("access"), session.access, {
    ...cookieOptions(),
    expires: new Date(Math.min(Date.now() + 900_000, session.expiresAt.getTime())),
  });
  res.cookie(cookieName("refresh"), session.refresh, {
    ...cookieOptions(),
    expires: session.expiresAt,
  });
}
