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
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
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
import { registration, verification } from "@folio/contracts/auth";
import { AuthRequests, authError, issueCsrf } from "./http.js";
import { Registration } from "./registration.js";
import {
  AuthError,
  CsrfResponse,
  RegisterInput,
  RegisterResponse,
  VerifyInput,
  VerifyResponse,
} from "./types.js";

const mutationDocs = () =>
  applyDecorators(
    ApiCookieAuth("csrfCookie"),
    ApiHeader({ name: "Origin", required: true, description: "Configured web origin." }),
    ApiHeader({ name: "X-CSRF-Token", required: true, description: "Token returned by GET /auth/csrf." }),
    ApiBadRequestResponse({ type: AuthError, description: "Invalid input or verification link." }),
    ApiPayloadTooLargeResponse({ type: AuthError, description: "Body exceeds 256 KiB." }),
    ApiForbiddenResponse({ type: AuthError, description: "CSRF cookie, header or origin check failed." }),
    ApiTooManyRequestsResponse({
      type: AuthError,
      description: "Local attempt limit exceeded. See Retry-After.",
    }),
    ApiServiceUnavailableResponse({ type: AuthError, description: "Required dependency unavailable." }),
  );

@ApiTags("auth")
@Controller("api/v1/auth")
export class AuthController {
  constructor(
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
  @ApiConflictResponse({ type: AuthError, description: "Conflicting registration details." })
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
  @ApiOperation({ operationId: "verifyEmail", summary: "Consume a single-use verification link" })
  @ApiBody({ type: VerifyInput })
  @ApiOkResponse({ type: VerifyResponse })
  async verify(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await this.requests.check(req, res, "verify");
    const result = verification.safeParse(body);
    if (!result.success) throw authError(400, "INVALID_INPUT", "Invalid verification details.");
    return this.accounts.verify(result.data.token);
  }
}
