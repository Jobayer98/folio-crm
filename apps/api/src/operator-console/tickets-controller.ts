import { operatorTicketNote, operatorTicketQuery, operatorTicketReply, operatorTicketSorts, operatorTicketUpdate } from "@folio/contracts/operator-console";
import { Body, Controller, Get, Inject, HttpCode, Patch, Post, Req, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import { enumQuery, pageQueries, parse, textQuery } from "./requests.js";
import { OperatorTicketListResponse, OperatorTicketMessageInput, OperatorTicketOverviewResponse, OperatorTicketResponse, OperatorTicketUpdateInput } from "./tickets-types.js";
import { Tickets } from "./tickets.js";

const filters = () =>
  applyDecorators(
    textQuery("search", 100), textQuery("status"), textQuery("priority"), textQuery("category"), textQuery("assignee"),
    ApiQuery({ name: "business", required: false, schema: { type: "string", format: "uuid" } }),
    enumQuery("sort", [...operatorTicketSorts], "-updated"),
  );
const idOf = (req: Request) => pathId(req, "ticketId", "ticket");

/** Questions of customers to Folio's support. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class TicketsController {
  constructor(@Inject(Tickets) private readonly tickets: Tickets) {}

  @Get("tickets")
  @Requires("support.view", "read")
  @ApiOperation({ operationId: "listSupportTickets", summary: "List support tickets" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorTicketListResponse })
  list(@Req() req: Request) {
    return this.tickets.list(parse(operatorTicketQuery, req.query));
  }

  @Get("ticket-overview")
  @Requires("support.view", "read")
  @ApiOperation({ operationId: "getTicketOverview", summary: "Count tickets, and name who can have one" })
  @ApiOkResponse({ type: OperatorTicketOverviewResponse })
  overview(@Req() req: Request) {
    noQuery(req);
    return this.tickets.overview();
  }

  @Get("tickets/:ticketId")
  @Requires("support.view", "read")
  @ApiOperation({ operationId: "getSupportTicket", summary: "Read a ticket with its messages and notes" })
  @uuidParam("ticketId")
  @ApiOkResponse({ type: OperatorTicketResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.tickets.get(idOf(req));
  }

  @Patch("tickets/:ticketId")
  @Requires("support.manage", "change")
  @ApiOperation({ operationId: "updateTicket", summary: "Change a ticket's status, priority or assignee" })
  @uuidParam("ticketId")
  @ApiBody({ type: OperatorTicketUpdateInput })
  @ApiOkResponse({ type: OperatorTicketResponse })
  @errors(409)
  update(@Req() req: Request, @Body() body: unknown) {
    return this.tickets.update(idOf(req), parse(operatorTicketUpdate, body), currentOperator(req), sourceOf(req));
  }

  @Post("tickets/:ticketId/replies")
  @HttpCode(200)
  @Requires("support.manage", "change")
  @ApiOperation({ operationId: "replyToTicket", summary: "Answer the member who asked" })
  @uuidParam("ticketId")
  @ApiBody({ type: OperatorTicketMessageInput })
  @ApiOkResponse({ type: OperatorTicketResponse })
  @errors(409)
  reply(@Req() req: Request, @Body() body: unknown) {
    return this.tickets.reply(idOf(req), parse(operatorTicketReply, body).message, currentOperator(req), sourceOf(req));
  }

  @Post("tickets/:ticketId/notes")
  @HttpCode(200)
  @Requires("support.manage", "change")
  @ApiOperation({ operationId: "addTicketNote", summary: "Add a note that only Folio's staff see" })
  @uuidParam("ticketId")
  @ApiBody({ type: OperatorTicketMessageInput })
  @ApiOkResponse({ type: OperatorTicketResponse })
  note(@Req() req: Request, @Body() body: unknown) {
    return this.tickets.note(idOf(req), parse(operatorTicketNote, body).message, currentOperator(req), sourceOf(req));
  }
}
