import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiBody, ApiExtraModels, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { filterableEntities, searchLimits, searchText, type FieldDescriptor, type FilterableEntity } from "@folio/contracts/analytics";
import type { Request } from "express";
import { Conversations } from "../communication/public.js";
import { CompanyListResponse, ContactListResponse, CustomerQueries } from "../customers/public.js";
import { LeadListResponse, LeadQueries } from "../leads/public.js";
import { apiError, commandOperation, errors, noQuery, notFound, readOperation, uuidParam } from "../platform/public.js";
import { DealListResponse, SalesQueries } from "../sales/public.js";
import { ReadsOnly, RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf } from "../tenancy/public.js";
import { FieldDescriptorsResponse, FilterInnerGroup, FilterLeaf, FilterMiddleGroup, RecordQueryInput, SearchInput, SearchResponse } from "./types.js";

/**
 * Filters over records, and search across them. Every route runs the workspace pipeline first; the queries are reads, sent as POST for their
 * body, so they need the Origin and CSRF proof like any POST. The owning context validates and runs each query inside
 * the member's visibility.
 */
@ApiTags("analytics")
@ApiExtraModels(FilterLeaf, FilterInnerGroup, FilterMiddleGroup)
@Controller("api/v1/workspaces/:workspaceId")
export class AnalyticsController {
  constructor(
    @Inject(LeadQueries) private readonly leads: LeadQueries,
    @Inject(CustomerQueries) private readonly customers: CustomerQueries,
    @Inject(SalesQueries) private readonly sales: SalesQueries,
    @Inject(Conversations) private readonly conversations: Conversations,
  ) {}

  @Get("metadata/:entity/fields")
  @WorksWhileSuspended("OWNER")
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read")
  @readOperation()
  @ApiParam({ name: "entity", required: true, schema: { type: "string", enum: [...filterableEntities] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getFieldDescriptors", summary: "List the fields an entity can be filtered and sorted by" })
  @ApiOkResponse({ type: FieldDescriptorsResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async fields(@Req() req: Request): Promise<{ data: FieldDescriptor[] }> {
    noQuery(req);
    const actor = actorOf(req);
    const fields: Record<FilterableEntity, () => Promise<FieldDescriptor[]>> = {
      leads: () => this.leads.fields(actor),
      contacts: () => this.customers.contactFields(actor),
      companies: () => this.customers.companyFields(actor),
      deals: () => this.sales.fields(actor),
    };
    const entity = filterableEntities.find((name) => name === req.params.entity);
    if (!entity) throw notFound();
    return { data: await fields[entity]() };
  }

  @Post("leads/query")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("leads.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "queryLeads", summary: "Filter and sort visible leads" })
  @ApiBody({ type: RecordQueryInput })
  @ApiOkResponse({ type: LeadListResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  queryLeads(@Req() req: Request) {
    noQuery(req);
    return this.leads.query(actorOf(req), req.body);
  }

  @Post("contacts/query")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("contacts.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "queryContacts", summary: "Filter and sort visible contacts" })
  @ApiBody({ type: RecordQueryInput })
  @ApiOkResponse({ type: ContactListResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  queryContacts(@Req() req: Request) {
    noQuery(req);
    return this.customers.queryContacts(actorOf(req), req.body);
  }

  @Post("companies/query")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("companies.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "queryCompanies", summary: "Filter and sort visible companies" })
  @ApiBody({ type: RecordQueryInput })
  @ApiOkResponse({ type: CompanyListResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  queryCompanies(@Req() req: Request) {
    noQuery(req);
    return this.customers.queryCompanies(actorOf(req), req.body);
  }

  @Post("deals/query")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("deals.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "queryDeals", summary: "Filter and sort visible deals" })
  @ApiBody({ type: RecordQueryInput })
  @ApiOkResponse({ type: DealListResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  queryDeals(@Req() req: Request) {
    noQuery(req);
    return this.sales.query(actorOf(req), req.body);
  }

  @Post("search")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "searchRecords", summary: "Search visible leads, contacts, companies, deals and conversations" })
  @ApiBody({ type: SearchInput })
  @ApiOkResponse({ type: SearchResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async search(@Req() req: Request): Promise<SearchResponse> {
    noQuery(req);
    const body: unknown = req.body;
    const fields = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const text = Object.keys(fields).every((key) => key === "q") ? searchText(fields.q) : null;
    if (text === null) {
      const message = `Enter ${searchLimits.minLength} to ${searchLimits.maxLength} characters.`;
      throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { q: message });
    }
    const actor = actorOf(req);
    const { perType } = searchLimits;
    // One after the other, so that one person typing holds a single database connection.
    return {
      data: {
        leads: await this.leads.search(actor, text, perType),
        contacts: await this.customers.searchContacts(actor, text, perType),
        companies: await this.customers.searchCompanies(actor, text, perType),
        deals: await this.sales.search(actor, text, perType),
        conversations: await this.conversations.search(actor, text, perType),
      },
    };
  }
}
