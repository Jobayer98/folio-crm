import { createConversationTicketInput, createTicketInput, listTicketsQuery, saveBusinessHoursInput, saveInboxTicketSettingsInput, saveSlaPolicyInput, ticketPriorities, ticketSorts, ticketStatusFilters, updateTicketInput } from "@folio/contracts/tickets";
import { Controller, Get, HttpCode, Inject, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { commandOperation, errors, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { InboxTickets } from "./inbox-tickets.js";
import { SlaSettings } from "./sla-settings.js";
import { Tickets } from "./tickets.js";
import {
  CreateConversationTicketInput,
  CreateTicketInput,
  InboxTicketSettingsResponse,
  SaveBusinessHoursInput,
  SaveInboxTicketSettingsInput,
  SaveSlaPolicyInput,
  SupportSettingsResponse,
  TicketDetailResponse,
  TicketListResponse,
  TicketResponse,
  UpdateTicketInput,
} from "./types.js";

/** Tickets of the workspace's customers. Who sees which one is the ticket scope's to say (BR-SUP-005). */
@ApiTags("support")
@Controller("api/v1/workspaces/:workspaceId/tickets")
@PartOf("support")
export class TicketsController {
  constructor(@Inject(Tickets) private readonly tickets: Tickets) {}

  @Get()
  @RequirePermission("tickets.read")
  @readOperation()
  @ApiQuery({ name: "conversationId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "teamId", required: false, schema: { type: "string", maxLength: 36 } })
  @ApiQuery({ name: "assignee", required: false, schema: { type: "string", maxLength: 36 } })
  @ApiQuery({ name: "priority", required: false, schema: { type: "string", enum: [...ticketPriorities] } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: [...ticketStatusFilters], default: "ACTIVE" } })
  @ApiQuery({ name: "sort", required: false, schema: { type: "string", enum: [...ticketSorts], default: "newest" } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTickets", summary: "List the tickets the caller can see" })
  @ApiOkResponse({ type: TicketListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<TicketListResponse> {
    const query = listTicketsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.tickets.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("tickets.write")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTicket", summary: "Create a ticket for a contact" })
  @ApiBody({ type: CreateTicketInput })
  @ApiCreatedResponse({ type: TicketResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request): Promise<TicketResponse> {
    noQuery(req);
    const input = createTicketInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tickets.create(actorOf(req), input.data);
  }

  @Get(":ticketId")
  @RequirePermission("tickets.read")
  @readOperation()
  @uuidParam("ticketId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getTicket", summary: "Get a ticket with its history" })
  @ApiOkResponse({ type: TicketDetailResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<TicketDetailResponse> {
    const ticketId = pathId(req, "ticketId", "ticket");
    noQuery(req);
    return this.tickets.get(actorOf(req), ticketId);
  }

  @Patch(":ticketId")
  @RequirePermission("tickets.write")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("ticketId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateWorkspaceTicket", summary: "Change, assign or move a ticket" })
  @ApiBody({ type: UpdateTicketInput })
  @ApiOkResponse({ type: TicketResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request): Promise<TicketResponse> {
    const ticketId = pathId(req, "ticketId", "ticket");
    noQuery(req);
    const input = updateTicketInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tickets.update(actorOf(req), ticketId, input.data);
  }
}

/** The ticket of one conversation. The service also asks for the conversation's own permission and scope. */
@ApiTags("support")
@Controller("api/v1/workspaces/:workspaceId/conversations/:conversationId/ticket")
@PartOf("support")
export class ConversationTicketController {
  constructor(@Inject(Tickets) private readonly tickets: Tickets) {}

  @Post()
  @RequirePermission("tickets.write")
  @commandOperation()
  @uuidParam("conversationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTicketFromConversation", summary: "Turn a conversation into a ticket" })
  @ApiBody({ type: CreateConversationTicketInput })
  @ApiCreatedResponse({ type: TicketResponse })
  @ApiOkResponse({ type: TicketResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TicketResponse> {
    const conversationId = pathId(req, "conversationId", "conversation");
    noQuery(req);
    const input = createConversationTicketInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { created, body } = await this.tickets.createFromConversation(actorOf(req), conversationId, input.data);
    if (!created) res.status(200);
    return body;
  }
}

/** Whether an inbox creates tickets (BR-SUP-006): part of setting up inboxes, so it takes that permission. */
@ApiTags("support")
@Controller("api/v1/workspaces/:workspaceId/inboxes/:inboxId/tickets")
@PartOf("support")
export class InboxTicketsController {
  constructor(@Inject(InboxTickets) private readonly settings: InboxTickets) {}

  @Get()
  @RequirePermission("inboxes.manage")
  @readOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getInboxTicketSettings", summary: "Whether an inbox creates tickets" })
  @ApiOkResponse({ type: InboxTicketSettingsResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<InboxTicketSettingsResponse> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    return this.settings.get(actorOf(req), inboxId);
  }

  @Put()
  @RequirePermission("inboxes.manage")
  @commandOperation()
  @uuidParam("inboxId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveInboxTicketSettings", summary: "Let an inbox create a ticket for each new conversation" })
  @ApiBody({ type: SaveInboxTicketSettingsInput })
  @ApiOkResponse({ type: InboxTicketSettingsResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  save(@Req() req: Request): Promise<InboxTicketSettingsResponse> {
    const inboxId = pathId(req, "inboxId", "inbox");
    noQuery(req);
    const input = saveInboxTicketSettingsInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.settings.save(actorOf(req), inboxId, input.data);
  }
}

/** Response targets and business hours (BR-SUP-003, BR-SUP-008). */
@ApiTags("support")
@Controller("api/v1/workspaces/:workspaceId/support/settings")
@PartOf("support")
export class SupportSettingsController {
  constructor(@Inject(SlaSettings) private readonly settings: SlaSettings) {}

  @Get()
  @RequirePermission("sla.manage")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getSlaPolicy", summary: "Get the response targets and business hours" })
  @ApiOkResponse({ type: SupportSettingsResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<SupportSettingsResponse> {
    noQuery(req);
    return this.settings.get(actorOf(req));
  }

  @Put("targets")
  @RequirePermission("sla.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveSlaPolicy", summary: "Set the response targets of every priority" })
  @ApiBody({ type: SaveSlaPolicyInput })
  @ApiOkResponse({ type: SupportSettingsResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  saveTargets(@Req() req: Request): Promise<SupportSettingsResponse> {
    noQuery(req);
    const input = saveSlaPolicyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.settings.saveTargets(actorOf(req), input.data);
  }

  @Put("business-hours")
  @RequirePermission("sla.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveBusinessHours", summary: "Set the weekly business hours and closed days" })
  @ApiBody({ type: SaveBusinessHoursInput })
  @ApiOkResponse({ type: SupportSettingsResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  saveHours(@Req() req: Request): Promise<SupportSettingsResponse> {
    noQuery(req);
    const input = saveBusinessHoursInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.settings.saveHours(actorOf(req), input.data);
  }
}
