import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { listScoringVersionsQuery, saveScoringModelInput, testScoringModelInput } from "@folio/contracts/scoring";
import type { Request } from "express";
import { apiError, commandOperation, errors, invalid, noBody, noQuery, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { LeadScoring } from "./scoring.js";
import { LeadScoreResponse, SaveScoringModelInput, ScoringModelResponse, ScoringModelStateResponse, ScoringModelVersionListResponse, TestScoringModelInput } from "./scoring-types.js";

const versionOf = (req: Request) => {
  const text = String(req.params.version);
  const version = /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : 0;
  if (version < 1 || version > 2_147_483_647) throw apiError(400, "INVALID_INPUT", "Invalid version.");
  return version;
};

/** The workspace's lead scoring model. Whoever reads leads may read it; changing it needs `scoring.manage` (BR-LEA-026). */
@ApiTags("leads")
@Controller("api/v1/workspaces/:workspaceId/scoring-model")
export class ScoringController {
  constructor(@Inject(LeadScoring) private readonly scoring: LeadScoring) {}

  @Get()
  @RequirePermission("leads.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getScoringModel", summary: "Read the lead scoring rules in use" })
  @ApiOkResponse({ type: ScoringModelStateResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<ScoringModelStateResponse> {
    noQuery(req);
    return { data: await this.scoring.get(actorOf(req)) } as ScoringModelStateResponse;
  }

  @Get("versions")
  @RequirePermission("leads.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } })
  @ApiQuery({ name: "before", required: false, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listScoringModelVersions", summary: "List every version of the lead scoring rules" })
  @ApiOkResponse({ type: ScoringModelVersionListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async versions(@Req() req: Request): Promise<ScoringModelVersionListResponse> {
    const query = listScoringVersionsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return (await this.scoring.versions(actorOf(req), query.data)) as ScoringModelVersionListResponse;
  }

  @Post("versions")
  @RequirePermission("scoring.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveScoringModel", summary: "Save the lead scoring rules as a new version" })
  @ApiBody({ type: SaveScoringModelInput })
  @ApiCreatedResponse({ type: ScoringModelResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async save(@Req() req: Request): Promise<ScoringModelResponse> {
    noQuery(req);
    const input = saveScoringModelInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { expectedVersion, rules, bands } = input.data;
    return { data: await this.scoring.save(actorOf(req), expectedVersion, { rules, bands }) } as ScoringModelResponse;
  }

  @Post("versions/:version/activate")
  @HttpCode(202)
  @RequirePermission("scoring.manage")
  @commandOperation()
  @ApiParam({ name: "version", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "activateScoringModel", summary: "Score leads with a saved version" })
  @ApiAcceptedResponse({ type: ScoringModelResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async activate(@Req() req: Request): Promise<ScoringModelResponse> {
    noQuery(req);
    noBody(req);
    return { data: await this.scoring.activate(actorOf(req), versionOf(req)) } as ScoringModelResponse;
  }

  @Post("test")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("scoring.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "testScoringModel", summary: "Try scoring rules on one lead without saving" })
  @ApiBody({ type: TestScoringModelInput })
  @ApiOkResponse({ type: LeadScoreResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async test(@Req() req: Request): Promise<LeadScoreResponse> {
    noQuery(req);
    const input = testScoringModelInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { leadId, rules, bands } = input.data;
    return { data: await this.scoring.test(actorOf(req), leadId, { rules, bands }) };
  }
}
