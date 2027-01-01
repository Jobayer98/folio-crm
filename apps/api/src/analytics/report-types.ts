import { ticketPriorities, type TicketPriority } from "@folio/contracts/tickets";
import { ApiProperty } from "@nestjs/swagger";
import { attributionGroupings, attributionLimits } from "@folio/contracts/reports";

const money = { type: String, pattern: "^[0-9]+\\.[0-9]{2}$" } as const;
const count = { type: "integer", minimum: 0 } as const;
const share = { type: "number", minimum: 0, maximum: 1, nullable: true } as const;
const day = { type: String, format: "date" } as const;

export class ReportPeriod {
  @ApiProperty(day) from!: string;
  @ApiProperty(day) to!: string;
  @ApiProperty({ type: String }) timezone!: string;
}
export class CountedValue {
  @ApiProperty(money) value!: string;
  @ApiProperty(count) count!: number;
}
export class ForecastMetric {
  @ApiProperty(money) value!: string;
}
export class WinRateMetric {
  @ApiProperty(share) value!: number | null;
  @ApiProperty(count) won!: number;
  @ApiProperty(count) lost!: number;
}
export class AverageMetric {
  @ApiProperty({ ...money, nullable: true }) value!: string | null;
}
export class SalesCycleMetric {
  @ApiProperty({ type: "number", minimum: 0, nullable: true }) days!: number | null;
}
export class LeadConversionMetric {
  @ApiProperty(share) value!: number | null;
  @ApiProperty(count) created!: number;
  @ApiProperty(count) converted!: number;
}
export class Dashboard {
  @ApiProperty({ type: ReportPeriod }) period!: ReportPeriod;
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty({ type: Boolean }) hasDeals!: boolean;
  @ApiProperty({ type: CountedValue }) openPipelineValue!: CountedValue;
  @ApiProperty({ type: ForecastMetric }) weightedForecast!: ForecastMetric;
  @ApiProperty({ type: CountedValue }) wonValue!: CountedValue;
  @ApiProperty({ type: WinRateMetric }) winRate!: WinRateMetric;
  @ApiProperty({ type: AverageMetric }) averageDealSize!: AverageMetric;
  @ApiProperty({ type: SalesCycleMetric }) salesCycle!: SalesCycleMetric;
  @ApiProperty({ type: LeadConversionMetric }) leadConversion!: LeadConversionMetric;
}
export class DashboardResponse {
  @ApiProperty({ type: Dashboard }) data!: Dashboard;
}

export class ReportPipeline {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class FunnelStage {
  @ApiProperty({ type: String, format: "uuid" }) stageId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 100 }) probability!: number;
  @ApiProperty(count) count!: number;
  @ApiProperty(money) value!: string;
  @ApiProperty(money) weightedValue!: string;
}
export class Funnel {
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty({ type: ReportPipeline }) pipeline!: ReportPipeline;
  @ApiProperty({ type: [FunnelStage] }) stages!: FunnelStage[];
}
export class FunnelResponse {
  @ApiProperty({ type: Funnel }) data!: Funnel;
}

const hours = { type: "number", minimum: 0, nullable: true } as const;
export class StageVisits {
  @ApiProperty({ type: String, format: "uuid" }) stageId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty(count) visits!: number;
  @ApiProperty(count) inProgress!: number;
  @ApiProperty(hours) averageHours!: number | null;
  @ApiProperty(hours) medianHours!: number | null;
}
export class StageDuration {
  @ApiProperty({ type: ReportPeriod }) period!: ReportPeriod;
  @ApiProperty({ type: ReportPipeline }) pipeline!: ReportPipeline;
  @ApiProperty({ type: [StageVisits] }) stages!: StageVisits[];
}
export class StageDurationResponse {
  @ApiProperty({ type: StageDuration }) data!: StageDuration;
}

const figures = (properties: Record<string, object>) =>
  ({ type: "object", nullable: true, selfRequired: true, required: Object.keys(properties), properties }) as const;
