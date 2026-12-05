import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { membershipStatuses, workspaceRoles, type WorkspaceRole } from "@folio/contracts/tenancy";

// Swagger mirrors of docs/openapi/modules/tenancy/schemas.yaml for the D13 migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/tenancy, not these classes.
const name = { type: String, minLength: 1, maxLength: 200 } as const;
const currency = { type: String, pattern: "^[A-Z]{3}$" } as const;
const timezone = { type: String, minLength: 1, maxLength: 64 } as const;
const region = { type: String, nullable: true, pattern: "^[A-Z]{2}$" } as const;
const role = { enum: workspaceRoles, enumName: "WorkspaceRole" } as const;

export class CreateWorkspaceInput {
  @ApiProperty(name) name!: string;
  @ApiProperty(currency) currency!: string;
  @ApiProperty(timezone) timezone!: string;
  @ApiPropertyOptional(region) defaultPhoneRegion?: string | null;
}
export class UpdateWorkspaceInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(currency) currency?: string;
  @ApiPropertyOptional(timezone) timezone?: string;
  @ApiPropertyOptional(region) defaultPhoneRegion?: string | null;
}
export class Workspace {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(currency) currency!: string;
  @ApiProperty({ type: Boolean }) currencyLocked!: boolean;
  @ApiProperty({ type: String, maxLength: 64 }) timezone!: string;
  @ApiProperty(region) defaultPhoneRegion!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
}
export class WorkspaceResponse {
  @ApiProperty({ type: Workspace }) data!: Workspace;
}
export class WorkspaceSummary {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: Boolean }) erasureRequested!: boolean;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) erasureDueAt!: string | null;
}
export class WorkspaceListResponse {
  @ApiProperty({ type: [WorkspaceSummary] }) data!: WorkspaceSummary[];
}
export class MyMembership {
  @ApiProperty({ type: String, format: "uuid" }) membershipId!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: [String] }) permissions!: string[];
}
export class MyMembershipResponse {
  @ApiProperty({ type: MyMembership }) data!: MyMembership;
}

const membershipStatus = { enum: membershipStatuses, enumName: "MembershipStatus" } as const;

export class Member {
  @ApiProperty({ type: String, format: "uuid" }) membershipId!: string;
  @ApiProperty({ type: String, format: "uuid" }) userId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiPropertyOptional({ type: String, format: "email", maxLength: 254 }) email?: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty(membershipStatus) status!: (typeof membershipStatuses)[number];
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) joinedAt!: string;
}
export class MemberListResponse {
  @ApiProperty({ type: [Member] }) data!: Member[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class MemberResponse {
  @ApiProperty({ type: Member }) data!: Member;
}
export class UpdateMembershipInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiPropertyOptional(role) role?: WorkspaceRole;
  @ApiPropertyOptional({ type: String, enum: ["DEACTIVATED"] }) status?: "DEACTIVATED";
}
