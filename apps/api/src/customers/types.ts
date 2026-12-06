import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/customers/schemas.yaml for the D13 migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/customers, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const nullableUuid = { type: String, format: "uuid", nullable: true } as const;
const instant = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const name = { type: String, minLength: 1, maxLength: 200 } as const;
const domain = { type: String, nullable: true, maxLength: 253 } as const;
const website = { type: String, nullable: true, maxLength: 2048 } as const;
const industry = { type: String, nullable: true, maxLength: 100 } as const;
const address = { type: String, nullable: true, maxLength: 500 } as const;
const phoneInput = { type: String, nullable: true, maxLength: 32 } as const;
const phoneRegion = { type: String, pattern: "^[A-Z]{2}$" } as const;

export class Company {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(domain) domain!: string | null;
  @ApiProperty(website) website!: string | null;
  @ApiProperty(industry) industry!: string | null;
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
}
export class CreateCompanyInput {
  @ApiProperty(name) name!: string;
  @ApiPropertyOptional(domain) domain?: string | null;
  @ApiPropertyOptional(website) website?: string | null;
  @ApiPropertyOptional(industry) industry?: string | null;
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
  @ApiPropertyOptional(phoneInput) phone?: string | null;
  @ApiPropertyOptional(phoneRegion) phoneRegion?: string;
  @ApiPropertyOptional(address) address?: string | null;
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class RestoreCompanyInput {
  @ApiProperty(version) expectedVersion!: number;
}
