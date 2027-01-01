import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { attributionGroupings, attributionReportQuery, dashboardQuery, funnelQuery, reportLimits, stageDurationQuery, supportReportQuery, teamReportQuery } from "@folio/contracts/reports";
import type { Request, Response } from "express";
import { AttributionReports, type AttributionCounts } from "../acquisition/public.js";
import { LeadReports } from "../leads/public.js";
import { RateLimiter, errors, invalid, readOperation, uuidParam } from "../platform/public.js";
import { SalesReports } from "../sales/public.js";
import { SupportReports } from "../support/public.js";
import { PartOf, RequirePermission, actorOf, type ActorContext } from "../tenancy/public.js";
import { AttributionReportResponse, DashboardResponse, FunnelResponse, StageDurationResponse, SupportReportResponse, TeamReportResponse } from "./report-types.js";
import { TeamReports, rate, teamReportPermissions } from "./team-report.js";

const day = { type: "string", format: "date" } as const;
const uuid = { type: "string", format: "uuid" } as const;
const withRate = ({ leads, converted, disqualified }: AttributionCounts) => ({ leads, converted, conversionRate: rate(converted, leads), disqualified });

/** Reports over what the member can see now. Each owner computes its own figures; the share of two counts is made here. */
@ApiTags("analytics")
@Controller("api/v1/workspaces/:workspaceId/reports")
@PartOf("reports")
export class ReportsController {
  constructor(
    @Inject(LeadReports) private readonly leads: LeadReports,
    @Inject(SalesReports) private readonly sales: SalesReports,
    @Inject(AttributionReports) private readonly attribution: AttributionReports,
    @Inject(TeamReports) private readonly team: TeamReports,
    @Inject(SupportReports) private readonly support: SupportReports,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("dashboard")
  @RequirePermission("deals.read", "leads.read")
  @readOperation()
  @ApiQuery({ name: "ownerMembershipId", required: false, schema: uuid })
  @ApiQuery({ name: "pipelineId", required: false, schema: uuid })
  @ApiQuery({ name: "to", required: true, schema: day })
  @ApiQuery({ name: "from", required: true, schema: day })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getDashboard", summary: "Read the dashboard figures for a period" })
  @ApiOkResponse({ type: DashboardResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async dashboard(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<DashboardResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const parsed = dashboardQuery.safeParse(req.query);
    if (!parsed.success) throw invalid(parsed.error);
    const query = parsed.data;
    const { currency, timezone, hasDeals, ...deals } = await this.sales.aggregates(actor, query);
    const leads = await this.leads.conversionCohort(actor, query);
    return {
      data: {
        period: { from: query.from, to: query.to, timezone },
        currency,
        hasDeals,
        openPipelineValue: { value: deals.openValue, count: deals.openCount },
        weightedForecast: { value: deals.weightedForecast },
        wonValue: { value: deals.wonValue, count: deals.wonCount },
        winRate: { value: rate(deals.wonCount, deals.wonCount + deals.lostCount), won: deals.wonCount, lost: deals.lostCount },
        averageDealSize: { value: deals.averageDealSize },
        salesCycle: { days: deals.salesCycleDays },
        leadConversion: { value: rate(leads.converted, leads.created), ...leads },
      },
    };
  }

  @Get("funnel")
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "ownerMembershipId", required: false, schema: uuid })
  @ApiQuery({ name: "pipelineId", required: true, schema: uuid })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getFunnel", summary: "Read the open deals of a pipeline by stage" })
  @ApiOkResponse({ type: FunnelResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async funnel(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<FunnelResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const query = funnelQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.sales.funnel(actor, query.data) };
  }

  @Get("stage-duration")
  @RequirePermission("deals.read")
  @readOperation()
  @ApiQuery({ name: "ownerMembershipId", required: false, schema: uuid })
  @ApiQuery({ name: "to", required: true, schema: day })
  @ApiQuery({ name: "from", required: true, schema: day })
  @ApiQuery({ name: "pipelineId", required: true, schema: uuid })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getStageDuration", summary: "Read how long deals stay in each stage of a pipeline" })
  @ApiOkResponse({ type: StageDurationResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async stageDuration(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<StageDurationResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const query = stageDurationQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const { from, to } = query.data;
    const { timezone, ...report } = await this.sales.stageDurations(actor, query.data);
    return { data: { period: { from, to, timezone }, ...report } };
  }

  @Get("lead-sources")
  @RequirePermission("leads.read")
  @readOperation()
  @ApiQuery({ name: "groupBy", required: true, schema: { type: "string", enum: [...attributionGroupings] } })
  @ApiQuery({ name: "to", required: true, schema: day })
  @ApiQuery({ name: "from", required: true, schema: day })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getAttributionReport", summary: "Read where captured leads came from" })
  @ApiOkResponse({ type: AttributionReportResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async leadSources(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AttributionReportResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const query = attributionReportQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const { from, to, groupBy } = query.data;
    const { timezone, totals, groupCount, groups } = await this.attribution.bySource(actor, query.data);
    return {
      data: {
        period: { from, to, timezone },
        groupBy,
        totals: withRate(totals),
        groupCount,
        groups: groups.map((group) => ({ key: group.key, label: group.label, ...withRate(group) })),
      },
    };
  }

  @Get("team")
  @RequirePermission(...teamReportPermissions)
  @readOperation()
  @ApiQuery({ name: "teamId", required: false, schema: uuid })
  @ApiQuery({ name: "to", required: true, schema: day })
  @ApiQuery({ name: "from", required: true, schema: day })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getTeamReport", summary: "Compare the members' work for a period" })
  @ApiOkResponse({ type: TeamReportResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async teamReport(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<TeamReportResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const query = teamReportQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.team.read(actor, query.data) };
  }

  @Get("support")
  @RequirePermission("tickets.read")
  @readOperation()
  @ApiQuery({ name: "to", required: true, schema: day })
  @ApiQuery({ name: "from", required: true, schema: day })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getSupportReport", summary: "Read ticket volume, response times and targets met for a period" })
  @ApiOkResponse({ type: SupportReportResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async supportReport(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SupportReportResponse> {
    const actor = actorOf(req);
    await this.limit(res, actor);
    const query = supportReportQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    const { from, to } = query.data;
    const { timezone, ...figures } = await this.support.read(actor, query.data);
    return { data: { period: { from, to, timezone }, ...figures } };
  }

  /** BR-ANL-013: one budget for all reports of a member. Without Redis they stay open; they reveal nothing new. */
  private limit(res: Response, actor: ActorContext) {
    return this.limiter.limit(res, {
      name: "reports",
      key: `reports:${actor.workspaceId}:${actor.membershipId}`,
      max: reportLimits.perMinute,
      windowSeconds: 60,
      failClosed: false,
    });
  }
}
