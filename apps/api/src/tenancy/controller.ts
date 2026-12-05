import { applyDecorators, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { createWorkspaceInput, idempotencyKey, updateWorkspaceInput } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { ApiError, apiError, idempotencyKeyRequired } from "../platform/public.js";
import {
  CreateWorkspaceInput,
  MyMembershipResponse,
  UpdateWorkspaceInput,
  WorkspaceListResponse,
  WorkspaceResponse,
} from "./types.js";
import { Workspaces } from "./workspaces.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ValidationFailure {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string; message: string }>;
}
function invalid(error: ValidationFailure) {
  const details = Object.fromEntries(
    error.issues.map((issue) => [
      String(issue.path[0] ?? "body"),
      issue.code === "unrecognized_keys" ? "Unexpected fields." : issue.message,
    ]),
  );
  return apiError(400, "INVALID_INPUT", "Check the details and try again.", details);
}
function noQuery(req: Request) {
  if (Object.keys(req.query).length) throw apiError(400, "INVALID_INPUT", "Unexpected query parameters.");
}
function workspaceId(req: Request) {
  const id = req.params.workspaceId;
  if (typeof id !== "string" || !uuid.test(id)) throw apiError(400, "INVALID_INPUT", "Invalid workspace ID.");
  return id.toLowerCase();
}

const read = () =>
  applyDecorators(
    ApiSecurity("accessCookie"),
    ApiBadRequestResponse({ type: ApiError }),
    ApiUnauthorizedResponse({ type: ApiError }),
    ApiServiceUnavailableResponse({ type: ApiError }),
  );
const command = () =>
  applyDecorators(
    ApiSecurity({ csrfCookie: [], accessCookie: [] }),
    ApiHeader({ name: "Origin", required: true, description: "Configured web origin." }),
    ApiHeader({ name: "X-CSRF-Token", required: true, description: "Token returned by GET /auth/csrf." }),
    ApiBadRequestResponse({ type: ApiError }),
    ApiUnauthorizedResponse({ type: ApiError }),
    ApiForbiddenResponse({ type: ApiError }),
    ApiConflictResponse({ type: ApiError }),
    ApiPayloadTooLargeResponse({ type: ApiError }),
    ApiServiceUnavailableResponse({ type: ApiError }),
  );
const inWorkspace = () =>
  ApiParam({ name: "workspaceId", required: true, schema: { type: "string", format: "uuid" } });

@ApiTags("tenancy")
@Controller("api/v1/workspaces")
export class TenancyController {
  constructor(
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
    @Inject(Workspaces) private readonly workspaces: Workspaces,
  ) {}

  @Get()
  @read()
  @ApiOperation({ operationId: "listMyWorkspaces", summary: "List the signed-in user's workspaces" })
  @ApiOkResponse({ type: WorkspaceListResponse })
  async list(@Req() req: Request) {
    noQuery(req);
    const { userId } = await this.auth.authenticate(req);
    return this.workspaces.listMine(userId);
  }

  @Post()
  @command()
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
  })
  @ApiOperation({ operationId: "createWorkspace", summary: "Create a workspace and become its Owner" })
  @ApiBody({ type: CreateWorkspaceInput })
  @ApiCreatedResponse({ type: WorkspaceResponse })
  @ApiTooManyRequestsResponse({ type: ApiError })
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.auth.assertBrowserCommand(req);
    const { userId } = await this.auth.authenticate(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createWorkspaceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.workspaces.create(res, userId, key, input.data);
    res.status(result.status);
    return result.body;
  }

  @Get(":workspaceId")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getWorkspace", summary: "Read workspace settings" })
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async get(@Req() req: Request) {
    noQuery(req);
    const { userId } = await this.auth.authenticate(req);
    return this.workspaces.get(userId, workspaceId(req));
  }

  @Patch(":workspaceId")
  @HttpCode(200)
  @command()
  @inWorkspace()
  @ApiOperation({ operationId: "updateWorkspace", summary: "Change workspace settings" })
  @ApiBody({ type: UpdateWorkspaceInput })
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async update(@Req() req: Request) {
    this.auth.assertBrowserCommand(req);
    const { userId } = await this.auth.authenticate(req);
    const id = workspaceId(req);
    const input = updateWorkspaceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.workspaces.update(userId, id, input.data);
  }

  @Get(":workspaceId/me")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getMyMembership", summary: "Read the caller's membership and permissions" })
  @ApiOkResponse({ type: MyMembershipResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async me(@Req() req: Request) {
    noQuery(req);
    const { userId } = await this.auth.authenticate(req);
    return this.workspaces.myMembership(userId, workspaceId(req));
  }
}
