import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  channelVersionInput,
  createInboxInput,
  linkConversationInput,
  setInboxChannelsInput,
  setInboxMembersInput,
  startMailboxConnectionInput,
  updateInboxInput,
} from "@folio/contracts/communication";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { ChannelAccounts } from "./accounts.js";
import { ConversationLinks } from "./conversations.js";
import { Inboxes } from "./inboxes.js";
import {
  ChannelAccountListResponse,
  ChannelAccountResponse,
  ChannelVersionInput,
  ConversationLinkResponse,
  CreateInboxInput,
  InboxListResponse,
  InboxResponse,
  LinkConversationInput,
  MailboxConnectionStartResponse,
  MailboxProviderListResponse,
  SetInboxChannelsInput,
  SetInboxMembersInput,
  StartMailboxConnectionInput,
  UpdateInboxInput,
} from "./types.js";

/**
 * Mailbox accounts (BR-COM-001). Every member holds `mailbox.connect` for their own mailbox; shared mailboxes are
 * visible to, and managed by, Owners and Admins only, which the service checks.
 */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId/channel-accounts")
export class ChannelAccountsController {
  constructor(
    @Inject(ChannelAccounts) private readonly accounts: ChannelAccounts,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
  ) {}

  @Get()
  @RequirePermission("mailbox.connect")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listChannelAccounts", summary: "List your own mailboxes, and shared ones for an Owner or Admin" })
  @ApiOkResponse({ type: ChannelAccountListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<ChannelAccountListResponse> {
    noQuery(req);
    return this.accounts.list(actorOf(req));
  }

  @Get("providers")
  @RequirePermission("mailbox.connect")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listMailboxProviders", summary: "List the mailbox providers this server offers" })
  @ApiOkResponse({ type: MailboxProviderListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  providers(@Req() req: Request): MailboxProviderListResponse {
    noQuery(req);
    return this.accounts.providerList();
  }

  @Post("connect")
  @RequirePermission("mailbox.connect")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "startMailboxConnection", summary: "Start connecting your own mailbox, or a shared one as an Owner or Admin" })
  @ApiBody({ type: StartMailboxConnectionInput })
  @ApiOkResponse({ type: MailboxConnectionStartResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async start(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MailboxConnectionStartResponse> {
    noQuery(req);
    const input = startMailboxConnectionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.accounts.start(actorOf(req), res, await this.auth.sessionKey(req), input.data);
  }

  @Get(":accountId")
  @RequirePermission("mailbox.connect")
  @readOperation()
  @uuidParam("accountId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getChannelAccount", summary: "Read a mailbox and its health" })
  @ApiOkResponse({ type: ChannelAccountResponse })
  @errors(400, 401, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<ChannelAccountResponse> {
    const accountId = pathId(req, "accountId", "mailbox");
    noQuery(req);
    return this.accounts.get(actorOf(req), accountId);
  }

  @Post(":accountId/pause")
  @RequirePermission("mailbox.connect")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("accountId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "pauseChannelAccount", summary: "Pause a mailbox: no sync or sending until resumed" })
  @ApiBody({ type: ChannelVersionInput })
  @ApiOkResponse({ type: ChannelAccountResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  pause(@Req() req: Request): Promise<ChannelAccountResponse> {
    const { accountId, expectedVersion } = this.versioned(req);
    return this.accounts.pause(actorOf(req), accountId, expectedVersion);
  }

  @Post(":accountId/resume")
  @RequirePermission("mailbox.connect")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("accountId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "resumeChannelAccount", summary: "Resume a paused mailbox" })
  @ApiBody({ type: ChannelVersionInput })
  @ApiOkResponse({ type: ChannelAccountResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  resume(@Req() req: Request): Promise<ChannelAccountResponse> {
    const { accountId, expectedVersion } = this.versioned(req);
    return this.accounts.resume(actorOf(req), accountId, expectedVersion);
  }

  @Post(":accountId/disconnect")
  @RequirePermission("mailbox.connect")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("accountId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "disconnectChannelAccount", summary: "Disconnect a mailbox: sync and sending stop now, access is revoked" })
  @ApiBody({ type: ChannelVersionInput })
  @ApiOkResponse({ type: ChannelAccountResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  disconnect(@Req() req: Request): Promise<ChannelAccountResponse> {
    const { accountId, expectedVersion } = this.versioned(req);
    return this.accounts.disconnect(actorOf(req), accountId, expectedVersion);
  }

  private versioned(req: Request) {
    const accountId = pathId(req, "accountId", "mailbox");
    noQuery(req);
    const input = channelVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { accountId, expectedVersion: input.data.expectedVersion };
  }
}

/** Inboxes (BR-COM-002): members see the inboxes they belong to; `inboxes.manage` (Owners, Admins) changes them. */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId/inboxes")
export class InboxesController {
  constructor(@Inject(Inboxes) private readonly inboxes: Inboxes) {}

  @Get()
  @RequirePermission("conversations.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listInboxes", summary: "List your inboxes, or every inbox for an Owner or Admin" })
  @ApiOkResponse({ type: InboxListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<InboxListResponse> {
    noQuery(req);
    return this.inboxes.list(actorOf(req));
  }

  @Post()
  @RequirePermission("inboxes.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createInbox", summary: "Create an inbox" })
  @ApiBody({ type: CreateInboxInput })
  @ApiCreatedResponse({ type: InboxResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request): Promise<InboxResponse> {
    noQuery(req);
    const input = createInboxInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.inboxes.create(actorOf(req), input.data);
  }

  @Patch(":inboxId")
  @RequirePermission("inboxes.manage")
  @commandOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateInbox", summary: "Rename an inbox, or change its team or default assignment" })
  @ApiBody({ type: UpdateInboxInput })
  @ApiOkResponse({ type: InboxResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request): Promise<InboxResponse> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    const input = updateInboxInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.inboxes.update(actorOf(req), inboxId, input.data);
  }

  @Delete(":inboxId")
  @RequirePermission("inboxes.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteInbox", summary: "Delete an inbox; its mailboxes stay connected" })
  @ApiNoContentResponse()
  @errors(400, 401, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request): Promise<void> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    noBody(req);
    await this.inboxes.delete(actorOf(req), inboxId);
  }

  @Put(":inboxId/members")
  @RequirePermission("inboxes.manage")
  @commandOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setInboxMembers", summary: "Replace an inbox's members" })
  @ApiBody({ type: SetInboxMembersInput })
  @ApiOkResponse({ type: InboxResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  setMembers(@Req() req: Request): Promise<InboxResponse> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    const input = setInboxMembersInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.inboxes.setMembers(actorOf(req), inboxId, input.data);
  }

  @Put(":inboxId/channels")
  @RequirePermission("inboxes.manage")
  @commandOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setInboxChannels", summary: "Replace the mailboxes that feed an inbox" })
  @ApiBody({ type: SetInboxChannelsInput })
  @ApiOkResponse({ type: InboxResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  setChannels(@Req() req: Request): Promise<InboxResponse> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    const input = setInboxChannelsInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.inboxes.setChannels(actorOf(req), inboxId, input.data);
  }
}

/**
 * A conversation's links to contacts, leads and companies (BR-COM-005). A member links only a conversation and a record
 * they can both see; anything else answers 404.
 */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId/conversations/:conversationId/links")
export class ConversationLinksController {
  constructor(@Inject(ConversationLinks) private readonly links: ConversationLinks) {}

  @Post()
  @RequirePermission("conversations.read")
  @commandOperation()
  @uuidParam("conversationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "linkConversation", summary: "Link a conversation to a contact, lead or company; the same record again answers 200" })
  @ApiBody({ type: LinkConversationInput })
  @ApiCreatedResponse({ type: ConversationLinkResponse })
  @ApiOkResponse({ type: ConversationLinkResponse })
  @errors(400, 401, 403, 404, 413, 429, 503)
  async link(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ConversationLinkResponse> {
    const conversationId = pathId(req, "conversationId", "conversation");
    noQuery(req);
    const input = linkConversationInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { created, link } = await this.links.link(actorOf(req), conversationId, input.data);
    res.status(created ? 201 : 200);
    return { data: link };
  }

  @Delete(":linkId")
  @RequirePermission("conversations.read")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("linkId")
  @uuidParam("conversationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "unlinkConversation", summary: "Remove a link; the conversation stays" })
  @ApiNoContentResponse()
  @errors(400, 401, 403, 404, 429, 503)
  async unlink(@Req() req: Request): Promise<void> {
    const conversationId = pathId(req, "conversationId", "conversation");
    const linkId = pathId(req, "linkId", "link");
    noQuery(req);
    noBody(req);
    await this.links.unlink(actorOf(req), conversationId, linkId);
  }
}
