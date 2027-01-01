import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { OperatorBusinessSummary } from "./businesses-types.js";
import { OperatorIncidentSummary } from "./operations-types.js";

const uuid = { type: String, format: "uuid" } as const;
const day = { type: String, format: "date" } as const;
const month = { type: String, pattern: "^[0-9]{4}-[0-9]{2}$" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const states = ["OPERATIONAL", "DEGRADED", "DOWN", "UNKNOWN"] as const;
type State = (typeof states)[number];
const componentIds = ["api", "web", "postgres", "redis", "workers", "email", "webhooks"] as const;

export class OperatorOverviewDays {
  @ApiProperty(day) from!: string;
  @ApiProperty(day) to!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) days!: number;
  @ApiProperty(day) comparedFrom!: string;
  @ApiProperty(day) comparedTo!: string;
}
export class OperatorComparedFigure {
  @ApiProperty({ ...count, nullable: true }) value!: number | null;
  @ApiProperty({ ...count, nullable: true }) before!: number | null;
}
export class OperatorGrowthMonth {
  @ApiProperty(month) month!: string;
  @ApiProperty(count) gained!: number;
  @ApiProperty(count) lost!: number;
}
export class OperatorBusinessFigures {
  @ApiProperty({ type: OperatorComparedFigure }) total!: OperatorComparedFigure;
  @ApiProperty({ type: OperatorComparedFigure }) active!: OperatorComparedFigure;
  @ApiProperty({ type: OperatorComparedFigure }) registered!: OperatorComparedFigure;
  @ApiProperty({ type: [OperatorGrowthMonth] }) months!: OperatorGrowthMonth[];
}
export class OperatorPlanSubscriptions {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(count) active!: number;
  @ApiProperty(count) trialing!: number;
  @ApiProperty(count) pastDue!: number;
  @ApiProperty(count) trialsEnding!: number;
}
export class OperatorSubscriptionFigures {
  @ApiProperty({ type: OperatorComparedFigure }) active!: OperatorComparedFigure;
  @ApiProperty({ type: OperatorComparedFigure }) trialing!: OperatorComparedFigure;
  @ApiProperty({ type: OperatorComparedFigure }) pastDue!: OperatorComparedFigure;
  @ApiProperty({ type: [OperatorPlanSubscriptions] }) plans!: OperatorPlanSubscriptions[];
}
export class OperatorRevenueMonth {
  @ApiProperty(month) month!: string;
  @ApiProperty({ ...count, nullable: true }) mrrMinor!: number | null;
}
export class OperatorCurrencyRevenue {
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty({ type: OperatorComparedFigure }) mrr!: OperatorComparedFigure;
  @ApiProperty(count) pastDueMinor!: number;
  @ApiProperty({ type: [OperatorRevenueMonth] }) months!: OperatorRevenueMonth[];
}
export class OperatorPlanRevenue {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty(count) mrrMinor!: number;
}
export class OperatorRevenueFigures {
  @ApiProperty({ type: [OperatorCurrencyRevenue] }) currencies!: OperatorCurrencyRevenue[];
  @ApiProperty({ type: [OperatorPlanRevenue] }) plans!: OperatorPlanRevenue[];
}
export class OperatorUserFigures {
  @ApiProperty(count) total!: number;
  @ApiProperty({ ...count, nullable: true }) active!: number | null;
}
export class OperatorAttention {
  @ApiPropertyOptional({ type: [OperatorIncidentSummary] }) incidents?: OperatorIncidentSummary[];
  @ApiPropertyOptional({ ...count, nullable: true }) deadJobs?: number | null;
  @ApiPropertyOptional(count) pastDue?: number;
  @ApiPropertyOptional(count) trialsEnding?: number;
  @ApiPropertyOptional(count) unassignedTickets?: number;
  /** Requests for access that wait for an Owner. */
  @ApiPropertyOptional(count) accessRequests?: number;
}
export class OperatorComponentState {
  @ApiProperty({ type: String, enum: componentIds }) id!: (typeof componentIds)[number];
  @ApiProperty({ type: String, enum: states }) state!: State;
  @ApiProperty({ type: Number, minimum: 0, maximum: 100, nullable: true }) availability!: number | null;
}
export class OperatorOverviewHealth {
  @ApiProperty({ type: String, enum: states }) status!: State;
  @ApiProperty({ ...dateTime, nullable: true }) checkedAt!: string | null;
  @ApiProperty({ type: [OperatorComponentState] }) components!: OperatorComponentState[];
}
export class OperatorLatestAction {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(dateTime) occurredAt!: string;
  @ApiProperty({ type: String }) operatorName!: string;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: String, enum: ["SUCCESS", "FAILURE", "DENIED"] }) result!: "SUCCESS" | "FAILURE" | "DENIED";
  @ApiProperty({ type: String, nullable: true }) subject!: string | null;
}
export class OperatorOverview {
  @ApiProperty(dateTime) generatedAt!: string;
  @ApiProperty({ type: OperatorOverviewDays }) range!: OperatorOverviewDays;
  @ApiProperty({ type: OperatorAttention }) attention!: OperatorAttention;
  @ApiPropertyOptional({ type: OperatorBusinessFigures }) businesses?: OperatorBusinessFigures;
  @ApiPropertyOptional({ type: OperatorSubscriptionFigures }) subscriptions?: OperatorSubscriptionFigures;
  @ApiPropertyOptional({ type: OperatorRevenueFigures }) revenue?: OperatorRevenueFigures;
  @ApiPropertyOptional({ type: OperatorUserFigures }) users?: OperatorUserFigures;
  @ApiPropertyOptional({ type: OperatorOverviewHealth }) health?: OperatorOverviewHealth;
  @ApiPropertyOptional({ type: [OperatorBusinessSummary] }) latestBusinesses?: OperatorBusinessSummary[];
  @ApiPropertyOptional({ type: [OperatorLatestAction] }) latestActions?: OperatorLatestAction[];
}
export class OperatorOverviewResponse {
  @ApiProperty({ type: OperatorOverview }) data!: OperatorOverview;
}

