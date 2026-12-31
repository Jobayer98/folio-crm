import { operatorPermissions } from "@folio/contracts/operator-console";
import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

const token = { type: String, pattern: "^[A-Za-z0-9_-]{43}$", minLength: 43, maxLength: 43 } as const;
const newPassword = { type: String, format: "password", writeOnly: true, minLength: 12, maxLength: 128 } as const;

export class OperatorLoginInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty({ type: String, format: "password", writeOnly: true, minLength: 1, maxLength: 256 }) password!: string;
}
export class OperatorCodeInput {
  @ApiProperty({ type: String, pattern: "^[0-9]{6}$" }) code!: string;
}
export class OperatorForgotPasswordInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
}
export class OperatorNewPasswordInput {
  @ApiProperty(token) token!: string;
  @ApiProperty(newPassword) password!: string;
}

export class OperatorSignInStep {
  @ApiProperty({ type: String, enum: ["code", "enrol"] }) step!: "code" | "enrol";
}
export class OperatorSignInStepResponse {
  @ApiProperty({ type: OperatorSignInStep }) data!: OperatorSignInStep;
}
export class OperatorAuthenticator {
  @ApiProperty({ type: String }) secret!: string;
  @ApiProperty({ type: String }) uri!: string;
}
export class OperatorAuthenticatorResponse {
  @ApiProperty({ type: OperatorAuthenticator }) data!: OperatorAuthenticator;
}
export class OperatorPreferences {
  @ApiProperty({ type: Boolean }) incidents!: boolean;
  @ApiProperty({ type: Boolean }) disputes!: boolean;
  @ApiProperty({ type: Boolean }) accessDecisions!: boolean;
  @ApiProperty({ type: Boolean }) weeklySummary!: boolean;
}
export class OperatorPreferencesInput extends OperatorPreferences {}
export class OperatorProfileInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 80 }) name!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 80, nullable: true }) jobTitle!: string | null;
}
export class OperatorPasswordInput {
  @ApiProperty({ type: String, format: "password", writeOnly: true, minLength: 1, maxLength: 256 }) currentPassword!: string;
  @ApiProperty(newPassword) password!: string;
}
export class OperatorSession {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
  @ApiProperty({ type: String, nullable: true }) device!: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) lastSeenAt!: string;
  @ApiProperty({ type: Boolean }) current!: boolean;
}
export class OperatorSessionListResponse {
  @ApiProperty({ type: [OperatorSession] }) data!: OperatorSession[];
}
export class OperatorMe {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String, nullable: true }) jobTitle!: string | null;
  @ApiProperty({ type: String }) role!: string;
  @ApiProperty({ type: String, enum: operatorPermissions, isArray: true }) permissions!: string[];
  @ApiProperty({ type: OperatorPreferences }) preferences!: OperatorPreferences;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorMeResponse {
  @ApiProperty({ type: OperatorMe }) data!: OperatorMe;
}

