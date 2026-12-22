import { leadStatuses } from "@folio/contracts/leads";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ScoreReason } from "./scoring-types.js";
import { AppliedView, customFieldsView, customFieldsWrite, tagIdsView, tagIdsWrite } from "../customization/public.js";

// Swagger mirrors of docs/openapi/modules/leads/schemas.yaml for the migration bridge (pnpm api:check).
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
// A key of the workspace's lead source set (BR-CFG-014).
const source = { type: String, nullable: true, pattern: "^[A-Z0-9_]{1,40}$" } as const;
const status = { type: String, enum: [...leadStatuses] } as const;

export class Lead {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(shortText) firstName!: string | null;
  @ApiProperty(shortText) lastName!: string | null;
  @ApiProperty(shortText) companyName!: string | null;
  @ApiProperty(email) email!: string | null;
  @ApiProperty({ type: String, nullable: true, pattern: "^\\+[1-9][0-9]{1,14}$" }) phone!: string | null;
  @ApiProperty(source) source!: string | null;
  @ApiProperty(customFieldsView) customFields!: Record<string, unknown>;
  @ApiProperty(tagIdsView) tagIds!: string[];
  @ApiProperty(status) status!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) disqualificationReason!: string | null;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty(nullableInstant) convertedAt!: string | null;
  @ApiProperty(nullableUuid) convertedContactId!: string | null;
  @ApiProperty(nullableUuid) convertedCompanyId!: string | null;
  @ApiProperty(nullableUuid) convertedDealId!: string | null;
  @ApiProperty({ type: "integer", minimum: -1000, maximum: 1000, nullable: true }) score!: number | null;
  @ApiProperty({ type: String, maxLength: 30, nullable: true }) scoreBand!: string | null;
  @ApiProperty({ type: [ScoreReason], maxItems: 50 }) scoreBreakdown!: ScoreReason[];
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
  @ApiProperty({ type: AppliedView, required: false, description: "The saved view a query applied (`viewId`)." }) view?: AppliedView;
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
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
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
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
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

// Lead conversion.
export class ConvertContactFields {
  @ApiPropertyOptional(shortText) firstName?: string | null;
  @ApiProperty(lastName) lastName!: string;
  @ApiPropertyOptional(email) email?: string | null;
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
}
export class ConvertCompanyFields {
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) name!: string;
}
export class ConvertContactChoice {
  @ApiProperty({ type: String, enum: ["create", "reuse"] }) mode!: string;
  @ApiPropertyOptional(uuid) id?: string;
  @ApiPropertyOptional({ type: ConvertContactFields }) fields?: ConvertContactFields;
}
export class ConvertCompanyChoice {
  @ApiProperty({ type: String, enum: ["none", "create", "reuse"] }) mode!: string;
  @ApiPropertyOptional(uuid) id?: string;
  @ApiPropertyOptional({ type: ConvertCompanyFields }) fields?: ConvertCompanyFields;
}
export class ConvertDealInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) title!: string;
  @ApiProperty({ type: String, pattern: String.raw`^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$` }) amount!: string;
  @ApiProperty(uuid) pipelineId!: string;
  @ApiProperty(uuid) stageId!: string;
}
export class ConvertLeadInput {
  @ApiProperty({ type: ConvertContactChoice }) contact!: ConvertContactChoice;
  @ApiProperty({ type: ConvertCompanyChoice }) company!: ConvertCompanyChoice;
  @ApiPropertyOptional({ type: ConvertDealInput }) deal?: ConvertDealInput;
}
export class LeadConversion {
  @ApiProperty(uuid) leadId!: string;
  @ApiProperty(uuid) contactId!: string;
  @ApiProperty(nullableUuid) companyId!: string | null;
  @ApiProperty(nullableUuid) dealId!: string | null;
}
export class LeadConversionResponse {
  @ApiProperty({ type: LeadConversion }) data!: LeadConversion;
}
