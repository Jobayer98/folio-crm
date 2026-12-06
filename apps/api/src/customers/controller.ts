import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  archiveCompanyQuery,
  createCompanyInput,
  listCompaniesQuery,
  restoreCompanyInput,
  updateCompanyInput,
} from "@folio/contracts/customers";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { CompanyListResponse, CompanyResponse, CreateCompanyInput, RestoreCompanyInput, UpdateCompanyInput } from "./types.js";

/**
 * Companies (Customers §G, M04-C01). Every route runs the workspace pipeline first (authentication, active
 * membership, role permission); record visibility and owner rules are enforced by the service.
 */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/companies")
export class CompaniesController {
  constructor(@Inject(Companies) private readonly companies: Companies) {}

  @Get()
  @RequirePermission("companies.read")
  @readOperation()
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["active", "archived", "all"], default: "active" } })
  @ApiQuery({
    name: "owner",
    required: false,
    schema: {
      type: "string",
      pattern: "^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$",
    },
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
  @errors(400, 401, 404, 503)
  list(@Req() req: Request) {
    const query = listCompaniesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.companies.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("companies.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCompany", summary: "Create a company" })
  @ApiBody({ type: CreateCompanyInput })
  @ApiCreatedResponse({ type: CompanyResponse })
  @errors(400, 401, 403, 404, 413, 503)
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
  @errors(400, 401, 404, 503)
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
  @errors(400, 401, 403, 404, 409, 413, 503)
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
  @errors(400, 401, 403, 404, 409, 503)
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
  @errors(400, 401, 403, 404, 409, 413, 503)
  restore(@Req() req: Request) {
    const companyId = pathId(req, "companyId", "company");
    noQuery(req);
    const input = restoreCompanyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.companies.restore(actorOf(req), companyId, input.data.expectedVersion);
  }
}
