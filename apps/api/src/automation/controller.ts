import { Controller, Get, HttpCode, Inject, Post, Put, Req, Res } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  automationRuleStatuses,
  automationRuleVersionInput,
  automationRunStatuses,
  createAutomationRuleInput,
  dryRunAutomationRuleInput,
  listAutomationRulesQuery,
  listAutomationRunsQuery,
  noteMergeFields,
  ruleActions,
  ruleTriggers,
  saveAutomationRuleInput,
} from "@folio/contracts/automation";
import { routingProblems, saveRoutingRulesInput, testRoutingInput } from "@folio/contracts/routing";
import type { Request, Response } from "express";
import { RateLimiter, commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf, can, delegablePermissions } from "../tenancy/public.js";
import { RuleDryRun } from "./dry-run.js";
import { RunHistory } from "./history.js";
import { RoutingRules, routingInvalid } from "./routing.js";
import { AutomationRules } from "./rules.js";
import {
  AutomationCatalogueResponse,
  AutomationRuleListResponse,
  AutomationRuleResponse,
  AutomationRuleVersionInput,
  AutomationDryRunResponse,
  AutomationRunListResponse,
  AutomationRunResponse,
  CreateAutomationRuleInput,
  DryRunAutomationRuleInput,
  RoutingRulesResponse,
  RoutingTestResponse,
  SaveAutomationRuleInput,
  SaveRoutingRulesInput,
  TestRoutingInput,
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
  constructor(
    @Inject(AutomationRules) private readonly rules: AutomationRules,
    @Inject(RuleDryRun) private readonly dryRuns: RuleDryRun,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @RequirePermission("automation.read")
  @readOperation()
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: [...automationRuleStatuses] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listAutomationRules", summary: "List automation rules" })
  @ApiOkResponse({ type: AutomationRuleListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<AutomationRuleResponse> {
    noQuery(req);
    const input = createAutomationRuleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { name, ...draft } = input.data;
    return { data: await this.rules.create(actorOf(req), name, draft) };
  }

  /** Changes nothing; at most 20 a minute for a member, because each one does the work of a run. */
  @Post("dry-run")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "dryRunAutomationRule", summary: "Try an automation rule on a record without changing anything" })
  @ApiBody({ type: DryRunAutomationRuleInput })
  @ApiOkResponse({ type: AutomationDryRunResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async dryRun(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AutomationDryRunResponse> {
    noQuery(req);
    const actor = actorOf(req);
    await this.limiter.limit(res, { name: "automation-dry-run", key: `automation-dry-run:${actor.workspaceId}:${actor.membershipId}`, max: 20, windowSeconds: 60, failClosed: false });
    const input = dryRunAutomationRuleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { name, recordId, ...draft } = input.data;
    return { data: await this.dryRuns.run(actor, recordId, name, draft) };
  }

  @Post(":ruleId/versions")
  @RequirePermission("automation.manage")
  @commandOperation()
  @uuidParam("ruleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveAutomationRuleVersion", summary: "Save an automation rule as a new version" })
  @ApiBody({ type: SaveAutomationRuleInput })
  @ApiCreatedResponse({ type: AutomationRuleResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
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
  @errors(400, 401, 402, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<AutomationCatalogueResponse> {
    noQuery(req);
    const actor = actorOf(req);
    const permissions = [...delegablePermissions].filter((permission) => can(actor, permission));
    return { data: { triggers: ruleTriggers, actions: ruleActions, permissions, mergeFields: noteMergeFields } } as unknown as AutomationCatalogueResponse;
  }
}

/** Lead routing. Managers read the rules; only Owners and Admins change and test them (BR-AUT-014). */
@ApiTags("automation")
@Controller("api/v1/workspaces/:workspaceId/routing-rules")
export class RoutingRulesController {
  constructor(
    @Inject(RoutingRules) private readonly routing: RoutingRules,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @RequirePermission("automation.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listRoutingRules", summary: "List the lead routing rules in their order" })
  @ApiOkResponse({ type: RoutingRulesResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async read(@Req() req: Request): Promise<RoutingRulesResponse> {
    noQuery(req);
    return { data: await this.routing.get(actorOf(req)) };
  }

  @Put()
  @RequirePermission("routing.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveRoutingRules", summary: "Replace the lead routing rules" })
  @ApiBody({ type: SaveRoutingRulesInput })
  @ApiOkResponse({ type: RoutingRulesResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async replace(@Req() req: Request): Promise<RoutingRulesResponse> {
    noQuery(req);
    const input = saveRoutingRulesInput.safeParse(req.body);
    if (!input.success) throw routingInvalid(routingProblems(input.error));
    return { data: await this.routing.save(actorOf(req), input.data) };
  }

  @Post("test")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("routing.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "testRouting", summary: "See who the saved routing rules would give a lead to" })
  @ApiBody({ type: TestRoutingInput })
  @ApiOkResponse({ type: RoutingTestResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async test(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<RoutingTestResponse> {
    noQuery(req);
    const actor = actorOf(req);
    await this.limiter.limit(res, { name: "routing-test", key: `routing-test:${actor.workspaceId}:${actor.membershipId}`, max: 20, windowSeconds: 60, failClosed: false });
    const input = testRoutingInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.routing.test(actor, input.data.leadId) };
  }
}
