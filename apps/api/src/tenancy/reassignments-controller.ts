import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { createReassignmentInput, listReassignmentsQuery, previewReassignmentInput, reassignmentVersionInput } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { commandOperation, errors, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf } from "./pipeline.js";
import { Reassignments } from "./reassignments.js";
import {
  CreateReassignmentInput,
  PreviewReassignmentInput,
  ReassignmentListResponse,
  ReassignmentPreviewResponse,
  ReassignmentResponse,
  ReassignmentVersionInput,
} from "./types.js";

/**
 * Bulk reassignment of a member's records (Tenancy BR-TEN-031 to BR-TEN-033). `members.reassign` is held by Owners,
 * Admins and Managers; the service limits a Manager to members of the teams they manage.
 */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/reassignments")
export class ReassignmentsController {
  constructor(@Inject(Reassignments) private readonly reassignments: Reassignments) {}

  @Post("preview")
  @WorksWhenLocked()
  @RequirePermission("members.reassign")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "previewReassignment", summary: "Count what a reassignment would move, without changing anything" })
  @ApiBody({ type: PreviewReassignmentInput })
  @ApiOkResponse({ type: ReassignmentPreviewResponse })
  @errors(400, 401, 403, 404, 413, 429, 503)
  async preview(@Req() req: Request): Promise<ReassignmentPreviewResponse> {
    noQuery(req);
    const input = previewReassignmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.reassignments.preview(actorOf(req), input.data) };
  }

  @Post()
  @RequirePermission("members.reassign")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createReassignment", summary: "Move a member's records and open tasks to another member" })
  @ApiBody({ type: CreateReassignmentInput })
  @ApiAcceptedResponse({ type: ReassignmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<ReassignmentResponse> {
    noQuery(req);
    const input = createReassignmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.reassignments.create(actorOf(req), input.data) };
  }

  @Get()
  @RequirePermission("members.reassign")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listReassignments", summary: "List reassignments, newest first: all for an Owner or Admin, your own for a Manager" })
  @ApiOkResponse({ type: ReassignmentListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<ReassignmentListResponse> {
    const query = listReassignmentsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.reassignments.list(actorOf(req), query.data);
  }

  @Get(":jobId")
  @RequirePermission("members.reassign")
  @readOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getReassignment", summary: "Read a reassignment with its progress" })
  @ApiOkResponse({ type: ReassignmentResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<ReassignmentResponse> {
    noQuery(req);
    return { data: await this.reassignments.get(actorOf(req), pathId(req, "jobId", "reassignment")) };
  }

  @Post(":jobId/cancel")
  @RequirePermission("members.reassign")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "cancelReassignment", summary: "Stop a reassignment after the batch in progress" })
  @ApiBody({ type: ReassignmentVersionInput })
  @ApiOkResponse({ type: ReassignmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async cancel(@Req() req: Request): Promise<ReassignmentResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "reassignment");
    const input = reassignmentVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.reassignments.cancel(actorOf(req), jobId, input.data.expectedVersion) };
  }

  @Post(":jobId/resume")
  @RequirePermission("members.reassign")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "resumeReassignment", summary: "Continue a reassignment that stopped, from where it stopped" })
  @ApiBody({ type: ReassignmentVersionInput })
  @ApiAcceptedResponse({ type: ReassignmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async resume(@Req() req: Request): Promise<ReassignmentResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "reassignment");
    const input = reassignmentVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.reassignments.resume(actorOf(req), jobId, input.data.expectedVersion) };
  }
}
