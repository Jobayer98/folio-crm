import {
  operatorDeliveryExport, operatorDeliveryQuery, operatorHealthQuery, operatorIncidentsQuery, operatorJobCancel, operatorJobRef, operatorJobsQuery, operatorQueues,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noBody, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { BackgroundJobs } from "./background-jobs.js";
import { Deliveries } from "./deliveries.js";
import { SystemHealth } from "./health.js";
import { sourceOf } from "./http.js";
import { limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";
import {
  OperatorDeliveryCountsResponse, OperatorDeliveryListResponse, OperatorDeliveryResponse, OperatorHealthResponse, OperatorIncidentListResponse, OperatorIncidentResponse,
  OperatorJobCancelInput, OperatorJobCountsResponse, OperatorJobListResponse, OperatorJobResponse,
} from "./operations-types.js";

const enumQuery = (name: string, values: string[], preset?: string) => ApiQuery({ name, required: false, schema: { type: "string", enum: values, ...(preset && { default: preset }) } });
const dayQuery = (name: string) => ApiQuery({ name, required: false, schema: { type: "string", format: "date" } });
const rangeQuery = () => enumQuery("range", ["24h", "7d", "30d"], "24h");
const jobQueries = () => applyDecorators(textQuery("search", 100), textQuery("status"), textQuery("queue"), enumQuery("sort", ["created", "-created", "name", "-name", "attempts", "-attempts"], "-created"));
const deliveryQueries = () => applyDecorators(textQuery("search", 100), textQuery("source"), textQuery("status"), dayQuery("from"), dayQuery("to"), enumQuery("sort", ["received", "-received"], "-received"));
const jobParams = () =>
  applyDecorators(
    ApiParam({ name: "queue", required: true, schema: { type: "string", enum: [...operatorQueues] } }),
    ApiParam({ name: "jobId", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,200}$" } }),
  );
const refOf = (req: Request) => parse(operatorJobRef, req.params);

/** System health, background jobs and webhook deliveries. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class OperationsController {
  constructor(
    @Inject(SystemHealth) private readonly health: SystemHealth,
    @Inject(BackgroundJobs) private readonly jobs: BackgroundJobs,
    @Inject(Deliveries) private readonly deliveries: Deliveries,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("health")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getHealth", summary: "Read the platform's health" })
  @rangeQuery()
  @ApiOkResponse({ type: OperatorHealthResponse })
  overview(@Req() req: Request) {
    return this.health.overview(parse(operatorHealthQuery, req.query).range);
  }

  @Post("health/checks")
  @HttpCode(204)
  @Requires("operations.manage", "change")
  @ApiOperation({ operationId: "runHealthChecks", summary: "Check the components now" })
  @ApiNoContentResponse()
  async check(@Req() req: Request) {
    noBody(req);
    await this.health.check(currentOperator(req), sourceOf(req));
  }

  @Get("incidents")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "listIncidents", summary: "List incidents" })
  @pageQueries()
  @enumQuery("status", ["open", "resolved"])
  @ApiOkResponse({ type: OperatorIncidentListResponse })
  incidents(@Req() req: Request) {
    return this.health.incidents(parse(operatorIncidentsQuery, req.query));
  }

  @Get("incidents/:incidentId")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getIncident", summary: "Read an incident with its updates" })
  @uuidParam("incidentId")
  @ApiOkResponse({ type: OperatorIncidentResponse })
  incident(@Req() req: Request) {
    noQuery(req);
    return this.health.incident(pathId(req, "incidentId", "incident"));
  }

  @Get("jobs")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "listJobs", summary: "List background jobs" })
  @pageQueries()
  @jobQueries()
  @ApiOkResponse({ type: OperatorJobListResponse })
  listJobs(@Req() req: Request) {
    return this.jobs.list(parse(operatorJobsQuery, req.query));
  }

  @Get("jobs-summary")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getJobSummary", summary: "Count jobs by queue and status" })
  @ApiOkResponse({ type: OperatorJobCountsResponse })
  countJobs(@Req() req: Request) {
    noQuery(req);
    return this.jobs.counts();
  }

  @Get("jobs/:queue/:jobId")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getJob", summary: "Read a job without its content" })
  @jobParams()
  @ApiOkResponse({ type: OperatorJobResponse })
  getJob(@Req() req: Request) {
    noQuery(req);
    return this.jobs.get(refOf(req));
  }

  @Post("jobs/:queue/:jobId/retry")
  @HttpCode(204)
  @Requires("operations.manage", "change")
  @ApiOperation({ operationId: "retryJob", summary: "Run a failed or delayed job now" })
  @jobParams()
  @ApiNoContentResponse()
  @errors(409)
  async retryJob(@Req() req: Request) {
    noBody(req);
    await this.jobs.retry(refOf(req), currentOperator(req), sourceOf(req));
  }

  @Post("jobs/:queue/:jobId/cancel")
  @HttpCode(204)
  @Requires("operations.manage", "change")
  @ApiOperation({ operationId: "cancelJob", summary: "Cancel a pending or delayed job" })
  @jobParams()
  @ApiBody({ type: OperatorJobCancelInput })
  @ApiNoContentResponse()
  @errors(409)
  async cancelJob(@Req() req: Request, @Body() body: unknown) {
    await this.jobs.cancel(refOf(req), parse(operatorJobCancel, body).reason, currentOperator(req), sourceOf(req));
  }

  @Get("webhook-deliveries")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "listWebhookDeliveries", summary: "List webhook deliveries" })
  @pageQueries()
  @deliveryQueries()
  @ApiOkResponse({ type: OperatorDeliveryListResponse })
  listDeliveries(@Req() req: Request) {
    return this.deliveries.list(parse(operatorDeliveryQuery, req.query));
  }

  @Get("webhook-deliveries/export")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "exportWebhookDeliveries", summary: "Download the filtered deliveries as CSV" })
  @deliveryQueries()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async exportDeliveries(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorDeliveryExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "webhooks", await this.deliveries.export(filter, operator, sourceOf(req)));
  }

  @Get("webhook-deliveries-summary")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getWebhookDeliverySummary", summary: "Count deliveries by status, and name their sources" })
  @ApiOkResponse({ type: OperatorDeliveryCountsResponse })
  countDeliveries(@Req() req: Request) {
    noQuery(req);
    return this.deliveries.counts();
  }

  @Get("webhook-deliveries/:deliveryId")
  @Requires("operations.view", "read")
  @ApiOperation({ operationId: "getWebhookDelivery", summary: "Read a delivery without its content" })
  @uuidParam("deliveryId")
  @ApiOkResponse({ type: OperatorDeliveryResponse })
  getDelivery(@Req() req: Request) {
    noQuery(req);
    return this.deliveries.get(pathId(req, "deliveryId", "delivery"));
  }

  @Post("webhook-deliveries/:deliveryId/replay")
  @Requires("operations.manage", "change")
  @ApiOperation({ operationId: "replayWebhookDelivery", summary: "Process a delivery again" })
  @uuidParam("deliveryId")
  @ApiCreatedResponse({ type: OperatorDeliveryResponse })
  @errors(409)
  replay(@Req() req: Request) {
    noBody(req);
    return this.deliveries.replay(pathId(req, "deliveryId", "delivery"), currentOperator(req), sourceOf(req));
  }
}
