import { Controller, Get, HttpCode, Inject, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  acceptQuoteInput,
  createQuoteInput,
  declineQuoteInput,
  listDealQuotesQuery,
  quoteVersionInput,
  setQuoteLinesInput,
  updateQuoteInput,
  updateQuoteSettingsInput,
} from "@folio/contracts/sales-operations";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { apiError, commandOperation, errors, idempotencyKeyRequired, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { QuoteSettings } from "./quote-numbers.js";
import { Quotes } from "./quotes.js";
import {
  AcceptQuoteInput,
  CreateQuoteInput,
  DeclineQuoteInput,
  QuoteListResponse,
  QuoteResponse,
  QuoteSettingsResponse,
  QuoteVersionInput,
  SetQuoteLinesInput,
  UpdateQuoteInput,
  UpdateQuoteSettingsInput,
} from "./types.js";

function keyOf(req: Request) {
  const key = req.get("idempotency-key");
  if (key === undefined) throw idempotencyKeyRequired();
  if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
  return key;
}

/** Quotes of deals and how they are numbered. Which deals a member may see or edit, the service decides. */
@ApiTags("sales-operations")
@Controller("api/v1/workspaces/:workspaceId")
@PartOf("sales_operations")
export class QuotesController {
  constructor(
    @Inject(Quotes) private readonly quotes: Quotes,
    @Inject(QuoteSettings) private readonly settings: QuoteSettings,
  ) {}

  @Get("deals/:dealId/quotes")
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listDealQuotes", summary: "List a deal's quotes" })
  @ApiOkResponse({ type: QuoteListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<QuoteListResponse> {
    const dealId = pathId(req, "dealId", "deal");
    const query = listDealQuotesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.quotes.list(actorOf(req), dealId, query.data);
  }

  @Post("deals/:dealId/quotes")
  @RequirePermission("deals.update")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createQuote", summary: "Create a quote for a deal" })
  @ApiBody({ type: CreateQuoteInput })
  @ApiCreatedResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request): Promise<QuoteResponse> {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const key = keyOf(req);
    const input = createQuoteInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.create(actorOf(req), dealId, input.data, key);
  }

  @Get("quotes/:quoteId")
  @RequirePermission("deals.read")
  @readOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getQuote", summary: "Get a quote with its lines" })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    return this.quotes.get(actorOf(req), quoteId);
  }

  @Patch("quotes/:quoteId")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateQuote", summary: "Change a draft quote" })
  @ApiBody({ type: UpdateQuoteInput })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = updateQuoteInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.update(actorOf(req), quoteId, input.data);
  }

  @Put("quotes/:quoteId/lines")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setQuoteLines", summary: "Replace the lines of a draft quote" })
  @ApiBody({ type: SetQuoteLinesInput })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  setLines(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = setQuoteLinesInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.setLines(actorOf(req), quoteId, input.data);
  }

  @Post("quotes/:quoteId/send")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "sendQuote", summary: "Mark a quote as sent" })
  @ApiBody({ type: QuoteVersionInput })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  send(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = quoteVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.send(actorOf(req), quoteId, input.data.expectedVersion);
  }

  @Post("quotes/:quoteId/revise")
  @RequirePermission("deals.update")
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reviseQuote", summary: "Start a new version of a sent quote" })
  @ApiBody({ type: QuoteVersionInput })
  @ApiCreatedResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  revise(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = quoteVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.revise(actorOf(req), quoteId, input.data.expectedVersion);
  }

  @Post("quotes/:quoteId/accept")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "acceptQuote", summary: "Record that the customer accepted a quote" })
  @ApiBody({ type: AcceptQuoteInput })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  accept(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = acceptQuoteInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.accept(actorOf(req), quoteId, input.data);
  }

  @Post("quotes/:quoteId/decline")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "declineQuote", summary: "Record that the customer declined a quote" })
  @ApiBody({ type: DeclineQuoteInput })
  @ApiOkResponse({ type: QuoteResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  decline(@Req() req: Request): Promise<QuoteResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = declineQuoteInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.quotes.decline(actorOf(req), quoteId, input.data);
  }

  @Get("settings/quotes")
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getQuoteSettings", summary: "Get how quotes are numbered" })
  @ApiOkResponse({ type: QuoteSettingsResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  getSettings(@Req() req: Request): Promise<QuoteSettingsResponse> {
    noQuery(req);
    return this.settings.get(actorOf(req));
  }

  @Patch("settings/quotes")
  @RequirePermission("workspace.settings.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateQuoteSettings", summary: "Change the prefix of quote numbers" })
  @ApiBody({ type: UpdateQuoteSettingsInput })
  @ApiOkResponse({ type: QuoteSettingsResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  updateSettings(@Req() req: Request): Promise<QuoteSettingsResponse> {
    noQuery(req);
    const input = updateQuoteSettingsInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.settings.update(actorOf(req), input.data.prefix);
  }
}
