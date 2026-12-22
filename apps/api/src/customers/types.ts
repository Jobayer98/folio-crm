import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { AppliedView, customFieldsView, customFieldsWrite, tagIdsView, tagIdsWrite } from "../customization/public.js";

// Swagger mirrors of docs/openapi/modules/customers/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/customers, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const nullableUuid = { type: String, format: "uuid", nullable: true } as const;
const instant = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const name = { type: String, minLength: 1, maxLength: 200 } as const;
const domain = { type: String, nullable: true, maxLength: 253 } as const;
const website = { type: String, nullable: true, maxLength: 2048 } as const;
const industry = { type: String, nullable: true, maxLength: 100 } as const;
/** A key of the workspace's lifecycle stage set (BR-CFG-013), or null. */
const lifecycleStage = { type: String, nullable: true, pattern: "^[A-Z0-9_]{1,40}$" } as const;
const address = { type: String, nullable: true, maxLength: 500 } as const;
const phoneInput = { type: String, nullable: true, maxLength: 32 } as const;
const phoneRegion = { type: String, pattern: "^[A-Z]{2}$" } as const;

export class Company {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(domain) domain!: string | null;
  @ApiProperty(website) website!: string | null;
  @ApiProperty(industry) industry!: string | null;
  @ApiProperty(lifecycleStage) lifecycleStage!: string | null;
  @ApiProperty(customFieldsView) customFields!: Record<string, unknown>;
  @ApiProperty(tagIdsView) tagIds!: string[];
  @ApiProperty({ type: String, nullable: true, pattern: "^\\+[1-9][0-9]{1,14}$" }) phone!: string | null;
  @ApiProperty(address) address!: string | null;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class CompanyResponse {
  @ApiProperty({ type: Company }) data!: Company;
}
export class CompanyListResponse {
  @ApiProperty({ type: [Company] }) data!: Company[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
  @ApiProperty({ type: AppliedView, required: false, description: "The saved view a query applied (`viewId`)." }) view?: AppliedView;
}
export class CreateCompanyInput {
  @ApiProperty(name) name!: string;
  @ApiPropertyOptional(domain) domain?: string | null;
  @ApiPropertyOptional(website) website?: string | null;
  @ApiPropertyOptional(industry) industry?: string | null;
  @ApiPropertyOptional(lifecycleStage) lifecycleStage?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(address) address?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class UpdateCompanyInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(domain) domain?: string | null;
  @ApiPropertyOptional(website) website?: string | null;
  @ApiPropertyOptional(industry) industry?: string | null;
  @ApiPropertyOptional(lifecycleStage) lifecycleStage?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(address) address?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class RestoreCompanyInput {
  @ApiProperty(version) expectedVersion!: number;
}

const personName = { type: String, nullable: true, maxLength: 200 } as const;
const email = { type: String, nullable: true, maxLength: 254 } as const;

export class Contact {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(personName) firstName!: string | null;
  @ApiProperty(personName) lastName!: string | null;
  @ApiProperty(email) email!: string | null;
  @ApiProperty({ type: String, nullable: true, pattern: "^\\+[1-9][0-9]{1,14}$" }) phone!: string | null;
  @ApiProperty(personName) jobTitle!: string | null;
  @ApiProperty(lifecycleStage) lifecycleStage!: string | null;
  @ApiProperty(customFieldsView) customFields!: Record<string, unknown>;
  @ApiProperty(tagIdsView) tagIds!: string[];
  @ApiProperty(nullableUuid) companyId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) companyName!: string | null;
  @ApiProperty({ type: Boolean }) companyArchived!: boolean;
  @ApiProperty({ type: Boolean }) companyRestricted!: boolean;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class ContactResponse {
  @ApiProperty({ type: Contact }) data!: Contact;
}
export class ContactListResponse {
  @ApiProperty({ type: [Contact] }) data!: Contact[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
  @ApiProperty({ type: AppliedView, required: false, description: "The saved view a query applied (`viewId`)." }) view?: AppliedView;
}
const lastName = { type: String, minLength: 1, maxLength: 200 } as const;

export class CreateContactInput {
  @ApiPropertyOptional(personName) firstName?: string | null;
  @ApiProperty(lastName) lastName!: string;
  @ApiPropertyOptional(email) email?: string | null;
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(personName) jobTitle?: string | null;
  @ApiPropertyOptional(lifecycleStage) lifecycleStage?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
  @ApiPropertyOptional(nullableUuid) companyId?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class UpdateContactInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(personName) firstName?: string | null;
  @ApiPropertyOptional(lastName) lastName?: string;
  @ApiPropertyOptional(email) email?: string | null;
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(personName) jobTitle?: string | null;
  @ApiPropertyOptional(lifecycleStage) lifecycleStage?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
  @ApiPropertyOptional(nullableUuid) companyId?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class RestoreContactInput {
  @ApiProperty(version) expectedVersion!: number;
}

export class CompanyDuplicate {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(domain) domain!: string | null;
  @ApiProperty({ type: [String], enum: ["name", "domain"], minItems: 1, maxItems: 2 }) matchedOn!: Array<"name" | "domain">;
}
export class CompanyDuplicatesResponse {
  @ApiProperty({ type: [CompanyDuplicate], maxItems: 5 }) data!: CompanyDuplicate[];
}
export class ContactDuplicate {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 401 }) name!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) companyName!: string | null;
  @ApiProperty({ type: [String], enum: ["email", "phone"], minItems: 1, maxItems: 2 }) matchedOn!: Array<"email" | "phone">;
}
export class ContactDuplicatesResponse {
  @ApiProperty({ type: [ContactDuplicate], maxItems: 5 }) data!: ContactDuplicate[];
}
