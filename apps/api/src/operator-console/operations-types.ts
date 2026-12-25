import { ApiProperty, type ApiPropertyOptions, getSchemaPath } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const percent = { type: Number, minimum: 0, maximum: 100 } as const;

export interface OperatorBusinessRef {
  id: string;
  name: string | null;
}
const business: ApiPropertyOptions = { type: "object", nullable: true, selfRequired: true, required: ["id", "name"], properties: { id: { type: "string", format: "uuid" }, name: { type: "string", nullable: true } } };
export class OperatorFieldOutline {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["text", "number", "boolean", "empty", "list", "group"] }) type!: "text" | "number" | "boolean" | "empty" | "list" | "group";
  @ApiProperty({ ...count, nullable: true }) size!: number | null;
  @ApiProperty({ type: String, nullable: true }) value!: string | null;
}
export class OperatorHealthDay {
  @ApiProperty({ type: String, format: "date" }) day!: string;
  @ApiProperty({ type: String, enum: ["OPERATIONAL", "DEGRADED", "DOWN"], nullable: true }) state!: "OPERATIONAL" | "DEGRADED" | "DOWN" | null;
  @ApiProperty({ ...percent, nullable: true }) availability!: number | null;
}
export class OperatorHealthComponent {
  @ApiProperty({ type: String, enum: ["api", "web", "postgres", "redis", "workers", "email", "webhooks"] }) id!: "api" | "web" | "postgres" | "redis" | "workers" | "email" | "webhooks";
  @ApiProperty({ type: String, enum: ["OPERATIONAL", "DEGRADED", "DOWN", "UNKNOWN"] }) state!: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN";
  @ApiProperty({ ...dateTime, nullable: true }) checkedAt!: string | null;
  @ApiProperty({ ...count, nullable: true }) durationMs!: number | null;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ ...percent, nullable: true }) availability!: number | null;
  @ApiProperty({ type: [OperatorHealthDay] }) days!: OperatorHealthDay[];
}
export class OperatorHealthPoint {
  @ApiProperty(dateTime) at!: string;
  @ApiProperty(count) requests!: number;
  @ApiProperty({ ...count, nullable: true }) p50!: number | null;
  @ApiProperty({ ...count, nullable: true }) p95!: number | null;
  @ApiProperty({ ...percent, nullable: true }) errorRate!: number | null;
}
export class OperatorHealthMetrics {
  @ApiProperty({ ...percent, nullable: true }) availability!: number | null;
  @ApiProperty(count) requests!: number;
  @ApiProperty({ ...count, nullable: true }) latencyP50!: number | null;
  @ApiProperty({ ...count, nullable: true }) latencyP95!: number | null;
  @ApiProperty({ ...percent, nullable: true }) errorRate!: number | null;
  @ApiProperty(count) deliveries!: number;
  @ApiProperty({ ...percent, nullable: true }) deliverySuccess!: number | null;
  @ApiProperty({ ...count, nullable: true }) waitingJobs!: number | null;
  @ApiProperty({ ...count, nullable: true }) deadJobs!: number | null;
  @ApiProperty({ ...count, nullable: true }) emails!: number | null;
  @ApiProperty({ ...percent, nullable: true }) emailSuccess!: number | null;
}
export class OperatorIncidentSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: String, enum: ["api", "web", "postgres", "redis", "workers", "email", "webhooks"] }) component!: "api" | "web" | "postgres" | "redis" | "workers" | "email" | "webhooks";
  @ApiProperty({ type: String, enum: ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"] }) status!: "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED";
  @ApiProperty(dateTime) startedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) resolvedAt!: string | null;
}
export class OperatorIncidentUpdate {
  @ApiProperty({ type: String, enum: ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"] }) status!: "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED";
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty(dateTime) createdAt!: string;
}
export class OperatorIncident {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: String, enum: ["api", "web", "postgres", "redis", "workers", "email", "webhooks"] }) component!: "api" | "web" | "postgres" | "redis" | "workers" | "email" | "webhooks";
  @ApiProperty({ type: String, enum: ["INVESTIGATING", "IDENTIFIED", "MONITORING", "RESOLVED"] }) status!: "INVESTIGATING" | "IDENTIFIED" | "MONITORING" | "RESOLVED";
  @ApiProperty(dateTime) startedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) resolvedAt!: string | null;
  @ApiProperty({ type: [OperatorIncidentUpdate] }) updates!: OperatorIncidentUpdate[];
}
export class OperatorIncidentListResponse {
  @ApiProperty({ type: [OperatorIncidentSummary] }) data!: OperatorIncidentSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorIncidentResponse {
  @ApiProperty({ type: OperatorIncident }) data!: OperatorIncident;
}
export class OperatorHealth {
  @ApiProperty({ type: String, enum: ["24h", "7d", "30d"] }) range!: "24h" | "7d" | "30d";
  @ApiProperty({ type: String, enum: ["OPERATIONAL", "DEGRADED", "DOWN", "UNKNOWN"] }) status!: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN";
  @ApiProperty({ ...dateTime, nullable: true }) checkedAt!: string | null;
  @ApiProperty({ type: [OperatorHealthComponent] }) components!: OperatorHealthComponent[];
  @ApiProperty({ type: OperatorHealthMetrics }) metrics!: OperatorHealthMetrics;
  @ApiProperty({ type: [OperatorHealthPoint] }) series!: OperatorHealthPoint[];
  @ApiProperty({ type: [OperatorIncidentSummary] }) openIncidents!: OperatorIncidentSummary[];
}
export class OperatorHealthResponse {
  @ApiProperty({ type: OperatorHealth }) data!: OperatorHealth;
}
export class OperatorJobSummary {
  @ApiProperty({ type: String, enum: ["events", "jobs", "long-jobs"] }) queue!: "events" | "jobs" | "long-jobs";
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["pending", "running", "delayed", "failed", "dead", "completed", "cancelled"] }) status!: "pending" | "running" | "delayed" | "failed" | "dead" | "completed" | "cancelled";
  @ApiProperty(business) business!: OperatorBusinessRef | null;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(count) maxAttempts!: number;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty({ type: Boolean }) canRetry!: boolean;
  @ApiProperty({ type: Boolean }) canCancel!: boolean;
}
export class OperatorJobListResponse {
  @ApiProperty({ type: [OperatorJobSummary] }) data!: OperatorJobSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorJobChange {
  @ApiProperty({ type: String, enum: ["retry", "cancel"] }) action!: "retry" | "cancel";
  @ApiProperty(dateTime) at!: string;
  @ApiProperty({ type: String }) by!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
}
export class OperatorJob {
  @ApiProperty({ type: String, enum: ["events", "jobs", "long-jobs"] }) queue!: "events" | "jobs" | "long-jobs";
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["pending", "running", "delayed", "failed", "dead", "completed", "cancelled"] }) status!: "pending" | "running" | "delayed" | "failed" | "dead" | "completed" | "cancelled";
  @ApiProperty(business) business!: OperatorBusinessRef | null;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(count) maxAttempts!: number;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty({ type: Boolean }) canRetry!: boolean;
  @ApiProperty({ type: Boolean }) canCancel!: boolean;
  @ApiProperty({ ...dateTime, nullable: true }) runAt!: string | null;
  @ApiProperty({ ...dateTime, nullable: true }) startedAt!: string | null;
  @ApiProperty({ ...dateTime, nullable: true }) finishedAt!: string | null;
  @ApiProperty({ type: [OperatorFieldOutline], nullable: true }) fields!: OperatorFieldOutline[] | null;
  @ApiProperty({ type: [OperatorJobChange] }) changes!: OperatorJobChange[];
}
export class OperatorJobResponse {
  @ApiProperty({ type: OperatorJob }) data!: OperatorJob;
}
export class OperatorQueueCounts {
  @ApiProperty({ type: String, enum: ["events", "jobs", "long-jobs"] }) queue!: "events" | "jobs" | "long-jobs";
  @ApiProperty(count) pending!: number;
  @ApiProperty(count) running!: number;
  @ApiProperty(count) delayed!: number;
  @ApiProperty(count) failed!: number;
  @ApiProperty(count) dead!: number;
  @ApiProperty(count) completed!: number;
}
export class OperatorJobCounts {
  @ApiProperty({ type: [OperatorQueueCounts] }) queues!: OperatorQueueCounts[];
}
export class OperatorJobCountsResponse {
  @ApiProperty({ type: OperatorJobCounts }) data!: OperatorJobCounts;
}
export class OperatorJobCancelInput {
  @ApiProperty({ type: String, minLength: 10, maxLength: 500 }) reason!: string;
}
export class OperatorDeliverySummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) source!: string;
  @ApiProperty(business) business!: OperatorBusinessRef | null;
  @ApiProperty({ type: String, enum: ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"] }) status!: "RECEIVED" | "PROCESSED" | "REJECTED" | "FAILED";
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(dateTime) receivedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) processedAt!: string | null;
  @ApiProperty({ ...count, nullable: true }) durationMs!: number | null;
  @ApiProperty({ ...uuid, nullable: true }) replayOf!: string | null;
}
export class OperatorDeliveryListResponse {
  @ApiProperty({ type: [OperatorDeliverySummary] }) data!: OperatorDeliverySummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export interface OperatorDeliveryContent {
  bytes: number;
  fields: OperatorFieldOutline[];
}
const content: ApiPropertyOptions = {
  type: "object",
  nullable: true,
  selfRequired: true,
  required: ["bytes", "fields"],
  properties: { bytes: { type: "integer", minimum: 0 }, fields: { type: "array", items: { $ref: getSchemaPath(OperatorFieldOutline) } } },
};
export class OperatorDelivery {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) source!: string;
  @ApiProperty(business) business!: OperatorBusinessRef | null;
  @ApiProperty({ type: String, enum: ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"] }) status!: "RECEIVED" | "PROCESSED" | "REJECTED" | "FAILED";
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(dateTime) receivedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) processedAt!: string | null;
  @ApiProperty({ ...count, nullable: true }) durationMs!: number | null;
  @ApiProperty({ ...uuid, nullable: true }) replayOf!: string | null;
  @ApiProperty(content) content!: OperatorDeliveryContent | null;
  @ApiProperty({ ...dateTime, nullable: true }) contentExpiresAt!: string | null;
}
export class OperatorDeliveryResponse {
  @ApiProperty({ type: OperatorDelivery }) data!: OperatorDelivery;
}
export class OperatorDeliveryStatusCounts {
  @ApiProperty(count) RECEIVED!: number;
  @ApiProperty(count) PROCESSED!: number;
  @ApiProperty(count) REJECTED!: number;
  @ApiProperty(count) FAILED!: number;
}
export class OperatorDeliveryCounts {
  @ApiProperty({ type: OperatorDeliveryStatusCounts }) statuses!: OperatorDeliveryStatusCounts;
  @ApiProperty({ type: [String] }) sources!: string[];
}
export class OperatorDeliveryCountsResponse {
  @ApiProperty({ type: OperatorDeliveryCounts }) data!: OperatorDeliveryCounts;
}
