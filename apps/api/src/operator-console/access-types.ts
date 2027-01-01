import type { OperatorJobStatus } from "@folio/contracts/operator-console";
import { type AccessHours, type AccessScope, type AccessState, accessHours, accessScopes, accessStates } from "@folio/contracts/support";
import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from "@nestjs/swagger";
import { OperatorTicketPerson } from "./tickets-types.js";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const text = { type: String } as const;
const maybeText = { type: String, nullable: true } as const;
const maybeTime = { ...dateTime, nullable: true } as const;
const count = { type: "integer", minimum: 0 } as const;
const integer = { type: "integer" } as const;
const number = { type: String, pattern: "^SA-[0-9]+$" } as const;
const scope = { type: String, enum: [...accessScopes] } as const;
const scopes = { type: "array", minItems: 1, maxItems: accessScopes.length, items: { type: "string", enum: [...accessScopes] as string[] } } satisfies ApiPropertyOptions;
const hours = { type: "integer", enum: [...accessHours] } as const;
const state = { type: String, enum: [...accessStates] } as const;
const reason = { type: String, minLength: 15, maxLength: 400 } as const;
/** Declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const nullable = (properties: Record<string, { type: string; format?: string }>) =>
  ({ type: "object", nullable: true, required: Object.keys(properties), selfRequired: true, properties }) as unknown as ApiPropertyOptions;
const ticket = nullable({ id: { type: "string", format: "uuid" }, number: { type: "string" } });

interface TicketLink {
  id: string;
  number: string;
}
type Subscription = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED";

export class SupportAccessView {
  @ApiProperty(scope) scope!: AccessScope;
  @ApiProperty(dateTime) viewedAt!: string;
}

export class OperatorAccessRequestSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: OperatorTicketPerson }) business!: OperatorTicketPerson;
  @ApiProperty(scopes) scopes!: AccessScope[];
  @ApiProperty(hours) hours!: AccessHours;
  @ApiProperty(state) state!: AccessState;
  @ApiProperty(text) requestedBy!: string;
  @ApiProperty(dateTime) createdAt!: string;
  /** Of a waiting request, when it lapses; else when access ends or ended, or when it was refused. */
  @ApiProperty(dateTime) endsAt!: string;
}
export class OperatorAccessRequestListResponse {
  @ApiProperty({ type: [OperatorAccessRequestSummary] }) data!: OperatorAccessRequestSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorAccessRequest extends OperatorAccessRequestSummary {
  /** The caller asked, so the caller may open what was approved. */
  @ApiProperty({ type: Boolean }) mine!: boolean;
  @ApiProperty(reason) reason!: string;
  @ApiProperty(ticket) ticket!: TicketLink | null;
  @ApiProperty(maybeText) decidedBy!: string | null;
  @ApiProperty(maybeTime) decidedAt!: string | null;
  @ApiProperty(maybeText) denialNote!: string | null;
  @ApiProperty(maybeText) endedBy!: string | null;
  @ApiProperty(maybeTime) endedAt!: string | null;
  /** The latest ones, the newest first. */
  @ApiProperty({ type: [SupportAccessView] }) views!: SupportAccessView[];
  @ApiProperty(count) viewCount!: number;
}
export class OperatorAccessRequestResponse {
  @ApiProperty({ type: OperatorAccessRequest }) data!: OperatorAccessRequest;
}
export class OperatorAccessRequestInput {
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty(scopes) scopes!: AccessScope[];
  @ApiProperty(hours) hours!: AccessHours;
  @ApiProperty(reason) reason!: string;
  @ApiPropertyOptional(uuid) ticketId?: string;
}
export class OperatorAccessViewInput {
  @ApiProperty(scope) scope!: AccessScope;
}

// What the four scopes show. A field is here because the scope names it; nothing else of a business has a place.
export class OperatorAccessSettings {
  @ApiProperty(text) name!: string;
  @ApiProperty(text) currency!: string;
  @ApiProperty(text) timezone!: string;
  @ApiProperty(maybeText) defaultPhoneRegion!: string | null;
  @ApiProperty({ type: Boolean }) requireMfa!: boolean;
}
export class OperatorAccessStage {
  @ApiProperty(text) name!: string;
  @ApiProperty({ type: String, enum: ["OPEN", "WON", "LOST"] }) category!: "OPEN" | "WON" | "LOST";
  @ApiProperty({ type: "integer", minimum: 0, maximum: 100 }) probability!: number;
  @ApiProperty({ type: Boolean }) archived!: boolean;
}
export class OperatorAccessPipeline {
  @ApiProperty(text) name!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: [OperatorAccessStage] }) stages!: OperatorAccessStage[];
}
export class OperatorAccessRole {
  @ApiProperty(text) name!: string;
  @ApiProperty(maybeText) description!: string | null;
  @ApiProperty({ type: Boolean }) builtIn!: boolean;
  @ApiProperty(count) members!: number;
  @ApiProperty({ type: [String] }) permissions!: string[];
}
export class OperatorAccessMember {
  @ApiProperty(text) name!: string;
  @ApiProperty(text) email!: string;
  @ApiProperty(text) role!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "DEACTIVATED"] }) status!: "ACTIVE" | "DEACTIVATED";
  @ApiProperty(dateTime) joinedAt!: string;
}
export class OperatorAccessConfiguration {
  @ApiProperty({ type: OperatorAccessSettings }) settings!: OperatorAccessSettings;
  @ApiProperty({ type: [OperatorAccessPipeline] }) pipelines!: OperatorAccessPipeline[];
  @ApiProperty({ type: [OperatorAccessRole] }) roles!: OperatorAccessRole[];
  @ApiProperty({ type: [OperatorAccessMember] }) members!: OperatorAccessMember[];
  @ApiProperty({ type: Boolean }) moreMembers!: boolean;
}
export class OperatorAccessConnection {
  @ApiProperty(text) provider!: string;
  @ApiProperty({ type: String, enum: ["WORKSPACE", "PERSONAL"] }) scope!: "WORKSPACE" | "PERSONAL";
  @ApiProperty(text) status!: string;
  @ApiProperty(text) connectedBy!: string;
  @ApiProperty(maybeTime) lastSuccessAt!: string | null;
  @ApiProperty(maybeTime) lastErrorAt!: string | null;
  @ApiProperty(maybeText) lastErrorCode!: string | null;
}
export class OperatorAccessSyncRun {
  @ApiProperty(text) provider!: string;
  @ApiProperty({ type: String, enum: ["BACKFILL", "RECONCILE"] }) kind!: "BACKFILL" | "RECONCILE";
  @ApiProperty({ type: String, enum: ["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] }) status!: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  @ApiProperty(count) received!: number;
  @ApiProperty(count) duplicates!: number;
  @ApiProperty(count) failed!: number;
  @ApiProperty(maybeText) errorCode!: string | null;
  @ApiProperty(maybeTime) startedAt!: string | null;
  @ApiProperty(maybeTime) finishedAt!: string | null;
}
export class OperatorAccessDelivery {
  @ApiProperty(text) source!: string;
  @ApiProperty({ type: String, enum: ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"] }) status!: "RECEIVED" | "PROCESSED" | "REJECTED" | "FAILED";
  @ApiProperty(maybeText) errorCode!: string | null;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(dateTime) receivedAt!: string;
  @ApiProperty(maybeTime) processedAt!: string | null;
}
export class OperatorAccessIntegrations {
  @ApiProperty({ type: [OperatorAccessConnection] }) connections!: OperatorAccessConnection[];
  @ApiProperty({ type: [OperatorAccessSyncRun] }) runs!: OperatorAccessSyncRun[];
  @ApiProperty({ type: [OperatorAccessDelivery] }) deliveries!: OperatorAccessDelivery[];
}
export class OperatorAccessJob {
  @ApiProperty(text) queue!: string;
  @ApiProperty(text) name!: string;
  @ApiProperty({ type: String, enum: ["pending", "running", "delayed", "failed", "dead", "completed"] }) status!: Exclude<OperatorJobStatus, "cancelled">;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(count) maxAttempts!: number;
  @ApiProperty(maybeText) errorCode!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(maybeTime) finishedAt!: string | null;
}
export class OperatorAccessJobs {
  @ApiProperty({ type: [OperatorAccessJob] }) jobs!: OperatorAccessJob[];
  /** Older ones exist that are not shown. */
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorAccessInvoice {
  @ApiProperty(maybeText) number!: string | null;
  @ApiProperty({ type: String, enum: ["OPEN", "PAID", "VOID", "UNCOLLECTIBLE"] }) status!: "OPEN" | "PAID" | "VOID" | "UNCOLLECTIBLE";
  @ApiProperty(text) currency!: string;
  @ApiProperty(integer) totalMinor!: number;
  @ApiProperty(integer) dueMinor!: number;
  @ApiProperty(dateTime) issuedAt!: string;
}
export class OperatorAccessBilling {
  @ApiProperty(maybeText) planName!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] }) subscriptionState!: Subscription | null;
  /** The Owner of the business, who gets its billing emails. */
  @ApiProperty(nullable({ name: { type: "string" }, email: { type: "string" } })) contact!: { name: string; email: string } | null;
  @ApiProperty({ type: [OperatorAccessInvoice] }) invoices!: OperatorAccessInvoice[];
}
/** One of the four parts: the one of the scope. */
export class OperatorAccessView extends SupportAccessView {
  @ApiPropertyOptional({ type: OperatorAccessConfiguration }) configuration?: OperatorAccessConfiguration;
  @ApiPropertyOptional({ type: OperatorAccessIntegrations }) integrations?: OperatorAccessIntegrations;
  @ApiPropertyOptional({ type: OperatorAccessJobs }) jobs?: OperatorAccessJobs;
  @ApiPropertyOptional({ type: OperatorAccessBilling }) billing?: OperatorAccessBilling;
}
export class OperatorAccessViewResponse {
  @ApiProperty({ type: OperatorAccessView }) data!: OperatorAccessView;
}

/** What an Owner reads before deciding, and afterwards. */
export class SupportAccess {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty(text) operatorName!: string;
  @ApiProperty(text) reason!: string;
  @ApiProperty(scopes) scopes!: AccessScope[];
  @ApiProperty(hours) hours!: AccessHours;
  @ApiProperty(state) state!: AccessState;
  @ApiProperty(ticket) ticket!: TicketLink | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) endsAt!: string;
  @ApiProperty(maybeText) decidedBy!: string | null;
  @ApiProperty(maybeTime) decidedAt!: string | null;
  @ApiProperty(maybeText) denialNote!: string | null;
  /** The member who ended it; null when Folio did or its time was over. */
  @ApiProperty(maybeText) endedBy!: string | null;
  @ApiProperty(maybeTime) endedAt!: string | null;
  @ApiProperty({ type: [SupportAccessView] }) views!: SupportAccessView[];
  @ApiProperty(count) viewCount!: number;
}
export class SupportAccessListResponse {
  /** Those that wait for an answer or are active, on every page. */
  @ApiProperty({ type: [SupportAccess] }) open!: SupportAccess[];
  @ApiProperty({ type: [SupportAccess] }) data!: SupportAccess[];
  @ApiProperty(maybeText) nextCursor!: string | null;
}
export class SupportAccessResponse {
  @ApiProperty({ type: SupportAccess }) data!: SupportAccess;
}
export class DenySupportAccessInput {
  @ApiPropertyOptional({ type: String, maxLength: 200 }) note?: string;
}
