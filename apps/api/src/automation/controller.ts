import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  automationRuleStatuses,
  automationRuleVersionInput,
  automationRunStatuses,
  createAutomationRuleInput,
  listAutomationRulesQuery,
  listAutomationRunsQuery,
  noteMergeFields,
  ruleActions,
  ruleTriggers,
  saveAutomationRuleInput,
} from "@folio/contracts/automation";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf, can, delegablePermissions } from "../tenancy/public.js";
import { RunHistory } from "./history.js";
import { AutomationRules } from "./rules.js";
import {
  AutomationCatalogueResponse,
  AutomationRuleListResponse,
  AutomationRuleResponse,
  AutomationRuleVersionInput,
  AutomationRunListResponse,
  AutomationRunResponse,
  CreateAutomationRuleInput,
  SaveAutomationRuleInput,
} from "./types.js";

const ruleIdOf = (req: Request) => pathId(req, "ruleId", "rule");
const runIdOf = (req: Request) => pathId(req, "runId", "run");
const expectedVersionOf = (req: Request) => {
  noQuery(req);
  const input = automationRuleVersionInput.safeParse(req.body);
  if (!input.success) throw invalid(input.error);
  return input.data.expectedVersion;
};

/** Automation rules. Managers read them; only Owners and Admins write them (BR-AUT-014). */
@ApiTags("automation")
@Controller("api/v1/workspaces/:workspaceId/automation-rules")
export class AutomationRulesController {
  constructor(@Inject(AutomationRules) private readonly rules: AutomationRules) {}

  @Get()
  @RequirePermission("automation.read")
  @readOperation()
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: [...automationRuleStatuses] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listAutomationRules", summary: "List automation rules" })
  @ApiOkResponse({ type: AutomationRuleListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<AutomationRuleListResponse> {
    const query = listAutomationRulesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.rules.list(actorOf(req), query.data.status) };
  }

  @Get(":ruleId")
  @RequirePermission("automation.read")
  @readOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getAutomationRule", summary: "Read one automation rule" })
  @ApiOkResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<AutomationRuleResponse> {
    noQuery(req);
    return { data: await this.rules.get(actorOf(req), ruleIdOf(req)) };
  }

  @Post()
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createAutomationRule", summary: "Create an automation rule as a draft" })
  @ApiBody({ type: CreateAutomationRuleInput })
  @ApiCreatedResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<AutomationRuleResponse> {
    noQuery(req);
    const input = createAutomationRuleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { name, ...draft } = input.data;
    return { data: await this.rules.create(actorOf(req), name, draft) };
  }

  @Post(":ruleId/versions")
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveAutomationRuleVersion", summary: "Save an automation rule as a new version" })
  @ApiBody({ type: SaveAutomationRuleInput })
  @ApiCreatedResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async save(@Req() req: Request): Promise<AutomationRuleResponse> {
    noQuery(req);
    const input = saveAutomationRuleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { name, expectedVersion, ...draft } = input.data;
    return { data: await this.rules.save(actorOf(req), ruleIdOf(req), expectedVersion, name, draft) };
  }

  @Post(":ruleId/activate")
  @HttpCode(200)
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "activateAutomationRule", summary: "Activate an automation rule" })
  @ApiBody({ type: AutomationRuleVersionInput })
  @ApiOkResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async activate(@Req() req: Request): Promise<AutomationRuleResponse> {
    return { data: await this.rules.activate(actorOf(req), ruleIdOf(req), expectedVersionOf(req)) };
  }

  @Post(":ruleId/pause")
  @HttpCode(200)
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "pauseAutomationRule", summary: "Pause an automation rule" })
  @ApiBody({ type: AutomationRuleVersionInput })
  @ApiOkResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async pause(@Req() req: Request): Promise<AutomationRuleResponse> {
    return { data: await this.rules.pause(actorOf(req), ruleIdOf(req), expectedVersionOf(req)) };
  }

  @Post(":ruleId/disable")
  @HttpCode(200)
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "disableAutomationRule", summary: "Disable an automation rule for good" })
  @ApiBody({ type: AutomationRuleVersionInput })
  @ApiOkResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async disable(@Req() req: Request): Promise<AutomationRuleResponse> {
    return { data: await this.rules.disable(actorOf(req), ruleIdOf(req), expectedVersionOf(req)) };
  }
}

/** What the rules did. */
@ApiTags("automation")
@Controller("api/v1/workspaces/:workspaceId/automation-runs")
export class AutomationRunsController {
  constructor(@Inject(RunHistory) private readonly history: RunHistory) {}

  @Get()
  @RequirePermission("automation.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: [...automationRunStatuses] } })
  @ApiQuery({ name: "recordId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "ruleId", required: false, schema: { type: "string", format: "uuid" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listAutomationRuns", summary: "List automation runs, newest first" })
  @ApiOkResponse({ type: AutomationRunListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<AutomationRunListResponse> {
    const query = listAutomationRunsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.history.list(actorOf(req), query.data);
  }

  @Get(":runId")
  @RequirePermission("automation.read")
  @readOperation()
  @uuidParam("runId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getAutomationRun", summary: "Read one automation run with its steps" })
  @ApiOkResponse({ type: AutomationRunResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<AutomationRunResponse> {
    noQuery(req);
    return { data: await this.history.get(actorOf(req), runIdOf(req)) } as AutomationRunResponse;
  }

  @Post(":runId/retry")
  @HttpCode(202)
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("runId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "retryAutomationRun", summary: "Continue a failed automation run" })
  @ApiAcceptedResponse({ type: AutomationRunResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async retry(@Req() req: Request): Promise<AutomationRunResponse> {
    noQuery(req);
    noBody(req);
    return { data: await this.history.retry(actorOf(req), runIdOf(req)) } as AutomationRunResponse;
  }
}

/** The closed list of triggers and actions, and the permissions the caller may give a rule. */
@ApiTags("automation")
@Controller("api/v1/workspaces/:workspaceId/automation-catalogue")
export class AutomationCatalogueController {
  @Get()
  @RequirePermission("automation.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listAutomationCatalogue", summary: "List what automation rules can react to and do" })
  @ApiOkResponse({ type: AutomationCatalogueResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<AutomationCatalogueResponse> {
    noQuery(req);
    const actor = actorOf(req);
    const permissions = [...delegablePermissions].filter((permission) => can(actor, permission));
    return { data: { triggers: ruleTriggers, actions: ruleActions, permissions, mergeFields: noteMergeFields } } as unknown as AutomationCatalogueResponse;
  }
}
