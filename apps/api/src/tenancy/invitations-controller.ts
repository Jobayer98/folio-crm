import { Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { createInvitationInput, invitationTokenInput, listInvitationsQuery } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { Invitations } from "./invitations.js";
import { RequirePermission, actorOf } from "./pipeline.js";
import {
  CreateInvitationInput,
  InvitationAcceptanceResponse,
  InvitationListResponse,
  InvitationPreviewResponse,
  InvitationResponse,
  InvitationTokenInput,
} from "./types.js";

/** Invitation management inside a workspace (REQ-TEN-005, 006). Every route runs the workspace pipeline first. */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/invitations")
export class InvitationsController {
  constructor(@Inject(Invitations) private readonly invitations: Invitations) {}

  @Get()
  @RequirePermission("invitations.manage")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listInvitations", summary: "List pending invitations" })
  @ApiOkResponse({ type: InvitationListResponse })
  @errors(400, 401, 403, 404, 503)
  async list(@Req() req: Request) {
    const query = listInvitationsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.invitations.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("invitations.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createInvitation", summary: "Invite an email address to the workspace" })
  @ApiBody({ type: CreateInvitationInput })
  @ApiCreatedResponse({ type: InvitationResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noQuery(req);
    const input = createInvitationInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.invitations.create(actorOf(req), res, input.data);
  }

  @Post(":invitationId/resend")
  @RequirePermission("invitations.manage")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("invitationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "resendInvitation", summary: "Send a pending invitation again" })
  @ApiAcceptedResponse({ type: InvitationResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  async resend(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const id = pathId(req, "invitationId", "invitation");
    noQuery(req);
    noBody(req);
    return this.invitations.resend(actorOf(req), res, id);
  }

  @Delete(":invitationId")
  @RequirePermission("invitations.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("invitationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "revokeInvitation", summary: "Revoke a pending invitation" })
  @ApiNoContentResponse()
  @errors(400, 401, 403, 404, 409, 503)
  async revoke(@Req() req: Request) {
    const id = pathId(req, "invitationId", "invitation");
    noQuery(req);
    noBody(req);
    await this.invitations.revoke(actorOf(req), id);
  }
}

/**
 * Pre-membership invitation routes (REQ-TEN-007): the caller has no membership yet, so there is no workspace
 * pipeline. Origin and CSRF, then authentication, are checked here before anything else, as for createWorkspace.
 */
@ApiTags("tenancy")
@Controller("api/v1/invitations")
export class InvitationAcceptanceController {
  constructor(
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
    @Inject(Invitations) private readonly invitations: Invitations,
  ) {}

  @Post("preview")
  @HttpCode(200)
  @commandOperation()
  @ApiOperation({ operationId: "previewInvitation", summary: "Show which workspace an invitation is for" })
  @ApiBody({ type: InvitationTokenInput })
  @ApiOkResponse({ type: InvitationPreviewResponse })
  @errors(400, 401, 403, 413, 429, 503)
  async preview(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { userId, token } = await this.caller(req);
    return this.invitations.preview(res, userId, token);
  }

  @Post("accept")
  @HttpCode(200)
  @commandOperation()
  @ApiOperation({ operationId: "acceptInvitation", summary: "Join the workspace through an invitation" })
  @ApiBody({ type: InvitationTokenInput })
  @ApiOkResponse({ type: InvitationAcceptanceResponse })
  @errors(400, 401, 403, 413, 429, 503)
  async accept(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { userId, token } = await this.caller(req);
    return this.invitations.accept(res, userId, token);
  }

  private async caller(req: Request) {
    this.auth.assertBrowserCommand(req);
    const { userId } = await this.auth.authenticate(req);
    noQuery(req);
    const input = invitationTokenInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { userId, token: input.data.token };
  }
}
