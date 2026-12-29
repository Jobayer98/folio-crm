import { Controller, Delete, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { shareEntityPaths, shareRecordInput } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, notFound, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf } from "./pipeline.js";
import { Shares } from "./shares.js";
import { RecordShareListResponse, RecordShareResponse, ShareRecordInput } from "./types.js";

const entityParam = () => ApiParam({ name: "entity", required: true, schema: { type: "string", enum: Object.keys(shareEntityPaths) } });
/** The record kind from the path; anything else is the same 404 as a record that does not exist. */
function pathEntity(req: Request) {
  const value = String(req.params.entity);
  if (!Object.hasOwn(shareEntityPaths, value)) throw notFound();
  return shareEntityPaths[value as keyof typeof shareEntityPaths];
}

/** Record shares (BR-TEN-037). Every route runs the workspace pipeline first. */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/shares/:entity/:recordId")
export class SharesController {
  constructor(@Inject(Shares) private readonly shares: Shares) {}

  @Get()
  @RequirePermission("leads.update", "contacts.update", "companies.update", "deals.update")
  @readOperation()
  @uuidParam("recordId")
  @entityParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listRecordShares", summary: "List who a record is shared with" })
  @ApiOkResponse({ type: RecordShareListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const entity = pathEntity(req);
    const recordId = pathId(req, "recordId", "record");
    noQuery(req);
    return this.shares.list(actorOf(req), entity, recordId);
  }

  @Post()
  @RequirePermission("records.share")
  @commandOperation()
  @uuidParam("recordId")
  @entityParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "shareRecord", summary: "Share a record with a member or a team" })
  @ApiBody({ type: ShareRecordInput })
  @ApiCreatedResponse({ type: RecordShareResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  share(@Req() req: Request) {
    const entity = pathEntity(req);
    const recordId = pathId(req, "recordId", "record");
    noQuery(req);
    const input = shareRecordInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.shares.share(actorOf(req), entity, recordId, input.data);
  }

  @Delete(":shareId")
  @WorksWhenLocked()
  @RequirePermission("records.share")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("shareId")
  @uuidParam("recordId")
  @entityParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "revokeRecordShare", summary: "End a share" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 429, 503)
  async revoke(@Req() req: Request) {
    const entity = pathEntity(req);
    const recordId = pathId(req, "recordId", "record");
    const shareId = pathId(req, "shareId", "share");
    noQuery(req);
    noBody(req);
    await this.shares.revoke(actorOf(req), entity, recordId, shareId);
  }
}
