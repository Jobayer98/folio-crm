import { Controller, Get, HttpCode, Inject, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { createCompanyInput, createContactInput, listCompaniesQuery, listContactsQuery, updateCompanyInput, updateContactInput } from "@folio/contracts/customers";
import { listLeadsQuery, publicCreateLeadInput, updateLeadInput } from "@folio/contracts/leads";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { Companies, Contacts } from "../customers/public.js";
import { Leads } from "../leads/public.js";
import { apiError, idempotencyKeyRequired, invalid, noQuery, notFound, pathId } from "../platform/public.js";
import { KeyCommands } from "./commands.js";
import { ApiKeyGuard, principalOf } from "./guard.js";
import { publicCompany, publicContact, publicLead } from "./views.js";

// The contract is docs/openapi/public/v1, apart from the browser API's, so these routes stay out of its document.

type Parsed<T> = { success: true; data: T } | { success: false; error: Parameters<typeof invalid>[0] };
function valid<T>(result: Parsed<T>): T {
  if (!result.success) throw invalid(result.error);
  return result.data;
}

/** The internal list query without page numbers: v1 pages by cursor only. */
function listQuery<T>(req: Request, schema: { safeParse(value: unknown): Parsed<T> }): T {
  if ("page" in req.query) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { page: "Use the cursor to page." });
  return valid(schema.safeParse(req.query));
}

function requestKey(req: Request): string {
  const header = req.headers["idempotency-key"];
  if (header === undefined) throw idempotencyKeyRequired();
  return valid(idempotencyKey.safeParse(header));
}

const one = <T, V>(answer: { data: T | undefined }, view: (record: T) => V) => {
  if (!answer.data) throw notFound();
  return { data: view(answer.data) };
};
const many = <T, V>(answer: { data: T[]; nextCursor: string | null }, view: (record: T) => V) => ({ data: answer.data.map(view), nextCursor: answer.nextCursor });

@ApiExcludeController()
@UseGuards(ApiKeyGuard)
@Controller("public/api/v1/leads")
export class PublicLeadsController {
  constructor(
    @Inject(KeyCommands) private readonly commands: KeyCommands,
    @Inject(Leads) private readonly leads: Leads,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    const query = listQuery(req, listLeadsQuery);
    return this.commands.read(principalOf(req), "leads.read", async (key) => many(await this.leads.list(key, query), publicLead));
  }

  @Get(":id")
  async get(@Req() req: Request) {
    const id = pathId(req, "id", "lead");
    noQuery(req);
    return this.commands.read(principalOf(req), "leads.read", async (key) => one(await this.leads.get(key, id), publicLead));
  }

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request) {
    noQuery(req);
    const key = requestKey(req);
    const input = valid(publicCreateLeadInput.safeParse(req.body));
    const { owner, ...lead } = input;
    return this.commands.write(principalOf(req), ["leads.create"], { operation: "publicCreateLead", key, input, status: 201 }, async (as) =>
      one(await this.leads.create(as, lead, { route: owner === "route" }), publicLead));
  }

  @Patch(":id")
  async update(@Req() req: Request) {
    const id = pathId(req, "id", "lead");
    noQuery(req);
    const key = requestKey(req);
    const input = valid(updateLeadInput.safeParse(req.body));
    return this.commands.write(principalOf(req), ["leads.update", "leads.read"], { operation: "publicUpdateLead", key, input: { id, ...input }, status: 200 }, async (as) =>
      one(await this.leads.update(as, id, input), publicLead));
  }
}

@ApiExcludeController()
@UseGuards(ApiKeyGuard)
@Controller("public/api/v1/contacts")
export class PublicContactsController {
  constructor(
    @Inject(KeyCommands) private readonly commands: KeyCommands,
    @Inject(Contacts) private readonly contacts: Contacts,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    const query = listQuery(req, listContactsQuery);
    return this.commands.read(principalOf(req), "contacts.read", async (key) => many(await this.contacts.list(key, query), publicContact));
  }

  @Get(":id")
  async get(@Req() req: Request) {
    const id = pathId(req, "id", "contact");
    noQuery(req);
    return this.commands.read(principalOf(req), "contacts.read", async (key) => one(await this.contacts.get(key, id), publicContact));
  }

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request) {
    noQuery(req);
    const key = requestKey(req);
    const input = valid(createContactInput.safeParse(req.body));
    return this.commands.write(principalOf(req), ["contacts.create"], { operation: "publicCreateContact", key, input, status: 201 }, async (as) =>
      one(await this.contacts.create(as, input), publicContact));
  }

  @Patch(":id")
  async update(@Req() req: Request) {
    const id = pathId(req, "id", "contact");
    noQuery(req);
    const key = requestKey(req);
    const input = valid(updateContactInput.safeParse(req.body));
    return this.commands.write(principalOf(req), ["contacts.update", "contacts.read"], { operation: "publicUpdateContact", key, input: { id, ...input }, status: 200 }, async (as) =>
      one(await this.contacts.update(as, id, input), publicContact));
  }
}

@ApiExcludeController()
@UseGuards(ApiKeyGuard)
@Controller("public/api/v1/companies")
export class PublicCompaniesController {
  constructor(
    @Inject(KeyCommands) private readonly commands: KeyCommands,
    @Inject(Companies) private readonly companies: Companies,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    const query = listQuery(req, listCompaniesQuery);
    return this.commands.read(principalOf(req), "companies.read", async (key) => many(await this.companies.list(key, query), publicCompany));
  }

  @Get(":id")
  async get(@Req() req: Request) {
    const id = pathId(req, "id", "company");
    noQuery(req);
    return this.commands.read(principalOf(req), "companies.read", async (key) => one(await this.companies.get(key, id), publicCompany));
  }

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request) {
    noQuery(req);
    const key = requestKey(req);
    const input = valid(createCompanyInput.safeParse(req.body));
    return this.commands.write(principalOf(req), ["companies.create"], { operation: "publicCreateCompany", key, input, status: 201 }, async (as) =>
      one(await this.companies.create(as, input), publicCompany));
  }

  @Patch(":id")
  async update(@Req() req: Request) {
    const id = pathId(req, "id", "company");
    noQuery(req);
    const key = requestKey(req);
    const input = valid(updateCompanyInput.safeParse(req.body));
    return this.commands.write(principalOf(req), ["companies.update", "companies.read"], { operation: "publicUpdateCompany", key, input: { id, ...input }, status: 200 }, async (as) =>
      one(await this.companies.update(as, id, input), publicCompany));
  }
}
