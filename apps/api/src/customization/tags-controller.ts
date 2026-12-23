import { Controller, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { createTagInput, listTagsQuery, tagVersionInput, updateTagInput } from "@folio/contracts/customization";
import type { Request } from "express";
import { commandOperation, errors, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { Tags } from "./tags.js";
import { CreateTagInput, OptionVersionInput, TagListResponse, TagResponse, UpdateTagInput } from "./types.js";

/** Tags (BR-CFG-009). Any member reads them; changing them needs `tags.manage`. */
@ApiTags("customization")
@Controller("api/v1/workspaces/:workspaceId/tags")
export class TagsController {
  constructor(@Inject(Tags) private readonly tags: Tags) {}

  @Get()
  // Every role holds this: any member reads the tags that pickers and filters offer.
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @ApiQuery({ name: "includeArchived", required: false, schema: { type: "string", enum: ["true", "false"] } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 40 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTags", summary: "List the workspace's tags by name" })
  @ApiOkResponse({ type: TagListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<TagListResponse> {
    const query = listTagsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.tags.list(actorOf(req), query.data) };
  }

  @Post()
  @RequirePermission("tags.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTag", summary: "Create a tag" })
  @ApiBody({ type: CreateTagInput })
  @ApiCreatedResponse({ type: TagResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<TagResponse> {
    noQuery(req);
    const input = createTagInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.tags.create(actorOf(req), input.data) };
  }

  @Patch(":tagId")
  @RequirePermission("tags.manage")
  @commandOperation()
  @uuidParam("tagId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateTag", summary: "Rename or recolour a tag" })
  @ApiBody({ type: UpdateTagInput })
  @ApiOkResponse({ type: TagResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async update(@Req() req: Request): Promise<TagResponse> {
    noQuery(req);
    const tagId = pathId(req, "tagId", "tag");
    const input = updateTagInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.tags.update(actorOf(req), tagId, input.data) };
  }

  @Post(":tagId/archive")
  @HttpCode(200)
  @RequirePermission("tags.manage")
  @commandOperation()
  @uuidParam("tagId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveTag", summary: "Archive a tag: records keep it, pickers no longer offer it" })
  @ApiBody({ type: OptionVersionInput })
  @ApiOkResponse({ type: TagResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async archive(@Req() req: Request): Promise<TagResponse> {
    noQuery(req);
    const tagId = pathId(req, "tagId", "tag");
    const input = tagVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.tags.archive(actorOf(req), tagId, input.data.expectedVersion) };
  }
}
