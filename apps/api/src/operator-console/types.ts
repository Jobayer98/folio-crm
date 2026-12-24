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
export class OperatorMe {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String, nullable: true }) jobTitle!: string | null;
  @ApiProperty({ type: String }) role!: string;
  @ApiProperty({ type: String, enum: operatorPermissions, isArray: true }) permissions!: string[];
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
}
const facts = { type: "object", additionalProperties: true, nullable: true } as const;
export class OperatorAuditEntry extends OperatorAuditSummary {
  @ApiProperty(facts) before!: Record<string, unknown> | null;
  @ApiProperty(facts) after!: Record<string, unknown> | null;
  @ApiProperty(facts) details!: Record<string, unknown> | null;
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) requestId!: string | null;
}
export class OperatorAuditListResponse {
  @ApiProperty({ type: [OperatorAuditSummary] }) data!: OperatorAuditSummary[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class OperatorAuditEntryResponse {
  @ApiProperty({ type: OperatorAuditEntry }) data!: OperatorAuditEntry;
}
