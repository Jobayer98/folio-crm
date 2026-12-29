import {
  operatorFlagCheckQuery, operatorFlagCreate, operatorFlagEnvironment, operatorFlagEnvironmentInput, operatorFlagEnvironments, operatorFlagGlobalInput, operatorFlagPreview, operatorFlagQuery, operatorFlagRolloutInput, operatorFlagSorts,
  operatorFlagTargetInput, operatorFlagTargetRemoval, operatorModuleChange, operatorModuleKey, operatorPlanModules, type OperatorPlanModule,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, notFound, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import {
  OperatorFlagCheckResponse, OperatorFlagInput, OperatorFlagListResponse, OperatorFlagPreviewInput, OperatorFlagPreviewResponse, OperatorFlagResponse, OperatorFlagRolloutInput, OperatorFlagSwitchInput, OperatorFlagTargetInput, OperatorFlagTargetRemovalInput,
  OperatorModuleAvailabilityInput, OperatorModuleListResponse, OperatorModuleResponse,
} from "./features-types.js";
import { Flags } from "./flags.js";
import { sourceOf } from "./http.js";
import { Modules } from "./modules.js";
import { enumQuery, pageQueries, parse, textQuery } from "./requests.js";

const moduleParam = () => ApiParam({ name: "moduleKey", schema: { type: "string", enum: [...operatorPlanModules] } });
const environmentParam = () => ApiParam({ name: "environment", schema: { type: "string", enum: [...operatorFlagEnvironments] } });
function moduleOf(req: Request): OperatorPlanModule {
  const key = operatorModuleKey.safeParse(req.params.moduleKey);
  if (!key.success) throw notFound();
  return key.data;
}
const flagOf = (req: Request) => pathId(req, "flagId", "flag");
const businessOf = (req: Request) => pathId(req, "businessId", "business");
function environmentOf(req: Request) {
  const environment = operatorFlagEnvironment.safeParse(req.params.environment);
  if (!environment.success) throw notFound();
  return environment.data;
}

/** The modules of Folio and the flags that release parts of them. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class FeaturesController {
  constructor(
    @Inject(Modules) private readonly modules: Modules,
    @Inject(Flags) private readonly flags: Flags,
  ) {}

  @Get("modules")
  @Requires("features.view", "read")
  @ApiOperation({ operationId: "listModules", summary: "List the modules, who can have them and who does" })
  @ApiOkResponse({ type: OperatorModuleListResponse })
  listModules(@Req() req: Request) {
    noQuery(req);
    return this.modules.list();
  }

  @Get("modules/:moduleKey")
  @Requires("features.view", "read")
  @ApiOperation({ operationId: "getModule", summary: "Read a module with its flags and history" })
  @moduleParam()
  @ApiOkResponse({ type: OperatorModuleResponse })
  getModule(@Req() req: Request) {
    noQuery(req);
    return this.modules.get(moduleOf(req));
  }

  @Post("modules/:moduleKey/availability")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "setModuleAvailability", summary: "Change who can have a module" })
  @moduleParam()
  @ApiBody({ type: OperatorModuleAvailabilityInput })
  @ApiOkResponse({ type: OperatorModuleResponse })
  @errors(409)
  setAvailability(@Req() req: Request, @Body() body: unknown) {
    return this.modules.setAvailability(moduleOf(req), parse(operatorModuleChange, body), currentOperator(req), sourceOf(req));
  }

  @Get("flags")
  @Requires("features.view", "read")
  @ApiOperation({ operationId: "listFlags", summary: "List feature flags" })
  @pageQueries()
  @enumQuery("sort", [...operatorFlagSorts], "-updated")
  @textQuery("state")
  @textQuery("module")
  @textQuery("search", 100)
  @ApiOkResponse({ type: OperatorFlagListResponse })
  listFlags(@Req() req: Request) {
    return this.flags.list(parse(operatorFlagQuery, req.query));
  }

  @Post("flags")
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "createFlag", summary: "Create a feature flag, off everywhere" })
  @ApiBody({ type: OperatorFlagInput })
  @ApiCreatedResponse({ type: OperatorFlagResponse })
  @errors(409)
  create(@Req() req: Request, @Body() body: unknown) {
    return this.flags.create(parse(operatorFlagCreate, body), currentOperator(req), sourceOf(req));
  }

  @Get("flags/:flagId")
  @Requires("features.view", "read")
  @ApiOperation({ operationId: "getFlag", summary: "Read a feature flag with its businesses and history" })
  @uuidParam("flagId")
  @ApiOkResponse({ type: OperatorFlagResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.flags.get(flagOf(req));
  }

  @Post("flags/:flagId/preview")
  @HttpCode(200)
  @Requires("features.view", "change")
  @ApiOperation({ operationId: "previewFlagChange", summary: "Count who would gain or lose a feature" })
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagPreviewInput })
  @ApiOkResponse({ type: OperatorFlagPreviewResponse })
  preview(@Req() req: Request, @Body() body: unknown) {
    return this.flags.preview(flagOf(req), parse(operatorFlagPreview, body));
  }

  @Get("flags/:flagId/businesses/:businessId")
  @Requires("features.view", "read")
  @ApiOperation({ operationId: "checkFlagBusiness", summary: "Say why a business has a feature, or does not" })
  @enumQuery("environment", [...operatorFlagEnvironments], "production")
  @uuidParam("businessId")
  @uuidParam("flagId")
  @ApiOkResponse({ type: OperatorFlagCheckResponse })
  check(@Req() req: Request) {
    return this.flags.check(flagOf(req), businessOf(req), parse(operatorFlagCheckQuery, req.query).environment);
  }

  @Post("flags/:flagId/global")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "setFlagGlobal", summary: "Switch a feature off everywhere, or allow it again" })
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagSwitchInput })
  @ApiOkResponse({ type: OperatorFlagResponse })
  @errors(409)
  setGlobal(@Req() req: Request, @Body() body: unknown) {
    const { version, enabled, reason } = parse(operatorFlagGlobalInput, body);
    return this.flags.change(flagOf(req), version, { kind: "GLOBAL", enabled }, reason, currentOperator(req), sourceOf(req));
  }

  @Post("flags/:flagId/environments/:environment")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "setFlagEnvironment", summary: "Switch a feature on or off in one environment" })
  @environmentParam()
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagSwitchInput })
  @ApiOkResponse({ type: OperatorFlagResponse })
  @errors(409)
  setEnvironment(@Req() req: Request, @Body() body: unknown) {
    const { version, enabled, reason } = parse(operatorFlagEnvironmentInput, body);
    return this.flags.change(flagOf(req), version, { kind: "ENVIRONMENT", environment: environmentOf(req), enabled }, reason, currentOperator(req), sourceOf(req));
  }

  @Post("flags/:flagId/environments/:environment/rollout")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "setFlagRollout", summary: "Change the share of businesses that have a feature" })
  @environmentParam()
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagRolloutInput })
  @ApiOkResponse({ type: OperatorFlagResponse })
  @errors(409)
  setRollout(@Req() req: Request, @Body() body: unknown) {
    const { version, rollout, reason } = parse(operatorFlagRolloutInput, body);
    return this.flags.change(flagOf(req), version, { kind: "ROLLOUT", environment: environmentOf(req), rollout }, reason, currentOperator(req), sourceOf(req));
  }

  @Post("flags/:flagId/targets")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "addFlagTarget", summary: "Name a business that always or never has a feature" })
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagTargetInput })
  @ApiOkResponse({ type: OperatorFlagResponse })
  @errors(409)
  addTarget(@Req() req: Request, @Body() body: unknown) {
    const { version, businessId, included, reason } = parse(operatorFlagTargetInput, body);
    return this.flags.change(flagOf(req), version, { kind: "ADD_TARGET", businessId, included }, reason, currentOperator(req), sourceOf(req));
  }

  @Post("flags/:flagId/targets/:businessId/remove")
  @HttpCode(200)
  @Requires("features.manage", "change")
  @ApiOperation({ operationId: "removeFlagTarget", summary: "Let a business follow the rollout again" })
  @uuidParam("businessId")
  @uuidParam("flagId")
  @ApiBody({ type: OperatorFlagTargetRemovalInput })
  @ApiOkResponse({ type: OperatorFlagResponse })
  @errors(409)
  removeTarget(@Req() req: Request, @Body() body: unknown) {
    const { version, reason } = parse(operatorFlagTargetRemoval, body);
    return this.flags.change(flagOf(req), version, { kind: "REMOVE_TARGET", businessId: businessOf(req) }, reason, currentOperator(req), sourceOf(req));
  }
}
