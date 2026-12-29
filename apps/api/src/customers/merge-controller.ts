import { Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { mergeRecordsInput, previewMergeInput } from "@folio/contracts/customers";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { MergeEntity } from "@folio/database/schema/customers";
import type { Request, Response } from "express";
import { apiError, commandOperation, errors, idempotencyKeyRequired, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { Merges } from "./merges.js";
import { CompanyMergePreviewResponse, ContactMergePreviewResponse, MergeJobResponse, MergeRecordsInput, PreviewMergeInput } from "./types.js";

/** Reads the merge request's key and body; the route decides the kind. */
async function startMerge(merges: Merges, entity: MergeEntity, req: Request, res: Response): Promise<MergeJobResponse> {
  noQuery(req);
  const key = req.get("idempotency-key");
  if (key === undefined) throw idempotencyKeyRequired();
  if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
  const input = mergeRecordsInput.safeParse(req.body);
  if (!input.success) throw invalid(input.error);
  const result = await merges.merge(actorOf(req), entity, input.data, key);
  res.status(result.status);
  return result.body;
}

function previewInput(req: Request) {
  noQuery(req);
  const input = previewMergeInput.safeParse(req.body);
  if (!input.success) throw invalid(input.error);
  return input.data;
}

/** Merge of two contacts (Customers BR-CUS-022 to BR-CUS-027); `contacts.merge` for Owner, Admin and Manager. */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/contacts/merge")
export class ContactMergeController {
  constructor(@Inject(Merges) private readonly merges: Merges) {}

  @Post("preview")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("contacts.merge")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "previewContactMerge", summary: "Show two contacts side by side and what a merge would move" })
  @ApiBody({ type: PreviewMergeInput })
  @ApiOkResponse({ type: ContactMergePreviewResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async preview(@Req() req: Request): Promise<ContactMergePreviewResponse> {
    return { data: (await this.merges.preview(actorOf(req), "CONTACT", previewInput(req))) as unknown as ContactMergePreviewResponse["data"] };
  }

  @Post()
  @RequirePermission("contacts.merge")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "mergeContacts", summary: "Merge one contact into another" })
  @ApiBody({ type: MergeRecordsInput })
  @ApiAcceptedResponse({ type: MergeJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async merge(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MergeJobResponse> {
    return startMerge(this.merges, "CONTACT", req, res);
  }
}

/** Merge of two companies (Customers BR-CUS-022 to BR-CUS-027); `companies.merge` for Owner, Admin and Manager. */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/companies/merge")
export class CompanyMergeController {
  constructor(@Inject(Merges) private readonly merges: Merges) {}

  @Post("preview")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("companies.merge")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "previewCompanyMerge", summary: "Show two companies side by side and what a merge would move" })
  @ApiBody({ type: PreviewMergeInput })
  @ApiOkResponse({ type: CompanyMergePreviewResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async preview(@Req() req: Request): Promise<CompanyMergePreviewResponse> {
    return { data: (await this.merges.preview(actorOf(req), "COMPANY", previewInput(req))) as unknown as CompanyMergePreviewResponse["data"] };
  }

  @Post()
  @RequirePermission("companies.merge")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "mergeCompanies", summary: "Merge one company into another" })
  @ApiBody({ type: MergeRecordsInput })
  @ApiAcceptedResponse({ type: MergeJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async merge(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MergeJobResponse> {
    return startMerge(this.merges, "COMPANY", req, res);
  }
}

/** A merge's progress and its undo: for the member who merged, Owners and Admins. */
@ApiTags("customers")
@Controller("api/v1/workspaces/:workspaceId/merges")
export class MergesController {
  constructor(@Inject(Merges) private readonly merges: Merges) {}

  @Get(":jobId")
  @RequirePermission("contacts.merge", "companies.merge")
  @readOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getMerge", summary: "Read a merge with its progress and whether it can be undone" })
  @ApiOkResponse({ type: MergeJobResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<MergeJobResponse> {
    noQuery(req);
    return { data: await this.merges.get(actorOf(req), pathId(req, "jobId", "merge")) };
  }

  @Post(":jobId/undo")
  @HttpCode(200)
  @RequirePermission("contacts.merge", "companies.merge")
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "undoMerge", summary: "Undo a merge while nothing involved has changed" })
  @ApiOkResponse({ type: MergeJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async undo(@Req() req: Request): Promise<MergeJobResponse> {
    noQuery(req);
    return { data: await this.merges.undo(actorOf(req), pathId(req, "jobId", "merge")) };
  }
}
