import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { listTargetsQuery, removeTargetQuery, setTargetInput, updateTargetInput } from "@folio/contracts/sales-operations";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Targets } from "./targets.js";
import { SalesTargetPeriodResponse, SalesTargetResponse, SetTargetInput, UpdateTargetInput } from "./types.js";

/** Sales targets with what was won so far (BR-SOP-011). */
@ApiTags("sales-operations")
@Controller("api/v1/workspaces/:workspaceId/targets")
@PartOf("sales_operations")
export class TargetsController {
  constructor(@Inject(Targets) private readonly targets: Targets) {}

  @Get()
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "period", required: false, schema: { type: "string", pattern: "^20[0-9]{2}-(Q[1-4]|0[1-9]|1[0-2])$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTargets", summary: "List the sales targets of a month or quarter and what was won" })
  @ApiOkResponse({ type: SalesTargetPeriodResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listTargetsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.targets.list(actorOf(req), query.data.period);
  }

  @Post()
  @RequirePermission("targets.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setTarget", summary: "Set a sales target for a member or a team" })
  @ApiBody({ type: SetTargetInput })
  @ApiCreatedResponse({ type: SalesTargetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  set(@Req() req: Request) {
    noQuery(req);
    const input = setTargetInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.targets.set(actorOf(req), input.data);
  }

  @Patch(":targetId")
  @RequirePermission("targets.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("targetId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateTarget", summary: "Change a sales target" })
  @ApiBody({ type: UpdateTargetInput })
  @ApiOkResponse({ type: SalesTargetResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const targetId = pathId(req, "targetId", "target");
    noQuery(req);
    const input = updateTargetInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.targets.update(actorOf(req), targetId, input.data);
  }

  @Delete(":targetId")
  @RequirePermission("targets.manage")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("targetId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "removeTarget", summary: "Remove a sales target" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async remove(@Req() req: Request) {
    const targetId = pathId(req, "targetId", "target");
    const query = removeTargetQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.targets.remove(actorOf(req), targetId, query.data.expectedVersion);
  }
}
