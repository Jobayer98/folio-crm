import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { mfaChallengeInput, mfaCodeInput } from "@folio/contracts/auth";
import { RequestAuthentication } from "./access.js";
import { mutationDocs, setCookies, validateCommand } from "./controller.js";
import { AuthRequests, authError, sessionCookie } from "./http.js";
import { Mfa } from "./mfa.js";
import { sourceOf } from "./security-events.js";
import { Sessions } from "./sessions.js";
import { AuthError, IdentityResponse, MfaCodeInput, MfaRecoveryCodesResponse, MfaSetupResponse, MfaStatusResponse, SessionCommand, VerifyMfaChallengeInput } from "./types.js";

const conflicts = { type: AuthError, description: "Two-step sign-in is already on, not on, or not started." };

@ApiTags("auth")
@Controller("api/v1/auth/mfa")
export class MfaController {
  constructor(
    @Inject(Mfa) private readonly mfa: Mfa,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(AuthRequests) private readonly requests: AuthRequests,
    @Inject(RequestAuthentication) private readonly access: RequestAuthentication,
  ) {}

  @Get()
  @ApiOperation({ operationId: "getMfaStatus", summary: "Read whether two-step sign-in is on" })
  @ApiSecurity("accessCookie")
  @ApiOkResponse({ type: MfaStatusResponse })
  @ApiBadRequestResponse({ type: AuthError })
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiTooManyRequestsResponse({ type: AuthError })
  @ApiServiceUnavailableResponse({ type: AuthError })
  async status(@Req() req: Request) {
    if (Object.keys(req.query).length) throw authError(400, "INVALID_INPUT", "Unexpected query parameters.");
    const { userId } = await this.access.authenticate(req);
    return { data: await this.mfa.status(userId) };
  }

  @Post("setup")
  @HttpCode(200)
  @mutationDocs("accessCookie")
  @ApiOperation({ operationId: "startMfaSetup", summary: "Make a key for an authenticator app" })
  @ApiBody({ type: SessionCommand })
  @ApiOkResponse({ type: MfaSetupResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiConflictResponse(conflicts)
  async setup(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { userId, family } = await this.command(req, res);
    validateCommand(body);
    return { data: await this.mfa.setup(userId, family) };
  }

  @Post("confirm")
  @HttpCode(200)
  @mutationDocs("accessCookie")
  @ApiOperation({ operationId: "confirmMfaSetup", summary: "Turn two-step sign-in on with a first code" })
  @ApiBody({ type: MfaCodeInput })
  @ApiOkResponse({ type: MfaRecoveryCodesResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiConflictResponse(conflicts)
  async confirm(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { userId, family } = await this.command(req, res);
    return { data: { recoveryCodes: await this.mfa.confirm(userId, family, codeIn(body), sourceOf(req)) } };
  }

  @Post("challenge")
  @HttpCode(200)
  @mutationDocs()
  @ApiOperation({ operationId: "verifyMfaChallenge", summary: "Finish a sign-in with a code" })
  @ApiBody({ type: VerifyMfaChallengeInput })
  @ApiOkResponse({ type: IdentityResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  async challenge(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    // One limit for both steps of a sign-in: asking for new challenges gives nobody more guesses.
    await this.requests.check(req, res, "login");
    const input = mfaChallengeInput.safeParse(body);
    if (!input.success) throw authError(400, "INVALID_INPUT", "Send one six-digit code or one recovery code.");
    const { challengeToken, code, recoveryCode } = input.data;
    const { userId, email } = await this.mfa.challenged(challengeToken);
    await this.requests.loginAccount(res, email);
    const proof = recoveryCode === undefined ? { code: code as string } : { recoveryCode };
    const result = await this.mfa.verify(challengeToken, userId, proof, sourceOf(req));
    setCookies(res, result);
    return { data: result.data };
  }

  @Post("disable")
  @HttpCode(204)
  @mutationDocs("accessCookie")
  @ApiOperation({ operationId: "disableMfa", summary: "Turn two-step sign-in off" })
  @ApiBody({ type: MfaCodeInput })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiConflictResponse(conflicts)
  async disable(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { userId, family } = await this.command(req, res);
    await this.mfa.disable(userId, family, codeIn(body), sourceOf(req));
  }

  @Post("recovery-codes")
  @HttpCode(200)
  @mutationDocs("accessCookie")
  @ApiOperation({ operationId: "regenerateRecoveryCodes", summary: "Replace the recovery codes" })
  @ApiBody({ type: MfaCodeInput })
  @ApiOkResponse({ type: MfaRecoveryCodesResponse })
  @ApiUnauthorizedResponse({ type: AuthError })
  @ApiConflictResponse(conflicts)
  async regenerate(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const { userId, family } = await this.command(req, res);
    return { data: { recoveryCodes: await this.mfa.renewRecoveryCodes(userId, family, codeIn(body), sourceOf(req)) } };
  }

  /**
   * A change of the caller's own account. Authentication refuses the demo account every change, so nobody can put a
   * code before the shared entry (BR-IDN-012).
   */
  private async command(req: Request, res: Response): Promise<{ userId: string; family: string }> {
    this.access.assertBrowserCommand(req);
    const { userId } = await this.access.authenticate(req);
    await this.requests.mfaAccount(res, userId);
    return { userId, family: await this.sessions.familyOf(sessionCookie(req, "access")) };
  }
}

function codeIn(body: unknown): string {
  const input = mfaCodeInput.safeParse(body);
  if (!input.success) throw authError(400, "INVALID_INPUT", "Enter the six digits of your authenticator app.", { code: "Enter the six digits." });
  return input.data.code;
}