export class TeamReportMember {
  @ApiProperty({ type: String, format: "uuid" }) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) active!: boolean;
  @ApiProperty(figures({ assigned: count, converted: count, conversionRate: share }))
  leads!: { assigned: number; converted: number; conversionRate: number | null } | null;
  @ApiProperty(figures({ won: count, wonValue: { ...money, type: "string" }, lost: count, winRate: share }))
  deals!: { won: number; wonValue: string; lost: number; winRate: number | null } | null;
  @ApiProperty(figures({ total: count, calls: count, emails: count, meetings: count, notes: count }))
  activities!: { total: number; calls: number; emails: number; meetings: number; notes: number } | null;
  @ApiProperty(figures({ completed: count, overdue: count }))
  tasks!: { completed: number; overdue: number } | null;
  @ApiProperty({ type: "number", minimum: 0, nullable: true }) medianFirstResponseMinutes!: number | null;
}
export class TeamReport {
  @ApiProperty({ type: ReportPeriod }) period!: ReportPeriod;
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty({ type: [TeamReportMember] }) members!: TeamReportMember[];
}
export class TeamReportResponse {
  @ApiProperty({ type: TeamReport }) data!: TeamReport;
}

export class AttributionTotals {
  @ApiProperty(count) leads!: number;
  @ApiProperty(count) converted!: number;
  @ApiProperty(share) conversionRate!: number | null;
  @ApiProperty(count) disqualified!: number;
}
export class AttributionGroup {
  @ApiProperty({ type: String, nullable: true }) key!: string | null;
  @ApiProperty({ type: String, nullable: true }) label!: string | null;
  @ApiProperty(count) leads!: number;
  @ApiProperty(count) converted!: number;
  @ApiProperty(share) conversionRate!: number | null;
  @ApiProperty(count) disqualified!: number;
}
export class AttributionReport {
  @ApiProperty({ type: ReportPeriod }) period!: ReportPeriod;
  @ApiProperty({ type: String, enum: attributionGroupings }) groupBy!: (typeof attributionGroupings)[number];
  @ApiProperty({ type: AttributionTotals }) totals!: AttributionTotals;
  @ApiProperty(count) groupCount!: number;
  @ApiProperty({ type: [AttributionGroup], maxItems: attributionLimits.groups }) groups!: AttributionGroup[];
}
export class AttributionReportResponse {
  @ApiProperty({ type: AttributionReport }) data!: AttributionReport;
}

export class SupportReportTarget {
  @ApiProperty(count) count!: number;
  @ApiProperty({ type: "number", minimum: 0, nullable: true }) medianMinutes!: number | null;
  @ApiProperty(count) met!: number;
  @ApiProperty(count) missed!: number;
  @ApiProperty(share) metRate!: number | null;
}
export class SupportReportFigures {
  @ApiProperty(count) tickets!: number;
  @ApiProperty({ type: SupportReportTarget }) firstResponse!: SupportReportTarget;
  @ApiProperty({ type: SupportReportTarget }) resolution!: SupportReportTarget;
  @ApiProperty(share) slaMetRate!: number | null;
}
export class SupportReportPriority extends SupportReportFigures {
  @ApiProperty({ type: String, enum: ticketPriorities }) priority!: TicketPriority;
}
export class SupportReportAssignee extends SupportReportFigures {
  @ApiProperty({ type: String, format: "uuid", nullable: true }) membershipId!: string | null;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}
export class SupportReport {
  @ApiProperty({ type: ReportPeriod }) period!: ReportPeriod;
  @ApiProperty({ type: SupportReportFigures }) totals!: SupportReportFigures;
  @ApiProperty({ type: [SupportReportPriority], minItems: 4, maxItems: 4 }) byPriority!: SupportReportPriority[];
  @ApiProperty({ type: [SupportReportAssignee] }) byAssignee!: SupportReportAssignee[];
}
export class SupportReportResponse {
  @ApiProperty({ type: SupportReport }) data!: SupportReport;
}
