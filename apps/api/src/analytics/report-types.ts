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
