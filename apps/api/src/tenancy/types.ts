import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  invitationRoles,
  membershipStatuses,
  workspaceRoles,
  type InvitationRole,
  type MembershipStatus,
  type WorkspaceRole,
} from "@folio/contracts/tenancy";

// Swagger mirrors of docs/openapi/modules/tenancy/schemas.yaml for the migration bridge (pnpm api:check).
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
export class RequestErasureInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 128 }) password!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) confirmName!: string;
}
export class ErasureRequested {
  @ApiProperty({ type: String, format: "date-time" }) erasureDueAt!: string;
}
export class ErasureRequestedResponse {
  @ApiProperty({ type: ErasureRequested }) data!: ErasureRequested;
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

const invitationRole = { enum: invitationRoles, enumName: "InvitationRole" } as const;
const uuidString = { type: String, format: "uuid" } as const;
const instantString = { type: String, format: "date-time" } as const;

export class CreateInvitationInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
}
export class Invitation {
  @ApiProperty(uuidString) invitationId!: string;
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
  @ApiProperty(uuidString) invitedByMembershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) invitedByName!: string;
  @ApiProperty(instantString) createdAt!: string;
  @ApiProperty(instantString) expiresAt!: string;
  @ApiProperty({ type: Boolean }) expired!: boolean;
}
export class InvitationResponse {
  @ApiProperty({ type: Invitation }) data!: Invitation;
}
export class InvitationListResponse {
  @ApiProperty({ type: [Invitation] }) data!: Invitation[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class InvitationTokenInput {
  @ApiProperty({ type: String, pattern: "^[A-Za-z0-9_-]{43}$" }) token!: string;
}
export class JoinInvitationInput extends InvitationTokenInput {
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty({ type: String, format: "password", minLength: 12, maxLength: 128 }) password!: string;
}
export class InvitationPreview {
  @ApiProperty({ type: String, maxLength: 200 }) workspaceName!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
  @ApiProperty({ type: String, maxLength: 200 }) invitedByName!: string;
  @ApiProperty({ type: String, maxLength: 254 }) email!: string;
  @ApiProperty({ type: Boolean }) hasAccount!: boolean;
}
export class InvitationPreviewResponse {
  @ApiProperty({ type: InvitationPreview }) data!: InvitationPreview;
}
export class InvitationAcceptance {
  @ApiProperty(uuidString) workspaceId!: string;
  @ApiProperty(uuidString) membershipId!: string;
}
export class InvitationAcceptanceResponse {
  @ApiProperty({ type: InvitationAcceptance }) data!: InvitationAcceptance;
}
export class TeamMember {
  @ApiProperty(uuidString) membershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty(membershipStatus) status!: MembershipStatus;
  @ApiProperty({ type: Boolean }) isManager!: boolean;
}
export class Team {
  @ApiProperty(uuidString) teamId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(instantString) createdAt!: string;
  @ApiProperty({ type: [TeamMember] }) members!: TeamMember[];
}
export class TeamResponse {
  @ApiProperty({ type: Team }) data!: Team;
}
export class TeamListResponse {
  @ApiProperty({ type: [Team] }) data!: Team[];
}
export class TeamNameInput {
  @ApiProperty(name) name!: string;
}
export class TeamMemberInput {
  @ApiProperty({ type: Boolean }) isManager!: boolean;
}
export class TeamMemberResponse {
  @ApiProperty({ type: TeamMember }) data!: TeamMember;
}