export class OperatorAuditActor {
  @ApiProperty({ type: String, format: "uuid", nullable: true }) id!: string | null;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, nullable: true }) role!: string | null;
}
interface OperatorAuditResource {
  type: string;
  id: string | null;
  label: string | null;
}
/** Declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const resource = {
  type: "object",
  nullable: true,
  required: ["type", "id", "label"],
  selfRequired: true,
  properties: { type: { type: "string" }, id: { type: "string", nullable: true }, label: { type: "string", nullable: true } },
} as unknown as ApiPropertyOptions;
export class OperatorAuditSummary {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, format: "date-time" }) occurredAt!: string;
  @ApiProperty({ type: OperatorAuditActor }) operator!: OperatorAuditActor;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: String, enum: ["SUCCESS", "FAILURE", "DENIED"] }) result!: string;
  @ApiProperty(resource) resource!: OperatorAuditResource | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) businessId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
}
const facts = { type: "object", additionalProperties: true, nullable: true } as const;
export class OperatorAuditEntry extends OperatorAuditSummary {
  @ApiProperty(facts) before!: Record<string, unknown> | null;
  @ApiProperty(facts) after!: Record<string, unknown> | null;
  @ApiProperty(facts) details!: Record<string, unknown> | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) requestId!: string | null;
}
export class OperatorAuditListResponse {
  @ApiProperty({ type: [OperatorAuditSummary] }) data!: OperatorAuditSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorAuditEntryResponse {
  @ApiProperty({ type: OperatorAuditEntry }) data!: OperatorAuditEntry;
}
export class OperatorAuditOperator {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorAuditFilters {
  @ApiProperty({ type: [OperatorAuditOperator] }) operators!: OperatorAuditOperator[];
  @ApiProperty({ type: String, isArray: true }) actions!: string[];
  @ApiProperty({ type: String, isArray: true }) resourceTypes!: string[];
}
export class OperatorAuditFiltersResponse {
  @ApiProperty({ type: OperatorAuditFilters }) data!: OperatorAuditFilters;
}

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1 } as const;
const count = { type: "integer", minimum: 0 } as const;
const reason = { type: String, minLength: 10, maxLength: 500 } as const;
const permissions = { type: String, enum: operatorPermissions, isArray: true } as const;
const operatorStatuses = ["INVITED", "ACTIVE", "SUSPENDED"] as const;

export class OperatorRoleName {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String, nullable: true }) jobTitle!: string | null;
  @ApiProperty({ type: OperatorRoleName }) role!: OperatorRoleName;
  @ApiProperty({ type: String, enum: operatorStatuses }) status!: (typeof operatorStatuses)[number];
  @ApiProperty({ type: Boolean }) locked!: boolean;
  @ApiProperty({ type: Boolean }) codeSet!: boolean;
  @ApiProperty(count) sessions!: number;
  @ApiProperty({ ...dateTime, nullable: true }) lastActiveAt!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(version) version!: number;
}
export class Operator extends OperatorSummary {
  @ApiProperty(permissions) permissions!: string[];
  @ApiProperty({ ...dateTime, nullable: true }) invitationExpiresAt!: string | null;
}
export class OperatorListResponse {
  @ApiProperty({ type: [OperatorSummary] }) data!: OperatorSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorResponse {
  @ApiProperty({ type: Operator }) data!: Operator;
}
export class OperatorCounts {
  @ApiProperty(count) active!: number;
  @ApiProperty(count) invited!: number;
  @ApiProperty(count) suspended!: number;
  @ApiProperty(count) activeSuperAdmins!: number;
  @ApiProperty(count) activeWithoutCode!: number;
  @ApiProperty(count) roles!: number;
  @ApiProperty(count) sessions!: number;
}
export class OperatorSummaryResponse {
  @ApiProperty({ type: OperatorCounts }) data!: OperatorCounts;
}
export class OperatorInviteInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 80 }) name!: string;
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty(uuid) roleId!: string;
}
export class OperatorRoleChangeInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(uuid) roleId!: string;
  @ApiProperty(reason) reason!: string;
}
export class OperatorStateChangeInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(reason) reason!: string;
}
export class OperatorSessionHolder {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String }) role!: string;
}
export class OperatorSessionEntry {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: OperatorSessionHolder }) operator!: OperatorSessionHolder;
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
  @ApiProperty({ type: String, nullable: true }) device!: string | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) lastSeenAt!: string;
  @ApiProperty({ type: Boolean }) current!: boolean;
}
export class OperatorSessionPageResponse {
  @ApiProperty({ type: [OperatorSessionEntry] }) data!: OperatorSessionEntry[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorRole {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty(permissions) permissions!: string[];
  @ApiProperty({ type: Boolean }) builtIn!: boolean;
  @ApiProperty(count) holders!: number;
  @ApiProperty(version) version!: number;
}
export class OperatorRoleListResponse {
  @ApiProperty({ type: [OperatorRole] }) data!: OperatorRole[];
}
export class OperatorRoleResponse {
  @ApiProperty({ type: OperatorRole }) data!: OperatorRole;
}
export class OperatorRoleInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 120 }) description!: string;
  @ApiProperty({ ...permissions, minItems: 1, maxItems: 31 }) permissions!: string[];
}
export class OperatorRoleUpdateInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 120 }) description!: string;
  @ApiProperty({ ...permissions, minItems: 1, maxItems: 31 }) permissions!: string[];
}
