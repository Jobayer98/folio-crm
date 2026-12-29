import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  archiveLeadQuery,
  assignLeadInput,
  convertLeadInput,
  createLeadInput,
  findDuplicateLeadsQuery,
  leadStatuses,
  listLeadsQuery,
  restoreLeadInput,
  transitionLeadInput,
  updateLeadInput,
} from "@folio/contracts/leads";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { limitDuplicateHints } from "../customers/public.js";
import {
  RateLimiter,
  apiError,
  commandOperation,
  errors,
  idempotencyKeyRequired,
  invalid,
  noBody,
  noQuery,
  pathId,
  readOperation,
  uuidParam,
} from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Leads } from "./leads.js";
import {
  AssignLeadInput,
  ConvertLeadInput,
  CreateLeadInput,
  LeadConversionResponse,
  LeadDuplicatesResponse,
  LeadListResponse,
  LeadResponse,
  RestoreLeadInput,
  TransitionLeadInput,
  UpdateLeadInput,
} from "./types.js";

const ownerPattern = "^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$";

/**
 * Leads. Every route runs the workspace pipeline first (authentication, active membership, role permission); record
 * visibility, finality, transition and owner rules are enforced by the service.
 */
@ApiTags("leads")
@Controller("api/v1/workspaces/:workspaceId/leads")
export class LeadsController {
  constructor(
    @Inject(Leads) private readonly leads: Leads,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @RequirePermission("leads.read")
  @readOperation()
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "archived", required: false, schema: { type: "string", enum: ["false", "true", "all"], default: "false" } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "source", required: false, schema: { type: "string", pattern: "^[A-Z0-9_]{1,40}$" } })
  @ApiQuery({ name: "owner", required: false, schema: { type: "string", pattern: ownerPattern } })
  @ApiQuery({
    name: "status",
    required: false,
    schema: { type: "array", maxItems: 5, items: { type: "string", enum: [...leadStatuses] } },
  })
  @ApiQuery({ name: "direction", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "desc" } })
  @ApiQuery({
    name: "sort",
    required: false,
    schema: { type: "string", enum: ["createdAt", "updatedAt", "name"], default: "createdAt" },
  })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listLeads", summary: "List visible leads" })
  @ApiOkResponse({ type: LeadListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listLeadsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.leads.list(actorOf(req), query.data);
  }

  // Declared before ":leadId" so Express matches "duplicates" here, not as a lead ID.
  @Get("duplicates")
  @RequirePermission("leads.read")
  @readOperation()
  @ApiQuery({ name: "excludeId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "phoneRegion", required: false, schema: { type: "string", pattern: "^[A-Z]{2}$" } })
  @ApiQuery({ name: "phone", required: false, schema: { type: "string", minLength: 1, maxLength: 32 } })
  @ApiQuery({ name: "email", required: false, schema: { type: "string", minLength: 1, maxLength: 254 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "findDuplicateLeads", summary: "Suggest possible duplicate leads" })
  @ApiOkResponse({ type: LeadDuplicatesResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async duplicates(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const query = findDuplicateLeadsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const actor = actorOf(req);
    // One limit across Customers and Leads hints.
    await limitDuplicateHints(this.limiter, res, actor);
    return this.leads.duplicates(actor, query.data);
  }

  @Post()
  @RequirePermission("leads.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createLead", summary: "Capture a lead" })
  @ApiBody({ type: CreateLeadInput })
  @ApiCreatedResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createLeadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.leads.create(actorOf(req), input.data);
  }

  @Get(":leadId")
  @RequirePermission("leads.read")
  @readOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getLead", summary: "Get a lead" })
  @ApiOkResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    return this.leads.get(actorOf(req), leadId);
  }

  @Patch(":leadId")
  @RequirePermission("leads.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateLead", summary: "Edit a lead" })
  @ApiBody({ type: UpdateLeadInput })
  @ApiOkResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    const input = updateLeadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.leads.update(actorOf(req), leadId, input.data);
  }

  @Delete(":leadId")
  @RequirePermission("leads.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveLead", summary: "Archive a lead" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    const query = archiveLeadQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.leads.archive(actorOf(req), leadId, query.data.expectedVersion);
  }

  @Post(":leadId/assign")
  @RequirePermission("leads.assign")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "assignLead", summary: "Assign or reassign a lead" })
  @ApiBody({ type: AssignLeadInput })
  @ApiOkResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  assign(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    const input = assignLeadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.leads.assign(actorOf(req), leadId, input.data);
  }

  @Post(":leadId/transition")
  @RequirePermission("leads.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "transitionLead", summary: "Change a lead's status" })
  @ApiBody({ type: TransitionLeadInput })
  @ApiOkResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  transition(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    const input = transitionLeadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.leads.transition(actorOf(req), leadId, input.data);
  }

  @Post(":leadId/restore")
  @RequirePermission("leads.archive")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreLead", summary: "Restore an archived lead" })
  @ApiBody({ type: RestoreLeadInput })
  @ApiOkResponse({ type: LeadResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    const input = restoreLeadInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.leads.restore(actorOf(req), leadId, input.data.expectedVersion);
  }

  @Post(":leadId/convert")
  @RequirePermission("leads.convert")
  @HttpCode(200)
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "convertLead", summary: "Convert a qualified lead" })
  @ApiBody({ type: ConvertLeadInput })
  @ApiOkResponse({ type: LeadConversionResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  convert(@Req() req: Request) {
    const leadId = pathId(req, "leadId", "lead");
    noQuery(req);
    // The key is required; then its form; then the body.
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = convertLeadInput.safeParse(req.body);
    if (!input.success) throw conversionInvalid(input.error);
    return this.leads.convert(actorOf(req), leadId, key, input.data);
  }
}

/** The conversion body nests its fields, so each message is keyed by its full path (`contact.fields.lastName`). */
function conversionInvalid(error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string; message: string }> }) {
  const details = Object.fromEntries(
    error.issues.map((issue) => [
      issue.path.length ? issue.path.map(String).join(".") : "body",
      issue.code === "unrecognized_keys" ? "Unexpected fields." : issue.message,
    ]),
  );
  return apiError(400, "INVALID_INPUT", "Check the details and try again.", details);
}
