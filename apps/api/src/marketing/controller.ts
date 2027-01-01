import { countSegmentInput, createSegmentInput, deleteSegmentQuery, updateSegmentInput } from "@folio/contracts/marketing";
import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, PartOf, ReadsOnly, RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { Segments } from "./segments.js";
import { CountSegmentInput, CreateSegmentInput, SegmentCountListResponse, SegmentCountResponse, SegmentListResponse, SegmentResponse, UpdateSegmentInput } from "./types.js";

/** Segments of contacts and leads (BR-MKT-001). The service also asks for the right to read the kind of record. */
@ApiTags("marketing")
@Controller("api/v1/workspaces/:workspaceId/segments")
@PartOf("marketing")
export class SegmentsController {
  constructor(@Inject(Segments) private readonly segments: Segments) {}

  @Get()
  @RequirePermission("segments.manage")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSegments", summary: "List the workspace's segments" })
  @ApiOkResponse({ type: SegmentListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<SegmentListResponse> {
    noQuery(req);
    return { data: await this.segments.list(actorOf(req)) };
  }

  @Get("counts")
  @RequirePermission("segments.manage")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "countSegments", summary: "Count who is in each segment now" })
  @ApiOkResponse({ type: SegmentCountListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async counts(@Req() req: Request): Promise<SegmentCountListResponse> {
    noQuery(req);
    return { data: await this.segments.counts(actorOf(req)) };
  }

  @Post("count")
  @WorksWhenLocked()
  @ReadsOnly()
  @RequirePermission("segments.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "countSegment", summary: "Count who meets a condition now" })
  @ApiBody({ type: CountSegmentInput })
  @ApiOkResponse({ type: SegmentCountResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async count(@Req() req: Request): Promise<SegmentCountResponse> {
    noQuery(req);
    const input = countSegmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: { count: await this.segments.count(actorOf(req), input.data) } };
  }

  @Post()
  @RequirePermission("segments.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createSegment", summary: "Save a segment of contacts or leads" })
  @ApiBody({ type: CreateSegmentInput })
  @ApiCreatedResponse({ type: SegmentResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async create(@Req() req: Request): Promise<SegmentResponse> {
    noQuery(req);
    const input = createSegmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.segments.create(actorOf(req), input.data) };
  }

  @Patch(":segmentId")
  @RequirePermission("segments.manage")
  @commandOperation()
  @uuidParam("segmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateSegment", summary: "Rename a segment or change its condition" })
  @ApiBody({ type: UpdateSegmentInput })
  @ApiOkResponse({ type: SegmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async update(@Req() req: Request): Promise<SegmentResponse> {
    const segmentId = pathId(req, "segmentId", "segment");
    noQuery(req);
    const input = updateSegmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.segments.update(actorOf(req), segmentId, input.data) };
  }

  @Delete(":segmentId")
  @RequirePermission("segments.manage")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("segmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteSegment", summary: "Delete a segment" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request) {
    const segmentId = pathId(req, "segmentId", "segment");
    const query = deleteSegmentQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.segments.delete(actorOf(req), segmentId, query.data.expectedVersion);
  }
}
