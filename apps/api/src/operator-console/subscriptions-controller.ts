import {
  operatorPlanChoice, operatorSubscriptionCancel, operatorSubscriptionChange, operatorSubscriptionExport, operatorSubscriptionQuery, operatorSubscriptionReason, operatorSubscriptionRequest, operatorSubscriptionSorts, operatorTrialExtension,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import { dayQuery, enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";
import {
  OperatorPlanChoiceInput, OperatorSubscriptionCancelInput, OperatorSubscriptionChangeInput, OperatorSubscriptionChangeResponse, OperatorSubscriptionCountsResponse, OperatorSubscriptionListResponse, OperatorSubscriptionReasonInput,
  OperatorSubscriptionRequestInput, OperatorSubscriptionResponse, OperatorTrialInput,
} from "./subscriptions-types.js";
import { SubscriptionRecords } from "./subscriptions.js";

const filters = () =>
  applyDecorators(textQuery("search", 100), textQuery("status"), textQuery("plan"), enumQuery("interval", ["MONTH", "YEAR"]), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorSubscriptionSorts], "-mrr"));
const idOf = (req: Request) => pathId(req, "businessId", "business");

/** What each business pays for, apart from whether the business is active. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class SubscriptionsController {
  constructor(
    @Inject(SubscriptionRecords) private readonly subscriptions: SubscriptionRecords,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("subscriptions")
  @Requires("subscriptions.view", "read")
  @ApiOperation({ operationId: "listSubscriptions", summary: "List subscriptions" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorSubscriptionListResponse })
  list(@Req() req: Request) {
    return this.subscriptions.list(parse(operatorSubscriptionQuery, req.query));
  }

  @Get("subscriptions/export")
  @Requires("subscriptions.view", "read")
  @ApiOperation({ operationId: "exportSubscriptions", summary: "Download the filtered subscriptions as CSV" })
  @filters()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorSubscriptionExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "subscriptions", await this.subscriptions.export(filter, operator, sourceOf(req)));
  }

  @Get("subscriptions-summary")
  @Requires("subscriptions.view", "read")
  @ApiOperation({ operationId: "getSubscriptionSummary", summary: "Count subscriptions, and list what can be sold" })
  @ApiOkResponse({ type: OperatorSubscriptionCountsResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.subscriptions.counts();
  }

  @Get("subscriptions/:businessId")
  @Requires("subscriptions.view", "read")
  @ApiOperation({ operationId: "getSubscription", summary: "Read a subscription" })
  @uuidParam("businessId")
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.subscriptions.get(idOf(req), currentOperator(req));
  }

  @Post("subscriptions/:businessId/plan-preview")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "previewPlanChange", summary: "Work out what another plan would do" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorPlanChoiceInput })
  @ApiOkResponse({ type: OperatorSubscriptionChangeResponse })
  @errors(409)
  preview(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.preview(idOf(req), parse(operatorPlanChoice, body));
  }

  @Post("subscriptions/:businessId/plan")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "changeSubscriptionPlan", summary: "Change the plan, or start a new subscription" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionChangeInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  changePlan(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.changePlan(idOf(req), parse(operatorSubscriptionChange, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/remove-planned-change")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "removePlannedChange", summary: "Remove the change planned for the renewal" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionRequestInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  removePlannedChange(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.removePlannedChange(idOf(req), parse(operatorSubscriptionRequest, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/trial")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "extendTrial", summary: "Extend or reopen a trial" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorTrialInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  extendTrial(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.extendTrial(idOf(req), parse(operatorTrialExtension, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/pause")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "pauseSubscription", summary: "Pause a subscription" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionReasonInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  pause(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.pause(idOf(req), parse(operatorSubscriptionReason, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/resume")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "resumeSubscription", summary: "Resume a paused subscription" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionReasonInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  resume(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.resume(idOf(req), parse(operatorSubscriptionReason, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/cancel")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "cancelSubscription", summary: "Cancel a subscription" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionCancelInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  cancel(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.cancel(idOf(req), parse(operatorSubscriptionCancel, body), currentOperator(req), sourceOf(req));
  }

  @Post("subscriptions/:businessId/keep")
  @HttpCode(200)
  @Requires("subscriptions.manage", "change")
  @ApiOperation({ operationId: "keepSubscription", summary: "Take back a planned cancellation" })
  @uuidParam("businessId")
  @ApiBody({ type: OperatorSubscriptionRequestInput })
  @ApiOkResponse({ type: OperatorSubscriptionResponse })
  @errors(409)
  keep(@Req() req: Request, @Body() body: unknown) {
    return this.subscriptions.keep(idOf(req), parse(operatorSubscriptionRequest, body), currentOperator(req), sourceOf(req));
  }
}
