import {
  operatorPageQuery, operatorPlanArchive, operatorPlanCheck, operatorPlanCode, operatorPlanComparison, operatorPlanCreate, operatorPlanDiscard, operatorPlanExport, operatorPlanPublish, operatorPlanQuery, operatorPlanSave, operatorPlanSorts,
  operatorPlanSubscribersQuery,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noQuery, notFound } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import {
  OperatorPlanArchiveInput, OperatorPlanCatalogueResponse, OperatorPlanComparisonResponse, OperatorPlanContentsInput, OperatorPlanCountsResponse, OperatorPlanDiscardInput, OperatorPlanDiscardedResponse, OperatorPlanDraftInput,
  OperatorPlanHistoryResponse, OperatorPlanInput, OperatorPlanIssuesResponse, OperatorPlanListResponse, OperatorPlanPublishInput, OperatorPlanResponse, OperatorPlanSubscriberListResponse,
} from "./plans-types.js";
import { Plans } from "./plans.js";
import { enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";

const filters = () => applyDecorators(textQuery("search", 100), textQuery("status"), enumQuery("sort", [...operatorPlanSorts], "monthly"));
const codeParam = () => ApiParam({ name: "planCode", schema: { type: "string", pattern: "^[a-z][a-z0-9-]{0,39}$" } });
function codeOf(req: Request): string {
  const code = operatorPlanCode.safeParse(req.params.planCode);
  if (!code.success) throw notFound();
  return code.data;
}

/** What Folio sells: plans, their versions and who has them. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class PlansController {
  constructor(
    @Inject(Plans) private readonly plans: Plans,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("plans")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "listPlatformPlans", summary: "List plans" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorPlanListResponse })
  list(@Req() req: Request) {
    return this.plans.list(parse(operatorPlanQuery, req.query));
  }

  @Post("plans")
  @Requires("plans.manage", "change")
  @ApiOperation({ operationId: "createPlan", summary: "Create a plan with its first draft" })
  @ApiBody({ type: OperatorPlanInput })
  @ApiCreatedResponse({ type: OperatorPlanResponse })
  @errors(409)
  create(@Req() req: Request, @Body() body: unknown) {
    return this.plans.create(parse(operatorPlanCreate, body), currentOperator(req), sourceOf(req));
  }

  @Get("plans/export")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "exportPlatformPlans", summary: "Download the filtered plans as CSV" })
  @filters()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorPlanExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "plans", await this.plans.export(filter, operator, sourceOf(req)));
  }

  @Get("plans-summary")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "getPlanSummary", summary: "Count plans and subscriptions" })
  @ApiOkResponse({ type: OperatorPlanCountsResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.plans.counts();
  }

  @Get("plans-catalogue")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "getPlanCatalogue", summary: "Read what a plan can include" })
  @ApiOkResponse({ type: OperatorPlanCatalogueResponse })
  catalogue(@Req() req: Request) {
    noQuery(req);
    return this.plans.catalogue();
  }

  @Get("plans-comparison")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "comparePlans", summary: "Read the plans on offer side by side" })
  @enumQuery("drafts", ["true", "false"], "false")
  @ApiOkResponse({ type: OperatorPlanComparisonResponse })
  compare(@Req() req: Request) {
    return this.plans.compare(parse(operatorPlanComparison, req.query).drafts === "true");
  }

  @Post("plans-check")
  @HttpCode(200)
  @Requires("plans.manage", "change")
  @ApiOperation({ operationId: "checkPlanDraft", summary: "Check contents as publishing would, without saving them" })
  @ApiBody({ type: OperatorPlanContentsInput })
  @ApiOkResponse({ type: OperatorPlanIssuesResponse })
  check(@Body() body: unknown) {
    return this.plans.check(parse(operatorPlanCheck, body));
  }

  @Get("plans/:planCode")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "getPlatformPlan", summary: "Read a plan with its published version and its draft" })
  @codeParam()
  @ApiOkResponse({ type: OperatorPlanResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.plans.get(codeOf(req));
  }

  @Get("plans/:planCode/versions")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "listPlanVersions", summary: "List a plan's versions and what each changed" })
  @pageQueries()
  @codeParam()
  @ApiOkResponse({ type: OperatorPlanHistoryResponse })
  versions(@Req() req: Request) {
    return this.plans.versions(codeOf(req), parse(operatorPageQuery, req.query));
  }

  @Get("plans/:planCode/subscribers")
  @Requires("plans.view", "read")
  @ApiOperation({ operationId: "listPlanSubscribers", summary: "List the businesses that have a plan" })
  @pageQueries()
  @textQuery("search", 100)
  @textQuery("number")
  @textQuery("state")
  @enumQuery("sort", ["name", "-name", "number", "-number"], "name")
  @codeParam()
  @ApiOkResponse({ type: OperatorPlanSubscriberListResponse })
  subscribers(@Req() req: Request) {
    return this.plans.subscribers(codeOf(req), parse(operatorPlanSubscribersQuery, req.query));
  }

  @Put("plans/:planCode/draft")
  @Requires("plans.manage", "change")
  @ApiOperation({ operationId: "savePlanDraft", summary: "Write a plan's draft, or start one" })
  @codeParam()
  @ApiBody({ type: OperatorPlanDraftInput })
  @ApiOkResponse({ type: OperatorPlanResponse })
  @errors(409)
  save(@Req() req: Request, @Body() body: unknown) {
    return this.plans.saveDraft(codeOf(req), parse(operatorPlanSave, body), currentOperator(req), sourceOf(req));
  }

  @Post("plans/:planCode/discard-draft")
  @HttpCode(200)
  @Requires("plans.manage", "change")
  @ApiOperation({ operationId: "discardPlanDraft", summary: "Discard a plan's draft, and the plan if it was never published" })
  @codeParam()
  @ApiBody({ type: OperatorPlanDiscardInput })
  @ApiOkResponse({ type: OperatorPlanDiscardedResponse })
  @errors(409)
  discard(@Req() req: Request, @Body() body: unknown) {
    return this.plans.discardDraft(codeOf(req), parse(operatorPlanDiscard, body).version, currentOperator(req), sourceOf(req));
  }

  @Post("plans/:planCode/publish")
  @HttpCode(200)
  @Requires("plans.publish", "change")
  @ApiOperation({ operationId: "publishPlan", summary: "Publish a plan's draft" })
  @codeParam()
  @ApiBody({ type: OperatorPlanPublishInput })
  @ApiOkResponse({ type: OperatorPlanResponse })
  @errors(409)
  publish(@Req() req: Request, @Body() body: unknown) {
    return this.plans.publish(codeOf(req), parse(operatorPlanPublish, body), currentOperator(req), sourceOf(req));
  }

  @Post("plans/:planCode/archive")
  @HttpCode(200)
  @Requires("plans.publish", "change")
  @ApiOperation({ operationId: "archivePlan", summary: "Stop offering a plan" })
  @codeParam()
  @ApiBody({ type: OperatorPlanArchiveInput })
  @ApiOkResponse({ type: OperatorPlanResponse })
  @errors(409)
  archive(@Req() req: Request, @Body() body: unknown) {
    return this.plans.archive(codeOf(req), parse(operatorPlanArchive, body), currentOperator(req), sourceOf(req));
  }
}
