import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  archiveCompanyQuery,
  archiveContactQuery,
  createCompanyInput,
  createContactInput,
  findDuplicateCompaniesQuery,
  findDuplicateContactsQuery,
  listCompaniesQuery,
  listContactsQuery,
  restoreCompanyInput,
  restoreContactInput,
  updateCompanyInput,
  updateContactInput,
} from "@folio/contracts/customers";
import type { Request, Response } from "express";
import {
  RateLimiter,
  commandOperation,
  errors,
  invalid,
  noBody,
  noQuery,
  pathId,
  readOperation,
  uuidParam,
} from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { limitDuplicateHints } from "./records.js";
import {
  CompanyDuplicatesResponse,
  CompanyListResponse,
  CompanyResponse,
  ContactDuplicatesResponse,
  ContactListResponse,
  ContactResponse,
  CreateCompanyInput,
  CreateContactInput,
  RestoreCompanyInput,
  RestoreContactInput,
  UpdateCompanyInput,
  UpdateContactInput,
} from "./types.js";

const ownerPattern = "^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$";

/**
 * Companies. Every route runs the workspace pipeline first (authentication, active membership, role permission); record
 * visibility and owner rules are enforced by the service.
 */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/companies")
export class CompaniesController {
  constructor(
    @Inject(Companies) private readonly companies: Companies,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @RequirePermission("companies.read")
  @readOperation()
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["active", "archived", "all"], default: "active" } })
  @ApiQuery({ name: "lifecycleStage", required: false, schema: { type: "string", pattern: "^([A-Z0-9_]{1,40}|none)$" } })
  @ApiQuery({
    name: "owner",
    required: false,
    schema: { type: "string", pattern: ownerPattern },
  })
  @ApiQuery({ name: "direction", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "asc" } })
  @ApiQuery({
    name: "sort",
    required: false,
    schema: { type: "string", enum: ["name", "createdAt", "updatedAt"], default: "name" },
  })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listCompanies", summary: "List visible companies" })
  @ApiOkResponse({ type: CompanyListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listCompaniesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.companies.list(actorOf(req), query.data);
  }

  // Declared before ":companyId" so Express matches "duplicates" here, not as a company ID.
  @Get("duplicates")
  @RequirePermission("companies.read")
  @readOperation()
  @ApiQuery({ name: "excludeId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "domain", required: false, schema: { type: "string", minLength: 1, maxLength: 253 } })
  @ApiQuery({ name: "name", required: false, schema: { type: "string", minLength: 1, maxLength: 200 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "findDuplicateCompanies", summary: "Suggest possible duplicate companies" })
  @ApiOkResponse({ type: CompanyDuplicatesResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async duplicates(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const query = findDuplicateCompaniesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const actor = actorOf(req);
    await limitDuplicateHints(this.limiter, res, actor);
    return this.companies.duplicates(actor, query.data);
  }

  @Post()
  @RequirePermission("companies.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCompany", summary: "Create a company" })
  @ApiBody({ type: CreateCompanyInput })
  @ApiCreatedResponse({ type: CompanyResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createCompanyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.companies.create(actorOf(req), input.data);
  }

  @Get(":companyId")
  @RequirePermission("companies.read")
  @readOperation()
  @uuidParam("companyId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getCompany", summary: "Get a company" })
  @ApiOkResponse({ type: CompanyResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const companyId = pathId(req, "companyId", "company");
    noQuery(req);
    return this.companies.get(actorOf(req), companyId);
  }

  @Patch(":companyId")
  @RequirePermission("companies.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("companyId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateCompany", summary: "Edit or reassign a company" })
  @ApiBody({ type: UpdateCompanyInput })
  @ApiOkResponse({ type: CompanyResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const companyId = pathId(req, "companyId", "company");
    noQuery(req);
    const input = updateCompanyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.companies.update(actorOf(req), companyId, input.data);
  }

  @Delete(":companyId")
  @RequirePermission("companies.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("companyId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveCompany", summary: "Archive a company" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const companyId = pathId(req, "companyId", "company");
    const query = archiveCompanyQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.companies.archive(actorOf(req), companyId, query.data.expectedVersion);
  }

  @Post(":companyId/restore")
  @RequirePermission("companies.archive")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("companyId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreCompany", summary: "Restore an archived company" })
  @ApiBody({ type: RestoreCompanyInput })
  @ApiOkResponse({ type: CompanyResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const companyId = pathId(req, "companyId", "company");
    noQuery(req);
    const input = restoreCompanyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.companies.restore(actorOf(req), companyId, input.data.expectedVersion);
  }
}

/**
 * Contacts. Every route runs the workspace pipeline first (authentication, active membership, role permission); record
 * visibility, owner, email and company-link rules are enforced by the service.
 */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/contacts")
export class ContactsController {
  constructor(
    @Inject(Contacts) private readonly contacts: Contacts,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @RequirePermission("contacts.read")
  @readOperation()
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "companyId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["active", "archived", "all"], default: "active" } })
  @ApiQuery({ name: "lifecycleStage", required: false, schema: { type: "string", pattern: "^([A-Z0-9_]{1,40}|none)$" } })
  @ApiQuery({ name: "owner", required: false, schema: { type: "string", pattern: ownerPattern } })
  @ApiQuery({ name: "direction", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "asc" } })
  @ApiQuery({
    name: "sort",
    required: false,
    schema: { type: "string", enum: ["name", "createdAt", "updatedAt"], default: "name" },
  })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listContacts", summary: "List visible contacts" })
  @ApiOkResponse({ type: ContactListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listContactsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.contacts.list(actorOf(req), query.data);
  }

  // Declared before ":contactId" so Express matches "duplicates" here, not as a contact ID.
  @Get("duplicates")
  @RequirePermission("contacts.read")
  @readOperation()
  @ApiQuery({ name: "excludeId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "phoneRegion", required: false, schema: { type: "string", pattern: "^[A-Z]{2}$" } })
  @ApiQuery({ name: "phone", required: false, schema: { type: "string", minLength: 1, maxLength: 32 } })
  @ApiQuery({ name: "email", required: false, schema: { type: "string", minLength: 1, maxLength: 254 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "findDuplicateContacts", summary: "Suggest possible duplicate contacts" })
  @ApiOkResponse({ type: ContactDuplicatesResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async duplicates(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const query = findDuplicateContactsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const actor = actorOf(req);
    await limitDuplicateHints(this.limiter, res, actor);
    return this.contacts.duplicates(actor, query.data);
  }

  @Post()
  @RequirePermission("contacts.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createContact", summary: "Create a contact" })
  @ApiBody({ type: CreateContactInput })
  @ApiCreatedResponse({ type: ContactResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createContactInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.contacts.create(actorOf(req), input.data);
  }

  @Get(":contactId")
  @RequirePermission("contacts.read")
  @readOperation()
  @uuidParam("contactId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getContact", summary: "Get a contact" })
  @ApiOkResponse({ type: ContactResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const contactId = pathId(req, "contactId", "contact");
    noQuery(req);
    return this.contacts.get(actorOf(req), contactId);
  }

  @Patch(":contactId")
  @RequirePermission("contacts.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("contactId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateContact", summary: "Edit or reassign a contact" })
  @ApiBody({ type: UpdateContactInput })
  @ApiOkResponse({ type: ContactResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const contactId = pathId(req, "contactId", "contact");
    noQuery(req);
    const input = updateContactInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.contacts.update(actorOf(req), contactId, input.data);
  }

  @Delete(":contactId")
  @RequirePermission("contacts.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("contactId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveContact", summary: "Archive a contact" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const contactId = pathId(req, "contactId", "contact");
    const query = archiveContactQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.contacts.archive(actorOf(req), contactId, query.data.expectedVersion);
  }

  @Post(":contactId/restore")
  @RequirePermission("contacts.archive")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("contactId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreContact", summary: "Restore an archived contact" })
  @ApiBody({ type: RestoreContactInput })
  @ApiOkResponse({ type: ContactResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const contactId = pathId(req, "contactId", "contact");
    noQuery(req);
    const input = restoreContactInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.contacts.restore(actorOf(req), contactId, input.data.expectedVersion);
  }
}
