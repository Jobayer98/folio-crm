import { applyDecorators, Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiAcceptedResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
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
  requestErasureInput,
  updateMembershipInput,
  updateWorkspaceInput,
  workspaceMfaPolicyInput,
} from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { ApiError, Entitlements, apiError, idempotencyKeyRequired } from "../platform/public.js";
import {
  CreateWorkspaceInput,
  ErasureRequestedResponse,
  MemberListResponse,
  MemberResponse,
  MyMembershipResponse,
  RequestErasureInput,
  UpdateMembershipInput,
  UpdateWorkspaceInput,
  WorkspaceListResponse,
  WorkspaceMfaPolicyInput,
  WorkspaceMfaPolicyResponse,
  WorkspaceResponse,
  WorkspaceSuspensionResponse,
} from "./types.js";
import { Erasure } from "./erasure.js";
import { MfaPolicy } from "./mfa-policy.js";
import { Memberships } from "./memberships.js";
import { RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf } from "./pipeline.js";
import { errors, invalid, noQuery } from "../platform/public.js";
import { Suspensions } from "./suspension.js";
import { Workspaces } from "./workspaces.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const read = () =>
  applyDecorators(
    ApiSecurity("accessCookie"),
    ApiBadRequestResponse({ type: ApiError }),
    ApiUnauthorizedResponse({ type: ApiError }),
    ApiTooManyRequestsResponse({ type: ApiError }),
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
    ApiTooManyRequestsResponse({ type: ApiError }),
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
    @Inject(Erasure) private readonly erasure: Erasure,
    @Inject(MfaPolicy) private readonly mfaPolicy: MfaPolicy,
    @Inject(Suspensions) private readonly suspensions: Suspensions,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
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
  @WorksWhileSuspended("OWNER")
  @RequirePermission("workspace.settings.read")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getWorkspace", summary: "Read workspace settings" })
  @ApiOkResponse({ type: WorkspaceResponse })
  @ApiForbiddenResponse({ type: ApiError })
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
  @errors(402)
  @ApiForbiddenResponse({ type: ApiError })
  @ApiNotFoundResponse({ type: ApiError })
  async update(@Req() req: Request) {
    const input = updateWorkspaceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.workspaces.update(actorOf(req), input.data);
  }

  @Get(":workspaceId/settings")
  @RequirePermission("workspace.mfa.manage")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getWorkspaceMfaPolicy", summary: "Read whether members need two-step sign-in, and who has none" })
  @ApiOkResponse({ type: WorkspaceMfaPolicyResponse })
  @ApiForbiddenResponse({ type: ApiError })
  @ApiNotFoundResponse({ type: ApiError })
  async getMfaPolicy(@Req() req: Request): Promise<WorkspaceMfaPolicyResponse> {
    noQuery(req);
    return this.mfaPolicy.get(actorOf(req));
  }

  @Patch(":workspaceId/settings")
  @RequirePermission("workspace.mfa.manage")
  @HttpCode(200)
  @command()
  @inWorkspace()
  @ApiOperation({ operationId: "setWorkspaceMfaPolicy", summary: "Require two-step sign-in of every member, or stop requiring it" })
  @ApiBody({ type: WorkspaceMfaPolicyInput })
  @ApiOkResponse({ type: WorkspaceMfaPolicyResponse })
  @errors(402)
  @ApiNotFoundResponse({ type: ApiError })
  async setMfaPolicy(@Req() req: Request): Promise<WorkspaceMfaPolicyResponse> {
    const input = workspaceMfaPolicyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.mfaPolicy.set(actorOf(req), input.data);
  }

  @Get(":workspaceId/me")
  @WorksWhileSuspended("OWNER")
  @RequirePermission("members.read")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getMyMembership", summary: "Read the caller's membership and permissions" })
  @ApiOkResponse({ type: MyMembershipResponse })
  @ApiForbiddenResponse({ type: ApiError })
  @ApiNotFoundResponse({ type: ApiError })
  async me(@Req() req: Request): Promise<MyMembershipResponse> {
    noQuery(req);
    const actor = actorOf(req);
    const { applies } = this.entitlements;
    return { data: { ...(await this.workspaces.myMembership(actor)), billingEnabled: applies, readOnly: applies && (await this.entitlements.isLocked(actor.workspaceId)) } };
  }

  @Get(":workspaceId/suspension")
  @WorksWhileSuspended("MEMBER")
  @RequirePermission("members.read")
  @read()
  @inWorkspace()
  @ApiOperation({ operationId: "getWorkspaceSuspension", summary: "Read since when the workspace is suspended and who can help" })
  @ApiOkResponse({ type: WorkspaceSuspensionResponse })
  @ApiForbiddenResponse({ type: ApiError })
  @ApiNotFoundResponse({ type: ApiError })
  async suspension(@Req() req: Request): Promise<WorkspaceSuspensionResponse> {
    noQuery(req);
    return this.suspensions.get(actorOf(req));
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
  @WorksWhenLocked()
  @RequirePermission("members.role.update", "members.deactivate")
  @HttpCode(200)
  @command()
  @ApiParam({ name: "membershipId", required: true, schema: { type: "string", format: "uuid" } })
  @inWorkspace()
  @ApiOperation({ operationId: "updateMembership", summary: "Change a member's role or deactivate them" })
  @ApiBody({ type: UpdateMembershipInput })
  @ApiOkResponse({ type: MemberResponse })
  @errors(402)
  @ApiNotFoundResponse({ type: ApiError })
  async updateMember(@Req() req: Request) {
    const membershipId = req.params.membershipId;
    if (typeof membershipId !== "string" || !uuid.test(membershipId)) {
      throw apiError(400, "INVALID_INPUT", "Invalid membership ID.");
    }
    const input = updateMembershipInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const actor = actorOf(req);
    // Deactivating takes access away and always works; a new role may give access, so it waits for the payment.
    if (input.data.role) await this.entitlements.assertUnlocked(actor.workspaceId);
    return this.memberships.update(actor, membershipId.toLowerCase(), input.data);
  }

  @Post(":workspaceId/erasure")
  @WorksWhileSuspended("OWNER")
  @WorksWhenLocked()
  @RequirePermission("workspace.erase")
  @HttpCode(202)
  @command()
  @inWorkspace()
  @ApiOperation({ operationId: "requestErasure", summary: "Request permanent erasure of the workspace" })
  @ApiBody({ type: RequestErasureInput })
  @ApiAcceptedResponse({ type: ErasureRequestedResponse })
  @ApiNotFoundResponse({ type: ApiError })
  async requestErasure(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noQuery(req);
    const input = requestErasureInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.erasure.request(res, actorOf(req), input.data);
  }

  @Delete(":workspaceId/erasure")
  @HttpCode(204)
  @command()
  @inWorkspace()
  @ApiOperation({ operationId: "cancelErasure", summary: "Cancel a pending erasure" })
  @ApiNoContentResponse({ description: "Erasure cancelled; the workspace is Active again." })
  @ApiNotFoundResponse({ type: ApiError })
  async cancelErasure(@Req() req: Request): Promise<void> {
    const workspaceId = req.params.workspaceId;
    if (typeof workspaceId !== "string" || !uuid.test(workspaceId)) {
      throw apiError(400, "INVALID_INPUT", "Invalid workspace ID.");
    }
    noQuery(req);
    await this.erasure.cancel(req, workspaceId.toLowerCase());
  }
}
