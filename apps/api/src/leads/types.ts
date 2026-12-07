import { leadSources, leadStatuses } from "@folio/contracts/leads";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/leads/schemas.yaml for the D13 migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/leads, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const nullableUuid = { type: String, format: "uuid", nullable: true } as const;
const instant = { type: String, format: "date-time" } as const;
const nullableInstant = { type: String, format: "date-time", nullable: true } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const shortText = { type: String, nullable: true, maxLength: 200 } as const;
const lastName = { type: String, minLength: 1, maxLength: 200 } as const;
const email = { type: String, nullable: true, maxLength: 254 } as const;
const phoneInput = { type: String, nullable: true, maxLength: 32 } as const;
const phoneRegion = { type: String, pattern: "^[A-Z]{2}$" } as const;
const source = { type: String, nullable: true, enum: [...leadSources] } as const;
const status = { type: String, enum: [...leadStatuses] } as const;

export class Lead {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(shortText) firstName!: string | null;
  @ApiProperty(shortText) lastName!: string | null;
  @ApiProperty(shortText) companyName!: string | null;
  @ApiProperty(email) email!: string | null;
  @ApiProperty({ type: String, nullable: true, pattern: "^\\+[1-9][0-9]{1,14}$" }) phone!: string | null;
  @ApiProperty(source) source!: string | null;
  @ApiProperty(status) status!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) disqualificationReason!: string | null;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty(nullableInstant) convertedAt!: string | null;
  @ApiProperty(nullableUuid) convertedContactId!: string | null;
  @ApiProperty(nullableUuid) convertedCompanyId!: string | null;
  @ApiProperty(nullableUuid) convertedDealId!: string | null;
  @ApiProperty(nullableInstant) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class LeadResponse {
  @ApiProperty({ type: Lead }) data!: Lead;
}
export class LeadListResponse {
  @ApiProperty({ type: [Lead] }) data!: Lead[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
}
export class CreateLeadInput {
  @ApiPropertyOptional(shortText) firstName?: string | null;
  @ApiProperty(lastName) lastName!: string;
  @ApiPropertyOptional(shortText) companyName?: string | null;
  @ApiPropertyOptional(email) email?: string | null;
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(source) source?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class UpdateLeadInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(shortText) firstName?: string | null;
  @ApiPropertyOptional(lastName) lastName?: string;
  @ApiPropertyOptional(shortText) companyName?: string | null;
  @ApiPropertyOptional(email) email?: string | null;
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(source) source?: string | null;
}
export class AssignLeadInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
}
export class TransitionLeadInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(status) toStatus!: string;
  @ApiPropertyOptional({ type: String, maxLength: 500 }) reason?: string;
}
export class RestoreLeadInput {
  @ApiProperty(version) expectedVersion!: number;
}

export class LeadDuplicate {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 401 }) name!: string;
  @ApiProperty(status) status!: string;
  @ApiProperty({ type: [String], enum: ["email", "phone"], minItems: 1, maxItems: 2 }) matchedOn!: Array<"email" | "phone">;
}
export class LeadDuplicatesResponse {
  @ApiProperty({ type: [LeadDuplicate], maxItems: 5 }) data!: LeadDuplicate[];
}
