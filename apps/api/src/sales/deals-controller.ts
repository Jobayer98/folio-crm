import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  createDealInput,
  dealHistoryQuery,
  dealSorts,
  dealStates,
  dealVersionQuery,
  listDealsQuery,
  moveDealInput,
  putDealContactInput,
  reopenDealInput,
  reorderDealInput,
  restoreDealInput,
  updateDealInput,
} from "@folio/contracts/sales";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Deals } from "./deals.js";
import {
  CreateDealInput,
  DealHistoryResponse,
  DealListResponse,
  DealResponse,
  MoveDealInput,
  PutDealContactInput,
  ReopenDealInput,
  ReorderDealInput,
  RestoreDealInput,
  UpdateDealInput,
} from "./types.js";

const ownerPattern = "^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$";
const uuidQuery = { type: "string", format: "uuid" } as const;
const expectedVersionQuery = { name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } } as const;

/**
 * Deals. Every route runs the workspace pipeline first (authentication, active membership, role permission); the
 * service rechecks rights under its transaction and enforces visibility, stage, owner and contact rules. The board is
 * served by the pipelines controller.
 */
@ApiTags("sales")
@Controller("api/v1/workspaces/:workspaceId/deals")
export class DealsController {
  constructor(@Inject(Deals) private readonly deals: Deals) {}

  @Get()
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "archived", required: false, schema: { type: "string", enum: ["false", "true", "all"], default: "false" } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "contactId", required: false, schema: uuidQuery })
  @ApiQuery({ name: "companyId", required: false, schema: uuidQuery })
  @ApiQuery({ name: "owner", required: false, schema: { type: "string", pattern: ownerPattern } })
  @ApiQuery({ name: "state", required: false, schema: { type: "string", enum: [...dealStates] } })
  @ApiQuery({ name: "stageId", required: false, schema: uuidQuery })
  @ApiQuery({ name: "pipelineId", required: false, schema: uuidQuery })
  @ApiQuery({ name: "direction", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "desc" } })
  @ApiQuery({ name: "sort", required: false, schema: { type: "string", enum: [...dealSorts], default: "createdAt" } })
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listDeals", summary: "List visible deals" })
  @ApiOkResponse({ type: DealListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listDealsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.deals.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("deals.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createDeal", summary: "Create a deal" })
  @ApiBody({ type: CreateDealInput })
  @ApiCreatedResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.create(actorOf(req), input.data);
  }

  @Get(":dealId")
  @RequirePermission("deals.read")
  @readOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getDeal", summary: "Get a deal" })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    return this.deals.get(actorOf(req), dealId);
  }

  @Patch(":dealId")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateDeal", summary: "Edit a deal" })
  @ApiBody({ type: UpdateDealInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const input = updateDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.update(actorOf(req), dealId, input.data);
  }

  @Delete(":dealId")
  @RequirePermission("deals.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery(expectedVersionQuery)
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveDeal", summary: "Archive a deal" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    const query = dealVersionQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.deals.archive(actorOf(req), dealId, query.data.expectedVersion);
  }

  @Post(":dealId/restore")
  @RequirePermission("deals.archive")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreDeal", summary: "Restore an archived deal" })
  @ApiBody({ type: RestoreDealInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const input = restoreDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.restore(actorOf(req), dealId, input.data.expectedVersion);
  }

  @Post(":dealId/move")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "moveDeal", summary: "Move a deal to another stage, or close it" })
  @ApiBody({ type: MoveDealInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  move(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const input = moveDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.move(actorOf(req), dealId, input.data);
  }

  @Post(":dealId/reorder")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reorderDeal", summary: "Reorder a deal within its stage" })
  @ApiBody({ type: ReorderDealInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  reorder(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const input = reorderDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.reorder(actorOf(req), dealId, input.data);
  }

  @Post(":dealId/reopen")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reopenDeal", summary: "Reopen a closed deal" })
  @ApiBody({ type: ReopenDealInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  reopen(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    noQuery(req);
    const input = reopenDealInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.reopen(actorOf(req), dealId, input.data);
  }

  @Put(":dealId/contacts/:contactId")
  @RequirePermission("deals.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("contactId")
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "putDealContact", summary: "Add a contact to a deal or change it" })
  @ApiBody({ type: PutDealContactInput })
  @ApiOkResponse({ type: DealResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  putContact(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    const contactId = pathId(req, "contactId", "contact");
    noQuery(req);
    const input = putDealContactInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.deals.putContact(actorOf(req), dealId, contactId, input.data);
  }

  @Delete(":dealId/contacts/:contactId")
  @RequirePermission("deals.update")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery(expectedVersionQuery)
  @uuidParam("contactId")
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "removeDealContact", summary: "Remove a contact from a deal" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async removeContact(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    const contactId = pathId(req, "contactId", "contact");
    const query = dealVersionQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.deals.removeContact(actorOf(req), dealId, contactId, query.data.expectedVersion);
  }

  @Get(":dealId/history")
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", pattern: "^[1-9][0-9]{0,9}$" } })
  @uuidParam("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getDealHistory", summary: "Read a deal's lifecycle history" })
  @ApiOkResponse({ type: DealHistoryResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  history(@Req() req: Request) {
    const dealId = pathId(req, "dealId", "deal");
    const query = dealHistoryQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.deals.history(actorOf(req), dealId, query.data);
  }
}