export class OperatorPlatformStatus {
  @ApiProperty({ type: String, enum: states }) status!: State;
  @ApiProperty({ ...dateTime, nullable: true }) checkedAt!: string | null;
  @ApiProperty(count) openIncidents!: number;
  @ApiProperty({ ...count, nullable: true }) deadJobs!: number | null;
}
export class OperatorPlatformStatusResponse {
  @ApiProperty({ type: OperatorPlatformStatus }) data!: OperatorPlatformStatus;
}

export class OperatorFoundBusiness {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty({ type: String, nullable: true }) ownerEmail!: string | null;
}
export class OperatorFoundUser {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "PENDING", "DISABLED", "LOCKED"] }) status!: "ACTIVE" | "PENDING" | "DISABLED" | "LOCKED";
}
export class OperatorFoundPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "DRAFT", "ARCHIVED"] }) status!: "ACTIVE" | "DRAFT" | "ARCHIVED";
}
export class OperatorFoundInvoice {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, nullable: true }) number!: string | null;
  @ApiProperty({ type: String }) businessName!: string;
  @ApiProperty({ type: String, enum: ["OPEN", "PAID", "VOID", "UNCOLLECTIBLE"] }) status!: "OPEN" | "PAID" | "VOID" | "UNCOLLECTIBLE";
}
export class OperatorFoundTicket {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) number!: string;
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty({ type: String }) businessName!: string;
  @ApiProperty({ type: String, enum: ["OPEN", "PENDING", "ON_HOLD", "SOLVED", "CLOSED"] }) status!: "OPEN" | "PENDING" | "ON_HOLD" | "SOLVED" | "CLOSED";
}
export class OperatorSearchResults {
  @ApiPropertyOptional({ type: [OperatorFoundBusiness] }) businesses?: OperatorFoundBusiness[];
  @ApiPropertyOptional({ type: [OperatorFoundUser] }) users?: OperatorFoundUser[];
  @ApiPropertyOptional({ type: [OperatorFoundPlan] }) plans?: OperatorFoundPlan[];
  @ApiPropertyOptional({ type: [OperatorFoundInvoice] }) invoices?: OperatorFoundInvoice[];
  @ApiPropertyOptional({ type: [OperatorFoundTicket] }) tickets?: OperatorFoundTicket[];
}
export class OperatorSearchResponse {
  @ApiProperty({ type: OperatorSearchResults }) data!: OperatorSearchResults;
}

const kinds = ["NEW_BUSINESS", "PAYMENT_FAILED", "BUSINESS_SUSPENDED", "BUSINESS_REACTIVATED", "INCIDENT", "DEAD_JOB", "WEEKLY_SUMMARY", "UNASSIGNED_TICKET", "DISPUTE", "DISPUTE_DUE", "ACCESS_DECISION"] as const;
export class OperatorNotice {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: (typeof kinds)[number];
  @ApiProperty({ ...uuid, nullable: true }) target!: string | null;
  @ApiProperty({ type: String, nullable: true }) label!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) readAt!: string | null;
}
export class OperatorNotices {
  @ApiProperty(count) unread!: number;
  @ApiProperty({ type: [OperatorNotice] }) items!: OperatorNotice[];
}
export class OperatorNoticesResponse {
  @ApiProperty({ type: OperatorNotices }) data!: OperatorNotices;
}
export class OperatorNoticesReadInput {
  @ApiPropertyOptional(uuid) id?: string;
  @ApiPropertyOptional(dateTime) until?: string;
}
