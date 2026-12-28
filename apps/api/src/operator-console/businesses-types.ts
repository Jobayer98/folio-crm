import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;

export interface OperatorBusinessOwner {
  id: string;
  name: string;
  email: string;
}
const owner: ApiPropertyOptions = { type: "object", nullable: true, selfRequired: true, required: ["id", "name", "email"], properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, email: { type: "string" } } };
export class OperatorBusinessPerson {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export interface OperatorBusinessSuspension {
  suspendedAt: string;
  category: "TERMS_VIOLATION" | "PAYMENT_ABUSE" | "SECURITY_INCIDENT" | "OWNER_REQUEST" | "OTHER";
  note: string;
  by: string | null;
}
const suspension: ApiPropertyOptions = { type: "object", nullable: true, selfRequired: true, required: ["suspendedAt", "category", "note", "by"], properties: { suspendedAt: { type: "string", format: "date-time" }, category: { type: "string", enum: ["TERMS_VIOLATION", "PAYMENT_ABUSE", "SECURITY_INCIDENT", "OWNER_REQUEST", "OTHER"] }, note: { type: "string" }, by: { type: "string", nullable: true } } };
export interface OperatorBusinessSubscription {
  planCode: string;
  planName: string;
  planVersion: number;
  state: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED";
  interval: "MONTH" | "YEAR";
  priceMinor: number;
  currency: string;
  seats: number;
  trialEndsAt: string | null;
  periodEndsAt: string | null;
  graceEndsAt: string | null;
  recurringMinor: number;
  addons: OperatorBusinessAddon[];
  coupon: OperatorBusinessCoupon | null;
}
export interface OperatorBusinessAddon {
  name: string;
  entitlement: string;
  amount: number;
  quantity: number;
  priceMinor: number;
}
export interface OperatorBusinessCoupon {
  id: string;
  code: string;
  percent: number | null;
  amountMinor: number | null;
  currency: string | null;
  duration: "ONCE" | "MONTHS" | "FOREVER";
  months: number | null;
  redeemedAt: string;
  running: boolean;
  endsAt: string | null;
}
const subscription: ApiPropertyOptions = { type: "object", nullable: true, selfRequired: true, required: ["planCode", "planName", "planVersion", "state", "interval", "priceMinor", "currency", "seats", "trialEndsAt", "periodEndsAt", "graceEndsAt", "recurringMinor", "addons", "coupon"], properties: { planCode: { type: "string" }, planName: { type: "string" }, planVersion: { type: "integer", minimum: 1 }, state: { type: "string", enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] }, interval: { type: "string", enum: ["MONTH", "YEAR"] }, priceMinor: { type: "integer", minimum: 0 }, currency: { type: "string" }, seats: { type: "integer", minimum: 0 }, trialEndsAt: { type: "string", format: "date-time", nullable: true }, periodEndsAt: { type: "string", format: "date-time", nullable: true }, graceEndsAt: { type: "string", format: "date-time", nullable: true },
  recurringMinor: { type: "number", minimum: 0, description: "One interval with add-ons, less a coupon that is for more than the first invoice." },
  addons: { type: "array", items: { type: "object", required: ["name", "entitlement", "amount", "quantity", "priceMinor"], properties: { name: { type: "string" }, entitlement: { type: "string" }, amount: { type: "integer", minimum: 1 }, quantity: { type: "integer", minimum: 1 }, priceMinor: { type: "integer", minimum: 0 } } } },
  coupon: { type: "object", nullable: true, description: "The one it used last.", required: ["id", "code", "percent", "amountMinor", "currency", "duration", "months", "redeemedAt", "running", "endsAt"], properties: { id: { type: "string", format: "uuid" }, code: { type: "string" }, percent: { type: "integer", minimum: 1, maximum: 100, nullable: true }, amountMinor: { type: "integer", minimum: 1, nullable: true }, currency: { type: "string", nullable: true }, duration: { type: "string", enum: ["ONCE", "MONTHS", "FOREVER"] }, months: { type: "integer", minimum: 1, maximum: 36, nullable: true }, redeemedAt: { type: "string", format: "date-time" }, running: { type: "boolean" }, endsAt: { type: "string", format: "date-time", nullable: true } } },
} };
export class OperatorBusinessSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty(owner) owner!: OperatorBusinessOwner | null;
  @ApiProperty(count) members!: number;
  @ApiProperty({ type: String, nullable: true }) planCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) planName!: string | null;
  @ApiProperty({ type: String, enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED", null], nullable: true }) subscription!: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED" | null;
  @ApiProperty(dateTime) registeredAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) lastActivityAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorBusinessListResponse {
  @ApiProperty({ type: [OperatorBusinessSummary] }) data!: OperatorBusinessSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorBusiness {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty(owner) owner!: OperatorBusinessOwner | null;
  @ApiProperty(count) members!: number;
  @ApiProperty({ type: String, nullable: true }) planCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) planName!: string | null;
  @ApiProperty({ type: String, enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED", null], nullable: true }) subscription!: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED" | null;
  @ApiProperty(dateTime) registeredAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) lastActivityAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ ...dateTime, nullable: true }) erasureDueAt!: string | null;
  @ApiProperty(suspension) suspension!: OperatorBusinessSuspension | null;
  @ApiProperty(subscription) billing!: OperatorBusinessSubscription | null;
}
export class OperatorBusinessResponse {
  @ApiProperty({ type: OperatorBusiness }) data!: OperatorBusiness;
}
export class OperatorBusinessPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorBusinessCounts {
  @ApiProperty(count) all!: number;
  @ApiProperty(count) active!: number;
  @ApiProperty(count) suspended!: number;
  @ApiProperty(count) erasing!: number;
  @ApiProperty(count) trialing!: number;
  @ApiProperty(count) trialsEndingSoon!: number;
  @ApiProperty(count) pastDue!: number;
  @ApiProperty({ type: [OperatorBusinessPlan] }) plans!: OperatorBusinessPlan[];
}
export class OperatorBusinessCountsResponse {
  @ApiProperty({ type: OperatorBusinessCounts }) data!: OperatorBusinessCounts;
}
export class OperatorBusinessWorkspace {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(count) members!: number;
  @ApiProperty({ type: String, format: "date", nullable: true }) countedDay!: string | null;
  @ApiProperty({ ...count, nullable: true }) contacts!: number | null;
  @ApiProperty({ ...count, nullable: true }) companies!: number | null;
  @ApiProperty({ ...count, nullable: true }) leads!: number | null;
  @ApiProperty({ ...count, nullable: true }) deals!: number | null;
}
export class OperatorBusinessWorkspaceListResponse {
  @ApiProperty({ type: [OperatorBusinessWorkspace] }) data!: OperatorBusinessWorkspace[];
}
export class OperatorBusinessMember {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) userId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: Boolean }) verified!: boolean;
  @ApiProperty({ type: String, enum: ["ACTIVE", "PENDING", "DISABLED", "LOCKED"] }) userStatus!: "ACTIVE" | "PENDING" | "DISABLED" | "LOCKED";
  @ApiProperty({ ...dateTime, nullable: true }) lastActiveAt!: string | null;
  @ApiProperty({ type: String, enum: ["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"] }) role!: "OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM";
  @ApiProperty({ type: String, enum: ["ACTIVE", "DEACTIVATED"] }) status!: "ACTIVE" | "DEACTIVATED";
  @ApiProperty(dateTime) joinedAt!: string;
}
export class OperatorBusinessMemberListResponse {
  @ApiProperty({ type: [OperatorBusinessMember] }) data!: OperatorBusinessMember[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorBusinessUsageItem {
  @ApiProperty({ type: String, enum: ["seats", "storage_bytes", "campaign_emails_month", "whatsapp_conversations_month", "ai_credits_month", "sites", "automation_rules", "automation_runs_hour", "automation_history_days", "api_keys"] }) key!: "seats" | "storage_bytes" | "campaign_emails_month" | "whatsapp_conversations_month" | "ai_credits_month" | "sites" | "automation_rules" | "automation_runs_hour" | "automation_history_days" | "api_keys";
  @ApiProperty({ ...count, nullable: true }) used!: number | null;
  @ApiProperty({ ...count, nullable: true }) limit!: number | null;
}
export class OperatorBusinessUsage {
  @ApiProperty({ type: String, format: "date", nullable: true }) countedDay!: string | null;
  @ApiProperty({ type: String, nullable: true }) planName!: string | null;
  @ApiProperty({ type: [OperatorBusinessUsageItem] }) items!: OperatorBusinessUsageItem[];
}
export class OperatorBusinessUsageResponse {
  @ApiProperty({ type: OperatorBusinessUsage }) data!: OperatorBusinessUsage;
}
export class OperatorBusinessConnection {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) provider!: string;
  @ApiProperty({ type: String, enum: ["WORKSPACE", "PERSONAL"] }) scope!: "WORKSPACE" | "PERSONAL";
  @ApiProperty({ type: String, enum: ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] }) status!: "ACTIVE" | "ERROR" | "NEEDS_REAUTH" | "SUSPENDED" | "REVOKED";
  @ApiProperty({ type: OperatorBusinessPerson }) connectedBy!: OperatorBusinessPerson;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ ...dateTime, nullable: true }) lastErrorAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastErrorCode!: string | null;
}
export class OperatorBusinessConnectionListResponse {
  @ApiProperty({ type: [OperatorBusinessConnection] }) data!: OperatorBusinessConnection[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorBusinessEntry {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(dateTime) occurredAt!: string;
  @ApiProperty({ type: String }) operatorName!: string;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: String, enum: ["SUCCESS", "FAILURE", "DENIED"] }) result!: "SUCCESS" | "FAILURE" | "DENIED";
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
}
export class OperatorBusinessEntryListResponse {
  @ApiProperty({ type: [OperatorBusinessEntry] }) data!: OperatorBusinessEntry[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorBusinessSuspendInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, enum: ["TERMS_VIOLATION", "PAYMENT_ABUSE", "SECURITY_INCIDENT", "OWNER_REQUEST", "OTHER"] }) category!: "TERMS_VIOLATION" | "PAYMENT_ABUSE" | "SECURITY_INCIDENT" | "OWNER_REQUEST" | "OTHER";
  @ApiProperty({ type: String, minLength: 10, maxLength: 500 }) reason!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) confirmName!: string;
}
export class OperatorBusinessReactivateInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, minLength: 10, maxLength: 500 }) reason!: string;
}
