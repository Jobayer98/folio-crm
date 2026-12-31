import { Controller, Get, HttpCode, Inject, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { addOptionInput, listOptionSetsQuery, optionKey, optionVersionInput, reorderOptionsInput, updateOptionInput } from "@folio/contracts/customization";
import type { Request } from "express";
import { commandOperation, errors, invalid, noQuery, notFound, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { OptionSets } from "./option-sets.js";
import { AddOptionInput, OptionSetListResponse, OptionSetResponse, OptionVersionInput, ReorderOptionsInput, UpdateOptionInput } from "./types.js";

const keyParam = () => ApiParam({ name: "key", required: true, schema: { type: "string", pattern: "^[A-Z0-9_]{1,40}$" } });
/** An option key from the path; anything else is the same 404 as a key the set does not have. */
function pathKey(req: Request) {
  const parsed = optionKey.safeParse(String(req.params.key));
  if (!parsed.success) throw notFound();
  return parsed.data;
}

/** Pick lists (Customization §G). Any member reads them; changing them needs `customization.manage` (BR-CFG-015). */
@ApiTags("customization")
@Controller("api/v1/workspaces/:workspaceId/option-sets")
export class OptionSetsController {
  constructor(@Inject(OptionSets) private readonly sets: OptionSets) {}

  @Get()
  // Every role holds this: any member reads the pick lists that forms and lists show.
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @ApiQuery({ name: "includeArchived", required: false, schema: { type: "string", enum: ["true", "false"] } })
  @ApiQuery({ name: "purpose", required: false, schema: { type: "string", enum: ["LEAD_SOURCE", "LIFECYCLE_STAGE", "TICKET_CATEGORY"] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listOptionSets", summary: "List the workspace's pick lists with their options" })
  @ApiOkResponse({ type: OptionSetListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<OptionSetListResponse> {
    const query = listOptionSetsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.sets.list(actorOf(req), query.data);
  }

  @Post(":setId/options")
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("setId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "addOption", summary: "Add an option at the end of a pick list" })
  @ApiBody({ type: AddOptionInput })
  @ApiCreatedResponse({ type: OptionSetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async add(@Req() req: Request): Promise<OptionSetResponse> {
    noQuery(req);
    const input = addOptionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.sets.add(actorOf(req), pathId(req, "setId", "option set"), input.data) };
  }

  @Put(":setId/options/order")
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("setId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reorderOptions", summary: "Put a pick list's active options in a new order" })
  @ApiBody({ type: ReorderOptionsInput })
  @ApiOkResponse({ type: OptionSetResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async reorder(@Req() req: Request): Promise<OptionSetResponse> {
    noQuery(req);
    const input = reorderOptionsInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.sets.reorder(actorOf(req), pathId(req, "setId", "option set"), input.data.keys) };
  }

  @Patch(":setId/options/:key")
  @RequirePermission("customization.manage")
  @commandOperation()
  @keyParam()
  @uuidParam("setId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateOption", summary: "Rename an option; its key never changes" })
  @ApiBody({ type: UpdateOptionInput })
  @ApiOkResponse({ type: OptionSetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async update(@Req() req: Request): Promise<OptionSetResponse> {
    noQuery(req);
    const setId = pathId(req, "setId", "option set");
    const input = updateOptionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const key = pathKey(req);
    return { data: await this.sets.update(actorOf(req), setId, key, input.data.expectedVersion, input.data.label) };
  }

  @Post(":setId/options/:key/archive")
  @HttpCode(200)
  @RequirePermission("customization.manage")
  @commandOperation()
  @keyParam()
  @uuidParam("setId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveOption", summary: "Archive an option: hidden from new choices, kept on records" })
  @ApiBody({ type: OptionVersionInput })
  @ApiOkResponse({ type: OptionSetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async archive(@Req() req: Request): Promise<OptionSetResponse> {
    return { data: await this.move(req, "archive") };
  }

  @Post(":setId/options/:key/restore")
  @HttpCode(200)
  @RequirePermission("customization.manage")
  @commandOperation()
  @keyParam()
  @uuidParam("setId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreOption", summary: "Restore an archived option" })
  @ApiBody({ type: OptionVersionInput })
  @ApiOkResponse({ type: OptionSetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async restore(@Req() req: Request): Promise<OptionSetResponse> {
    return { data: await this.move(req, "restore") };
  }

  private move(req: Request, action: "archive" | "restore") {
    noQuery(req);
    const setId = pathId(req, "setId", "option set");
    const input = optionVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const key = pathKey(req);
    return this.sets[action](actorOf(req), setId, key, input.data.expectedVersion);
  }
}
