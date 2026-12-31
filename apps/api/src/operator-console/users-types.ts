import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const text = { type: String, nullable: true } as const;
const listed = { type: "integer", minimum: 0, maximum: 10000 } as const;

export class OperatorUserSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "PENDING", "DISABLED", "LOCKED"] }) status!: "ACTIVE" | "PENDING" | "DISABLED" | "LOCKED";
  @ApiProperty({ type: Boolean }) verified!: boolean;
  @ApiProperty(count) businesses!: number;
  @ApiProperty(count) sessions!: number;
  @ApiProperty(dateTime) registeredAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) lastActiveAt!: string | null;
}
export class OperatorUserListResponse {
  @ApiProperty({ type: [OperatorUserSummary] }) data!: OperatorUserSummary[];
  @ApiProperty(listed) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorUserCounts {
  @ApiProperty(count) all!: number;
  @ApiProperty(count) activeRecently!: number;
  @ApiProperty(count) locked!: number;
  @ApiProperty(count) disabled!: number;
  @ApiProperty(count) unverified!: number;
}
export class OperatorUserCountsResponse {
  @ApiProperty({ type: OperatorUserCounts }) data!: OperatorUserCounts;
}
const disabled: ApiPropertyOptions = { type: "object", nullable: true, selfRequired: true, required: ["at", "reason"], properties: { at: { type: "string", format: "date-time" }, reason: { type: "string" } } };
export class OperatorUser extends OperatorUserSummary {
  @ApiProperty(count) memberships!: number;
  @ApiProperty({ ...dateTime, nullable: true }) lockedAt!: string | null;
  @ApiProperty(disabled) disabled!: { at: string; reason: string } | null;
}
export class OperatorUserResponse {
  @ApiProperty({ type: OperatorUser }) data!: OperatorUser;
}
export class OperatorUserBusiness {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
}
export class OperatorUserMembership {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: OperatorUserBusiness }) business!: OperatorUserBusiness;
  @ApiProperty({ type: String, enum: ["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"] }) role!: "OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM";
  @ApiProperty({ type: String, enum: ["ACTIVE", "DEACTIVATED"] }) status!: "ACTIVE" | "DEACTIVATED";
  @ApiProperty(dateTime) joinedAt!: string;
}
export class OperatorUserMembershipListResponse {
  @ApiProperty({ type: [OperatorUserMembership] }) data!: OperatorUserMembership[];
  @ApiProperty(listed) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorUserSession {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(text) ip!: string | null;
  @ApiProperty(text) device!: string | null;
  @ApiProperty(dateTime) startedAt!: string;
  @ApiProperty(dateTime) lastSeenAt!: string;
}
export class OperatorUserSessionListResponse {
  @ApiProperty({ type: [OperatorUserSession] }) data!: OperatorUserSession[];
  @ApiProperty(listed) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorUserSecurityEvent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["SIGNED_IN", "SIGN_IN_FAILED", "SIGN_IN_REFUSED", "LOCKED", "UNLOCKED", "SIGNED_OUT", "SESSION_REPLAYED", "SESSION_ENDED", "SESSIONS_ENDED", "PASSWORD_RESET_REQUESTED", "PASSWORD_RESET", "EMAIL_VERIFIED", "DISABLED", "ENABLED", "MFA_ENABLED", "MFA_DISABLED", "MFA_RECOVERY_USED", "MFA_CODES_REPLACED"] }) kind!: string;
  @ApiProperty(text) ip!: string | null;
  @ApiProperty(text) device!: string | null;
  @ApiProperty(dateTime) occurredAt!: string;
}
export class OperatorUserSecurityEventListResponse {
  @ApiProperty({ type: [OperatorUserSecurityEvent] }) data!: OperatorUserSecurityEvent[];
  @ApiProperty(listed) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorUserChangeInput {
  @ApiProperty({ type: String, minLength: 10, maxLength: 500 }) reason!: string;
}
