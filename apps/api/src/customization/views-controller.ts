import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  createSavedViewInput,
  customFieldEntities,
  deleteSavedViewQuery,
  listSavedViewsQuery,
  setDefaultViewInput,
  updateSavedViewInput,
} from "@folio/contracts/customization";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, notFound, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { CreateSavedViewInput, DefaultViewResponse, SavedViewListResponse, SavedViewResponse, SetDefaultViewInput, UpdateSavedViewInput } from "./types.js";
import { SavedViews } from "./views.js";

const entityParam = { name: "entity", schema: { type: "string" as const, enum: [...customFieldEntities] } };

/**
 * Saved list views (BR-CFG-010 to BR-CFG-012). Any member saves private views; sharing needs `views.share` (team) or
 * `customization.manage` (workspace), checked by the service. `workspace.settings.read` is held by every role.
 */
@ApiTags("customization")
@Controller("api/v1/workspaces/:workspaceId")
@PartOf("customization")
export class SavedViewsController {
  constructor(@Inject(SavedViews) private readonly views: SavedViews) {}

  @Get("saved-views")
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @ApiQuery({ name: "entity", required: true, schema: entityParam.schema })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSavedViews", summary: "List the saved views of one list the caller may use" })
  @ApiOkResponse({ type: SavedViewListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<SavedViewListResponse> {
    const query = listSavedViewsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.views.list(actorOf(req), query.data.entity) };
  }

  @Post("saved-views")
  @RequirePermission("workspace.settings.read")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createSavedView", summary: "Save a list's filter, columns and sort as a view" })
  @ApiBody({ type: CreateSavedViewInput })
  @ApiCreatedResponse({ type: SavedViewResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<SavedViewResponse> {
    noQuery(req);
    const input = createSavedViewInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.views.create(actorOf(req), input.data) };
  }

  @Patch("saved-views/:viewId")
  @RequirePermission("workspace.settings.read")
  @commandOperation()
  @uuidParam("viewId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateSavedView", summary: "Rename, change or share a saved view" })
  @ApiBody({ type: UpdateSavedViewInput })
  @ApiOkResponse({ type: SavedViewResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async update(@Req() req: Request): Promise<SavedViewResponse> {
    noQuery(req);
    const viewId = pathId(req, "viewId", "view");
    const input = updateSavedViewInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.views.update(actorOf(req), viewId, input.data) };
  }

  @Delete("saved-views/:viewId")
  @RequirePermission("workspace.settings.read")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("viewId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteSavedView", summary: "Delete a saved view" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request) {
    const viewId = pathId(req, "viewId", "view");
    const query = deleteSavedViewQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.views.delete(actorOf(req), viewId, query.data.expectedVersion);
  }

  @Put("me/default-views/:entity")
  @RequirePermission("workspace.settings.read")
  @HttpCode(200)
  @commandOperation()
  @ApiParam(entityParam)
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setDefaultView", summary: "Choose the view a list opens with, or the built-in list" })
  @ApiBody({ type: SetDefaultViewInput })
  @ApiOkResponse({ type: DefaultViewResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async setDefault(@Req() req: Request): Promise<DefaultViewResponse> {
    noQuery(req);
    const input = setDefaultViewInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const entity = customFieldEntities.find((value) => value === req.params.entity);
    if (!entity) throw notFound();
    return { data: await this.views.setDefault(actorOf(req), entity, input.data.savedViewId?.toLowerCase() ?? null) };
  }
}
