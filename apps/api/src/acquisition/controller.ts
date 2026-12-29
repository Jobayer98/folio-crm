import { Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  captureSourceVersionInput,
  createCaptureSourceInput,
  listCaptureSourcesQuery,
  listSourceSubmissionsQuery,
  saveCaptureMappingEnvelope,
  testCaptureMappingEnvelope,
  updateCaptureSourceInput,
} from "@folio/contracts/acquisition";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import {
  apiError,
  commandOperation,
  errors,
  idempotencyKeyRequired,
  invalid,
  noQuery,
  pathId,
  readOperation,
  uuidParam,
} from "../platform/public.js";
import { PartOf, RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { CaptureSources } from "./sources.js";
import { Submissions } from "./submissions.js";
import {
  CaptureSourceListResponse,
  CaptureSourceResponse,
  CaptureSourceVersionInput,
  CreateCaptureSourceInput,
  LeadCaptureHistoryResponse,
  LeadSubmissionListResponse,
  MappingTestResponse,
  SaveCaptureMappingInput,
  SavedMappingResponse,
  TestCaptureMappingInput,
  UpdateCaptureSourceInput,
} from "./types.js";

/** Lead capture sources (Acquisition §G). Viewing needs `integrations.read`, changing `integrations.manage` (BR-ACQ-012). */
@ApiTags("acquisition")
@Controller("api/v1/workspaces/:workspaceId/capture-sources")
@PartOf("lead_capture")
export class CaptureSourcesController {
  constructor(
    @Inject(CaptureSources) private readonly sources: CaptureSources,
    @Inject(Submissions) private readonly submissions: Submissions,
  ) {}

  @Get(":sourceId/submissions")
  @RequirePermission("integrations.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "outcome", required: false, schema: { type: "string", enum: ["CREATED", "REJECTED"] } })
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSourceSubmissions", summary: "List what a source's submissions came to, newest first" })
  @ApiOkResponse({ type: LeadSubmissionListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  listSubmissions(@Req() req: Request): Promise<LeadSubmissionListResponse> {
    const query = listSourceSubmissionsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.submissions.forSource(actorOf(req), pathId(req, "sourceId", "source"), query.data);
  }

  @Get()
  @RequirePermission("integrations.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] } })
  @ApiQuery({ name: "connectionId", required: false, schema: { type: "string", format: "uuid" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listCaptureSources", summary: "List lead capture sources, newest first" })
  @ApiOkResponse({ type: CaptureSourceListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<CaptureSourceListResponse> {
    const query = listCaptureSourcesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.sources.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("integrations.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCaptureSource", summary: "Create a lead capture source for a webhook connection" })
  @ApiBody({ type: CreateCaptureSourceInput })
  @ApiCreatedResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CaptureSourceResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createCaptureSourceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.sources.create(actorOf(req), input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Get(":sourceId")
  @RequirePermission("integrations.read")
  @readOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getCaptureSource", summary: "Get a lead capture source with its current mapping" })
  @ApiOkResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<CaptureSourceResponse> {
    return this.sources.get(actorOf(req), pathId(req, "sourceId", "source"));
  }

  @Patch(":sourceId")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateCaptureSource", summary: "Change a source's name, lead source or default owner" })
  @ApiBody({ type: UpdateCaptureSourceInput })
  @ApiOkResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request): Promise<CaptureSourceResponse> {
    const sourceId = pathId(req, "sourceId", "source");
    noQuery(req);
    const input = updateCaptureSourceInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sources.update(actorOf(req), sourceId, input.data);
  }

  @Post(":sourceId/mappings")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveCaptureMapping", summary: "Save the next mapping version; it is current at once" })
  @ApiBody({ type: SaveCaptureMappingInput })
  @ApiCreatedResponse({ type: SavedMappingResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  saveMapping(@Req() req: Request): Promise<SavedMappingResponse> {
    const sourceId = pathId(req, "sourceId", "source");
    noQuery(req);
    const input = saveCaptureMappingEnvelope.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sources.saveMapping(actorOf(req), sourceId, input.data.expectedVersion, input.data.rules);
  }

  @Post(":sourceId/mappings/test")
  @WorksWhenLocked()
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "testCaptureMapping", summary: "Try rules on a sample; nothing is stored" })
  @ApiBody({ type: TestCaptureMappingInput })
  @ApiOkResponse({ type: MappingTestResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  test(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MappingTestResponse> {
    const sourceId = pathId(req, "sourceId", "source");
    noQuery(req);
    const input = testCaptureMappingEnvelope.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sources.test(actorOf(req), res, sourceId, input.data.rules, input.data.sample);
  }

  @Post(":sourceId/activate")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "activateCaptureSource", summary: "Start creating leads from this source" })
  @ApiBody({ type: CaptureSourceVersionInput })
  @ApiOkResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  activate(@Req() req: Request) {
    return this.move(req, "activate");
  }

  @Post(":sourceId/pause")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "pauseCaptureSource", summary: "Stop creating leads for now; deliveries are rejected" })
  @ApiBody({ type: CaptureSourceVersionInput })
  @ApiOkResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  pause(@Req() req: Request) {
    return this.move(req, "pause");
  }

  @Post(":sourceId/archive")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveCaptureSource", summary: "Archive the source for good" })
  @ApiBody({ type: CaptureSourceVersionInput })
  @ApiOkResponse({ type: CaptureSourceResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  archive(@Req() req: Request) {
    return this.move(req, "archive");
  }

  private move(req: Request, kind: "activate" | "pause" | "archive"): Promise<CaptureSourceResponse> {
    const sourceId = pathId(req, "sourceId", "source");
    noQuery(req);
    const input = captureSourceVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sources.move(actorOf(req), sourceId, input.data.expectedVersion, kind);
  }
}

/** How a lead arrived (Acquisition §G): for anyone with `leads.read` who can see the lead. */
@ApiTags("acquisition")
@Controller("api/v1/workspaces/:workspaceId/leads/:leadId/submissions")
@PartOf("lead_capture")
export class LeadCaptureHistoryController {
  constructor(@Inject(Submissions) private readonly submissions: Submissions) {}

  @Get()
  @RequirePermission("leads.read")
  @readOperation()
  @uuidParam("leadId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listLeadSubmissions", summary: "How a lead arrived: its source, times, attribution and visible duplicates" })
  @ApiOkResponse({ type: LeadCaptureHistoryResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<LeadCaptureHistoryResponse> {
    noQuery(req);
    return this.submissions.forLead(actorOf(req), pathId(req, "leadId", "lead"));
  }
}
