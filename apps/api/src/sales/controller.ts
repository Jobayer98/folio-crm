import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  archivePipelineQuery,
  archiveStageQuery,
  boardQuery,
  createPipelineInput,
  createStageInput,
  listPipelinesQuery,
  restorePipelineInput,
  restoreStageInput,
  updatePipelineInput,
  updateStageInput,
} from "@folio/contracts/sales";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Deals } from "./deals.js";
import { Pipelines } from "./pipelines.js";
import {
  BoardResponse,
  CreatePipelineInput,
  CreateStageInput,
  PipelineListResponse,
  PipelineResponse,
  RestorePipelineInput,
  RestoreStageInput,
  UpdatePipelineInput,
  UpdateStageInput,
} from "./types.js";

const expectedVersionQuery = { name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } } as const;

/**
 * Pipelines and stages. Every route runs the workspace pipeline first (authentication, active membership, role
 * permission); the service rechecks `pipelines.manage` under its transaction and enforces the configuration rules.
 * There is no delete operation for a pipeline or a stage (BR-SAL-026): DELETE archives.
 */
@ApiTags("sales")
@Controller("api/v1/workspaces/:workspaceId/pipelines")
export class PipelinesController {
  constructor(
    @Inject(Pipelines) private readonly pipelines: Pipelines,
    @Inject(Deals) private readonly deals: Deals,
  ) {}

  /** The board (`getBoard`): Deals owns the deals; the pipeline is only the path. */
  @Get(":pipelineId/board")
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "owner", required: false, schema: { type: "string", pattern: "^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$" } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiQuery({ name: "state", required: false, schema: { type: "string", enum: ["won", "lost"] } })
  @ApiQuery({ name: "stageId", required: false, schema: { type: "string", format: "uuid" } })
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getBoard", summary: "Read a pipeline's board" })
  @ApiOkResponse({ type: BoardResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  board(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    const query = boardQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.deals.board(actorOf(req), pipelineId, query.data);
  }

  @Get()
  @RequirePermission("pipelines.read")
  @readOperation()
  @ApiQuery({ name: "includeArchived", required: false, schema: { type: "string", enum: ["true", "false"], default: "false" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listPipelines", summary: "List the workspace's pipelines with their stages" })
  @ApiOkResponse({ type: PipelineListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listPipelinesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.pipelines.list(actorOf(req), query.data.includeArchived);
  }

  @Post()
  @RequirePermission("pipelines.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createPipeline", summary: "Create a pipeline with its stages" })
  @ApiBody({ type: CreatePipelineInput })
  @ApiCreatedResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createPipelineInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.create(actorOf(req), input.data);
  }

  @Patch(":pipelineId")
  @RequirePermission("pipelines.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updatePipeline", summary: "Rename a pipeline" })
  @ApiBody({ type: UpdatePipelineInput })
  @ApiOkResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    noQuery(req);
    const input = updatePipelineInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.update(actorOf(req), pipelineId, input.data);
  }

  @Delete(":pipelineId")
  @RequirePermission("pipelines.manage")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery(expectedVersionQuery)
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archivePipeline", summary: "Archive a pipeline" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    const query = archivePipelineQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.pipelines.archive(actorOf(req), pipelineId, query.data.expectedVersion);
  }

  @Post(":pipelineId/restore")
  @RequirePermission("pipelines.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restorePipeline", summary: "Restore an archived pipeline" })
  @ApiBody({ type: RestorePipelineInput })
  @ApiOkResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    noQuery(req);
    const input = restorePipelineInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.restore(actorOf(req), pipelineId, input.data.expectedVersion);
  }

  @Post(":pipelineId/stages")
  @RequirePermission("pipelines.manage")
  @commandOperation()
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createStage", summary: "Add a stage to a pipeline" })
  @ApiBody({ type: CreateStageInput })
  @ApiCreatedResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  createStage(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    noQuery(req);
    const input = createStageInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.createStage(actorOf(req), pipelineId, input.data);
  }

  @Patch(":pipelineId/stages/:stageId")
  @RequirePermission("pipelines.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("stageId")
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateStage", summary: "Rename, re-weight or move a stage" })
  @ApiBody({ type: UpdateStageInput })
  @ApiOkResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  updateStage(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    const stageId = pathId(req, "stageId", "stage");
    noQuery(req);
    const input = updateStageInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.updateStage(actorOf(req), pipelineId, stageId, input.data);
  }

  @Delete(":pipelineId/stages/:stageId")
  @RequirePermission("pipelines.manage")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery(expectedVersionQuery)
  @uuidParam("stageId")
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveStage", summary: "Archive a stage" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archiveStage(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    const stageId = pathId(req, "stageId", "stage");
    const query = archiveStageQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.pipelines.archiveStage(actorOf(req), pipelineId, stageId, query.data.expectedVersion);
  }

  @Post(":pipelineId/stages/:stageId/restore")
  @RequirePermission("pipelines.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("stageId")
  @uuidParam("pipelineId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreStage", summary: "Restore an archived stage" })
  @ApiBody({ type: RestoreStageInput })
  @ApiOkResponse({ type: PipelineResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restoreStage(@Req() req: Request) {
    const pipelineId = pathId(req, "pipelineId", "pipeline");
    const stageId = pathId(req, "stageId", "stage");
    noQuery(req);
    const input = restoreStageInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pipelines.restoreStage(actorOf(req), pipelineId, stageId, input.data.expectedVersion);
  }
}
