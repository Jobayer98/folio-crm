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
  ApiQuery,
  ApiPayloadTooLargeResponse,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import {
  createWorkspaceInput,
  idempotencyKey,
  listMembershipsQuery,
  updateMembershipInput,
  updateWorkspaceInput,
} from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { ApiError, apiError, idempotencyKeyRequired } from "../platform/public.js";
import {
  CreateWorkspaceInput,
  MemberListResponse,
  MemberResponse,
  MyMembershipResponse,
  UpdateMembershipInput,
  UpdateWorkspaceInput,
  WorkspaceListResponse,
  WorkspaceResponse,
} from "./types.js";
import { Memberships } from "./memberships.js";
import { RequirePermission, actorOf } from "./pipeline.js";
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
    @Inject(Memberships) private readonly memberships: Memberships,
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
  @RequirePermission("workspace.settings.read")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getWorkspace", summary: "Read workspace settings" })
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async get(@Req() req: Request) {
    noQuery(req);
    return this.workspaces.get(actorOf(req));
  }

  @Patch(":workspaceId")
  @RequirePermission("workspace.settings.update")
  @HttpCode(200)
  @command()
  @inWorkspace()
  @ApiOperation({ operationId: "updateWorkspace", summary: "Change workspace settings" })
  @ApiBody({ type: UpdateWorkspaceInput })
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async update(@Req() req: Request) {
    const input = updateWorkspaceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.workspaces.update(actorOf(req), input.data);
  }

  @Get(":workspaceId/me")
  @RequirePermission("members.read")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getMyMembership", summary: "Read the caller's membership and permissions" })
  @ApiOkResponse({ type: MyMembershipResponse })
  @ApiNotFoundResponse({ type: ApiError })
  me(@Req() req: Request) {
    noQuery(req);
    return this.workspaces.myMembership(actorOf(req));
  }

  @Get(":workspaceId/memberships")
  @RequirePermission("members.read")
  @read()
  // Swagger lists parameters in reverse decorator order; this yields workspaceId, status, cursor, limit.
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["ACTIVE", "DEACTIVATED"] } })
  @inWorkspace()
  @ApiOperation({ operationId: "listMemberships", summary: "List the workspace's members" })
  @ApiOkResponse({ type: MemberListResponse })
  @ApiForbiddenResponse({ type: ApiError })
  @ApiNotFoundResponse({ type: ApiError })
  async listMembers(@Req() req: Request) {
    const query = listMembershipsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.memberships.list(actorOf(req), query.data);
  }

  @Patch(":workspaceId/memberships/:membershipId")
  @RequirePermission("members.role.update", "members.deactivate")
  @HttpCode(200)
  @command()
  @ApiParam({ name: "membershipId", required: true, schema: { type: "string", format: "uuid" } })
  @inWorkspace()
  @ApiOperation({ operationId: "updateMembership", summary: "Change a member's role or deactivate them" })
  @ApiBody({ type: UpdateMembershipInput })
  @ApiOkResponse({ type: MemberResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async updateMember(@Req() req: Request) {
    const membershipId = req.params.membershipId;
    if (typeof membershipId !== "string" || !uuid.test(membershipId)) {
      throw apiError(400, "INVALID_INPUT", "Invalid membership ID.");
    }
    const input = updateMembershipInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.memberships.update(actorOf(req), membershipId.toLowerCase(), input.data);
  }
}
